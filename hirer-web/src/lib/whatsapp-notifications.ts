import type { SupabaseClient } from '@supabase/supabase-js';
import { createHirerMagicLink } from '@/lib/magic-links';
import { createSupabaseAdminClient } from '@/lib/server-supabase';

type TriggerType =
  | 'shortlist_ready'
  | 'shortlist_nudge'
  | 'candidate_interview_accepted'
  | 'weekly_digest'
  | 'magic_link'
  | 'interview_request_confirmed';

type DeliveryChannel = 'whatsapp' | 'email' | 'none';
type DeliveryStatus = 'sent' | 'failed' | 'skipped';

type HirerRow = {
  id: string;
  contact_email: string | null;
  company_name: string | null;
  whatsapp_number: string | null;
};

type RoleRow = {
  id: string;
  title: string;
  required_skills: string[] | null;
  city?: string | null;
  country?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  currency?: string | null;
};

type QueueRow = {
  candidate_id: string;
  rank: number | null;
  structured_fit_score: number | string | null;
};

function whatsappRecipient(number: string): string {
  return number.replace(/^\+/, '');
}

function formatPercent(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
}

function displayName(hirer: HirerRow): string {
  const local = hirer.contact_email?.split('@')[0]?.split(/[._-]/)[0];
  if (!local) return '';
  return local.charAt(0).toUpperCase() + local.slice(1);
}

export async function sendWhatsappText(to: string, body: string): Promise<{ messageId: string | null }> {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v20.0';

  if (!accessToken || !phoneNumberId) {
    throw new Error('WhatsApp Cloud API is not configured.');
  }

  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: whatsappRecipient(to),
      type: 'text',
      text: { body, preview_url: true },
    }),
  });

  const data = await response.json().catch(() => null) as { messages?: Array<{ id?: string }>; error?: { message?: string } } | null;
  if (!response.ok) {
    throw new Error(data?.error?.message || `WhatsApp send failed with ${response.status}`);
  }

  return { messageId: data?.messages?.[0]?.id ?? null };
}

async function sendEmailFallback(to: string, subject: string, body: string): Promise<void> {
  const sendgridKey = process.env.SENDGRID_API_KEY;
  const fromEmail = process.env.FROM_EMAIL || 'noreply@cutthecrapp.me';
  const fromName = process.env.FROM_NAME || 'CutTheCrapp';

  if (!sendgridKey) {
    throw new Error('SendGrid is not configured.');
  }

  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sendgridKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: fromEmail, name: fromName },
      subject,
      content: [{ type: 'text/plain', value: body }],
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`SendGrid send failed with ${response.status}: ${text.slice(0, 200)}`);
  }
}

async function recordNotification(input: {
  admin: SupabaseClient;
  hirerId: string;
  roleId?: string | null;
  triggerType: TriggerType;
  messageBody: string;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  delivered?: boolean;
  whatsappMessageId?: string | null;
  magicLinkTokenHash?: string | null;
  errorMessage?: string | null;
}) {
  await input.admin.from('whatsapp_notifications').insert({
    hirer_id: input.hirerId,
    role_id: input.roleId ?? null,
    trigger_type: input.triggerType,
    message_body: input.messageBody,
    channel: input.channel,
    status: input.status,
    delivered: input.delivered ?? false,
    whatsapp_message_id: input.whatsappMessageId ?? null,
    magic_link_token_hash: input.magicLinkTokenHash ?? null,
    error_message: input.errorMessage ?? null,
  });
}

async function canSendToday(admin: SupabaseClient, hirerId: string): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from('whatsapp_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('hirer_id', hirerId)
    .eq('status', 'sent')
    .gte('sent_at', since);

  return (count ?? 0) < 2;
}

async function fetchTopCandidates(admin: SupabaseClient, roleId: string): Promise<QueueRow[]> {
  const { data, error } = await admin
    .from('review_queue')
    .select('candidate_id,rank,structured_fit_score')
    .eq('role_id', roleId)
    .order('rank', { ascending: true })
    .limit(3);

  if (error) throw error;
  return (data ?? []) as QueueRow[];
}

function buildMagicLinkMessage(hirer: HirerRow, link: string): string {
  const name = displayName(hirer);
  return `${name ? `Hi ${name},\n\n` : 'Hi,\n\n'}Use this one-time CutTheCrapp link to open your dashboard:\n${link}\n\nIt expires in 15 minutes.`;
}

function buildShortlistMessage(input: {
  hirer: HirerRow;
  role: RoleRow;
  topCandidates: QueueRow[];
  link: string;
  nudge?: boolean;
}): string {
  const name = displayName(input.hirer);
  const top = input.topCandidates
    .map((candidate, index) => {
      const score = formatPercent(candidate.structured_fit_score);
      return `Candidate #${index + 1} — ${score === null ? 'score pending' : `${score}% match`}`;
    })
    .join('\n');

  if (input.nudge) {
    const topScore = formatPercent(input.topCandidates[0]?.structured_fit_score);
    return `${name ? `Hi ${name},\n\n` : 'Hi,\n\n'}Your ${input.role.title} shortlist is still waiting.${topScore === null ? '' : ` Top candidate scored ${topScore}%.`}\n\nQuick look:\n${input.link}`;
  }

  return `${name ? `Hi ${name},\n\n` : 'Hi,\n\n'}Your ${input.role.title} shortlist is ready on CutTheCrapp.\n\n${input.topCandidates.length} candidates surfaced at the top of the queue.${top ? `\n\n${top}` : ''}\n\nCompare candidates here:\n${input.link}\n\nReply with any questions.\nCutTheCrapp`;
}

function buildInterviewConfirmation(input: { role: RoleRow; link: string; candidateLabel?: string }): string {
  return `${input.candidateLabel ?? 'The candidate'} has been marked for interview on ${input.role.title}.\n\nOpen the comparison view:\n${input.link}`;
}

async function deliver(input: {
  admin: SupabaseClient;
  hirer: HirerRow;
  roleId?: string | null;
  triggerType: TriggerType;
  subject: string;
  body: string;
  tokenHash: string;
}): Promise<{ channel: DeliveryChannel; status: DeliveryStatus; whatsappMessageId: string | null; errorMessage: string | null }> {
  if (!(await canSendToday(input.admin, input.hirer.id))) {
    return { channel: 'none', status: 'skipped', whatsappMessageId: null, errorMessage: 'Daily notification limit reached.' };
  }

  if (input.hirer.whatsapp_number) {
    try {
      const result = await sendWhatsappText(input.hirer.whatsapp_number, input.body);
      return { channel: 'whatsapp', status: 'sent', whatsappMessageId: result.messageId, errorMessage: null };
    } catch (error) {
      if (!input.hirer.contact_email) {
        return {
          channel: 'whatsapp',
          status: 'failed',
          whatsappMessageId: null,
          errorMessage: error instanceof Error ? error.message : String(error),
        };
      }
    }
  }

  if (input.hirer.contact_email) {
    try {
      await sendEmailFallback(input.hirer.contact_email, input.subject, input.body);
      return { channel: 'email', status: 'sent', whatsappMessageId: null, errorMessage: null };
    } catch (error) {
      return {
        channel: 'email',
        status: 'failed',
        whatsappMessageId: null,
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return { channel: 'none', status: 'skipped', whatsappMessageId: null, errorMessage: 'No WhatsApp number or email is available.' };
}

export async function sendHirerMagicLink(input: {
  hirer: HirerRow;
  redirectPath?: string | null;
  requestOrigin?: string;
}): Promise<{ ok: boolean; channel: DeliveryChannel; status: DeliveryStatus; errorMessage: string | null }> {
  const admin = createSupabaseAdminClient();
  const magic = await createHirerMagicLink({
    admin,
    hirerId: input.hirer.id,
    redirectPath: input.redirectPath,
    requestOrigin: input.requestOrigin,
  });
  const body = buildMagicLinkMessage(input.hirer, magic.url);
  const delivery = await deliver({
    admin,
    hirer: input.hirer,
    triggerType: 'magic_link',
    subject: 'Your CutTheCrapp login link',
    body,
    tokenHash: magic.tokenHash,
  });

  await recordNotification({
    admin,
    hirerId: input.hirer.id,
    triggerType: 'magic_link',
    messageBody: body,
    channel: delivery.channel,
    status: delivery.status,
    whatsappMessageId: delivery.whatsappMessageId,
    magicLinkTokenHash: magic.tokenHash,
    errorMessage: delivery.errorMessage,
  });

  return { ok: delivery.status === 'sent', channel: delivery.channel, status: delivery.status, errorMessage: delivery.errorMessage };
}

export async function sendHirerNotification(input: {
  hirer_id: string;
  trigger_type: TriggerType;
  role_id?: string;
  requestOrigin?: string;
  candidateLabel?: string;
}): Promise<{ ok: boolean; channel: DeliveryChannel; status: DeliveryStatus; errorMessage: string | null }> {
  const admin = createSupabaseAdminClient();
  const { data: hirer, error: hirerError } = await admin
    .from('hirers')
    .select('id,contact_email,company_name,whatsapp_number')
    .eq('id', input.hirer_id)
    .single();

  if (hirerError || !hirer) throw hirerError ?? new Error('Hirer not found.');

  let role: RoleRow | null = null;
  if (input.role_id) {
    const { data, error } = await admin
      .from('roles')
      .select('id,title,required_skills,city,country,salary_min,salary_max,currency')
      .eq('id', input.role_id)
      .eq('hirer_id', input.hirer_id)
      .single();
    if (error || !data) throw error ?? new Error('Role not found.');
    role = data as RoleRow;
  }

  const redirectPath = role ? `/roles/${role.id}/compare` : '/dashboard';
  const magic = await createHirerMagicLink({
    admin,
    hirerId: input.hirer_id,
    redirectPath,
    requestOrigin: input.requestOrigin,
  });

  let body: string;
  let subject: string;

  if (input.trigger_type === 'shortlist_ready' || input.trigger_type === 'shortlist_nudge') {
    if (!role) throw new Error('role_id is required for shortlist notifications.');
    const topCandidates = await fetchTopCandidates(admin, role.id);
    body = buildShortlistMessage({
      hirer: hirer as HirerRow,
      role,
      topCandidates,
      link: magic.url,
      nudge: input.trigger_type === 'shortlist_nudge',
    });
    subject = input.trigger_type === 'shortlist_nudge'
      ? `${role.title} shortlist is waiting`
      : `${role.title} shortlist is ready`;
  } else if (input.trigger_type === 'interview_request_confirmed') {
    if (!role) throw new Error('role_id is required for interview confirmations.');
    body = buildInterviewConfirmation({ role, link: magic.url, candidateLabel: input.candidateLabel });
    subject = `${role.title} interview request recorded`;
  } else {
    body = buildMagicLinkMessage(hirer as HirerRow, magic.url);
    subject = 'Your CutTheCrapp update';
  }

  const delivery = await deliver({
    admin,
    hirer: hirer as HirerRow,
    roleId: input.role_id ?? null,
    triggerType: input.trigger_type,
    subject,
    body,
    tokenHash: magic.tokenHash,
  });

  await recordNotification({
    admin,
    hirerId: input.hirer_id,
    roleId: input.role_id ?? null,
    triggerType: input.trigger_type,
    messageBody: body,
    channel: delivery.channel,
    status: delivery.status,
    whatsappMessageId: delivery.whatsappMessageId,
    magicLinkTokenHash: magic.tokenHash,
    errorMessage: delivery.errorMessage,
  });

  if (delivery.status === 'sent' && role) {
    const field = input.trigger_type === 'shortlist_nudge' ? 'shortlist_nudged_at' : input.trigger_type === 'shortlist_ready' ? 'shortlist_notified_at' : null;
    if (field) {
      await admin.from('roles').update({ [field]: new Date().toISOString() }).eq('id', role.id);
    }
  }

  return { ok: delivery.status === 'sent', channel: delivery.channel, status: delivery.status, errorMessage: delivery.errorMessage };
}
