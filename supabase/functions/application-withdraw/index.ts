/**
 * application-withdraw Edge Function
 *
 * POST /application-withdraw — authenticated (requires Authorization: Bearer <candidate-jwt>)
 *
 * Withdraws a candidate's active application for a role.
 *
 * Flow:
 *   1. Authenticate — verify JWT belongs to a candidate
 *   2. Validate request body { application_id }
 *   3. Fetch the application and verify ownership (belongs to this candidate)
 *   4. Block withdrawal if application.matched = true (409)
 *   5. Block withdrawal if application.status != 'pending' (409)
 *   6. Set application.status = 'withdrawn'
 *   7. DELETE candidate from review_queue for that role
 *   8. Log withdrawal to audit_logs
 *   9. Return 200 { message: "Application withdrawn." }
 *
 * Requirements: 7.1, 7.2, 7.3, 7.4
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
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
// Interfaces
// ---------------------------------------------------------------------------

/** Validated withdraw request body. */
interface WithdrawRequest {
  application_id: string;
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Candidate-scoped client — uses the anon key + the caller's JWT.
 * RLS policies enforce that the candidate can only read their own rows.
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
 *   - Updating application status
 *   - Deleting from review_queue
 *   - Writing to audit_logs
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

function validateWithdrawBody(
  raw: unknown
):
  | { valid: true; body: WithdrawRequest }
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

  return {
    valid: true,
    body: {
      application_id: body.application_id.trim(),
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
    // Non-fatal: log to console but do not abort the withdrawal.
    console.error(`audit_logs insert failed [${actionType}]:`, error.message);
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
  const {
    data: { user },
    error: authError,
  } = await candidateClient.auth.getUser();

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
    return jsonResponse(
      { error: "Forbidden. Only candidates can withdraw applications." },
      403
    );
  }

  const candidateId: string = candidateData.id;

  // -------------------------------------------------------------------------
  // 2. Parse and validate request body
  // -------------------------------------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateWithdrawBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const { application_id } = validation.body;

  // -------------------------------------------------------------------------
  // 3. Fetch the application and verify ownership
  //    Requirement 7.2 — must belong to the authenticated candidate
  // -------------------------------------------------------------------------
  const { data: application, error: fetchError } = await serviceClient
    .from("applications")
    .select("id, candidate_id, role_id, status, matched")
    .eq("id", application_id)
    .single();

  if (fetchError || !application) {
    return jsonResponse({ error: "Application not found." }, 404);
  }

  // Ownership check — the application must belong to this candidate
  if (application.candidate_id !== candidateId) {
    return jsonResponse({ error: "Forbidden. This application does not belong to you." }, 403);
  }

  // -------------------------------------------------------------------------
  // 4. Block withdrawal if application.matched = true
  //    Requirement 7.3 — cannot withdraw a matched application
  // -------------------------------------------------------------------------
  if (application.matched === true) {
    return jsonResponse({ error: "Cannot withdraw a matched application." }, 409);
  }

  // -------------------------------------------------------------------------
  // 5. Block withdrawal if application.status != 'pending'
  //    Only active (pending) applications can be withdrawn
  // -------------------------------------------------------------------------
  if (application.status !== "pending") {
    return jsonResponse({ error: "Application is not active." }, 409);
  }

  const roleId: string = application.role_id;

  // -------------------------------------------------------------------------
  // 6. Set application.status = 'withdrawn'
  //    Requirement 7.2 — free the candidate's application slot
  // -------------------------------------------------------------------------
  const { error: updateError } = await serviceClient
    .from("applications")
    .update({ status: "withdrawn", updated_at: new Date().toISOString() })
    .eq("id", application_id);

  if (updateError) {
    console.error("applications update error:", updateError.message);
    captureException(updateError, { functionName: 'application-withdraw' });
    return jsonResponse({ error: "Failed to withdraw application." }, 500);
  }

  // -------------------------------------------------------------------------
  // 7. DELETE candidate from review_queue for that role
  //    Requirement 7.2 — remove candidate from hirer's Review_Queue
  // -------------------------------------------------------------------------
  const { error: queueDeleteError } = await serviceClient
    .from("review_queue")
    .delete()
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId);

  if (queueDeleteError) {
    // Non-fatal: log but do not roll back the withdrawal.
    // The application slot is already freed; the queue entry will be stale
    // but the matching engine will reconcile on next run.
    console.error("review_queue delete error:", queueDeleteError.message);
  }

  // -------------------------------------------------------------------------
  // 8. Log withdrawal to audit_logs
  //    action_type = 'application_withdrawn'
  //    actor_id = candidateId, target_entity_id = application_id
  //    Requirement 7.4, 21.1, 21.3
  // -------------------------------------------------------------------------
  await appendAuditLog(
    serviceClient,
    candidateId,
    "application_withdrawn",
    application_id,
    {
      candidate_id: candidateId,
      role_id: roleId,
      application_id,
    }
  );

  // -------------------------------------------------------------------------
  // 9. Return 200 on success
  // -------------------------------------------------------------------------
  return jsonResponse({ message: "Application withdrawn." }, 200);
});
