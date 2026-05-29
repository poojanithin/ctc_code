import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createSupabaseAdminClient } from '@/lib/server-supabase';
import { hashMagicLinkToken, sanitizeRedirectPath } from '@/lib/magic-links';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function errorRedirect(origin: string) {
  return NextResponse.redirect(`${origin}/auth?type=hirer&tab=login&magic_error=expired`);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const token = url.searchParams.get('token');

  if (!token) return errorRedirect(origin);

  const tokenHash = hashMagicLinkToken(token);
  const admin = createSupabaseAdminClient();
  const { data: hirer, error } = await admin
    .from('hirers')
    .select('id,auth_user_id,contact_email,magic_link_expires_at,magic_link_redirect_path')
    .eq('magic_link_token_hash', tokenHash)
    .maybeSingle();

  if (error || !hirer?.contact_email || !hirer.magic_link_expires_at) {
    return errorRedirect(origin);
  }

  if (new Date(hirer.magic_link_expires_at).getTime() < Date.now()) {
    await admin
      .from('hirers')
      .update({
        magic_link_token_hash: null,
        magic_link_expires_at: null,
        magic_link_redirect_path: null,
        magic_link_created_at: null,
      })
      .eq('id', hirer.id)
      .eq('magic_link_token_hash', tokenHash);
    return errorRedirect(origin);
  }

  const generated = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: hirer.contact_email,
    options: {
      redirectTo: `${origin}/auth/callback?account_type=hirer`,
    },
  });

  const generatedTokenHash = generated.data?.properties?.hashed_token;
  if (generated.error || !generatedTokenHash) {
    return errorRedirect(origin);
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

  const { data: verified, error: verifyError } = await supabase.auth.verifyOtp({
    token_hash: generatedTokenHash,
    type: 'magiclink',
  });

  if (verifyError || verified.user?.id !== hirer.auth_user_id) {
    return errorRedirect(origin);
  }

  await admin
    .from('hirers')
    .update({
      magic_link_token_hash: null,
      magic_link_expires_at: null,
      magic_link_redirect_path: null,
      magic_link_created_at: null,
      last_login_at: new Date().toISOString(),
    })
    .eq('id', hirer.id)
    .eq('magic_link_token_hash', tokenHash);

  return NextResponse.redirect(`${origin}${sanitizeRedirectPath(hirer.magic_link_redirect_path)}`);
}
