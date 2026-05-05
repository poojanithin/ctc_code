/**
 * repost-cooldown-checker Edge Function
 *
 * System job called by pg_cron every hour.
 * Backfill safety net: sets repost_cooldown_until on expired roles that don't have it.
 *
 * Requirements: 38.5
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeRepostCooldownUntil } from "../_shared/ghost-job-logic.ts";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
}

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...securityHeaders() },
  });
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (_req: Request): Promise<Response> => {
  const serviceClient = getServiceClient();

  // Find expired roles where repost_cooldown_until is NULL
  const { data: roles, error: fetchError } = await serviceClient
    .from("roles")
    .select("id, expires_at")
    .eq("is_active", false)
    .is("repost_cooldown_until", null)
    .not("expires_at", "is", null);

  if (fetchError) {
    console.error("repost-cooldown-checker: failed to fetch roles:", fetchError.message);
    captureException(fetchError, { functionName: 'repost-cooldown-checker' });
    return jsonResponse({ error: "Failed to fetch roles." }, 500);
  }

  let updatedCount = 0;

  for (const role of (roles ?? []) as Array<{ id: string; expires_at: string }>) {
    if (!role.expires_at) continue;

    const cooldownUntil = computeRepostCooldownUntil(new Date(role.expires_at));

    const { error: updateError } = await serviceClient
      .from("roles")
      .update({ repost_cooldown_until: cooldownUntil.toISOString() })
      .eq("id", role.id);

    if (updateError) {
      console.error(`repost-cooldown-checker: failed to update role ${role.id}:`, updateError.message);
    } else {
      updatedCount++;
    }
  }

  console.log(`repost-cooldown-checker: updated ${updatedCount} role(s)`);

  return jsonResponse({
    updated_count: updatedCount,
    message: `Backfilled repost_cooldown_until on ${updatedCount} expired role(s).`,
  }, 200);
});
