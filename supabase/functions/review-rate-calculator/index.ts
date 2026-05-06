/**
 * review-rate-calculator Edge Function
 *
 * System job called by pg_cron daily at 3 AM.
 * Calculates review_rate per active role and accountability_score per hirer.
 *
 * Requirements: 38.10
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeAccountabilityScore, computeEffectiveGhostFlagCount } from "../_shared/ghost-job-logic.ts";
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

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (_req: Request): Promise<Response> => {
  const serviceClient = getServiceClient();
  const summary = { roles_updated: 0, hirers_updated: 0, low_score_notifications: 0 };

  // -------------------------------------------------------------------------
  // 1. Calculate review_rate per active role
  // -------------------------------------------------------------------------
  const { data: activeRoles } = await serviceClient
    .from("roles")
    .select("id, hirer_id")
    .eq("is_active", true);

  for (const role of (activeRoles ?? []) as Array<{ id: string; hirer_id: string }>) {
    const { count: totalCount } = await serviceClient
      .from("review_queue")
      .select("id", { count: "exact", head: true })
      .eq("role_id", role.id);

    const { count: reviewedCount } = await serviceClient
      .from("review_queue")
      .select("id", { count: "exact", head: true })
      .eq("role_id", role.id)
      .eq("hirer_reviewed", true);

    const total = totalCount ?? 0;
    const reviewed = reviewedCount ?? 0;
    const reviewRate = total === 0 ? 1.0 : reviewed / total;

    const { error: updateErr } = await serviceClient
      .from("roles")
      .update({ review_rate: Math.round(reviewRate * 10000) / 10000 })
      .eq("id", role.id);

    if (!updateErr) summary.roles_updated++;
  }

  // -------------------------------------------------------------------------
  // 2. Calculate accountability_score per hirer
  // -------------------------------------------------------------------------
  const uniqueHirerIds = [...new Set(
    ((activeRoles ?? []) as Array<{ hirer_id: string }>).map((r) => r.hirer_id)
  )];

  for (const hirerId of uniqueHirerIds) {
    // Fetch flag events for decay calculation
    const { data: flagEvents } = await serviceClient
      .from("ghost_job_flag_events")
      .select("flagged_at")
      .eq("hirer_id", hirerId);

    const now = new Date();
    const effectiveFlagCount = computeEffectiveGhostFlagCount(
      ((flagEvents ?? []) as Array<{ flagged_at: string }>).map(e => ({ flagged_at: new Date(e.flagged_at) })),
      now
    );

    // Keep raw count for audit (read from hirers table)
    const { data: hirerData } = await serviceClient
      .from("hirers")
      .select("ghost_job_flag_count")
      .eq("id", hirerId)
      .single();

    const rawGhostJobFlagCount = ((hirerData?.ghost_job_flag_count as number) ?? 0);

    // Count reposts without review (roles where reposted_from is set and the original had 0 decisions)
    const { data: hirerRoles } = await serviceClient
      .from("roles")
      .select("id, reposted_from")
      .eq("hirer_id", hirerId)
      .not("reposted_from", "is", null);

    let repostWithoutReviewCount = 0;
    for (const role of (hirerRoles ?? []) as Array<{ id: string; reposted_from: string }>) {
      const { count: decisionCount } = await serviceClient
        .from("applications")
        .select("id", { count: "exact", head: true })
        .eq("role_id", role.reposted_from)
        .not("hirer_yes", "is", null);

      if ((decisionCount ?? 0) === 0) repostWithoutReviewCount++;
    }

    // Calculate average review rate across all active roles for this hirer
    const { data: hirerActiveRoles } = await serviceClient
      .from("roles")
      .select("review_rate")
      .eq("hirer_id", hirerId)
      .eq("is_active", true);

    const rates = ((hirerActiveRoles ?? []) as Array<{ review_rate: number | null }>)
      .map((r) => r.review_rate ?? 1.0);
    const avgReviewRate = rates.length > 0
      ? rates.reduce((sum, r) => sum + r, 0) / rates.length
      : 1.0;

    // Calculate average response days (days between queue entry and hirer decision)
    const { data: reviewedEntries } = await serviceClient
      .from("review_queue")
      .select("created_at, role_id")
      .eq("hirer_reviewed", true)
      .in("role_id", ((activeRoles ?? []) as Array<{ id: string; hirer_id: string }>)
        .filter((r) => r.hirer_id === hirerId)
        .map((r) => r.id));

    let avgResponseDays = 0;
    if ((reviewedEntries ?? []).length > 0) {
      // Use the role's last_hirer_review_at as a proxy for response time
      const { data: roleReviewDates } = await serviceClient
        .from("roles")
        .select("id, last_hirer_review_at, posted_at")
        .eq("hirer_id", hirerId)
        .eq("is_active", true)
        .not("last_hirer_review_at", "is", null);

      const responseDays = ((roleReviewDates ?? []) as Array<{ last_hirer_review_at: string; posted_at: string }>)
        .map((r) => {
          const posted = new Date(r.posted_at).getTime();
          const reviewed = new Date(r.last_hirer_review_at).getTime();
          return Math.max(0, (reviewed - posted) / (24 * 60 * 60 * 1000));
        });

      avgResponseDays = responseDays.length > 0
        ? responseDays.reduce((sum, d) => sum + d, 0) / responseDays.length
        : 0;
    }

    const score = computeAccountabilityScore({
      ghost_job_flag_count: effectiveFlagCount,
      repost_without_review_count: repostWithoutReviewCount,
      review_rate: avgReviewRate,
      avg_response_days: avgResponseDays,
    });

    // Apply consequence tiers
    const updatePayload: Record<string, unknown> = { accountability_score: score };

    if (score < 20) {
      updatePayload.roles_suspended = true;
    } else {
      updatePayload.roles_suspended = false;
    }

    if (score === 0) {
      updatePayload.account_review_required = true;
    }

    const { error: scoreErr } = await serviceClient
      .from("hirers")
      .update(updatePayload)
      .eq("id", hirerId);

    if (!scoreErr) {
      summary.hirers_updated++;

      await appendAuditLog(serviceClient, createAuditEntry(
        "system", "accountability_score_updated", hirerId,
        { hirer_id: hirerId, score, ghost_job_flag_count: rawGhostJobFlagCount, effective_flag_count: effectiveFlagCount, repost_without_review_count: repostWithoutReviewCount, review_rate: avgReviewRate, avg_response_days: avgResponseDays }
      ));
    }

    // Consequence tier notifications
    if (score < 40 && score >= 20) {
      // Warning notification (new tier)
      try {
        await fetch(NOTIFICATION_WORKER_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            event: "accountability_warning",
            hirer_id: hirerId,
            score,
          }),
        });
        summary.low_score_notifications++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`review-rate-calculator: warning notification failed for hirer ${hirerId}:`, msg);
        captureException(err, { functionName: 'review-rate-calculator' });
      }
    } else if (score < 60) {
      // Nudge notification (existing tier)
      try {
        await fetch(NOTIFICATION_WORKER_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            event: "repost_warning",
            hirer_id: hirerId,
          }),
        });
        summary.low_score_notifications++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`review-rate-calculator: notification failed for hirer ${hirerId}:`, msg);
        captureException(err, { functionName: 'review-rate-calculator' });
      }
    }
  }

  console.log("review-rate-calculator: complete", summary);
  return jsonResponse(summary, 200);
});
