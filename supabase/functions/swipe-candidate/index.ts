/**
 * swipe-candidate Edge Function
 *
 * POST /swipe-candidate — authenticated (requires Authorization: Bearer <candidate-jwt>)
 *
 * Records a candidate's swipe decision (yes or no) on a role.
 *
 * Client flow:
 *   1. Authenticate — verify JWT belongs to a candidate
 *   2. Validate request body { role_id, direction }
 *   3. On direction='yes': enforce 5 active application limit (return 429 if exceeded)
 *   4. Upsert into applications (handle duplicate gracefully)
 *   5. On direction='yes': trigger matching-engine with trigger='candidate_swipe'
 *   6. Log swipe to audit_logs
 *   7. Return 200 on success
 *
 * Requirements: 6.3, 6.4, 6.6, 6.7, 21.1
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from "../_shared/rate-limiter.ts";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";
import {
  buildCandidateApplicationSnapshot,
  CANDIDATE_APPLICATION_SNAPSHOT_SELECT,
  CANDIDATE_APPLICATION_SNAPSHOT_VERSION,
} from "../_shared/candidate-snapshot.ts";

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
// Constants
// ---------------------------------------------------------------------------

/** Maximum number of active (pending) applications a candidate may hold. Requirement 6.6. */
const MAX_ACTIVE_APPLICATIONS = 10;

/** Application expiry window in hours — matches role window of 7 days. Requirement 6.8. */
const APPLICATION_EXPIRY_HOURS = 168;

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

/** Validated swipe request body. */
interface SwipeRequest {
  role_id: string;
  direction: "yes" | "no";
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Candidate-scoped client — uses the anon key + the caller's JWT.
 * RLS policies on `applications` enforce that the candidate can only write their own rows.
 */
function getCandidateClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used for:
 *   - Verifying candidate identity (candidates table)
 *   - Counting active applications (applications table)
 *   - Writing to audit_logs (blocked for non-service roles)
 *   - Calling the matching-engine edge function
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

/**
 * Compute expires_at as now() + APPLICATION_EXPIRY_HOURS hours.
 * Requirement 6.8.
 */
function computeApplicationExpiresAt(): string {
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + APPLICATION_EXPIRY_HOURS);
  return expiresAt.toISOString();
}

async function fetchCandidateSnapshotPayload(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<Record<string, unknown>> {
  const { data, error } = await serviceClient
    .from("candidates")
    .select(CANDIDATE_APPLICATION_SNAPSHOT_SELECT)
    .eq("id", candidateId)
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Candidate snapshot source not found.");
  }

  const row = data as Record<string, unknown>;
  const snapshot = buildCandidateApplicationSnapshot(row);
  const now = new Date().toISOString();

  return {
    candidate_snapshot: snapshot,
    candidate_snapshot_created_at: now,
    candidate_snapshot_version: CANDIDATE_APPLICATION_SNAPSHOT_VERSION,
    candidate_embedding_snapshot: row.embedding ?? null,
    candidate_embedding_source_hash: row.embedding_source_hash ?? null,
    candidate_embedding_model_version: row.embedding_model_version ?? null,
  };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

function validateSwipeBody(
  raw: unknown
):
  | { valid: true; body: SwipeRequest }
  | { valid: false; error: string; status: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object.", status: 400 };
  }

  const body = raw as Record<string, unknown>;

  if (typeof body.role_id !== "string" || body.role_id.trim().length === 0) {
    return { valid: false, error: "role_id is required and must be a non-empty string.", status: 400 };
  }

  if (body.direction !== "yes" && body.direction !== "no") {
    return { valid: false, error: "direction must be 'yes' or 'no'.", status: 400 };
  }

  return {
    valid: true,
    body: {
      role_id: body.role_id.trim(),
      direction: body.direction as "yes" | "no",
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
    // Non-fatal: log to console but do not abort the swipe.
    console.error(`audit_logs insert failed [${actionType}]:`, error.message);
  }
}

// ---------------------------------------------------------------------------
// Matching engine trigger
// ---------------------------------------------------------------------------

/**
 * Trigger the matching engine with trigger='candidate_swipe' for the given candidate.
 * Called after a candidate_yes swipe to update the review_queue.
 * Requirement 6.3 (trigger matching on yes swipe).
 *
 * This is a fire-and-forget call — we do not await the full matching run result
 * before returning to the candidate. Errors are logged but do not fail the swipe.
 */
async function triggerMatchingEngine(candidateId: string): Promise<void> {
  const matchingEngineUrl = `${SUPABASE_URL}/functions/v1/matching-engine`;

  try {
    const response = await fetch(matchingEngineUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        trigger: "candidate_swipe",
        candidate_id: candidateId,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `matching-engine trigger failed (status ${response.status}):`,
        text
      );
    } else {
      console.info(`matching-engine triggered for candidate ${candidateId}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("matching-engine trigger error:", message);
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
  // 1. Authenticate — extract candidate JWT from Authorization header
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  // Verify the JWT and get the authenticated user
  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  // Verify the user is a candidate (has a row in the candidates table)
  const serviceClient = getServiceClient();

  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (candidateError || !candidateData) {
    return jsonResponse({ error: "Forbidden. Only candidates can swipe on roles." }, 403);
  }

  const candidateId: string = candidateData.id;

  // -------------------------------------------------------------------------
  // Rate limit: 50 swipes / hour / candidate — Requirement 18.1
  // -------------------------------------------------------------------------
  const rlResult = await checkRateLimit(serviceClient, candidateId, RATE_LIMITS.candidate_swipe);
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

  const validation = validateSwipeBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const { role_id, direction } = validation.body;

  // -------------------------------------------------------------------------
  // 3. On direction='yes': enforce 5 active application limit
  //    Count applications where candidate_id = this candidate AND status = 'pending'
  //    Requirement 6.6, 6.7
  // -------------------------------------------------------------------------
  if (direction === "yes") {
    const { count: activeCount, error: countError } = await serviceClient
      .from("applications")
      .select("id", { count: "exact", head: true })
      .eq("candidate_id", candidateId)
      .eq("status", "pending");

    if (countError) {
      console.error("active application count error:", countError.message);
      captureException(countError, { functionName: 'swipe-candidate' });
      return jsonResponse({ error: "Failed to check application limit." }, 500);
    }

    if ((activeCount ?? 0) >= MAX_ACTIVE_APPLICATIONS) {
      return jsonResponse(
        {
          error:
            "Application limit reached. Withdraw an application to apply to new roles.",
        },
        429
      );
    }
  }

  // -------------------------------------------------------------------------
  // 4. Upsert into applications
  //    - On candidate_yes: INSERT with candidate_yes=true, expires_at = now + 72h
  //    - On candidate_no: INSERT with candidate_yes=false
  //    - UNIQUE(candidate_id, role_id) — handle duplicate gracefully via upsert
  //    Requirements: 6.3, 6.4
  // -------------------------------------------------------------------------
  let snapshotPayload: Record<string, unknown> = {};
  if (direction === "yes") {
    try {
      snapshotPayload = await fetchCandidateSnapshotPayload(serviceClient, candidateId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("candidate snapshot capture failed:", message);
      return jsonResponse({ error: "Failed to capture application snapshot." }, 500);
    }
  }

  const applicationPayload =
    direction === "yes"
      ? {
          candidate_id: candidateId,
          role_id,
          candidate_yes: true,
          status: "pending",
          expires_at: computeApplicationExpiresAt(),
          ...snapshotPayload,
        }
      : {
          candidate_id: candidateId,
          role_id,
          candidate_yes: false,
          // 'dismissed' status — does not occupy an application slot.
          // Used to permanently exclude this role from the candidate's swipe stack.
          status: "dismissed",
          expires_at: computeApplicationExpiresAt(),
        };

  // Use the candidate-scoped client so RLS enforces ownership on the insert.
  // The upsert handles the UNIQUE(candidate_id, role_id) constraint gracefully.
  const { data: applicationData, error: upsertError } = await candidateClient
    .from("applications")
    .upsert(applicationPayload, { onConflict: "candidate_id,role_id" })
    .select("id")
    .single();

  if (upsertError || !applicationData) {
    console.error("applications upsert error:", upsertError?.message);
    captureException(upsertError, { functionName: 'swipe-candidate' });
    return jsonResponse({ error: "Failed to record swipe." }, 500);
  }

  const applicationId: string = applicationData.id;

  // -------------------------------------------------------------------------
  // 5. On candidate_yes: trigger matching engine update
  //    Fire-and-forget — do not block the response on the matching run.
  //    Requirement 6.3
  // -------------------------------------------------------------------------
  if (direction === "yes") {
    // Intentionally not awaited — matching engine runs asynchronously
    triggerMatchingEngine(candidateId);
  }

  // -------------------------------------------------------------------------
  // 6. Log swipe to audit_logs
  //    action_type = 'candidate_swipe_yes' or 'candidate_swipe_no'
  //    actor_id = candidateId, target_entity_id = role_id
  //    Requirements: 21.1, 21.3
  // -------------------------------------------------------------------------
  const actionType =
    direction === "yes" ? "candidate_swipe_yes" : "candidate_swipe_no";

  await appendAuditLog(serviceClient, candidateId, actionType, role_id, {
    candidate_id: candidateId,
    role_id,
    application_id: applicationId,
    direction,
  });

  // -------------------------------------------------------------------------
  // 7. Return 200 on success
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      application_id: applicationId,
      message: direction === "yes" ? "Application recorded." : "Role skipped.",
    },
    200
  );
});
