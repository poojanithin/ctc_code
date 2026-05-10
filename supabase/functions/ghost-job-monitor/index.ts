/**
 * ghost-job-monitor Edge Function
 *
 * System job called by pg_cron every 6 hours.
 * No user authentication required; uses service role client.
 *
 * Responsibilities:
 *   1. Check active roles for ghost job nudge conditions
 *   2. Flag recently expired roles as ghost_job_suspected
 *   3. Detect repeated reposts with zero matches
 *   4. Monitor hirer inactivity (14/21/30 day thresholds)
 *   5. In pilot mode: log but don't auto-archive
 *
 * Requirements: 38.6, 38.7, 38.8, 38.12, 38.13
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  shouldTriggerNudge,
  shouldFlagGhostJob,
  shouldExcludeFromGhostDetection,
  getInactivityAction,
} from "../_shared/ghost-job-logic.ts";
import { appendAuditLog, createAuditEntry } from "../_shared/audit-logger.ts";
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

const NOTIFICATION_WORKER_URL = `${SUPABASE_URL}/functions/v1/notification-worker`;

async function sendNotification(event: string, payload: Record<string, unknown>): Promise<void> {
  try {
    await fetch(NOTIFICATION_WORKER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ event, ...payload }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`ghost-job-monitor: notification ${event} failed:`, msg);
    captureException(err, { functionName: 'ghost-job-monitor' });
  }
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (_req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (_req.method === "OPTIONS") {
    return new Response("ok", { headers: { "Access-Control-Allow-Origin": "*" } });
  }

  // Validate service-role authorization
  const authHeader = _req.headers.get("Authorization");
  const expectedKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  
  let authorized = false;
  if (authHeader && expectedKey && authHeader.includes(expectedKey)) {
    authorized = true;
  }
  if (!authorized && authHeader) {
    try {
      const token = authHeader.replace("Bearer ", "");
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.role === "service_role" && payload.ref === "qddgfxilizyqlybxrlsy") {
        authorized = true;
      }
    } catch { /* invalid JWT */ }
  }
  if (!authorized) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();
  const now = new Date();
  const summary = { processed_roles: 0, flagged: 0, archived: 0, notifications_sent: 0 };

  // -------------------------------------------------------------------------
  // Read pilot mode from platform_config
  // -------------------------------------------------------------------------
  let pilotMode = true;
  const { data: configRow } = await serviceClient
    .from("platform_config")
    .select("value")
    .eq("key", "ghost_job_pilot_mode")
    .single();

  if (configRow) {
    pilotMode = configRow.value === true || configRow.value === "true";
  }

  console.log(`ghost-job-monitor: pilot_mode=${pilotMode}`);

  // -------------------------------------------------------------------------
  // 1. Active role ghost job detection (nudge conditions)
  // -------------------------------------------------------------------------
  const { data: activeRoles } = await serviceClient
    .from("roles")
    .select("id, hirer_id, posted_at")
    .eq("is_active", true);

  for (const role of (activeRoles ?? []) as Array<{ id: string; hirer_id: string; posted_at: string }>) {
    summary.processed_roles++;

    // Get review_queue entries for this role
    const { data: queueEntries } = await serviceClient
      .from("review_queue")
      .select("candidate_id, hirer_reviewed")
      .eq("role_id", role.id);

    // Get assessment status for candidates in queue
    const candidateIds = ((queueEntries ?? []) as Array<{ candidate_id: string; hirer_reviewed: boolean }>)
      .map((q) => q.candidate_id);

    if (candidateIds.length === 0) continue;

    const { data: assessments } = await serviceClient
      .from("assessments")
      .select("candidate_id, is_complete, is_valid")
      .eq("role_id", role.id)
      .in("candidate_id", candidateIds);

    const assessmentEntries = (assessments ?? []) as Array<{ candidate_id: string; is_complete: boolean; is_valid: boolean }>;

    // Check if all assessments are incomplete/invalid
    if (shouldExcludeFromGhostDetection(assessmentEntries)) continue;

    const completedValidCount = assessmentEntries.filter((a) => a.is_complete && a.is_valid).length;
    const reviewedCount = ((queueEntries ?? []) as Array<{ hirer_reviewed: boolean }>)
      .filter((q) => q.hirer_reviewed).length;

    if (shouldTriggerNudge(
      { posted_at: new Date(role.posted_at), reviewed_count: reviewedCount, queue_size_with_completed_assessments: completedValidCount },
      now
    )) {
      await sendNotification("ghost_job_nudge", { hirer_id: role.hirer_id, role_id: role.id });
      summary.notifications_sent++;

      await appendAuditLog(serviceClient, createAuditEntry(
        "system", "ghost_job_nudge_sent", role.id,
        { hirer_id: role.hirer_id, reviewed_count: reviewedCount, completed_candidates: completedValidCount }
      ));
    }
  }

  // -------------------------------------------------------------------------
  // 2. Expiry ghost job flagging (recently expired roles in last 6 hours)
  // -------------------------------------------------------------------------
  const sixHoursAgo = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  const { data: recentlyExpired } = await serviceClient
    .from("roles")
    .select("id, hirer_id, expires_at, ghost_job_suspected")
    .eq("is_active", false)
    .eq("ghost_job_suspected", false)
    .gte("expires_at", sixHoursAgo.toISOString())
    .lte("expires_at", now.toISOString());

  for (const role of (recentlyExpired ?? []) as Array<{ id: string; hirer_id: string; expires_at: string; ghost_job_suspected: boolean }>) {
    // Count decisions on this role
    const { count: decisionCount } = await serviceClient
      .from("applications")
      .select("id", { count: "exact", head: true })
      .eq("role_id", role.id)
      .not("hirer_yes", "is", null);

    // Get assessment entries
    const { data: assessments } = await serviceClient
      .from("assessments")
      .select("is_complete, is_valid")
      .eq("role_id", role.id);

    const assessmentEntries = (assessments ?? []) as Array<{ is_complete: boolean; is_valid: boolean }>;
    if (shouldExcludeFromGhostDetection(assessmentEntries)) continue;

    const completedValidCount = assessmentEntries.filter((a) => a.is_complete && a.is_valid).length;

    if (shouldFlagGhostJob({ decision_count: decisionCount ?? 0, queue_size_with_completed_assessments: completedValidCount })) {
      await serviceClient
        .from("roles")
        .update({ ghost_job_suspected: true, ghost_job_flagged_at: now.toISOString() })
        .eq("id", role.id);

      // Increment hirer ghost_job_flag_count
      const { data: hirerData } = await serviceClient
        .from("hirers")
        .select("ghost_job_flag_count")
        .eq("id", role.hirer_id)
        .single();
      const currentFlags = ((hirerData?.ghost_job_flag_count as number) ?? 0);
      await serviceClient
        .from("hirers")
        .update({ ghost_job_flag_count: currentFlags + 1 })
        .eq("id", role.hirer_id);

      await appendAuditLog(serviceClient, createAuditEntry(
        "system", "ghost_job_flagged", role.id,
        { hirer_id: role.hirer_id, decision_count: decisionCount ?? 0, completed_candidates: completedValidCount }
      ));

      summary.flagged++;
    }
  }

  // -------------------------------------------------------------------------
  // 3. Repeated repost detection (repost_count >= 2, zero matches)
  // -------------------------------------------------------------------------
  const { data: repostChains } = await serviceClient
    .from("roles")
    .select("id, hirer_id, repost_count")
    .eq("is_active", true)
    .gte("repost_count", 2);

  for (const role of (repostChains ?? []) as Array<{ id: string; hirer_id: string; repost_count: number }>) {
    const { count: matchCount } = await serviceClient
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("role_id", role.id);

    if ((matchCount ?? 0) === 0) {
      await sendNotification("no_match_advice", { hirer_id: role.hirer_id, role_id: role.id });
      summary.notifications_sent++;

      // Check if hirer inactive 5+ days
      const { data: hirerData } = await serviceClient
        .from("hirers")
        .select("last_login_at")
        .eq("id", role.hirer_id)
        .single();

      const lastLogin = hirerData?.last_login_at ? new Date(hirerData.last_login_at as string) : null;
      const daysSinceLogin = lastLogin
        ? (now.getTime() - lastLogin.getTime()) / (24 * 60 * 60 * 1000)
        : 999;

      if (daysSinceLogin >= 5) {
        if (pilotMode) {
          await appendAuditLog(serviceClient, createAuditEntry(
            "system", "ghost_job_auto_archived", role.id,
            { hirer_id: role.hirer_id, reason: "repeated_repost_inactive", pilot_mode: true }
          ));
        } else {
          await serviceClient
            .from("roles")
            .update({ is_active: false, auto_archived: true, auto_archived_reason: "repeated_repost_inactive" })
            .eq("id", role.id);
          summary.archived++;

          await appendAuditLog(serviceClient, createAuditEntry(
            "system", "ghost_job_auto_archived", role.id,
            { hirer_id: role.hirer_id, reason: "repeated_repost_inactive", pilot_mode: false }
          ));
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. Hirer inactivity monitoring
  // -------------------------------------------------------------------------
  const { data: hirersWithActiveRoles } = await serviceClient
    .from("roles")
    .select("hirer_id")
    .eq("is_active", true);

  const uniqueHirerIds = [...new Set(
    ((hirersWithActiveRoles ?? []) as Array<{ hirer_id: string }>).map((r) => r.hirer_id)
  )];

  for (const hId of uniqueHirerIds) {
    const { data: hirerData } = await serviceClient
      .from("hirers")
      .select("last_login_at")
      .eq("id", hId)
      .single();

    const lastLogin = hirerData?.last_login_at ? new Date(hirerData.last_login_at as string) : null;
    const action = getInactivityAction(lastLogin, now);

    if (action === "none") continue;

    if (action === "warning_14") {
      await sendNotification("inactivity_warning_1", { hirer_id: hId });
      summary.notifications_sent++;
      await appendAuditLog(serviceClient, createAuditEntry(
        "system", "ghost_job_inactivity_warning", hId,
        { hirer_id: hId, level: "warning_14", last_login_at: lastLogin?.toISOString() ?? null }
      ));
    } else if (action === "warning_21") {
      await sendNotification("inactivity_warning_2", { hirer_id: hId });
      summary.notifications_sent++;
      await appendAuditLog(serviceClient, createAuditEntry(
        "system", "ghost_job_inactivity_warning", hId,
        { hirer_id: hId, level: "warning_21", last_login_at: lastLogin?.toISOString() ?? null }
      ));
    } else if (action === "auto_archive_30") {
      await sendNotification("auto_archive_notification", { hirer_id: hId });
      summary.notifications_sent++;

      if (pilotMode) {
        await appendAuditLog(serviceClient, createAuditEntry(
          "system", "ghost_job_auto_archived", hId,
          { hirer_id: hId, reason: "hirer_inactivity_30_days", pilot_mode: true }
        ));
      } else {
        // Auto-archive all active roles for this hirer
        await serviceClient
          .from("roles")
          .update({ is_active: false, auto_archived: true, auto_archived_reason: "hirer_inactivity_30_days" })
          .eq("hirer_id", hId)
          .eq("is_active", true);

        const { count: archivedCount } = await serviceClient
          .from("roles")
          .select("id", { count: "exact", head: true })
          .eq("hirer_id", hId)
          .eq("auto_archived", true)
          .eq("auto_archived_reason", "hirer_inactivity_30_days");

        summary.archived += archivedCount ?? 0;

        await appendAuditLog(serviceClient, createAuditEntry(
          "system", "ghost_job_auto_archived", hId,
          { hirer_id: hId, reason: "hirer_inactivity_30_days", pilot_mode: false }
        ));
      }
    }
  }

  console.log("ghost-job-monitor: complete", summary);
  return jsonResponse(summary, 200);
});
