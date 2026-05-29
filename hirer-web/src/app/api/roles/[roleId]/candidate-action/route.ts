import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createSupabaseAdminClient } from '@/lib/server-supabase';
import { sendHirerNotification } from '@/lib/whatsapp-notifications';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CandidateActionBody = {
  application_id?: string;
  action?: 'interview_requested' | 'passed';
};

async function appendAuditLog(input: {
  admin: ReturnType<typeof createSupabaseAdminClient>;
  hirerId: string;
  applicationId: string;
  action: string;
  metadata: Record<string, unknown>;
}) {
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);
  await input.admin.from('audit_logs').insert({
    timestamp: now.toISOString(),
    actor_id: input.hirerId,
    action_type: input.action,
    target_entity_id: input.applicationId,
    metadata: input.metadata,
    expires_at: expiresAt.toISOString(),
  });
}

export async function POST(request: Request, { params }: { params: { roleId: string } }) {
  if (!UUID_REGEX.test(params.roleId)) {
    return NextResponse.json({ error: 'Invalid role.' }, { status: 400 });
  }

  let body: CandidateActionBody;
  try {
    body = await request.json() as CandidateActionBody;
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (!body.application_id || !UUID_REGEX.test(body.application_id)) {
    return NextResponse.json({ error: 'Invalid application.' }, { status: 400 });
  }

  if (body.action !== 'interview_requested' && body.action !== 'passed') {
    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  }

  const cookieStore = cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set({ name, value, ...options });
          });
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthenticated.' }, { status: 401 });

  const admin = createSupabaseAdminClient();
  const { data: hirer } = await admin
    .from('hirers')
    .select('id')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  if (!hirer) return NextResponse.json({ error: 'Hirer not found.' }, { status: 403 });

  const { data: application } = await admin
    .from('applications')
    .select('id,candidate_id,role_id')
    .eq('id', body.application_id)
    .eq('role_id', params.roleId)
    .maybeSingle();

  if (!application) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });

  const { data: role } = await admin
    .from('roles')
    .select('id,title,hirer_id')
    .eq('id', params.roleId)
    .eq('hirer_id', hirer.id)
    .maybeSingle();

  if (!role) return NextResponse.json({ error: 'Role not found.' }, { status: 404 });

  const applicationUpdate = body.action === 'interview_requested'
    ? { status: 'interview_requested', hirer_yes: true, updated_at: new Date().toISOString() }
    : { status: 'passed', hirer_yes: false, updated_at: new Date().toISOString() };

  const { error: updateError } = await admin
    .from('applications')
    .update(applicationUpdate)
    .eq('id', body.application_id)
    .eq('role_id', params.roleId);

  if (updateError) return NextResponse.json({ error: 'Could not update application.' }, { status: 500 });

  await admin
    .from('review_queue')
    .update({ hirer_reviewed: true, updated_at: new Date().toISOString() })
    .eq('role_id', params.roleId)
    .eq('candidate_id', application.candidate_id);

  await appendAuditLog({
    admin,
    hirerId: hirer.id,
    applicationId: body.application_id,
    action: body.action === 'interview_requested' ? 'comparison_interview_requested' : 'comparison_candidate_passed',
    metadata: {
      hirer_id: hirer.id,
      role_id: params.roleId,
      candidate_id: application.candidate_id,
      application_id: body.application_id,
      source: 'comparison_view',
    },
  }).catch(() => null);

  if (body.action === 'interview_requested') {
    await sendHirerNotification({
      hirer_id: hirer.id,
      role_id: params.roleId,
      trigger_type: 'interview_request_confirmed',
      requestOrigin: new URL(request.url).origin,
    }).catch(() => null);
  }

  return NextResponse.json({ success: true });
}
