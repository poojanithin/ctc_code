/**
 * candidate-deactivation Edge Function
 *
 * System job — called by pg_cron daily.
 * Sets is_active = false on candidates where last_active_at < now() - 30 days,
 * removes them from all review_queue rows, and sends a push notification.
 *
 * Requirements: 8.1, 15.1
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const NOTIFICATION_WORKER_URL = `${SUPABASE_URL}/functions/v1/notification-worker`;

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...securityHeaders() },
  });
}

Deno.serve(async (_req: Request): Promise<Response> => {
  const serviceClient = getServiceClient();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);

  // 1. Find candidates inactive for 30+ days
  const { data: inactive, error: fetchErr } = await serviceClient
    .from('candidates')
    .select('id')
    .eq('is_active', true)
    .lt('last_active_at', cutoff.toISOString());

  if (fetchErr) {
    console.error('candidate-deactivation: fetch failed:', fetchErr.message);
    captureException(fetchErr, { functionName: 'candidate-deactivation' });
    return jsonResponse({ error: 'Failed to fetch inactive candidates.' }, 500);
  }

  const ids = (inactive ?? []).map((c: { id: string }) => c.id);
  if (ids.length === 0) {
    return jsonResponse({ deactivated_count: 0, message: 'No inactive candidates.' }, 200);
  }

  // 2. Set is_active = false
  const { error: deactivateErr } = await serviceClient
    .from('candidates')
    .update({ is_active: false })
    .in('id', ids);

  if (deactivateErr) {
    console.error('candidate-deactivation: update failed:', deactivateErr.message);
    captureException(deactivateErr, { functionName: 'candidate-deactivation' });
    return jsonResponse({ error: 'Failed to deactivate candidates.' }, 500);
  }

  // 3. Remove from review_queue
  const { error: queueErr } = await serviceClient
    .from('review_queue')
    .delete()
    .in('candidate_id', ids);

  if (queueErr) {
    console.error('candidate-deactivation: review_queue cleanup failed:', queueErr.message);
    // Non-fatal — candidates are deactivated; queue will be stale but filtered
  }

  // 4. Send push notification to each deactivated candidate (fire-and-forget)
  for (const candidateId of ids) {
    fetch(NOTIFICATION_WORKER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ event: 'profile_deactivated', candidate_id: candidateId }),
    }).catch((err: Error) => console.error('notification trigger failed:', err.message));
  }

  console.log(`candidate-deactivation: deactivated ${ids.length} candidate(s).`);
  return jsonResponse({ deactivated_count: ids.length, message: 'Deactivation job complete.' }, 200);
});
