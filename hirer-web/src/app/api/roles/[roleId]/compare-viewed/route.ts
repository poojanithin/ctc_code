import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createSupabaseAdminClient } from '@/lib/server-supabase';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(_request: Request, { params }: { params: { roleId: string } }) {
  if (!UUID_REGEX.test(params.roleId)) {
    return NextResponse.json({ error: 'Invalid role.' }, { status: 400 });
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

  const { data: role } = await admin
    .from('roles')
    .select('id,comparison_view_count')
    .eq('id', params.roleId)
    .eq('hirer_id', hirer.id)
    .maybeSingle();

  if (!role) return NextResponse.json({ error: 'Role not found.' }, { status: 404 });

  const currentCount = Number((role as { comparison_view_count?: number | null }).comparison_view_count ?? 0);
  const { error } = await admin
    .from('roles')
    .update({
      comparison_viewed_at: new Date().toISOString(),
      comparison_view_count: currentCount + 1,
    })
    .eq('id', params.roleId)
    .eq('hirer_id', hirer.id);

  if (error) return NextResponse.json({ error: 'Could not update view tracking.' }, { status: 500 });
  return NextResponse.json({ success: true });
}
