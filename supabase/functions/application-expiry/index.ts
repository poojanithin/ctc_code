/**
 * application-expiry Edge Function
 *
 * System job — called by pg_cron on a schedule (every hour).
 * No user authentication required; uses service role client.
 *
 * Responsibilities:
 *   1. Find all applications where expires_at < now() AND status = 'pending'
 *   2. Set status = 'expired' on those applications
 *   3. Return 200 { expired_count, message }
 *
 * When an application expires, the candidate's slot is freed (they can apply
 * to new roles), as the 5-active-application limit counts only 'pending' rows.
 *
 * Requirements: 6.8
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Service-role client — bypasses RLS (system job, no user context)
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (_req: Request): Promise<Response> => {
  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 1. Find all applications where expires_at < now() AND status = 'pending'
  // -------------------------------------------------------------------------
  const { data: expiredApplications, error: fetchError } = await serviceClient
    .from("applications")
    .select("id")
    .lt("expires_at", new Date().toISOString())
    .eq("status", "pending");

  if (fetchError) {
    console.error(
      "application-expiry: failed to fetch expired applications:",
      fetchError.message
    );
    captureException(fetchError, { functionName: 'application-expiry' });
    return jsonResponse({ error: "Failed to fetch expired applications." }, 500);
  }

  const expiredApplicationIds = (expiredApplications ?? []).map(
    (a: { id: string }) => a.id
  );
  const expiredCount = expiredApplicationIds.length;

  if (expiredCount === 0) {
    console.log("application-expiry: no expired applications found.");
    return jsonResponse(
      { expired_count: 0, message: "Application expiry job complete." },
      200
    );
  }

  console.log(
    `application-expiry: found ${expiredCount} expired application(s):`,
    expiredApplicationIds
  );

  // -------------------------------------------------------------------------
  // 2. Set status = 'expired' on all matching applications
  //    Requirement 6.8 — frees the candidate's application slot
  // -------------------------------------------------------------------------
  const { error: updateError } = await serviceClient
    .from("applications")
    .update({ status: "expired", updated_at: new Date().toISOString() })
    .in("id", expiredApplicationIds);

  if (updateError) {
    console.error(
      "application-expiry: failed to expire applications:",
      updateError.message
    );
    captureException(updateError, { functionName: 'application-expiry' });
    return jsonResponse({ error: "Failed to expire applications." }, 500);
  }

  console.log(
    `application-expiry: expired ${expiredCount} application(s) and freed candidate slots.`
  );

  // -------------------------------------------------------------------------
  // 3. Return result
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      expired_count: expiredCount,
      message: "Application expiry job complete.",
    },
    200
  );
});
