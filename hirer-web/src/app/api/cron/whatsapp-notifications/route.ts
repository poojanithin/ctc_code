import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/lib/server-supabase';
import { sendHirerNotification } from '@/lib/whatsapp-notifications';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RoleCandidate = {
  id: string;
  hirer_id: string;
  posted_at: string;
  shortlist_notified_at: string | null;
  shortlist_nudged_at: string | null;
  comparison_viewed_at: string | null;
};

function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET || process.env.WHATSAPP_CRON_SECRET;
  if (!expected) return false;
  const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const header = request.headers.get('x-cron-secret');
  const query = request.nextUrl.searchParams.get('secret');
  return bearer === expected || header === expected || query === expected;
}

async function hasQueue(admin: ReturnType<typeof createSupabaseAdminClient>, roleId: string): Promise<boolean> {
  const { count } = await admin
    .from('review_queue')
    .select('id', { count: 'exact', head: true })
    .eq('role_id', roleId);
  return (count ?? 0) > 0;
}

async function runHourly(request: NextRequest) {
  const admin = createSupabaseAdminClient();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: roles, error } = await admin
    .from('roles')
    .select('id,hirer_id,posted_at,shortlist_notified_at,shortlist_nudged_at,comparison_viewed_at')
    .eq('is_active', true)
    .is('shortlist_notified_at', null)
    .lte('posted_at', sevenDaysAgo)
    .limit(25);

  if (error) throw error;
  let sent = 0;
  for (const role of (roles ?? []) as RoleCandidate[]) {
    if (!(await hasQueue(admin, role.id))) continue;
    const result = await sendHirerNotification({
      hirer_id: role.hirer_id,
      role_id: role.id,
      trigger_type: 'shortlist_ready',
      requestOrigin: request.nextUrl.origin,
    }).catch(() => null);
    if (result?.ok) sent += 1;
  }
  return { sent };
}

async function runNudges(request: NextRequest) {
  const admin = createSupabaseAdminClient();
  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: roles, error } = await admin
    .from('roles')
    .select('id,hirer_id,posted_at,shortlist_notified_at,shortlist_nudged_at,comparison_viewed_at')
    .not('shortlist_notified_at', 'is', null)
    .lte('shortlist_notified_at', fortyEightHoursAgo)
    .is('comparison_viewed_at', null)
    .or(`shortlist_nudged_at.is.null,shortlist_nudged_at.lte.${twentyFourHoursAgo}`)
    .limit(25);

  if (error) throw error;
  let sent = 0;
  for (const role of (roles ?? []) as RoleCandidate[]) {
    const result = await sendHirerNotification({
      hirer_id: role.hirer_id,
      role_id: role.id,
      trigger_type: 'shortlist_nudge',
      requestOrigin: request.nextUrl.origin,
    }).catch(() => null);
    if (result?.ok) sent += 1;
  }
  return { sent };
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const mode = request.nextUrl.searchParams.get('mode') ?? 'hourly';

  try {
    if (mode === 'hourly') return NextResponse.json(await runHourly(request));
    if (mode === 'nudges') return NextResponse.json(await runNudges(request));
    return NextResponse.json({ error: 'Unsupported cron mode.' }, { status: 400 });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Cron failed.',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
