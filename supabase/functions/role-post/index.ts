/**
 * role-post Edge Function
 *
 * POST /roles — authenticated (requires Authorization: Bearer <hirer-jwt>)
 *
 * Validates a structured role posting, verifies MCQ and voice question
 * ownership, inserts the role and associated question links, and returns
 * the new role ID with its expiry timestamp.
 *
 * Client flow:
 *   1. Authenticate — verify JWT belongs to a hirer
 *   2. Validate all request fields
 *   3. Verify mcq_question_ids exist in question_bank and belong to this hirer
 *   4. If voice_question_id provided, verify it exists in voice_questions and belongs to this hirer
 *   5. Insert into roles (hirer-scoped client — RLS enforces hirer_id ownership)
 *   6. Insert into role_questions (service role — bypasses RLS for join table)
 *   7. If voice_question_id provided, insert into role_voice_questions (service role)
 *   8. Return 201 { role_id, message, expires_at }
 *
 * Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ROLE_EXPIRY_DAYS } from "./constants.ts";
import { validateRolePostBody } from "./validation.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Hirer-scoped client — uses the anon key + the caller's JWT.
 * RLS policies on `roles` enforce that the hirer can only write their own rows.
 */
function getHirerClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used for:
 *   - Verifying question ownership (question_bank, voice_questions)
 *   - Inserting into role_questions and role_voice_questions join tables
 */
function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders() },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

/**
 * Compute expires_at as now() + ROLE_EXPIRY_DAYS days.
 * Requirement 10.6
 */
function computeExpiresAt(): string {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + ROLE_EXPIRY_DAYS);
  return expiresAt.toISOString();
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Authenticate — extract hirer JWT from Authorization header
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  // Verify the JWT and get the authenticated user
  const hirerClient = getHirerClient(authHeader);
  const { data: { user }, error: authError } = await hirerClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  // Verify the user is a hirer (has a row in the hirers table)
  const serviceClient = getServiceClient();

  const { data: hirerData, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirerData) {
    return jsonResponse({ error: "Forbidden. Only hirers can post roles." }, 403);
  }

  const hirerId: string = hirerData.id;

  // -------------------------------------------------------------------------
  // 2. Parse and validate request body
  // -------------------------------------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateRolePostBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const body = validation.body;

  // -------------------------------------------------------------------------
  // 3. Verify all mcq_question_ids exist in question_bank and belong to this hirer
  // -------------------------------------------------------------------------
  const { data: mcqRows, error: mcqLookupError } = await serviceClient
    .from("question_bank")
    .select("id")
    .in("id", body.mcq_question_ids)
    .eq("hirer_id", hirerId);

  if (mcqLookupError) {
    console.error("question_bank lookup error:", mcqLookupError.message);
    return jsonResponse({ error: "Failed to verify MCQ questions." }, 500);
  }

  const foundMcqIds = new Set((mcqRows ?? []).map((r: { id: string }) => r.id));
  const missingMcqIds = body.mcq_question_ids.filter((id) => !foundMcqIds.has(id));

  if (missingMcqIds.length > 0) {
    return jsonResponse(
      {
        error: `The following MCQ question IDs were not found or do not belong to your account: ${missingMcqIds.join(", ")}`,
      },
      400
    );
  }

  // -------------------------------------------------------------------------
  // 4. If voice_question_id provided, verify it exists in voice_questions
  //    and belongs to this hirer
  // -------------------------------------------------------------------------
  if (body.voice_question_id) {
    const { data: voiceRow, error: voiceLookupError } = await serviceClient
      .from("voice_questions")
      .select("id")
      .eq("id", body.voice_question_id)
      .eq("hirer_id", hirerId)
      .single();

    if (voiceLookupError || !voiceRow) {
      return jsonResponse(
        {
          error: `voice_question_id ${body.voice_question_id} was not found or does not belong to your account.`,
        },
        400
      );
    }
  }

  // -------------------------------------------------------------------------
  // 5. Insert into roles — hirer-scoped client (RLS enforces hirer_id ownership)
  //    expires_at = now() + 7 days — Requirement 10.6
  // -------------------------------------------------------------------------
  const expiresAt = computeExpiresAt();

  // Auto-assign region from country — Requirement 32.8
  const { data: regionData } = await serviceClient
    .from("regions")
    .select("region")
    .eq("country", body.country.trim())
    .single();
  const roleRegion = regionData?.region ?? "Other";

  const rolePayload = {
    hirer_id: hirerId,
    title: body.title.trim(),
    category: body.category,
    week_one: body.week_one.trim(),
    required_skills: body.required_skills,
    nice_to_have_skills: body.nice_to_have_skills ?? null,
    experience_needed: body.experience_needed,
    work_preference: body.work_preference,
    city: body.city.trim(),
    country: body.country.trim(),
    region: roleRegion,
    who_can_apply: body.who_can_apply,
    visa_sponsorship_available: body.visa_sponsorship_available,
    relocation_support_available: body.relocation_support_available,
    salary_min: body.salary_min,
    salary_max: body.salary_max,
    team_size: body.team_size.trim(),
    expires_at: expiresAt,
    ...(body.private_job_context?.trim()
      ? { private_job_context: body.private_job_context.trim() }
      : {}),
    ...(body.reposted_from
      ? { reposted_from: body.reposted_from, repost_count: (body.repost_count ?? 0) + 1 }
      : {}),
    // Matching weight configuration — Requirement 36
    ...(body.weight_domain_relevance !== undefined ? {
      weight_domain_relevance: body.weight_domain_relevance,
      weight_scale_match: body.weight_scale_match,
      weight_skills_depth: body.weight_skills_depth,
      weight_seniority_signals: body.weight_seniority_signals,
      weight_trajectory: body.weight_trajectory,
    } : {}),
    // Formula confirmation — always false on repost, otherwise from body
    matching_formula_confirmed: body.reposted_from ? false : (body.matching_formula_confirmed ?? false),
    matching_formula_confirmed_at: body.reposted_from ? null : (body.matching_formula_confirmed ? new Date().toISOString() : null),
  };

  const { data: roleData, error: roleInsertError } = await hirerClient
    .from("roles")
    .insert(rolePayload)
    .select("id")
    .single();

  if (roleInsertError || !roleData) {
    console.error("roles insert error:", roleInsertError?.message);
    return jsonResponse({ error: "Failed to post role." }, 500);
  }

  const roleId: string = roleData.id;

  // -------------------------------------------------------------------------
  // 6. Insert into role_questions — one row per mcq_question_id
  //    Using service role because RLS on role_questions requires the role to
  //    already exist and the hirer_id to match; service role is simpler and
  //    consistent with the design doc guidance.
  // -------------------------------------------------------------------------
  const roleQuestionRows = body.mcq_question_ids.map((questionId) => ({
    role_id: roleId,
    question_id: questionId,
  }));

  const { error: roleQuestionsError } = await serviceClient
    .from("role_questions")
    .insert(roleQuestionRows);

  if (roleQuestionsError) {
    console.error("role_questions insert error:", roleQuestionsError.message);
    // Role was already inserted — attempt cleanup to avoid orphaned role
    await serviceClient.from("roles").delete().eq("id", roleId);
    return jsonResponse({ error: "Failed to attach MCQ questions to role." }, 500);
  }

  // -------------------------------------------------------------------------
  // 7. If voice_question_id provided, insert into role_voice_questions
  // -------------------------------------------------------------------------
  if (body.voice_question_id) {
    const { error: roleVoiceError } = await serviceClient
      .from("role_voice_questions")
      .insert({
        role_id: roleId,
        voice_question_id: body.voice_question_id,
      });

    if (roleVoiceError) {
      console.error("role_voice_questions insert error:", roleVoiceError.message);
      // Attempt cleanup
      await serviceClient.from("role_questions").delete().eq("role_id", roleId);
      await serviceClient.from("roles").delete().eq("id", roleId);
      return jsonResponse({ error: "Failed to attach voice question to role." }, 500);
    }
  }

  // -------------------------------------------------------------------------
  // 8. Return 201 with role_id, message, and expires_at
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      role_id: roleId,
      message: "Role posted.",
      expires_at: expiresAt,
    },
    201
  );
});
