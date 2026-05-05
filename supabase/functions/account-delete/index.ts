/**
 * account-delete Edge Function
 *
 * DELETE /account-delete — authenticated (requires Authorization: Bearer <candidate-jwt>)
 *
 * Hard-deletes a candidate's account and all associated data per GDPR requirements.
 * This is intentionally separate from `application-withdraw` — different risk profile,
 * different confirmation flow.
 *
 * Flow:
 *   1. Authenticate — verify JWT belongs to a candidate
 *   2. Fetch the candidate's ID from the candidates table
 *   3. Anonymise match records: set anonymised_at = now(), deleted_at = now() + 30 days
 *      on all matches WHERE candidate_id = X (matches are NOT deleted immediately)
 *   4. Hard-delete in FK-safe order:
 *      - DELETE from push_tokens WHERE candidate_id = X
 *      - DELETE from review_queue WHERE candidate_id = X
 *      - DELETE from assessments WHERE candidate_id = X
 *      - DELETE from voice_score_jobs WHERE candidate_id = X
 *      - DELETE from applications WHERE candidate_id = X
 *      - DELETE from candidate_identity WHERE candidate_id = X
 *      - DELETE from candidates WHERE id = X
 *   5. Delete the Supabase Auth user (using admin API)
 *   6. Return 200 { message: "Account deleted." }
 *
 * Requirements: 19.1, 19.2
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
 * Used for all deletion and anonymisation operations, which require
 * cross-table access that RLS would otherwise block.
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
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  // Accept both DELETE and POST — DELETE is semantically correct; POST is
  // provided for clients that cannot send DELETE with a body.
  if (req.method !== "DELETE" && req.method !== "POST") {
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

  const authUserId: string = user.id;

  // -------------------------------------------------------------------------
  // 2. Fetch the candidate's ID from the candidates table
  //    Verify the user is a candidate (has a row in the candidates table)
  // -------------------------------------------------------------------------
  const serviceClient = getServiceClient();

  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("id")
    .eq("auth_user_id", authUserId)
    .single();

  if (candidateError || !candidateData) {
    return jsonResponse(
      { error: "Forbidden. Only candidates can delete their account via this endpoint." },
      403
    );
  }

  const candidateId: string = candidateData.id;

  // -------------------------------------------------------------------------
  // 3. Anonymise match records
  //    Requirement 19.2 — retain match records in anonymised form for 30 days,
  //    then permanently delete them.
  //    Set anonymised_at = now(), deleted_at = now() + 30 days.
  //    Matches are NOT deleted immediately — a separate cleanup job handles
  //    the final deletion once deleted_at is reached.
  // -------------------------------------------------------------------------
  const now = new Date();
  const deletedAt = new Date(now);
  deletedAt.setDate(deletedAt.getDate() + 30);

  const { error: anonymiseError } = await serviceClient
    .from("matches")
    .update({
      anonymised_at: now.toISOString(),
      deleted_at: deletedAt.toISOString(),
    })
    .eq("candidate_id", candidateId)
    .is("anonymised_at", null); // Only anonymise records not already anonymised

  if (anonymiseError) {
    console.error("matches anonymisation error:", anonymiseError.message);
    captureException(anonymiseError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to anonymise match records." }, 500);
  }

  // -------------------------------------------------------------------------
  // 4. Hard-delete in FK-safe order
  //    Requirement 19.1 — hard-delete all candidate data including profile,
  //    assessments, applications, and identity records.
  //
  //    Order matters — delete child rows before parent rows to avoid FK
  //    constraint violations. candidate_identity and candidates are last
  //    because other tables reference candidates(id).
  // -------------------------------------------------------------------------

  // 4a. Delete push tokens
  const { error: pushTokensError } = await serviceClient
    .from("push_tokens")
    .delete()
    .eq("candidate_id", candidateId);

  if (pushTokensError) {
    console.error("push_tokens delete error:", pushTokensError.message);
    captureException(pushTokensError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete push tokens." }, 500);
  }

  // 4a-relay. Deactivate all relay addresses for this candidate — Requirement 29.4
  const { error: relayDeactivateError } = await serviceClient
    .from("match_relays")
    .update({ is_active: false })
    .eq("candidate_id", candidateId)
    .eq("is_active", true);

  if (relayDeactivateError) {
    console.error("match_relays deactivate error:", relayDeactivateError.message);
    // Non-fatal — continue with deletion
  }

  // 4b. Delete review queue entries
  const { error: reviewQueueError } = await serviceClient
    .from("review_queue")
    .delete()
    .eq("candidate_id", candidateId);

  if (reviewQueueError) {
    console.error("review_queue delete error:", reviewQueueError.message);
    captureException(reviewQueueError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete review queue entries." }, 500);
  }

  // 4c. Delete assessments
  const { error: assessmentsError } = await serviceClient
    .from("assessments")
    .delete()
    .eq("candidate_id", candidateId);

  if (assessmentsError) {
    console.error("assessments delete error:", assessmentsError.message);
    captureException(assessmentsError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete assessments." }, 500);
  }

  // 4d. Delete voice score jobs
  const { error: voiceJobsError } = await serviceClient
    .from("voice_score_jobs")
    .delete()
    .eq("candidate_id", candidateId);

  if (voiceJobsError) {
    console.error("voice_score_jobs delete error:", voiceJobsError.message);
    captureException(voiceJobsError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete voice score jobs." }, 500);
  }

  // 4e. Delete applications
  //     Note: matches reference applications(id) via application_id FK (NOT NULL,
  //     no ON DELETE clause — defaults to RESTRICT). This means we cannot delete
  //     an application row while a match row still references it.
  //
  //     The match rows have been anonymised (step 3) but are intentionally retained
  //     for 30 days per Requirement 19.2. Therefore we only delete applications
  //     that do NOT have a corresponding match record. The matched applications
  //     will be cleaned up by the scheduled deletion job when the match rows are
  //     eventually hard-deleted after 30 days.
  //
  //     First, collect the application IDs that are referenced by match records
  //     so we can exclude them from the delete.
  const { data: matchedApps, error: matchedAppsError } = await serviceClient
    .from("matches")
    .select("application_id")
    .eq("candidate_id", candidateId);

  if (matchedAppsError) {
    console.error("matches fetch error:", matchedAppsError.message);
    captureException(matchedAppsError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to fetch match records." }, 500);
  }

  const matchedApplicationIds: string[] = (matchedApps ?? [])
    .map((m: { application_id: string }) => m.application_id)
    .filter(Boolean);

  // Build the delete query — exclude applications that are still referenced by matches
  let applicationsQuery = serviceClient
    .from("applications")
    .delete()
    .eq("candidate_id", candidateId);

  if (matchedApplicationIds.length > 0) {
    applicationsQuery = applicationsQuery.not(
      "id",
      "in",
      `(${matchedApplicationIds.join(",")})`
    );
  }

  const { error: applicationsError } = await applicationsQuery;

  if (applicationsError) {
    console.error("applications delete error:", applicationsError.message);
    captureException(applicationsError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete applications." }, 500);
  }

  // 4f. Delete candidate identity record
  const { error: identityError } = await serviceClient
    .from("candidate_identity")
    .delete()
    .eq("candidate_id", candidateId);

  if (identityError) {
    console.error("candidate_identity delete error:", identityError.message);
    captureException(identityError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete candidate identity." }, 500);
  }

  // 4g. Delete the candidate profile row
  const { error: candidateDeleteError } = await serviceClient
    .from("candidates")
    .delete()
    .eq("id", candidateId);

  if (candidateDeleteError) {
    console.error("candidates delete error:", candidateDeleteError.message);
    captureException(candidateDeleteError, { functionName: 'account-delete' });
    return jsonResponse({ error: "Failed to delete candidate profile." }, 500);
  }

  // -------------------------------------------------------------------------
  // 5. Delete the Supabase Auth user (using admin API)
  //    This must happen after all DB rows are deleted, since the auth user
  //    is the root identity. Deleting it first would invalidate the JWT
  //    mid-request and could leave orphaned DB rows.
  // -------------------------------------------------------------------------
  const { error: authDeleteError } =
    await serviceClient.auth.admin.deleteUser(authUserId);

  if (authDeleteError) {
    // The DB data is already deleted at this point. Log the error but still
    // return success — the auth user can be cleaned up by an admin if needed.
    // Returning a 500 here would confuse the client since all data is gone.
    console.error("auth.admin.deleteUser error:", authDeleteError.message);
  }

  // -------------------------------------------------------------------------
  // 6. Return 200 on success
  // -------------------------------------------------------------------------
  return jsonResponse({ message: "Account deleted." }, 200);
});
