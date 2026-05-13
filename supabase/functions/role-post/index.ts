/**
 * role-post Edge Function
 *
 * POST /roles — authenticated (requires Authorization: Bearer <hirer-jwt>)
 *
 * Validates a structured role posting, verifies MCQ question ownership,
 * inserts the role and associated question links, and returns the new
 * role ID with its expiry timestamp.
 *
 * Client flow:
 *   1. Authenticate — verify JWT belongs to a hirer
 *   2. Validate all request fields
 *   3. Verify mcq_question_ids exist in questions table and belong to this hirer or are platform questions
 *   4. Insert into roles (hirer-scoped client — RLS enforces hirer_id ownership)
 *   5. Insert into role_questions (service role — bypasses RLS for join table)
 *   6. Return 201 { role_id, message, expires_at }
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
import {
  fetchCanonicalSkillNames,
  normalizeSkillList,
  recordSuggestedSkills,
} from "../_shared/skill-normalizer.ts";
import {
  buildRoleEmbeddingDocument,
  EMBEDDING_DOCUMENT_VERSION,
  sha256Hex,
} from "../_shared/embedding-documents.ts";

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
 *   - Verifying question ownership (questions table)
 *   - Inserting into role_questions join table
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

async function regenerateRoleEmbedding(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<{ ok: true; sourceHash: string } | { ok: false; error: string }> {
  const { data: role, error: fetchError } = await serviceClient
    .from("roles")
    .select("title,category,week_one,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,experience_needed,work_preference,who_can_apply,visa_sponsorship_available,relocation_support_available,team_size,private_job_context,voice_question,scoring_rubric")
    .eq("id", roleId)
    .single();

  if (fetchError || !role) {
    return { ok: false, error: "Failed to read role for embedding." };
  }

  const embeddingText = buildRoleEmbeddingDocument(role as Record<string, unknown>);
  const sourceHash = await sha256Hex(embeddingText);

  await serviceClient
    .from("roles")
    .update({
      jd_embedding_status: "pending",
      jd_embedding_source_hash: sourceHash,
      jd_embedding_error: null,
      jd_embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
    })
    .eq("id", roleId);

  const res = await fetch(`${SUPABASE_URL}/functions/v1/embed-text`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({
      text: embeddingText,
      target_table: "roles",
      target_id: roleId,
      column: "jd_embedding",
      source_hash: sourceHash,
      document_version: EMBEDDING_DOCUMENT_VERSION,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let body: { error?: string } = {};
    try {
      body = text ? JSON.parse(text) as { error?: string } : {};
    } catch {
      body = {};
    }
    return {
      ok: false,
      error: body.error ?? `embed-text failed with status ${res.status}${text ? `: ${text.slice(0, 240)}` : ""}`,
    };
  }

  return { ok: true, sourceHash };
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

  // Verify the user is a hirer (has a row in the hirers table) and is approved
  const serviceClient = getServiceClient();

  const { data: hirerData, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id, approved_at")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirerData) {
    return jsonResponse({ error: "Forbidden. Only hirers can post roles." }, 403);
  }

  if (!hirerData.approved_at) {
    return jsonResponse({ error: "Your account is pending approval. You cannot post roles yet." }, 403);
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

  let canonicalSkillNames: string[];
  try {
    canonicalSkillNames = await fetchCanonicalSkillNames(serviceClient);
  } catch (err) {
    console.error("skills lookup error:", err instanceof Error ? err.message : String(err));
    captureException(err, { functionName: 'role-post' });
    return jsonResponse({ error: "Failed to validate skills." }, 500);
  }

  const normalizedRequiredSkills = normalizeSkillList(body.required_skills, canonicalSkillNames, 8);
  const normalizedNiceSkills = normalizeSkillList(
    body.nice_to_have_skills ?? [],
    canonicalSkillNames,
    4,
    normalizedRequiredSkills.canonical
  );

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
  // 3. Verify all mcq_question_ids exist in questions table and belong to
  //    this hirer OR are platform questions (hirer_id IS NULL)
  // -------------------------------------------------------------------------
  const { data: mcqRows, error: mcqLookupError } = await serviceClient
    .from("questions")
    .select("id, hirer_id")
    .in("id", body.mcq_question_ids)
    .or(`hirer_id.eq.${hirerId},hirer_id.is.null`);

  if (mcqLookupError) {
    console.error("questions lookup error:", mcqLookupError.message);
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
  // 4. Insert into roles — hirer-scoped client (RLS enforces hirer_id ownership)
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
    required_skills: normalizedRequiredSkills.canonical,
    nice_to_have_skills: normalizedNiceSkills.canonical,
    pending_required_skills: normalizedRequiredSkills.pending,
    pending_nice_to_have_skills: normalizedNiceSkills.pending,
    raw_required_skills_text: normalizedRequiredSkills.rawText || null,
    raw_nice_to_have_skills_text: normalizedNiceSkills.rawText || null,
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
    // Similarity threshold for vector pre-filter
    ...(body.similarity_threshold !== undefined ? { similarity_threshold: body.similarity_threshold } : {}),
    // Voice question text — mandatory for new roles
    ...(body.voice_question?.trim() ? { voice_question: body.voice_question.trim() } : {}),
    // Scoring rubric for deterministic dimension scoring
    ...(body.scoring_rubric ? { scoring_rubric: body.scoring_rubric } : {}),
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

  await recordSuggestedSkills(serviceClient, normalizedRequiredSkills.pending, {
    roleId,
    source: "role_required",
  });
  await recordSuggestedSkills(serviceClient, normalizedNiceSkills.pending, {
    roleId,
    source: "role_nice_to_have",
  });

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
  // 6b. Generate role embedding before returning success. Matching only includes
  //     roles with jd_embedding_status='ready'.
  // -------------------------------------------------------------------------
  const embeddingResult = await regenerateRoleEmbedding(serviceClient, roleId);
  if (!embeddingResult.ok) {
    return jsonResponse(
      {
        error: "Role saved, but embedding generation failed. Please try again.",
        details: embeddingResult.error,
        role_id: roleId,
        embedding_status: "failed",
      },
      502
    );
  }

  // -------------------------------------------------------------------------
  // 7. Repost: carry forward unreviewed candidates and archive original role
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
      embedding_status: "ready",
    },
    201
  );
});
