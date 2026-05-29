import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;

export function hashMagicLinkToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sanitizeRedirectPath(value: string | null | undefined): string {
  if (!value || typeof value !== 'string') return '/dashboard';
  if (!value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  if (value.includes('://')) return '/dashboard';
  return value.slice(0, 500);
}

export function getAppOrigin(requestOrigin?: string): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_HIRER_WEB_URL ||
    process.env.APP_URL;

  return configured?.replace(/\/$/, '') || requestOrigin || 'https://app.cutthecrapp.me';
}

export async function createHirerMagicLink(input: {
  admin: SupabaseClient;
  hirerId: string;
  redirectPath?: string | null;
  requestOrigin?: string;
}): Promise<{ token: string; tokenHash: string; expiresAt: string; url: string; redirectPath: string }> {
  const token = randomUUID();
  const tokenHash = hashMagicLinkToken(token);
  const expiresAt = new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString();
  const redirectPath = sanitizeRedirectPath(input.redirectPath);

  const { error } = await input.admin
    .from('hirers')
    .update({
      magic_link_token_hash: tokenHash,
      magic_link_expires_at: expiresAt,
      magic_link_redirect_path: redirectPath,
      magic_link_created_at: new Date().toISOString(),
    })
    .eq('id', input.hirerId);

  if (error) throw error;

  const url = `${getAppOrigin(input.requestOrigin)}/auth/verify?token=${encodeURIComponent(token)}`;

  return { token, tokenHash, expiresAt, url, redirectPath };
}
