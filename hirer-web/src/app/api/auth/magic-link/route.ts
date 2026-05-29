import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/lib/server-supabase';
import { sanitizeRedirectPath } from '@/lib/magic-links';
import { normalizeWhatsappNumber } from '@/lib/phone';
import { sendHirerMagicLink } from '@/lib/whatsapp-notifications';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type MagicLinkRequest = {
  email?: string;
  whatsapp_number?: string;
  redirectPath?: string;
};

function normalizeEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : null;
}

export async function POST(request: NextRequest) {
  let body: MagicLinkRequest;
  try {
    body = await request.json() as MagicLinkRequest;
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const email = normalizeEmail(body.email);
  const whatsappNumber = typeof body.whatsapp_number === 'string'
    ? normalizeWhatsappNumber(body.whatsapp_number)
    : null;

  if (!email && !whatsappNumber) {
    return NextResponse.json({ error: 'Enter a valid email or WhatsApp number.' }, { status: 400 });
  }

  const redirectPath = sanitizeRedirectPath(body.redirectPath);
  const admin = createSupabaseAdminClient();
  const query = admin
    .from('hirers')
    .select('id,contact_email,company_name,whatsapp_number,approved_at');

  const { data: hirer } = email
    ? await query.eq('contact_email', email).maybeSingle()
    : await query.eq('whatsapp_number', whatsappNumber).maybeSingle();

  if (hirer?.approved_at) {
    await sendHirerMagicLink({
      hirer: {
        id: hirer.id,
        contact_email: hirer.contact_email,
        company_name: hirer.company_name,
        whatsapp_number: hirer.whatsapp_number,
      },
      redirectPath,
      requestOrigin: request.nextUrl.origin,
    });
  }

  return NextResponse.json({ success: true });
}
