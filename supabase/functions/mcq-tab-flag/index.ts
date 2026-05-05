/**
 * mcq-tab-flag Edge Function
 *
 * Handles tab-switch events during MCQ assessments.
 *
 *   POST /mcq-tab-flag
 *   Body: { assessment_id: string }
 *
 * Flow:
 *   1. Authenticate candidate (JWT)
 *   2. Verify assessment_id belongs to this candidate and is not already completed
 *   3. Increment tab_flag_count by 1 on the assessments row
 *   4. If tab_flag_count reaches 3 AFTER incrementing:
 *      - Set mcq_invalidated = true
 *      - Set is_complete = false, is_valid = false
 *      - Return 200 { invalidated: true, tab_flag_count: 3, message: "..." }
 *   5. If tab_flag_count < 3:
 *      - Return 200 { invalidated: false, tab_flag_count: <new count>, message: "Tab switch recorded." }
 *
 * All DB operations use the service role client (bypasses RLS).
 *
 * Requirements: 3.5, 3.6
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
// Constants
// ---------------------------------------------------------------------------

/**
 * Number of tab switches that triggers assessment invalidation.
 * Requirement 3.6
 */
const TAB_FLAG_INVALIDATION_THRESHOLD = 3;

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Candidate-scoped client — uses the anon key + the caller's JWT.
 * Used only for auth.getUser() to verify the JWT.
 */
function getCandidateClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used for all DB reads/writes on assessments.
 * Assessment rows are system-managed; candidates cannot mutate them directly.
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
// Authentication helper — verifies JWT and resolves candidate_id
// ---------------------------------------------------------------------------

async function authenticateCandidate(
  authHeader: string | null
): Promise<{ candidateId: string } | Response> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const candidateClient = getCandidateClient(authHeader);
  const {
    data: { user },
    error: authError,
  } = await candidateClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  // Resolve candidates.id from auth_user_id
  const serviceClient = getServiceClient();
  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (candidateError || !candidateData) {
    return jsonResponse(
      { error: "Forbidden. Only candidates can access assessments." },
      403
    );
  }

  return { candidateId: candidateData.id as string };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

interface TabFlagBody {
  assessment_id: string;
}

function validateTabFlagBody(
  raw: unknown
): { valid: true; body: TabFlagBody } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  if (
    typeof body.assessment_id !== "string" ||
    body.assessment_id.trim().length === 0
  ) {
    return { valid: false, error: "assessment_id must be a non-empty string." };
  }

  return { valid: true, body: { assessment_id: body.assessment_id } };
}

// ---------------------------------------------------------------------------
// POST handler — record a tab-switch event
// ---------------------------------------------------------------------------

/**
 * Increment tab_flag_count for the given assessment.
 * Invalidate the assessment if the count reaches TAB_FLAG_INVALIDATION_THRESHOLD.
 *
 * Requirements: 3.5, 3.6
 */
async function handleTabFlag(
  req: Request,
  candidateId: string
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateTabFlagBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const { assessment_id } = validation.body;
  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 1. Fetch the assessment and verify ownership + completion status.
  //    We must ensure:
  //      - The assessment exists
  //      - It belongs to this candidate
  //      - It has not already been completed (mcq_completed_at IS NULL)
  //    Requirement 3.5
  // -------------------------------------------------------------------------
  const { data: assessmentData, error: assessmentError } = await serviceClient
    .from("assessments")
    .select("id, candidate_id, tab_flag_count, mcq_completed_at, mcq_invalidated")
    .eq("id", assessment_id)
    .single();

  if (assessmentError || !assessmentData) {
    return jsonResponse({ error: "Assessment not found." }, 404);
  }

  if (assessmentData.candidate_id !== candidateId) {
    return jsonResponse(
      { error: "Forbidden. This assessment does not belong to you." },
      403
    );
  }

  if (assessmentData.mcq_completed_at !== null) {
    return jsonResponse(
      { error: "Assessment already completed. Tab flag cannot be recorded." },
      409
    );
  }

  // -------------------------------------------------------------------------
  // 2. Increment tab_flag_count.
  //    We read the current count and increment by 1.
  //    Requirement 3.5
  // -------------------------------------------------------------------------
  const currentCount: number = assessmentData.tab_flag_count ?? 0;
  const newCount = currentCount + 1;
  const now = new Date().toISOString();

  // -------------------------------------------------------------------------
  // 3. Determine whether the new count triggers invalidation.
  //    Invalidation occurs when newCount reaches TAB_FLAG_INVALIDATION_THRESHOLD.
  //    Requirement 3.6
  // -------------------------------------------------------------------------
  const shouldInvalidate = newCount >= TAB_FLAG_INVALIDATION_THRESHOLD;

  const updatePayload: Record<string, unknown> = {
    tab_flag_count: newCount,
    updated_at: now,
  };

  if (shouldInvalidate) {
    updatePayload.mcq_invalidated = true;
    updatePayload.is_complete = false;
    updatePayload.is_valid = false;
  }

  const { error: updateError } = await serviceClient
    .from("assessments")
    .update(updatePayload)
    .eq("id", assessment_id);

  if (updateError) {
    console.error("assessments update error:", updateError.message);
    captureException(updateError, { functionName: 'mcq-tab-flag' });
    return jsonResponse({ error: "Failed to record tab flag." }, 500);
  }

  // -------------------------------------------------------------------------
  // 4. Return appropriate response based on whether assessment was invalidated.
  //    Requirement 3.6
  // -------------------------------------------------------------------------
  if (shouldInvalidate) {
    return jsonResponse(
      {
        invalidated: true,
        tab_flag_count: newCount,
        message:
          "Assessment invalidated due to tab switching. You must retake the test.",
      },
      200
    );
  }

  return jsonResponse(
    {
      invalidated: false,
      tab_flag_count: newCount,
      message: "Tab switch recorded.",
    },
    200
  );
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  // Only POST is supported
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // All operations require candidate authentication
  const authHeader = req.headers.get("Authorization");
  const authResult = await authenticateCandidate(authHeader);
  if (authResult instanceof Response) {
    return authResult;
  }

  const { candidateId } = authResult;
  return handleTabFlag(req, candidateId);
});
