/**
 * hirer-decision Edge Function
 *
 * POST /hirer-decision — authenticated (requires Authorization: Bearer <hirer-jwt>)
 *
 * Records a hirer's decision (yes or no) on a candidate application.
 * On mutual match (candidate_yes AND hirer_yes), creates a match record,
 * reveals candidate identity, broadcasts a Realtime event, and triggers
 * the notification worker.
 *
 * Flow:
 *   1. Authenticate — verify JWT belongs to a hirer
 *   2. Validate request body { application_id, decision }
 *   3. Fetch application and verify ownership (application belongs to a role owned by this hirer)
 *   4. Update application: set hirer_yes or hirer_no
 *   5. Check for mutual match (candidate_yes = true AND hirer_yes = true)
 *   6. If match:
 *      a. INSERT into matches table
 *      b. SET applications.matched = true
 *      c. JOIN candidate_identity (ONLY when matched = true — Requirement 17.4)
 *      d. Broadcast Supabase Realtime event on channel 'matches'
 *      e. Trigger notification-worker (fire-and-forget)
 *   7. Log hirer decision to audit_logs
 *   8. Return 200 with match status and HirerMatchReveal payload (if matched)
 *
 * Requirements: 14.1, 14.4, 14.5, 17.4, 21.1
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from "../_shared/rate-limiter.ts";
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
// Response sanitiser — Requirement 30.7
// Strips forbidden fields from any hirer-facing response as defence in depth.
// These fields must NEVER appear in hirer-facing responses.
// ---------------------------------------------------------------------------
const FORBIDDEN_HIRER_FIELDS = new Set([
  "resume_url",
  "cv_url",
  "raw_cv",
  "company_history",
  "university",
  "education_institution",
  "employer_names",
  "employment_gaps",
  "candidate_photo",
  "contact_email",  // real email never shown — relay address used instead (Req 29)
  "last_name",      // last name not shown during review — only first name on match
]);

/**
 * Recursively strip forbidden fields from any object or array.
 * Applied to all hirer-facing API responses as defence in depth beyond RLS.
 * Requirement 30.7
 */
function sanitiseHirerResponse(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    return obj.map(sanitiseHirerResponse);
  }
  if (obj && typeof obj === "object") {
    const sanitised: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (!FORBIDDEN_HIRER_FIELDS.has(key)) {
        sanitised[key] = sanitiseHirerResponse(value);
      }
    }
    return sanitised;
  }
  return obj;
}

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

/** Validated hirer decision request body. */
interface HirerDecisionRequest {
  application_id: string;
  decision: "yes" | "no";
}

/**
 * Match reveal payload sent to the hirer when a mutual match occurs.
 * Requirement 14.3, 29.2 — relay address shown instead of candidate real email.
 */
interface HirerMatchReveal {
  candidate_first_name: string;
  relay_email: string; // masked relay address — never the candidate's real email
  links: {
    portfolio?: string;
    github?: string;
    linkedin?: string;
  };
  skills: string[];
  mcq_score: number;
  voice_summary: string;
  short_answer_responses: Record<string, string>;
  message: string;
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Hirer-scoped client — uses the anon key + the caller's JWT.
 * RLS policies enforce that the hirer can only read their own rows.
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
 *   - Verifying hirer identity (hirers table)
 *   - Fetching application + role ownership
 *   - Updating application fields
 *   - Inserting into matches table
 *   - Joining candidate_identity (only when matched = true)
 *   - Writing to audit_logs
 *   - Broadcasting Realtime events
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
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", ...securityHeaders() },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

function validateDecisionBody(
  raw: unknown
):
  | { valid: true; body: HirerDecisionRequest }
  | { valid: false; error: string; status: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object.", status: 400 };
  }

  const body = raw as Record<string, unknown>;

  if (typeof body.application_id !== "string" || body.application_id.trim().length === 0) {
    return {
      valid: false,
      error: "application_id is required and must be a non-empty string.",
      status: 400,
    };
  }

  if (body.decision !== "yes" && body.decision !== "no") {
    return {
      valid: false,
      error: "decision must be 'yes' or 'no'.",
      status: 400,
    };
  }

  return {
    valid: true,
    body: {
      application_id: body.application_id.trim(),
      decision: body.decision as "yes" | "no",
    },
  };
}

// ---------------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------------

/**
 * Append a structured entry to audit_logs.
 * expires_at = now + 90 days. Requirements 21.1, 21.2, 21.3.
 */
async function appendAuditLog(
  serviceClient: ReturnType<typeof getServiceClient>,
  actorId: string,
  actionType: string,
  targetEntityId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);

  const { error } = await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: actorId,
    action_type: actionType,
    target_entity_id: targetEntityId,
    metadata,
    expires_at: expiresAt.toISOString(),
  });

  if (error) {
    // Non-fatal: log to console but do not abort the decision.
    console.error(`audit_logs insert failed [${actionType}]:`, error.message);
  }
}

// ---------------------------------------------------------------------------
// Notification worker trigger
// ---------------------------------------------------------------------------

/**
 * Trigger the notification worker for a new match.
 * Fire-and-forget — errors are logged but do not fail the hirer decision.
 * Requirements 15.1, 15.2.
 */
async function triggerNotificationWorker(
  applicationId: string,
  candidateId: string,
  hirerId: string,
  roleId: string,
  relayAddress?: string
): Promise<void> {
  const notificationWorkerUrl = `${SUPABASE_URL}/functions/v1/notification-worker`;

  try {
    const response = await fetch(notificationWorkerUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        event: "match_created",
        application_id: applicationId,
        candidate_id: candidateId,
        hirer_id: hirerId,
        role_id: roleId,
        relay_address: relayAddress ?? null,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `notification-worker trigger failed (status ${response.status}):`,
        text
      );
    } else {
      console.info(
        `notification-worker triggered for match on application ${applicationId}`
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("notification-worker trigger error:", message);
  }
}

// ---------------------------------------------------------------------------
// Realtime broadcast
// ---------------------------------------------------------------------------

/**
 * Broadcast a match event on the 'matches' Supabase Realtime channel.
 * Uses the Realtime REST API (broadcast endpoint).
 * Requirement 14.1 — trigger Supabase realtime event on match.
 * Requirement 23.7 — deliver within 2 seconds.
 */
async function broadcastMatchEvent(
  applicationId: string,
  candidateId: string,
  hirerId: string,
  roleId: string,
  matchId: string
): Promise<void> {
  // Supabase Realtime broadcast via the REST API
  const broadcastUrl = `${SUPABASE_URL}/realtime/v1/api/broadcast`;

  try {
    const response = await fetch(broadcastUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: SUPABASE_SERVICE_ROLE_KEY,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `matches:${candidateId}`,
            event: "match_created",
            payload: {
              match_id: matchId,
              application_id: applicationId,
              candidate_id: candidateId,
              hirer_id: hirerId,
              role_id: roleId,
            },
          },
          {
            topic: `matches:${hirerId}`,
            event: "match_created",
            payload: {
              match_id: matchId,
              application_id: applicationId,
              candidate_id: candidateId,
              hirer_id: hirerId,
              role_id: roleId,
            },
          },
        ],
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `Realtime broadcast failed (status ${response.status}):`,
        text
      );
    } else {
      console.info(
        `Realtime match event broadcast for application ${applicationId}`
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Realtime broadcast error:", message);
  }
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
  const {
    data: { user },
    error: authError,
  } = await hirerClient.auth.getUser();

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
    return jsonResponse(
      { error: "Forbidden. Only hirers can make decisions on applications." },
      403
    );
  }

  const hirerId: string = hirerData.id;

  // -------------------------------------------------------------------------
  // Rate limit: 200 decisions / hour / hirer — Requirement 18.1
  // -------------------------------------------------------------------------
  const rlResult = await checkRateLimit(serviceClient, hirerId, RATE_LIMITS.hirer_decision);
  if (!rlResult.allowed) return rateLimitResponse(rlResult);

  // -------------------------------------------------------------------------
  // 2. Parse and validate request body
  // -------------------------------------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateDecisionBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const { application_id, decision } = validation.body;

  // -------------------------------------------------------------------------
  // 3. Fetch application and verify ownership
  //    The application must belong to a role owned by this hirer.
  // -------------------------------------------------------------------------
  const { data: application, error: fetchError } = await serviceClient
    .from("applications")
    .select(
      `
      id,
      candidate_id,
      role_id,
      candidate_yes,
      hirer_yes,
      status,
      matched,
      roles!inner (
        id,
        hirer_id
      )
    `
    )
    .eq("id", application_id)
    .single();

  if (fetchError || !application) {
    return jsonResponse({ error: "Application not found." }, 404);
  }

  // Ownership check — the application's role must belong to this hirer
  const role = Array.isArray(application.roles)
    ? application.roles[0]
    : application.roles;

  if (!role || role.hirer_id !== hirerId) {
    return jsonResponse(
      { error: "Forbidden. This application does not belong to one of your roles." },
      403
    );
  }

  // Block decisions on already-matched applications (idempotency guard)
  if (application.matched === true) {
    return jsonResponse(
      { error: "This application has already been matched.", matched: true },
      409
    );
  }

  const candidateId: string = application.candidate_id;
  const roleId: string = application.role_id;

  // -------------------------------------------------------------------------
  // 4. Update application: set hirer_yes or hirer_no
  //    Requirement 14.1 — record hirer decision
  // -------------------------------------------------------------------------
  const updatePayload =
    decision === "yes"
      ? { hirer_yes: true, updated_at: new Date().toISOString() }
      : { hirer_yes: false, status: "rejected", updated_at: new Date().toISOString() };

  const { error: updateError } = await serviceClient
    .from("applications")
    .update(updatePayload)
    .eq("id", application_id);

  if (updateError) {
    console.error("applications update error:", updateError.message);
    captureException(updateError, { functionName: 'hirer-decision' });
    return jsonResponse({ error: "Failed to record decision." }, 500);
  }

  // -------------------------------------------------------------------------
  // 5. Check for mutual match
  //    candidate_yes = true AND hirer_yes = true
  //    Requirement 14.1
  // -------------------------------------------------------------------------
  const isMutualMatch = application.candidate_yes === true && decision === "yes";

  // -------------------------------------------------------------------------
  // 6. If match: execute the full match flow
  // -------------------------------------------------------------------------
  let matchReveal: HirerMatchReveal | null = null;

  if (isMutualMatch) {
    // -----------------------------------------------------------------------
    // 6a. INSERT into matches table
    //     Requirement 14.5 — store match records permanently
    // -----------------------------------------------------------------------
    const { data: matchData, error: matchInsertError } = await serviceClient
      .from("matches")
      .insert({
        application_id,
        candidate_id: candidateId,
        role_id: roleId,
        hirer_id: hirerId,
        matched_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (matchInsertError || !matchData) {
      console.error("matches insert error:", matchInsertError?.message);
      captureException(matchInsertError, { functionName: 'hirer-decision' });
      return jsonResponse({ error: "Failed to create match record." }, 500);
    }

    const matchId: string = matchData.id;

    // -----------------------------------------------------------------------
    // 6b. SET applications.matched = true
    //     Requirement 14.1
    // -----------------------------------------------------------------------
    const { error: matchedUpdateError } = await serviceClient
      .from("applications")
      .update({ matched: true, status: "matched", updated_at: new Date().toISOString() })
      .eq("id", application_id);

    if (matchedUpdateError) {
      console.error("applications matched update error:", matchedUpdateError.message);
      // Non-fatal: match record already inserted; log and continue
    }

    // -----------------------------------------------------------------------
    // 6c. Generate relay address and insert into match_relays
    //     Requirement 29.1 — unique relay per match, expires in 30 days
    // -----------------------------------------------------------------------
    const relayUuid = crypto.randomUUID();
    const mailDomain = Deno.env.get("MAIL_DOMAIN") ?? "mail.cutthecrap.io";
    const relayAddress = `match-${relayUuid}@${mailDomain}`;
    const relayExpiresAt = new Date();
    relayExpiresAt.setDate(relayExpiresAt.getDate() + 30);

    const { error: relayInsertError } = await serviceClient
      .from("match_relays")
      .insert({
        match_id: matchId,
        relay_address: relayAddress,
        hirer_id: hirerId,
        candidate_id: candidateId,
        expires_at: relayExpiresAt.toISOString(),
        is_active: true,
      });

    if (relayInsertError) {
      console.error("match_relays insert error:", relayInsertError.message);
      // Non-fatal — match is created; relay is best-effort
    } else {
      console.info(`Relay address created: ${relayAddress} for match ${matchId}`);
    }

    // -----------------------------------------------------------------------
    // 6d. JOIN candidate_identity — ONLY because matched = true
    //     Requirement 17.4 — identity reveal is gated on matched = true
    //     Note: candidate real email is NOT included in hirer reveal (Req 29.3)
    // -----------------------------------------------------------------------
    const { data: identityData, error: identityError } = await serviceClient
      .from("candidate_identity")
      .select("last_name, contact_email")
      .eq("candidate_id", candidateId)
      .single();

    if (identityError || !identityData) {
      console.error("candidate_identity fetch error:", identityError?.message);
      // Non-fatal: match is created; identity reveal is best-effort
    }

    // Fetch candidate profile for the reveal payload
    const { data: candidateProfile, error: profileError } = await serviceClient
      .from("candidates")
      .select(
        "first_name, skills, portfolio_url, github_url, linkedin_url"
      )
      .eq("id", candidateId)
      .single();

    if (profileError || !candidateProfile) {
      console.error("candidate profile fetch error:", profileError?.message);
    }

    // Fetch assessment data for MCQ score and voice summary
    const { data: assessmentData, error: assessmentError } = await serviceClient
      .from("assessments")
      .select("mcq_score, voice_summary")
      .eq("candidate_id", candidateId)
      .eq("role_id", roleId)
      .single();

    if (assessmentError) {
      console.error("assessment fetch error:", assessmentError.message);
    }

    // Build the HirerMatchReveal payload
    // Requirement 29.2 — relay address shown, candidate first name only
    // Candidate real email NEVER exposed to hirer
    const firstName = candidateProfile?.first_name ?? "Candidate";

    matchReveal = {
      candidate_first_name: firstName,
      relay_email: relayAddress,
      links: {
        portfolio: candidateProfile?.portfolio_url ?? undefined,
        github: candidateProfile?.github_url ?? undefined,
        linkedin: candidateProfile?.linkedin_url ?? undefined,
      },
      skills: candidateProfile?.skills ?? [],
      mcq_score: assessmentData?.mcq_score ?? 0,
      voice_summary: assessmentData?.voice_summary ?? "",
      short_answer_responses: {},
      message: `Email ${relayAddress} to reach your match. Your real email will not be revealed unless you share it directly.`,
    };

    // -----------------------------------------------------------------------
    // 6d. Broadcast Supabase Realtime event on match
    //     Requirement 14.1 — trigger Supabase realtime event
    //     Requirement 23.7 — deliver within 2 seconds
    // -----------------------------------------------------------------------
    // Intentionally not awaited — broadcast is best-effort and must not block
    broadcastMatchEvent(application_id, candidateId, hirerId, roleId, matchId);

    // -----------------------------------------------------------------------
    // 6f. Trigger notification worker (fire-and-forget)
    //     Requirements 15.1, 15.2
    // -----------------------------------------------------------------------
    // Intentionally not awaited — notifications are async
    triggerNotificationWorker(application_id, candidateId, hirerId, roleId, relayAddress);
  }

  // -------------------------------------------------------------------------
  // 7. Log hirer decision to audit_logs
  //    action_type = 'hirer_decision_yes' or 'hirer_decision_no'
  //    actor_id = hirerId, target_entity_id = application_id
  //    Requirements: 21.1, 21.3
  // -------------------------------------------------------------------------
  const actionType =
    decision === "yes" ? "hirer_decision_yes" : "hirer_decision_no";

  await appendAuditLog(serviceClient, hirerId, actionType, application_id, {
    hirer_id: hirerId,
    candidate_id: candidateId,
    role_id: roleId,
    application_id,
    decision,
    matched: isMutualMatch,
  });

  // -------------------------------------------------------------------------
  // 7b. Ghost Job Prevention: track review activity
  //     - Update roles.last_hirer_review_at = now()
  //     - Update review_queue.hirer_reviewed = true for this candidate/role
  //     - Increment hirers.total_candidates_reviewed by 1
  //     Requirements: 38.4
  // -------------------------------------------------------------------------
  const nowIso = new Date().toISOString();

  // Update last_hirer_review_at on the role
  const { error: roleReviewErr } = await serviceClient
    .from("roles")
    .update({ last_hirer_review_at: nowIso })
    .eq("id", roleId);
  if (roleReviewErr) {
    console.error("hirer-decision: failed to update last_hirer_review_at:", roleReviewErr.message);
  }

  // Mark the review_queue entry as reviewed
  const { error: queueReviewErr } = await serviceClient
    .from("review_queue")
    .update({ hirer_reviewed: true })
    .eq("role_id", roleId)
    .eq("candidate_id", candidateId);
  if (queueReviewErr) {
    console.error("hirer-decision: failed to update review_queue.hirer_reviewed:", queueReviewErr.message);
  }

  // Increment total_candidates_reviewed on the hirer
  const { data: currentHirer } = await serviceClient
    .from("hirers")
    .select("total_candidates_reviewed")
    .eq("id", hirerId)
    .single();
  const currentCount = (currentHirer?.total_candidates_reviewed ?? 0) as number;
  const { error: hirerCountErr } = await serviceClient
    .from("hirers")
    .update({ total_candidates_reviewed: currentCount + 1 })
    .eq("id", hirerId);
  if (hirerCountErr) {
    console.error("hirer-decision: failed to increment total_candidates_reviewed:", hirerCountErr.message);
  }

  // -------------------------------------------------------------------------
  // 8. Return 200 on success
  // -------------------------------------------------------------------------
  if (isMutualMatch && matchReveal) {
    return jsonResponse(
      sanitiseHirerResponse({
        matched: true,
        message: "Mutual match! Candidate details revealed.",
        match_reveal: matchReveal,
      }),
      200
    );
  }

  return jsonResponse(
    sanitiseHirerResponse({
      matched: false,
      message: decision === "yes" ? "Decision recorded." : "Candidate skipped.",
    }),
    200
  );
});
