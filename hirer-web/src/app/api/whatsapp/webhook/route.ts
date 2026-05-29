import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createHirerMagicLink } from '@/lib/magic-links';
import { normalizeWhatsappNumber } from '@/lib/phone';
import { createSupabaseAdminClient } from '@/lib/server-supabase';
import { sendWhatsappText } from '@/lib/whatsapp-notifications';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type HirerRow = {
  id: string;
  contact_email: string | null;
  whatsapp_number: string | null;
  whatsapp_opted_out_at: string | null;
};

type RoleRow = {
  id: string;
  title: string;
  is_active: boolean;
  posted_at: string;
  expires_at: string | null;
  shortlist_notified_at: string | null;
};

type QueueRow = {
  candidate_id: string;
  role_id: string;
  rank: number | null;
  hirer_reviewed: boolean;
  structured_fit_score: number | string | null;
  mcq_score: number | string | null;
  skills_overlap_count: number | null;
  score_reasoning?: unknown;
  created_at: string | null;
};

type ConversationRow = {
  id: string;
  role_id: string | null;
};

type IncomingMessage = {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
};

type WhatsAppPayload = {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: IncomingMessage[];
      };
    }>;
  }>;
};

type ConversationContext = {
  admin: SupabaseClient;
  hirer: HirerRow;
  conversation: ConversationRow;
  fromNumber: string;
  messageId: string | null;
  text: string;
  selectedRole: RoleRow | null;
};

const DECISION_RE = /\b(best|better|worst|recommend|hire|choose|pick|who should|whom should|interview first|schedule first)\b/i;
const CANDIDATE_LABEL_RE = /\b(?:candidate\s+([a-z])|candidate\s+#?\s*(\d{1,2})|queue\s+#?\s*(\d{1,2}))\b/i;

function verifySignature(rawBody: string, signature: string | null): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET || process.env.META_WHATSAPP_APP_SECRET;
  if (!appSecret) return true;
  if (!signature?.startsWith('sha256=')) return false;

  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const received = signature.slice('sha256='.length);

  try {
    const expectedBuffer = Buffer.from(expected, 'hex');
    const receivedBuffer = Buffer.from(received, 'hex');
    return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
  } catch {
    return false;
  }
}

function extractMessages(payload: WhatsAppPayload): IncomingMessage[] {
  const messages: IncomingMessage[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      messages.push(...(change.value?.messages ?? []));
    }
  }
  return messages;
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 1200);
}

function toPercent(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
}

function humanDate(value: string | null | undefined): string {
  if (!value) return 'an unknown date';
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return 'an unknown date';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(time));
}

function labelFor(index: number): string {
  return `Candidate ${String.fromCharCode(65 + index)}`;
}

function candidateLabelIndex(text: string): number | null {
  const match = text.match(CANDIDATE_LABEL_RE);
  if (!match) return null;
  if (match[1]) {
    const index = match[1].toUpperCase().charCodeAt(0) - 65;
    return index >= 0 ? index : null;
  }
  const numeric = Number(match[2] ?? match[3]);
  return Number.isFinite(numeric) && numeric > 0 ? numeric - 1 : null;
}

function sourceLine(source: string): string {
  return `Source: ${source}`;
}

async function getOrCreateConversation(admin: SupabaseClient, hirerId: string, whatsappNumber: string, roleId: string | null): Promise<ConversationRow> {
  const now = new Date().toISOString();
  const { data: existing } = await admin
    .from('whatsapp_conversations')
    .select('id,role_id')
    .eq('hirer_id', hirerId)
    .eq('whatsapp_number', whatsappNumber)
    .maybeSingle();

  if (existing) {
    const update: Record<string, unknown> = { last_message_at: now, updated_at: now };
    if (!existing.role_id && roleId) update.role_id = roleId;
    await admin.from('whatsapp_conversations').update(update).eq('id', existing.id);
    return { id: existing.id, role_id: (existing as { role_id?: string | null }).role_id ?? roleId };
  }

  const { data, error } = await admin
    .from('whatsapp_conversations')
    .insert({
      hirer_id: hirerId,
      role_id: roleId,
      whatsapp_number: whatsappNumber,
      last_message_at: now,
      updated_at: now,
    })
    .select('id,role_id')
    .single();

  if (error || !data) throw error ?? new Error('Could not create WhatsApp conversation.');
  return data as ConversationRow;
}

async function logMessage(input: {
  admin: SupabaseClient;
  conversationId: string;
  hirerId: string;
  roleId?: string | null;
  direction: 'inbound' | 'outbound';
  body: string;
  whatsappMessageId?: string | null;
  inReplyTo?: string | null;
  intent?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const { error } = await input.admin.from('whatsapp_messages').insert({
    conversation_id: input.conversationId,
    hirer_id: input.hirerId,
    role_id: input.roleId ?? null,
    direction: input.direction,
    message_body: input.body,
    message_type: 'text',
    whatsapp_message_id: input.whatsappMessageId ?? null,
    in_reply_to: input.inReplyTo ?? null,
    intent: input.intent ?? null,
    metadata: input.metadata ?? {},
  });

  if (error && error.code !== '23505') {
    console.error('whatsapp_message_log_failed', error.message);
  }
}

async function resolveSelectedRole(admin: SupabaseClient, hirerId: string, conversationRoleId: string | null): Promise<RoleRow | null> {
  if (conversationRoleId) {
    const { data } = await admin
      .from('roles')
      .select('id,title,is_active,posted_at,expires_at,shortlist_notified_at')
      .eq('id', conversationRoleId)
      .eq('hirer_id', hirerId)
      .maybeSingle();
    if (data) return data as RoleRow;
  }

  const { data } = await admin
    .from('roles')
    .select('id,title,is_active,posted_at,expires_at,shortlist_notified_at')
    .eq('hirer_id', hirerId)
    .eq('is_active', true)
    .order('shortlist_notified_at', { ascending: false, nullsFirst: false })
    .order('posted_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return (data as RoleRow | null) ?? null;
}

async function createLink(admin: SupabaseClient, hirerId: string, redirectPath: string, origin: string): Promise<string> {
  const magic = await createHirerMagicLink({
    admin,
    hirerId,
    redirectPath,
    requestOrigin: origin,
  });
  return magic.url;
}

async function reply(ctx: ConversationContext, body: string, intent: string): Promise<void> {
  const result = await sendWhatsappText(ctx.fromNumber, body);
  await logMessage({
    admin: ctx.admin,
    conversationId: ctx.conversation.id,
    hirerId: ctx.hirer.id,
    roleId: ctx.selectedRole?.id ?? ctx.conversation.role_id,
    direction: 'outbound',
    body,
    whatsappMessageId: result.messageId,
    inReplyTo: ctx.messageId,
    intent,
  });
}

async function fetchRoles(admin: SupabaseClient, hirerId: string): Promise<RoleRow[]> {
  const { data, error } = await admin
    .from('roles')
    .select('id,title,is_active,posted_at,expires_at,shortlist_notified_at')
    .eq('hirer_id', hirerId)
    .order('posted_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data ?? []) as RoleRow[];
}

async function fetchQueue(admin: SupabaseClient, roleId: string, reviewed?: boolean): Promise<QueueRow[]> {
  let query = admin
    .from('review_queue')
    .select('candidate_id,role_id,rank,hirer_reviewed,structured_fit_score,mcq_score,skills_overlap_count,score_reasoning,created_at')
    .eq('role_id', roleId)
    .order('rank', { ascending: true })
    .limit(30);

  if (reviewed !== undefined) query = query.eq('hirer_reviewed', reviewed);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as QueueRow[];
}

async function answerRoles(ctx: ConversationContext): Promise<void> {
  const roles = await fetchRoles(ctx.admin, ctx.hirer.id);
  const open = roles.filter((role) => role.is_active);
  const body = open.length
    ? `You have ${open.length} open role${open.length === 1 ? '' : 's'}: ${open.slice(0, 5).map((role) => role.title).join(', ')}. ${sourceLine('roles')}`
    : `You have no open roles right now. ${sourceLine('roles')}`;
  await reply(ctx, body, 'roles_summary');
}

async function answerQueue(ctx: ConversationContext): Promise<void> {
  if (!ctx.selectedRole) {
    await reply(ctx, `I could not find an active role for this question. ${sourceLine('workspace summary')}`, 'queue_summary');
    return;
  }

  const queue = await fetchQueue(ctx.admin, ctx.selectedRole.id, false);
  if (queue.length === 0) {
    await reply(ctx, `No candidates are waiting in the review queue for ${ctx.selectedRole.title}. ${sourceLine('review queue')}`, 'queue_summary');
    return;
  }

  const first = queue[0];
  const score = toPercent(first.structured_fit_score);
  const link = await createLink(ctx.admin, ctx.hirer.id, `/roles/${ctx.selectedRole.id}/compare`, new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://app.cutthecrapp.me').origin);
  const scoreText = score === null ? '' : ` Stored match score: ${score}%.`;
  await reply(
    ctx,
    `${ctx.selectedRole.title} has ${queue.length} candidate${queue.length === 1 ? '' : 's'} waiting. Queue #1 is first in the current review queue.${scoreText} ${sourceLine('review queue')}\n\nCompare here: ${link}`,
    'queue_summary',
  );
}

async function answerCompareLink(ctx: ConversationContext, origin: string): Promise<void> {
  if (!ctx.selectedRole) {
    const link = await createLink(ctx.admin, ctx.hirer.id, '/dashboard', origin);
    await reply(ctx, `I could not find an active role. Open your dashboard here: ${link}`, 'magic_link_dashboard');
    return;
  }

  const link = await createLink(ctx.admin, ctx.hirer.id, `/roles/${ctx.selectedRole.id}/compare`, origin);
  await reply(ctx, `Open the ${ctx.selectedRole.title} comparison view here:\n${link}`, 'magic_link_compare');
}

async function answerDashboardLink(ctx: ConversationContext, origin: string): Promise<void> {
  const link = await createLink(ctx.admin, ctx.hirer.id, '/dashboard', origin);
  await reply(ctx, `Open your CutTheCrapp dashboard here:\n${link}`, 'magic_link_dashboard');
}

function workspaceContext(roles: RoleRow[], queue: QueueRow[], matchesCount: number, selectedRole: RoleRow | null): string {
  const waitingByRole = new Map<string, number>();
  for (const row of queue) {
    if (!row.hirer_reviewed) waitingByRole.set(row.role_id, (waitingByRole.get(row.role_id) ?? 0) + 1);
  }

  const roleLines = roles.map((role) => {
    const waiting = waitingByRole.get(role.id) ?? 0;
    return `- ${role.title}: ${role.is_active ? 'open' : 'archived'}; posted ${humanDate(role.posted_at)}; expires ${humanDate(role.expires_at)}; ${waiting} candidates waiting.`;
  });

  const queueLines = queue
    .filter((row) => selectedRole ? row.role_id === selectedRole.id : true)
    .slice(0, 10)
    .map((row, index) => {
      const score = toPercent(row.structured_fit_score);
      const mcq = toPercent(row.mcq_score);
      return `${labelFor(index)} / Queue #${row.rank ?? index + 1}: ${row.hirer_reviewed ? 'reviewed' : 'waiting'}; stored score ${score ?? 'not available'}%; MCQ ${mcq ?? 'not available'}%; skills overlap ${row.skills_overlap_count ?? 'not available'}.`;
    });

  return [
    'MODE: WhatsApp workspace Q&A',
    'Use only this CutTheCrapp workspace data. Do not reveal IDs, names, emails, phone numbers, company names, or schools.',
    selectedRole ? `Current role context: ${selectedRole.title}.` : 'Current role context: none.',
    `Open roles: ${roles.filter((role) => role.is_active).length}.`,
    `Total roles: ${roles.length}.`,
    `Total active matches: ${matchesCount}.`,
    'Source: roles',
    roleLines.length ? roleLines.join('\n') : 'No roles found.',
    'Source: review queue',
    queueLines.length ? queueLines.join('\n') : 'No review queue rows found.',
  ].join('\n');
}

function candidateContext(label: string, candidate: Record<string, unknown> | null, assessment: Record<string, unknown> | null, queue: QueueRow): string {
  return [
    `MODE: WhatsApp candidate Q&A for ${label}.`,
    'Use only this stored assessment data. Do not identify the candidate.',
    'Source: skills profile',
    JSON.stringify({
      skills: candidate?.skills ?? [],
      secondary_skills: candidate?.secondary_skills ?? [],
      years_experience: candidate?.years_experience ?? null,
      work_preference: candidate?.work_preference ?? null,
      scale_experience: candidate?.scale_experience ?? null,
      extracted_projects: candidate?.extracted_projects ?? [],
    }).slice(0, 5000),
    'Source: review queue',
    JSON.stringify({
      queue_label: label,
      queue_position: queue.rank,
      stored_match_score: toPercent(queue.structured_fit_score),
      mcq_score: toPercent(queue.mcq_score),
      skills_overlap_count: queue.skills_overlap_count,
      score_reasoning: queue.score_reasoning ?? null,
    }).slice(0, 6000),
    'Source: voice summary',
    String(assessment?.voice_summary ?? 'No voice summary stored.').slice(0, 2500),
    'Source: voice transcript',
    String(assessment?.raw_transcript ?? 'No voice transcript stored.').slice(0, 6000),
    'Source: MCQ',
    JSON.stringify({
      mcq_score: assessment?.mcq_score ?? queue.mcq_score,
      mcq_breakdown: assessment?.mcq_breakdown ?? null,
    }).slice(0, 6000),
  ].join('\n');
}

async function callClaude(question: string, context: string, notCovered: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return `${notCovered} ${sourceLine('workspace summary')}`;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5',
      temperature: 0,
      top_k: 1,
      max_tokens: 650,
      system: [
        'You are CutTheCrapp WhatsApp assistant for hirers.',
        'Answer only from the provided data.',
        'Never reveal names, emails, phone numbers, links, IDs, companies, schools, or identifying details.',
        'Never recommend, rank, judge, or say a candidate is good, bad, best, worse, stronger, weaker, or should be interviewed first.',
        'If the user asks for recommendation/ranking, refuse that part and provide only neutral retrieved facts.',
        'Always cite sources with "Source: ...".',
        'Keep the reply under 4 short sentences.',
        `If missing, say: "${notCovered}"`,
      ].join('\n'),
      messages: [{
        role: 'user',
        content: `Question: ${question}\n\nRetrieved data:\n${context}`,
      }],
    }),
  });

  if (!response.ok) return `${notCovered} ${sourceLine('workspace summary')}`;
  const data = await response.json().catch(() => null) as { content?: Array<{ type?: string; text?: string }> } | null;
  const text = data?.content?.find((item) => item.type === 'text')?.text?.trim();
  return text ? text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, 'internal reference') : `${notCovered} ${sourceLine('workspace summary')}`;
}

async function answerCandidate(ctx: ConversationContext, labelIndex: number): Promise<boolean> {
  if (!ctx.selectedRole) return false;
  const queue = await fetchQueue(ctx.admin, ctx.selectedRole.id);
  const queueRow = queue[labelIndex];
  if (!queueRow) return false;

  const label = labelFor(labelIndex);
  if (DECISION_RE.test(ctx.text)) {
    await reply(ctx, `I can't recommend, rank, or decide interview order. I can only retrieve stored evidence for ${label}. ${sourceLine('review queue')}`, 'candidate_guardrail');
    return true;
  }

  const [{ data: candidate }, { data: assessment }] = await Promise.all([
    ctx.admin
      .from('candidates')
      .select('skills,secondary_skills,years_experience,work_preference,scale_experience,extracted_projects')
      .eq('id', queueRow.candidate_id)
      .maybeSingle(),
    ctx.admin
      .from('assessments')
      .select('voice_summary,raw_transcript,mcq_score,mcq_breakdown')
      .eq('candidate_id', queueRow.candidate_id)
      .eq('role_id', ctx.selectedRole.id)
      .maybeSingle(),
  ]);

  const answer = await callClaude(
    ctx.text,
    candidateContext(label, candidate as Record<string, unknown> | null, assessment as Record<string, unknown> | null, queueRow),
    'This is not covered in the assessment. Worth asking in the interview.',
  );
  await reply(ctx, answer, 'candidate_qa');
  return true;
}

async function answerWorkspace(ctx: ConversationContext): Promise<void> {
  if (DECISION_RE.test(ctx.text)) {
    const queue = ctx.selectedRole ? await fetchQueue(ctx.admin, ctx.selectedRole.id, false) : [];
    const currentOrder = queue.slice(0, 3).map((row, index) => {
      const score = toPercent(row.structured_fit_score);
      return `${labelFor(index)} / Queue #${row.rank ?? index + 1}${score === null ? '' : ` (${score}% stored match score)`}`;
    }).join(', ');
    await reply(
      ctx,
      `I can't recommend whom to interview first or rank candidates beyond the existing queue order. ${currentOrder ? `Current queue order starts: ${currentOrder}. ` : ''}${sourceLine('review queue')}`,
      'decision_guardrail',
    );
    return;
  }

  const roles = await fetchRoles(ctx.admin, ctx.hirer.id);
  const roleIds = ctx.selectedRole ? [ctx.selectedRole.id] : roles.map((role) => role.id);
  const [allQueue, { count: matchesCount }] = await Promise.all([
    roleIds.length
      ? ctx.admin
        .from('review_queue')
        .select('candidate_id,role_id,rank,hirer_reviewed,structured_fit_score,mcq_score,skills_overlap_count,created_at')
        .in('role_id', roleIds)
        .limit(2000)
        .then(({ data, error }) => {
          if (error) throw error;
          return (data ?? []) as QueueRow[];
        })
      : Promise.resolve([] as QueueRow[]),
    ctx.admin
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('hirer_id', ctx.hirer.id)
      .is('anonymised_at', null),
  ]);

  const answer = await callClaude(
    ctx.text,
    workspaceContext(roles, allQueue, matchesCount ?? 0, ctx.selectedRole),
    'This is not covered in the available workspace data.',
  );
  await reply(ctx, answer, 'workspace_qa');
}

async function handleTextMessage(request: NextRequest, admin: SupabaseClient, message: IncomingMessage): Promise<void> {
  const fromNumber = message.from ? normalizeWhatsappNumber(`+${message.from}`) : null;
  const text = cleanText(message.text?.body ?? '');
  if (!fromNumber || !text) return;

  const { data: hirer } = await admin
    .from('hirers')
    .select('id,contact_email,whatsapp_number,whatsapp_opted_out_at')
    .eq('whatsapp_number', fromNumber)
    .maybeSingle();

  if (!hirer) return;

  const lower = text.toLowerCase();
  const startRequested = /^(start|unstop|resume)\b/.test(lower);
  const stopRequested = /^(stop|unsubscribe|cancel)\b/.test(lower);

  if (startRequested) {
    await admin.from('hirers').update({ whatsapp_opted_out_at: null }).eq('id', hirer.id);
  }

  const starterRole = await resolveSelectedRole(admin, hirer.id, null);
  const conversation = await getOrCreateConversation(admin, hirer.id, fromNumber, starterRole?.id ?? null);
  const selectedRole = await resolveSelectedRole(admin, hirer.id, conversation.role_id ?? starterRole?.id ?? null);

  await logMessage({
    admin,
    conversationId: conversation.id,
    hirerId: hirer.id,
    roleId: selectedRole?.id ?? null,
    direction: 'inbound',
    body: text,
    whatsappMessageId: message.id ?? null,
  });

  const ctx: ConversationContext = {
    admin,
    hirer: hirer as HirerRow,
    conversation,
    fromNumber,
    messageId: message.id ?? null,
    text,
    selectedRole,
  };

  if (stopRequested) {
    await admin.from('hirers').update({ whatsapp_opted_out_at: new Date().toISOString() }).eq('id', hirer.id);
    await reply(ctx, 'You are unsubscribed from CutTheCrapp WhatsApp updates. Reply START to resume.', 'opt_out');
    return;
  }

  if ((hirer as HirerRow).whatsapp_opted_out_at && !startRequested) return;

  if (startRequested) {
    await reply(ctx, 'You are subscribed to CutTheCrapp WhatsApp updates again.', 'opt_in');
    return;
  }

  const origin = request.nextUrl.origin;
  if (/\b(link|login|dashboard|sign in|signin)\b/i.test(text) && !/\b(compare|review|shortlist|candidate)\b/i.test(text)) {
    await answerDashboardLink(ctx, origin);
    return;
  }
  if (/\b(compare|comparison|review shortlist|shortlist|open candidates|candidate list)\b/i.test(text)) {
    await answerCompareLink(ctx, origin);
    return;
  }
  if (/\b(open roles|how many roles|roles|active roles)\b/i.test(text)) {
    await answerRoles(ctx);
    return;
  }
  if (/\b(review queue|queue|waiting|first in.*queue|comes first)\b/i.test(text)) {
    await answerQueue(ctx);
    return;
  }

  const labelIndex = candidateLabelIndex(text);
  if (labelIndex !== null && await answerCandidate(ctx, labelIndex)) return;

  await answerWorkspace(ctx);
}

export async function GET(request: NextRequest) {
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || process.env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  const mode = request.nextUrl.searchParams.get('hub.mode');
  const token = request.nextUrl.searchParams.get('hub.verify_token');
  const challenge = request.nextUrl.searchParams.get('hub.challenge');

  if (mode === 'subscribe' && token && token === verifyToken && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }

  return NextResponse.json({ error: 'Verification failed.' }, { status: 403 });
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 });
  }

  let payload: WhatsAppPayload;
  try {
    payload = JSON.parse(rawBody) as WhatsAppPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid payload.' }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  const messages = extractMessages(payload).filter((message) => message.type === 'text' && message.text?.body);
  await Promise.all(messages.map((message) => handleTextMessage(request, admin, message).catch((error) => {
    console.error('whatsapp_inbound_message_failed', error instanceof Error ? error.message : String(error));
  })));

  return NextResponse.json({ success: true });
}
