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
import { isRepostAllowed, filterCarryForwardCandidates } from "../_shared/ghost-job-logic.ts";
import { appendAuditLog, createAuditEntry } from "../_shared/audit-logger.ts";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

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
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders() },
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
  // 2b. Repost validation — Ghost Job Prevention
  //     When reposted_from is provided, validate cooldown and repost limit
  // -------------------------------------------------------------------------
  if (body.reposted_from) {
    const { data: originalRole, error: origErr } = await serviceClient
      .from("roles")
      .select("repost_count, repost_cooldown_until, ghost_job_suspected")
      .eq("id", body.reposted_from)
      .single();

    if (origErr || !originalRole) {
      return jsonResponse({ error: "Original role not found for repost." }, 404);
    }

    const repostCheck = isRepostAllowed(
      originalRole.repost_count ?? 0,
      originalRole.repost_cooldown_until ? new Date(originalRole.repost_cooldown_until) : null,
      new Date()
    );

    if (!repostCheck.allowed) {
      return jsonResponse({ error: repostCheck.reason }, 403);
    }

    // Log override when hirer confirms repost despite zero reviews
    if (body.gate_override === true) {
      await appendAuditLog(serviceClient, createAuditEntry(
        hirerId,
        "ghost_job_repost_override",
        body.reposted_from,
        { hirer_id: hirerId, original_role_id: body.reposted_from, ghost_job_suspected: originalRole.ghost_job_suspected }
      ));
    }
  }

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
    captureException(mcqLookupError, { functionName: 'role-post' });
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
    currency: body.currency ?? 'AED',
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
    captureException(roleInsertError, { functionName: 'role-post' });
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
    captureException(roleQuestionsError, { functionName: 'role-post' });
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
      captureException(roleVoiceError, { functionName: 'role-post' });
      // Attempt cleanup
      await serviceClient.from("role_questions").delete().eq("role_id", roleId);
      await serviceClient.from("roles").delete().eq("id", roleId);
      return jsonResponse({ error: "Failed to attach voice question to role." }, 500);
    }
  }

  // -------------------------------------------------------------------------
  // 8. Repost: carry forward unreviewed candidates and archive original role
  //    Ghost Job Prevention — Requirements 38.3
  // -------------------------------------------------------------------------
  if (body.reposted_from) {
    // Fetch unreviewed candidates from original role's review_queue
    const { data: queueEntries } = await serviceClient
      .from("review_queue")
      .select("candidate_id, hirer_reviewed, rank_score")
      .eq("role_id", body.reposted_from);

    // Fetch assessment completion status for each candidate
    const { data: assessments } = await serviceClient
      .from("assessments")
      .select("candidate_id, is_complete, is_valid")
      .eq("role_id", body.reposted_from);

    const assessmentMap = new Map<string, { is_complete: boolean; is_valid: boolean }>();
    for (const a of (assessments ?? []) as Array<{ candidate_id: string; is_complete: boolean; is_valid: boolean }>) {
      assessmentMap.set(a.candidate_id, { is_complete: a.is_complete, is_valid: a.is_valid });
    }

    // Build enriched queue for filtering
    const enrichedQueue = ((queueEntries ?? []) as Array<{ candidate_id: string; hirer_reviewed: boolean; rank_score: number }>).map((q) => {
      const assessment = assessmentMap.get(q.candidate_id);
      return {
        candidate_id: q.candidate_id,
        hirer_reviewed: q.hirer_reviewed,
        is_complete: assessment?.is_complete ?? false,
        is_valid: assessment?.is_valid ?? false,
      };
    });

    // Fetch withdrawn candidates
    const { data: withdrawnApps } = await serviceClient
      .from("applications")
      .select("candidate_id")
      .eq("role_id", body.reposted_from)
      .eq("status", "withdrawn");

    const withdrawnIds = new Set(
      ((withdrawnApps ?? []) as Array<{ candidate_id: string }>).map((a) => a.candidate_id)
    );

    const carryForward = filterCarryForwardCandidates(enrichedQueue, withdrawnIds);

    if (carryForward.length > 0) {
      // Insert carried-forward candidates into new review_queue with fresh timestamps
      const newQueueRows = carryForward.map((c) => ({
        role_id: roleId,
        candidate_id: c.candidate_id,
        hirer_reviewed: false,
        rank_score: 0, // Will be recalculated below
        created_at: new Date().toISOString(),
      }));

      const { error: queueInsertErr } = await serviceClient
        .from("review_queue")
        .insert(newQueueRows);

      if (queueInsertErr) {
        console.error("role-post: failed to carry forward candidates:", queueInsertErr.message);
      }

      // Notify carried-forward candidates
      const NOTIFICATION_WORKER_URL = `${SUPABASE_URL}/functions/v1/notification-worker`;
      for (const c of carryForward) {
        fetch(NOTIFICATION_WORKER_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            event: "role_reposted_candidate",
            candidate_id: c.candidate_id,
            role_id: roleId,
            original_role_id: body.reposted_from,
          }),
        }).catch((err: Error) =>
          console.error(`role-post: notification failed for candidate ${c.candidate_id}:`, err.message)
        );
      }
    }

    // Archive the original role
    const { error: archiveErr } = await serviceClient
      .from("roles")
      .update({ is_active: false })
      .eq("id", body.reposted_from);

    if (archiveErr) {
      console.error("role-post: failed to archive original role:", archiveErr.message);
    }
  }

  // -------------------------------------------------------------------------
  // 9. Increment hirers.total_roles_posted by 1
  //    Ghost Job Prevention — Requirement 38
  // -------------------------------------------------------------------------
  const { data: currentHirerData } = await serviceClient
    .from("hirers")
    .select("total_roles_posted")
    .eq("id", hirerId)
    .single();
  const currentRolesPosted = ((currentHirerData?.total_roles_posted as number) ?? 0);
  await serviceClient
    .from("hirers")
    .update({ total_roles_posted: currentRolesPosted + 1 })
    .eq("id", hirerId);

  // -------------------------------------------------------------------------
  // 10. Return 201 with role_id, message, and expires_at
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
