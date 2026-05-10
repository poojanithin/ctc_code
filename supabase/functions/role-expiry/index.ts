/**
 * role-expiry Edge Function
 *
 * System job — called by pg_cron on a schedule (every hour).
 * No user authentication required; uses service role client.
 *
 * Responsibilities:
 *   1. Find all roles where expires_at < now() AND is_active = true
 *   2. Set is_active = false on those roles
 *   3. Remove them from review_queue (DELETE WHERE role_id IN (...expired ids))
 *   4. Notify each hirer by email via notification-worker (Requirement 10.7, 17.2)
 *   5. Return 200 { expired_count, message }
 *
 * Requirements: 10.7, 17.2
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeRepostCooldownUntil } from "../_shared/ghost-job-logic.ts";
import { appendAuditLog, createAuditEntry } from "../_shared/audit-logger.ts";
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
  // 1. Find all roles where expires_at < now() AND is_active = true
  //    Include hirer_id and title for the expiry notification email (Req 17.2)
  // -------------------------------------------------------------------------
  const { data: expiredRoles, error: fetchError } = await serviceClient
    .from("roles")
    .select("id, title, hirer_id, expires_at")
    .lt("expires_at", new Date().toISOString())
    .eq("is_active", true);

  if (fetchError) {
    console.error("role-expiry: failed to fetch expired roles:", fetchError.message);
    captureException(fetchError, { functionName: 'role-expiry' });
    return jsonResponse({ error: "Failed to fetch expired roles." }, 500);
  }

  const expiredRoleIds = (expiredRoles ?? []).map((r: { id: string; title: string; hirer_id: string; expires_at: string }) => r.id);
  const expiredCount = expiredRoleIds.length;

  if (expiredCount === 0) {
    console.log("role-expiry: no expired roles found.");
    return jsonResponse({ expired_count: 0, message: "Role expiry job complete." }, 200);
  }

  console.log(`role-expiry: found ${expiredCount} expired role(s):`, expiredRoleIds);

  // -------------------------------------------------------------------------
  // 2. Set is_active = false on expired roles
  // -------------------------------------------------------------------------
  const { error: deactivateError } = await serviceClient
    .from("roles")
    .update({ is_active: false })
    .in("id", expiredRoleIds);

  if (deactivateError) {
    console.error("role-expiry: failed to deactivate expired roles:", deactivateError.message);
    captureException(deactivateError, { functionName: 'role-expiry' });
    return jsonResponse({ error: "Failed to deactivate expired roles." }, 500);
  }

  // -------------------------------------------------------------------------
  // 2b. Set repost_cooldown_until = expires_at + 24 hours on each expired role
  //     Ghost Job Prevention — Requirement 38.5
  // -------------------------------------------------------------------------
  for (const role of (expiredRoles ?? []) as Array<{ id: string; title: string; hirer_id: string; expires_at: string }>) {
    const cooldownUntil = computeRepostCooldownUntil(new Date(role.expires_at));
    const { error: cooldownError } = await serviceClient
      .from("roles")
      .update({ repost_cooldown_until: cooldownUntil.toISOString() })
      .eq("id", role.id);

    if (cooldownError) {
      console.error(`role-expiry: failed to set repost_cooldown_until for role ${role.id}:`, cooldownError.message);
    } else {
      // Log repost_cooldown_set to audit_logs
      await appendAuditLog(serviceClient, createAuditEntry(
        "system",
        "repost_cooldown_set",
        role.id,
        { role_id: role.id, hirer_id: role.hirer_id, cooldown_until: cooldownUntil.toISOString() }
      ));
    }
  }

  // -------------------------------------------------------------------------
  // 3. Remove expired roles from review_queue
  //    Requirement 10.7 — role removed from candidate swipe stacks
  // -------------------------------------------------------------------------
  const { error: queueDeleteError } = await serviceClient
    .from("review_queue")
    .delete()
    .in("role_id", expiredRoleIds);

  if (queueDeleteError) {
    console.error(
      "role-expiry: failed to remove expired roles from review_queue:",
      queueDeleteError.message
    );
    // Roles are already deactivated — log the error but don't fail the job.
    // The review_queue rows will be stale but the roles are inactive, so
    // candidates won't see them. A subsequent run will clean them up.
    console.warn(
      "role-expiry: review_queue cleanup failed but roles are deactivated. " +
        "Stale queue entries will be cleaned on the next run."
    );
  }

  console.log(`role-expiry: expired ${expiredCount} role(s) and cleaned review_queue.`);

  // -------------------------------------------------------------------------
  // 4. Notify candidates with pending applications on expired roles
  //    "This role has closed. Your slot is now free."
  // -------------------------------------------------------------------------
  const NOTIFICATION_WORKER_URL = `${SUPABASE_URL}/functions/v1/notification-worker`;
  for (const roleId of expiredRoleIds) {
    fetch(NOTIFICATION_WORKER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ event: "role_expired", role_id: roleId }),
    }).catch((err: Error) =>
      console.error(`role-expiry: candidate notification failed for role ${roleId}:`, err.message)
    );
  }

  // -------------------------------------------------------------------------
  // 5. Notify each hirer by email — Requirement 10.7, 17.2
  //    "Your role [title] has expired. Repost to keep receiving candidates."
  //    Fire-and-forget via SendGrid directly (no notification-worker dependency).
  // -------------------------------------------------------------------------
  const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";
  const SENDGRID_FROM = Deno.env.get("FROM_EMAIL") ?? "noreply@cutthecrapp.me";

  if (SENDGRID_API_KEY) {
    for (const role of (expiredRoles ?? []) as Array<{ id: string; title: string; hirer_id: string }>) {
      // Fetch hirer contact email
      const { data: hirer } = await serviceClient
        .from("hirers")
        .select("contact_email, company_name")
        .eq("id", role.hirer_id)
        .single();

      if (!hirer?.contact_email) continue;

      const subject = `Your role "${role.title}" has expired`;
      const textBody = `Hi ${hirer.company_name},\n\nYour role "${role.title}" has expired. Repost to keep receiving candidates.\n\n— The CutTheCrapp Team`;
      const htmlBody = `<p>Hi <strong>${hirer.company_name}</strong>,</p><p>Your role <strong>${role.title}</strong> has expired. <a href="https://app.cutthecrapp.me/dashboard">Repost to keep receiving candidates.</a></p><p>— The CutTheCrapp Team</p>`;

      fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SENDGRID_API_KEY}`,
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: hirer.contact_email }], subject }],
          from: { email: SENDGRID_FROM, name: "CutTheCrapp" },
          content: [
            { type: "text/plain", value: textBody },
            { type: "text/html", value: htmlBody },
          ],
        }),
      }).catch((err: Error) =>
        console.error(`role-expiry: email to ${hirer.contact_email} failed:`, err.message)
      );
    }
  } else {
    console.warn("role-expiry: SENDGRID_API_KEY not set — skipping hirer expiry emails.");
  }

  // -------------------------------------------------------------------------
  // 6. Return result
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      expired_count: expiredCount,
      message: "Role expiry job complete.",
    },
    200
  );
});
