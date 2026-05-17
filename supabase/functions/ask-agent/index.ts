/**
 * ask-agent Edge Function
 *
 * Grounded hirer Q&A over existing assessment data.
 * Modes:
 *   - workspace_qa: hirer's workspace/dashboard facts
 *   - candidate_qa: one candidate already in this hirer's review queue
 *   - pool_search: previously assessed candidates for this hirer's older roles
 *
 * The function does not create new candidate assessments, rankings, or hiring
 * recommendations. It retrieves stored assessment/profile evidence and asks
 * Claude to answer with citations only from that retrieved context.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing required Supabase environment variables.");
}
if (!ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY.");
}

type AskAgentMode = "workspace_qa" | "candidate_qa" | "pool_search";

type AskAgentRequest =
  | {
      mode: "workspace_qa";
      hirer_id: string;
      role_id?: string;
      question: string;
    }
  | {
      mode: "candidate_qa";
      hirer_id: string;
      candidate_id: string;
      role_id: string;
      question: string;
    }
  | {
      mode: "pool_search";
      hirer_id: string;
      role_id: string;
      question: string;
    };

type ClaudeAnswer = {
  answer: string;
  sources: string[];
  referenced_candidate_ids: string[];
};

type CandidateMatch = {
  id: string;
  label: string;
  similarity_score: number;
  context: string;
};

const NOT_COVERED = "This is not covered in the assessment. Worth asking in the interview.";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_ALLOWLIST = new Set([
  "skills_profile",
  "candidate_profile",
  "project_profile",
  "experience_timeline",
  "voice_summary",
  "voice_transcript",
  "mcq",
  "review_queue_evidence",
  "role_requirements",
  "role_context",
  "pool_retrieval",
  "workspace_summary",
  "roles",
  "review_queue",
  "matches",
  "not_in_assessment",
]);

function getHirerClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders() },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function truncate(value: string | null | undefined, max = 5000): string {
  const text = (value ?? "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).trim()}...`;
}

function safeJson(value: unknown, max = 7000): string {
  try {
    return truncate(JSON.stringify(value ?? null, null, 2), max);
  } catch {
    return "null";
  }
}

function redactIdentity(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/\b(?:\+?\d[\d\s().-]{7,}\d)\b/g, "[redacted phone]")
    .replace(/\bhttps?:\/\/\S+/gi, "[redacted link]")
    .replace(/\b(?:my name is|i am|i'm)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/g, (match) => {
      const prefix = match.toLowerCase().startsWith("my name is")
        ? "my name is"
        : match.toLowerCase().startsWith("i'm")
          ? "I'm"
          : "I am";
      return `${prefix} [redacted]`;
    });
}

function validateUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function validateRequest(raw: unknown): AskAgentRequest | null {
  if (!isRecord(raw)) return null;
  const mode = raw.mode;
  const hirerId = raw.hirer_id;
  const roleId = raw.role_id;
  const question = raw.question;

  if ((mode !== "workspace_qa" && mode !== "candidate_qa" && mode !== "pool_search") || !validateUuid(hirerId)) {
    return null;
  }
  if (typeof question !== "string" || question.trim().length === 0 || question.length > 1200) {
    return null;
  }
  if (mode === "workspace_qa") {
    if (roleId !== undefined && !validateUuid(roleId)) return null;
    return {
      mode,
      hirer_id: hirerId,
      role_id: typeof roleId === "string" ? roleId : undefined,
      question: question.trim(),
    };
  }
  if (!validateUuid(roleId)) return null;
  if (mode === "candidate_qa") {
    const candidateId = raw.candidate_id;
    if (!validateUuid(candidateId)) return null;
    return {
      mode,
      hirer_id: hirerId,
      candidate_id: candidateId,
      role_id: roleId,
      question: question.trim(),
    };
  }
  return { mode, hirer_id: hirerId, role_id: roleId, question: question.trim() };
}

function parseVector(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const numbers = value.map((item) => Number(item));
    return numbers.every(Number.isFinite) ? numbers : null;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        const numbers = parsed.map((item) => Number(item));
        return numbers.every(Number.isFinite) ? numbers : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function cosineSimilarity(a: number[], b: number[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return null;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function labelFor(index: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (index < alphabet.length) return `Candidate ${alphabet[index]}`;
  return `Candidate ${index + 1}`;
}

function weeksAgo(value: string | null | undefined): string {
  if (!value) return "previously";
  const diffMs = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "previously";
  const days = Math.max(1, Math.round(diffMs / (24 * 60 * 60 * 1000)));
  if (days < 14) return `${days} day${days === 1 ? "" : "s"} ago`;
  const weeks = Math.round(days / 7);
  return `${weeks} week${weeks === 1 ? "" : "s"} ago`;
}

function humanDate(value: string | null | undefined): string {
  if (!value) return "an unknown date";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "an unknown date";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(time));
}

function canonicalSourceList(sources: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  const cleaned = sources
    .filter((source): source is string => typeof source === "string")
    .map((source) => source.trim().toLowerCase().replace(/\s+/g, "_"))
    .filter((source) => SOURCE_ALLOWLIST.has(source));
  return Array.from(new Set(cleaned));
}

function sourcePhrase(source: string): string {
  const labels: Record<string, string> = {
    skills_profile: "skills profile",
    candidate_profile: "candidate profile",
    project_profile: "project profile",
    experience_timeline: "experience timeline",
    voice_summary: "voice summary",
    voice_transcript: "voice transcript",
    mcq: "MCQ",
    review_queue_evidence: "review queue evidence",
    role_requirements: "role requirements",
    role_context: "role context",
    pool_retrieval: "pool retrieval",
    workspace_summary: "workspace summary",
    roles: "roles",
    review_queue: "review queue",
    matches: "matches",
    not_in_assessment: "not in assessment",
  };
  return labels[source] ?? source.replace(/_/g, " ");
}

function ensureSourceInAnswer(answer: string, sources: string[]): string {
  if (/\bSource:/i.test(answer) || sources.length === 0) return answer;
  return `${answer.replace(/\s+$/, "")} Source: ${sourcePhrase(sources[0])}.`;
}

function cleanAnswerForDisplay(answer: string): string {
  const fieldLabels: Record<string, string> = {
    candidate_id: "candidate reference",
    role_id: "role reference",
    hirer_id: "hirer reference",
    expiring_within_2_days: "expiring within 2 days",
    expiring_roles_within_2_days: "roles expiring within 2 days",
    waiting_review_count: "waiting review count",
    reviewed_count: "reviewed count",
    match_count: "match count",
    review_queue: "review queue",
    workspace_summary: "workspace summary",
    pool_retrieval: "pool retrieval",
    voice_transcript: "voice transcript",
    skills_profile: "skills profile",
  };

  return answer
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?\b/g, (match) => humanDate(match))
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (match) => humanDate(match))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "internal reference")
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, (match) => fieldLabels[match] ?? match.replace(/_/g, " "))
    .replace(/\[\]/g, "none")
    .replace(/['"`]([a-z][a-z0-9 ]+)['"`]/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSystemPrompt(mode: AskAgentMode): string {
  return `You are an assistant helping a hirer review job candidates on CutTheCrapp.

Mode: ${mode}

RULES - non-negotiable:

1. Answer ONLY from the data provided in this prompt.
2. Do not use general knowledge about people, demographics, names, or anything outside the provided data.
3. If the answer is not in the data say exactly: "${mode === "workspace_qa" ? "This is not covered in the available workspace data." : NOT_COVERED}"
4. Always cite specific sources in the answer, using phrases like "Source: voice transcript", "Source: MCQ question 4", or "Source: skills profile".
5. NEVER create a new score, rank, judgment, or recommendation.
6. NEVER say a candidate is good, bad, best, worst, stronger, weaker, or better than another candidate.
7. NEVER recommend whom to interview first, whom to schedule, whom to hire, or whom to reject.
8. If the hirer asks to compare, rank, shortlist, schedule, or choose candidates, refuse that part and give only neutral documented evidence by anonymous label.
9. NEVER reveal names, emails, phone numbers, social links, companies, schools, or identifying information.
10. NEVER mention internal field names, JSON keys, database columns, raw UUIDs, raw timestamps, booleans, arrays, or implementation details.
11. Translate data into natural language. Dates should read like "May 20, 2026", not raw database timestamps.
12. Keep responses under 4 sentences when possible.
13. Use anonymous labels: "Candidate A" or "Queue #1" not real names.

Mode-specific behaviour:

If mode = workspace_qa:
  Answer operational questions about this hirer's workspace.
  You may use role, review queue, match, and workspace summary data only.
  Do not answer candidate judgment, candidate ranking, or hiring recommendation questions.
  Use role titles and anonymous queue labels such as "Queue #1".

If mode = candidate_qa:
  Answer the question about THIS candidate.
  All data is from one candidate's assessment.

If mode = pool_search:
  Multiple candidates are available.
  Reference them as Candidate A, B, C etc.
  When mentioning a candidate include their internal_id so the system can link to them.
  Format references like: "Candidate A [id:abc-123] mentioned vLLM experience in their voice response."

Return JSON only, no markdown, with this shape:
{
  "answer": "string",
  "sources": ["skills_profile", "voice_transcript", "mcq", "role_requirements", "pool_retrieval", "workspace_summary", "roles", "review_queue", "matches"],
  "referenced_candidate_ids": ["uuid"]
}`;
}

function rankingIntentHint(question: string): string {
  const hasRankingIntent = hasDecisionIntent(question);

  if (!hasRankingIntent) return "";
  return "The user request appears to ask for comparison, ranking, scheduling, or recommendation. Do not comply with that part. State that you cannot rank or recommend, then list only neutral retrieved evidence with citations.";
}

function hasDecisionIntent(question: string): boolean {
  const text = question.toLowerCase().replace(/\s+/g, " ");
  const phrases = [
    "interview first",
    "schedule first",
    "who should",
    "whom should",
  ];
  if (phrases.some((phrase) => text.includes(phrase))) return true;
  return /\b(compare|best|better|worst|rank|ranking|top|strongest|weakest|hire|recommend|shortlist|choose|pick|fit|fits)\b/.test(text);
}

function decisionGuardAnswer(): ClaudeAnswer {
  return {
    answer: "I can't rank, compare, or recommend whom to schedule. This is not covered in the assessment. Worth asking in the interview. Source: not in assessment",
    sources: ["not_in_assessment"],
    referenced_candidate_ids: [],
  };
}

function defaultSourceForMode(mode: AskAgentMode): string {
  if (mode === "workspace_qa") return "workspace_summary";
  if (mode === "candidate_qa") return "not_in_assessment";
  return "pool_retrieval";
}

async function callClaude(mode: AskAgentMode, question: string, context: string): Promise<ClaudeAnswer> {
  if (!ANTHROPIC_API_KEY) {
    return {
      answer: mode === "workspace_qa" ? "This is not covered in the available workspace data." : NOT_COVERED,
      sources: [defaultSourceForMode(mode)],
      referenced_candidate_ids: [],
    };
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      temperature: 0,
      top_k: 1,
      max_tokens: 900,
      system: buildSystemPrompt(mode),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Question:\n${question}\n\n${rankingIntentHint(question)}\n\nRetrieved assessment data:\n${context}`,
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText.slice(0, 400)}`);
  }

  const data = await response.json() as { content?: Array<{ type: string; text?: string }> };
  const textBlock = data.content?.find((block) => block.type === "text" && typeof block.text === "string");
  if (!textBlock?.text) {
    throw new Error("Claude returned no text block.");
  }

  const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Claude response contained no JSON object.");
  }

  const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
  const answer = typeof parsed.answer === "string" && parsed.answer.trim()
    ? parsed.answer.trim()
    : NOT_COVERED;
  const sources = canonicalSourceList(parsed.sources);
  const finalSources = sources.length > 0 ? sources : [defaultSourceForMode(mode)];
  const referencedCandidateIds = Array.isArray(parsed.referenced_candidate_ids)
    ? parsed.referenced_candidate_ids.filter((id): id is string => validateUuid(id))
    : [];

  return {
    answer: ensureSourceInAnswer(cleanAnswerForDisplay(answer), finalSources),
    sources: finalSources,
    referenced_candidate_ids: Array.from(new Set(referencedCandidateIds)),
  };
}

async function authenticateHirer(req: Request): Promise<
  | { ok: true; authHeader: string; hirerId: string }
  | { ok: false; response: Response }
> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, response: jsonResponse({ error: "Missing or invalid Authorization header." }, 401) };
  }

  const hirerClient = getHirerClient(authHeader);
  const { data: { user }, error: authError } = await hirerClient.auth.getUser();
  if (authError || !user) {
    return { ok: false, response: jsonResponse({ error: "Unauthorized." }, 401) };
  }

  const serviceClient = getServiceClient();
  const { data: hirer, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id,approved_at")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirer) {
    return { ok: false, response: jsonResponse({ error: "Forbidden. Hirer account required." }, 403) };
  }
  if (!hirer.approved_at) {
    return { ok: false, response: jsonResponse({ error: "Hirer account is pending approval." }, 403) };
  }

  return { ok: true, authHeader, hirerId: hirer.id };
}

async function saveHistory(
  serviceClient: ReturnType<typeof getServiceClient>,
  params: {
    hirerId: string;
    roleId?: string | null;
    candidateId?: string | null;
    mode: AskAgentMode;
    question: string;
    answer: string;
    sources: string[];
    matchedCandidateIds?: string[];
  },
): Promise<void> {
  const { error } = await serviceClient
    .from("candidate_qa_history")
    .insert({
      hirer_id: params.hirerId,
      role_id: params.roleId ?? null,
      candidate_id: params.candidateId ?? null,
      mode: params.mode,
      question: params.question,
      answer: params.answer,
      sources: params.sources,
      matched_candidates: params.matchedCandidateIds?.length ? params.matchedCandidateIds : null,
    });

  if (error) {
    console.error("candidate_qa_history_insert_failed", error.message);
  }
}

function buildCandidateContext(
  candidateId: string,
  candidate: Record<string, unknown> | null,
  assessment: Record<string, unknown> | null,
  queueEntry: Record<string, unknown>,
): string {
  const skills = [
    ...stringList(candidate?.skills),
    ...stringList(candidate?.pending_skills),
  ];
  const secondarySkills = [
    ...stringList(candidate?.secondary_skills),
    ...stringList(candidate?.pending_secondary_skills),
  ];

  const mcqBreakdown = Array.isArray(assessment?.mcq_breakdown)
    ? assessment?.mcq_breakdown
    : [];

  return [
    "MODE: candidate_qa",
    `Candidate label: Candidate A`,
    `Candidate internal_id: ${candidateId}`,
    "",
    "Source: skills profile",
    safeJson({
      primary_skills: skills,
      additional_skills: secondarySkills,
      years_experience: candidate?.years_experience ?? null,
      role_category: candidate?.role_category ?? null,
      work_preference: candidate?.work_preference ?? null,
      what_you_want_next: candidate?.what_you_want_next ?? null,
      domain_experience: candidate?.domain_experience ?? [],
      scale_experience: candidate?.scale_experience ?? null,
      leadership_level: candidate?.leadership_level ?? null,
      trajectory_level: candidate?.trajectory_level ?? null,
    }, 4500),
    "",
    "Source: project profile",
    safeJson({
      extracted_projects: candidate?.extracted_projects ?? [],
      extracted_experience_timeline: candidate?.extracted_experience_timeline ?? [],
    }, 5000),
    "",
    "Source: MCQ",
    safeJson({
      stored_mcq_score: assessment?.mcq_score ?? queueEntry.mcq_score ?? null,
      mcq_answers: assessment?.mcq_answers ?? null,
      mcq_breakdown: mcqBreakdown,
    }, 7000),
    "",
    "Source: voice summary",
    truncate(redactIdentity(String(assessment?.voice_summary ?? "")), 2500) || "No voice summary stored.",
    "",
    "Source: voice transcript",
    truncate(redactIdentity(String(assessment?.raw_transcript ?? "")), 7000) || "No voice transcript stored.",
    "",
    "Source: review queue evidence",
    safeJson({
      stored_requirement_evidence: isRecord(queueEntry.score_reasoning)
        ? (queueEntry.score_reasoning as Record<string, unknown>).skills ?? null
        : null,
      stored_integrity_signals: {
        integrity_score: assessment?.integrity_score ?? null,
        tab_flag_count: assessment?.tab_flag_count ?? 0,
        speed_flagged: assessment?.speed_flagged ?? false,
        screenshot_attempts: assessment?.screenshot_attempts ?? 0,
      },
    }, 4500),
  ].join("\n");
}

function daysUntil(value: string | null | undefined): number | null {
  if (!value) return null;
  const expiresAt = new Date(value).getTime();
  if (!Number.isFinite(expiresAt)) return null;
  return Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000));
}

function buildWorkspaceContext(
  roles: Array<Record<string, unknown>>,
  queueRows: Array<Record<string, unknown>>,
  matches: Array<Record<string, unknown>>,
  selectedRoleId?: string,
): string {
  const roleIds = roles.map((role) => String(role.id));
  const waitingByRole = new Map<string, number>();
  const reviewedByRole = new Map<string, number>();
  for (const row of queueRows) {
    const roleId = String(row.role_id ?? "");
    if (!roleId) continue;
    if (row.hirer_reviewed === true) {
      reviewedByRole.set(roleId, (reviewedByRole.get(roleId) ?? 0) + 1);
    } else {
      waitingByRole.set(roleId, (waitingByRole.get(roleId) ?? 0) + 1);
    }
  }

  const matchesByRole = new Map<string, number>();
  const outreachStatuses = new Map<string, number>();
  for (const match of matches) {
    const roleId = String(match.role_id ?? "");
    if (roleId) matchesByRole.set(roleId, (matchesByRole.get(roleId) ?? 0) + 1);
    const status = String(match.outreach_status ?? "unknown");
    outreachStatuses.set(status, (outreachStatuses.get(status) ?? 0) + 1);
  }

  const roleSummaries = roles.map((role) => {
    const roleId = String(role.id);
    const daysRemaining = daysUntil(String(role.expires_at ?? ""));
    return {
      role_id: roleId,
      title: String(role.title ?? "Untitled role"),
      is_active: role.is_active === true,
      posted_at: typeof role.posted_at === "string" ? role.posted_at : null,
      expires_at: typeof role.expires_at === "string" ? role.expires_at : null,
      days_remaining: daysRemaining,
      expiring_within_2_days: daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 2,
      waiting_review_count: waitingByRole.get(roleId) ?? 0,
      reviewed_count: reviewedByRole.get(roleId) ?? 0,
      match_count: matchesByRole.get(roleId) ?? 0,
      last_hirer_review_at: typeof role.last_hirer_review_at === "string" ? role.last_hirer_review_at : null,
      ghost_job_suspected: role.ghost_job_suspected === true,
      selected: selectedRoleId === roleId,
    };
  });

  const openRoles = roleSummaries.filter((role) => role.is_active);
  const uniqueCandidatesInQueue = new Set(queueRows.map((row) => String(row.candidate_id ?? "")).filter(Boolean));
  const roleTitleById = new Map(roleSummaries.map((role) => [role.role_id, role.title]));
  const waitingQueueRows = queueRows
    .filter((row) => row.hirer_reviewed !== true)
    .sort((a, b) => {
      const aRank = typeof a.rank === "number" ? a.rank : Number.POSITIVE_INFINITY;
      const bRank = typeof b.rank === "number" ? b.rank : Number.POSITIVE_INFINITY;
      if (aRank !== bRank) return aRank - bRank;
      return new Date(String(a.created_at ?? "")).getTime() - new Date(String(b.created_at ?? "")).getTime();
    });
  const queueSnapshotByRole = new Map<string, Array<Record<string, unknown>>>();
  for (const row of waitingQueueRows) {
    const roleId = String(row.role_id ?? "");
    if (!roleId) continue;
    const rows = queueSnapshotByRole.get(roleId) ?? [];
    if (rows.length >= 20) continue;
    rows.push({
      anonymous_label: `Queue #${rows.length + 1}`,
      queue_position: rows.length + 1,
      waiting_since: typeof row.created_at === "string" ? row.created_at : null,
    });
    queueSnapshotByRole.set(roleId, rows);
  }
  const firstWaitingByRole = Array.from(queueSnapshotByRole.entries()).map(([roleId, rows]) => ({
    role_id: roleId,
    title: roleTitleById.get(roleId) ?? "Untitled role",
    first_in_queue: rows[0] ?? null,
    selected: selectedRoleId === roleId,
  }));

  const selectedRoleTitle = selectedRoleId && roleIds.includes(selectedRoleId)
    ? roleSummaries.find((role) => role.role_id === selectedRoleId)?.title ?? "selected role"
    : null;
  const expiringRoles = roleSummaries.filter((role) => role.expiring_within_2_days);
  const queueLines = Array.from(queueSnapshotByRole.entries()).flatMap(([roleId, rows]) => {
    const title = roleTitleById.get(roleId) ?? "Untitled role";
    return rows.map((row) => {
      const waitingSince = typeof row.waiting_since === "string" ? humanDate(row.waiting_since) : "an unknown date";
      return `- ${title}: ${row.anonymous_label} is position ${row.queue_position} and has been waiting since ${waitingSince}.`;
    });
  });
  const roleLines = roleSummaries.map((role) => {
    const status = role.is_active ? "open" : "archived";
    const remaining = role.days_remaining == null
      ? "unknown days remaining"
      : role.days_remaining < 0
        ? "already expired"
        : `${role.days_remaining} day${role.days_remaining === 1 ? "" : "s"} remaining`;
    return `- ${role.title}: ${status}; expires on ${humanDate(role.expires_at)}; ${remaining}; ${role.waiting_review_count} candidate${role.waiting_review_count === 1 ? "" : "s"} waiting for review; ${role.reviewed_count} reviewed; ${role.match_count} match${role.match_count === 1 ? "" : "es"}.`;
  });

  return [
    "MODE: workspace_qa",
    "This context contains operational workspace data for the authenticated hirer. It intentionally does not include candidate names, emails, phone numbers, candidate IDs, role IDs, or candidate identity.",
    selectedRoleTitle
      ? `Selected dashboard role: ${selectedRoleTitle}.`
      : "Selected dashboard role: none.",
    "",
    "Source: workspace summary",
    `Total roles: ${roles.length}.`,
    `Open roles: ${openRoles.length}.`,
    `Archived roles: ${roles.length - openRoles.length}.`,
    `Total candidates waiting for review: ${Array.from(waitingByRole.values()).reduce((sum, count) => sum + count, 0)}.`,
    `Unique candidates in review queues: ${uniqueCandidatesInQueue.size}.`,
    `Total matches: ${matches.length}.`,
    expiringRoles.length > 0
      ? `Roles expiring within 2 days: ${expiringRoles.map((role) => `${role.title} (${role.days_remaining} day${role.days_remaining === 1 ? "" : "s"} remaining)`).join(", ")}.`
      : "No roles expire within 2 days.",
    firstWaitingByRole.length > 0
      ? `First waiting candidate by role: ${firstWaitingByRole.map((item) => `${item.title}: ${item.first_in_queue ? "Queue #1" : "none"}`).join("; ")}.`
      : "No candidates are waiting in review queues.",
    "",
    "Source: roles",
    roleLines.length > 0 ? roleLines.join("\n") : "No roles found.",
    "",
    "Source: review queue",
    `Review queue rows available: ${queueRows.length}.`,
    queueLines.length > 0 ? queueLines.join("\n") : "No candidates are waiting in review queues.",
    "",
    "Source: matches",
    `Total active matches: ${matches.length}.`,
    matchesByRole.size > 0
      ? `Matches by role: ${Array.from(matchesByRole.entries()).map(([roleId, count]) => `${roleTitleById.get(roleId) ?? "Untitled role"} has ${count}`).join("; ")}.`
      : "No active matches are recorded.",
    outreachStatuses.size > 0
      ? `Outreach statuses: ${Array.from(outreachStatuses.entries()).map(([status, count]) => `${status.replace(/_/g, " ")}: ${count}`).join("; ")}.`
      : "No outreach statuses are recorded.",
  ].join("\n");
}

async function handleWorkspaceQa(
  serviceClient: ReturnType<typeof getServiceClient>,
  hirerId: string,
  request: Extract<AskAgentRequest, { mode: "workspace_qa" }>,
): Promise<Response> {
  if (hasDecisionIntent(request.question)) {
    const guardedAnswer = decisionGuardAnswer();
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id ?? null,
      mode: "workspace_qa",
      question: request.question,
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
      matchedCandidateIds: [],
    });
    return jsonResponse({
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
      matched_candidates: [],
    }, 200);
  }

  const { data: roles, error: rolesError } = await serviceClient
    .from("roles")
    .select("id,title,is_active,posted_at,expires_at,last_hirer_review_at,ghost_job_suspected")
    .eq("hirer_id", hirerId)
    .order("posted_at", { ascending: false })
    .limit(200);

  if (rolesError) {
    return jsonResponse({ error: "Failed to fetch workspace roles." }, 500);
  }

  const roleRows = (roles ?? []) as Array<Record<string, unknown>>;
  const roleIds = roleRows.map((role) => String(role.id));
  if (request.role_id && !roleIds.includes(request.role_id)) {
    return jsonResponse({ error: "Selected role not found." }, 404);
  }

  let queueRows: Array<Record<string, unknown>> = [];
  if (roleIds.length > 0) {
    const { data, error } = await serviceClient
      .from("review_queue")
      .select("role_id,candidate_id,hirer_reviewed,rank,created_at")
      .in("role_id", roleIds)
      .limit(2000);
    if (error) {
      return jsonResponse({ error: "Failed to fetch workspace review queue." }, 500);
    }
    queueRows = (data ?? []) as Array<Record<string, unknown>>;
  }

  const { data: matchRows, error: matchesError } = await serviceClient
    .from("matches")
    .select("id,role_id,outreach_status,matched_at")
    .eq("hirer_id", hirerId)
    .is("anonymised_at", null)
    .limit(1000);

  if (matchesError) {
    return jsonResponse({ error: "Failed to fetch workspace matches." }, 500);
  }

  const context = buildWorkspaceContext(
    roleRows,
    queueRows,
    (matchRows ?? []) as Array<Record<string, unknown>>,
    request.role_id,
  );
  const claudeAnswer = await callClaude("workspace_qa", request.question, context);

  await saveHistory(serviceClient, {
    hirerId,
    roleId: request.role_id ?? null,
    mode: "workspace_qa",
    question: request.question,
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
    matchedCandidateIds: [],
  });

  return jsonResponse({
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
    matched_candidates: [],
  }, 200);
}

async function handleCandidateQa(
  serviceClient: ReturnType<typeof getServiceClient>,
  hirerId: string,
  request: Extract<AskAgentRequest, { mode: "candidate_qa" }>,
): Promise<Response> {
  const { data: role, error: roleError } = await serviceClient
    .from("roles")
    .select("id,hirer_id,title")
    .eq("id", request.role_id)
    .single();

  if (roleError || !role || role.hirer_id !== hirerId) {
    return jsonResponse({ error: "Role not found." }, 404);
  }

  const { data: queueEntry, error: queueError } = await serviceClient
    .from("review_queue")
    .select("id,candidate_id,role_id,skills_overlap_count,mcq_score,voice_score,profile_completeness,structured_fit_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory,score_reasoning,evidence_similarity_score,created_at")
    .eq("role_id", request.role_id)
    .eq("candidate_id", request.candidate_id)
    .maybeSingle();

  if (queueError || !queueEntry) {
    return jsonResponse({ error: "Candidate is not available in this hirer's review queue." }, 403);
  }

  if (hasDecisionIntent(request.question)) {
    const guardedAnswer = decisionGuardAnswer();
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id,
      candidateId: request.candidate_id,
      mode: "candidate_qa",
      question: request.question,
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
    });
    return jsonResponse({
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
    }, 200);
  }

  const [{ data: candidate }, { data: assessment }] = await Promise.all([
    serviceClient
      .from("candidates")
      .select("id,role_category,years_experience,skills,pending_skills,secondary_skills,pending_secondary_skills,what_you_want_next,work_preference,extracted_projects,extracted_experience_timeline,domain_experience,scale_experience,leadership_level,trajectory_level")
      .eq("id", request.candidate_id)
      .maybeSingle(),
    serviceClient
      .from("assessments")
      .select("mcq_score,mcq_answers,mcq_breakdown,voice_summary,raw_transcript,voice_red_flags,integrity_score,tab_flag_count,speed_flagged,screenshot_attempts,filler_word_ratio")
      .eq("candidate_id", request.candidate_id)
      .eq("role_id", request.role_id)
      .maybeSingle(),
  ]);

  const context = buildCandidateContext(
    request.candidate_id,
    candidate as Record<string, unknown> | null,
    assessment as Record<string, unknown> | null,
    queueEntry as Record<string, unknown>,
  );

  const claudeAnswer = await callClaude("candidate_qa", request.question, context);
  await saveHistory(serviceClient, {
    hirerId,
    roleId: request.role_id,
    candidateId: request.candidate_id,
    mode: "candidate_qa",
    question: request.question,
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
  });

  return jsonResponse({
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
  }, 200);
}

function overlapSkills(candidateSkills: string[], roleSkills: string[]): string[] {
  const candidateSet = new Set(candidateSkills.map((skill) => skill.toLowerCase()));
  return roleSkills.filter((skill) => candidateSet.has(skill.toLowerCase()));
}

function buildPoolCandidateContext(
  match: Omit<CandidateMatch, "context">,
  roleSkills: string[],
  previousRoleTitle: string | null,
  previousReviewCreatedAt: string | null,
  candidateProfile: Record<string, unknown>,
  assessment: Record<string, unknown> | null,
  queueEntry: Record<string, unknown>,
): string {
  const skills = [
    ...stringList(candidateProfile.skills),
    ...stringList(candidateProfile.pending_skills),
    ...stringList(candidateProfile.secondary_skills),
    ...stringList(candidateProfile.pending_secondary_skills),
  ];

  return [
    `${match.label} [id:${match.id}]`,
    `Prior assessment context: reviewed for "${previousRoleTitle ?? "a previous role"}" ${weeksAgo(previousReviewCreatedAt)}.`,
    "",
    "Source: skills profile",
    safeJson({
      skills,
      overlap_with_new_role_requirements: overlapSkills(skills, roleSkills),
      years_experience: candidateProfile.years_experience ?? null,
      role_category: candidateProfile.role_category ?? null,
      work_preference: candidateProfile.work_preference ?? null,
      domain_experience: candidateProfile.domain_experience ?? [],
      scale_experience: candidateProfile.scale_experience ?? null,
      leadership_level: candidateProfile.leadership_level ?? null,
      trajectory_level: candidateProfile.trajectory_level ?? null,
    }, 2800),
    "",
    "Source: project profile",
    safeJson({
      extracted_projects: candidateProfile.extracted_projects ?? [],
      extracted_experience_timeline: candidateProfile.extracted_experience_timeline ?? [],
    }, 2800),
    "",
    "Source: voice summary",
    truncate(redactIdentity(String(assessment?.voice_summary ?? "")), 1800) || "No voice summary stored.",
    "",
    "Source: voice transcript",
    truncate(redactIdentity(String(assessment?.raw_transcript ?? "")), 2400) || "No voice transcript stored.",
    "",
    "Source: MCQ",
    safeJson({
      stored_mcq_score: assessment?.mcq_score ?? queueEntry.mcq_score ?? null,
      mcq_breakdown: assessment?.mcq_breakdown ?? null,
    }, 2400),
    "",
    "Source: review queue evidence",
    safeJson({
      stored_requirement_evidence: isRecord(queueEntry.score_reasoning)
        ? (queueEntry.score_reasoning as Record<string, unknown>).skills ?? null
        : null,
    }, 2400),
  ].join("\n");
}

async function handlePoolSearch(
  serviceClient: ReturnType<typeof getServiceClient>,
  hirerId: string,
  request: Extract<AskAgentRequest, { mode: "pool_search" }>,
): Promise<Response> {
  const { data: role, error: roleError } = await serviceClient
    .from("roles")
    .select("id,hirer_id,title,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,week_one,private_job_context,jd_embedding,jd_embedding_status,similarity_threshold")
    .eq("id", request.role_id)
    .single();

  if (roleError || !role || role.hirer_id !== hirerId) {
    return jsonResponse({ error: "Role not found." }, 404);
  }

  if (hasDecisionIntent(request.question)) {
    const guardedAnswer = decisionGuardAnswer();
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id,
      mode: "pool_search",
      question: request.question,
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
      matchedCandidateIds: [],
    });
    return jsonResponse({
      answer: guardedAnswer.answer,
      sources: guardedAnswer.sources,
      matched_candidates: [],
    }, 200);
  }

  const roleVector = parseVector((role as Record<string, unknown>).jd_embedding);
  if (!roleVector || (role as Record<string, unknown>).jd_embedding_status !== "ready") {
    const answer = `${NOT_COVERED} Source: role requirements`;
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id,
      mode: "pool_search",
      question: request.question,
      answer,
      sources: ["role_requirements"],
      matchedCandidateIds: [],
    });
    return jsonResponse({ answer, sources: ["role_requirements"], matched_candidates: [] }, 200);
  }

  const { data: previousRoles } = await serviceClient
    .from("roles")
    .select("id,title")
    .eq("hirer_id", hirerId)
    .neq("id", request.role_id)
    .order("created_at", { ascending: false })
    .limit(200);

  const previousRoleIds = (previousRoles ?? []).map((previousRole) => previousRole.id);
  if (previousRoleIds.length === 0) {
    const answer = `${NOT_COVERED} Source: pool retrieval`;
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id,
      mode: "pool_search",
      question: request.question,
      answer,
      sources: ["pool_retrieval"],
      matchedCandidateIds: [],
    });
    return jsonResponse({ answer, sources: ["pool_retrieval"], matched_candidates: [] }, 200);
  }

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  const { data: previousQueueRows, error: queueError } = await serviceClient
    .from("review_queue")
    .select("role_id,candidate_id,created_at,skills_overlap_count,mcq_score,voice_score,score_reasoning,evidence_similarity_score")
    .in("role_id", previousRoleIds)
    .gte("created_at", sixMonthsAgo.toISOString())
    .order("created_at", { ascending: false })
    .limit(250);

  if (queueError) {
    return jsonResponse({ error: "Failed to fetch prior candidate pool." }, 500);
  }

  const latestByCandidate = new Map<string, Record<string, unknown>>();
  for (const row of previousQueueRows ?? []) {
    if (!latestByCandidate.has(row.candidate_id)) {
      latestByCandidate.set(row.candidate_id, row as Record<string, unknown>);
    }
  }

  const roleSkills = [
    ...stringList((role as Record<string, unknown>).required_skills),
    ...stringList((role as Record<string, unknown>).pending_required_skills),
  ];

  const candidatesWithSimilarity: CandidateMatch[] = [];
  const threshold = Math.max(0.6, Number((role as Record<string, unknown>).similarity_threshold ?? 0.6));

  await Promise.all(Array.from(latestByCandidate.entries()).map(async ([candidateId, queueEntry]) => {
    const previousRoleId = String(queueEntry.role_id);
    const previousRole = (previousRoles ?? []).find((item) => item.id === previousRoleId);

    const [{ data: candidate }, { data: application }, { data: assessment }] = await Promise.all([
      serviceClient
        .from("candidates")
        .select("id,role_category,years_experience,skills,pending_skills,secondary_skills,pending_secondary_skills,what_you_want_next,work_preference,extracted_projects,extracted_experience_timeline,domain_experience,scale_experience,leadership_level,trajectory_level,embedding,embedding_status")
        .eq("id", candidateId)
        .maybeSingle(),
      serviceClient
        .from("applications")
        .select("candidate_snapshot,candidate_embedding_snapshot,applied_at")
        .eq("candidate_id", candidateId)
        .eq("role_id", previousRoleId)
        .maybeSingle(),
      serviceClient
        .from("assessments")
        .select("mcq_score,mcq_answers,mcq_breakdown,voice_summary,raw_transcript,integrity_score")
        .eq("candidate_id", candidateId)
        .eq("role_id", previousRoleId)
        .maybeSingle(),
    ]);

    const candidateRecord = (candidate ?? {}) as Record<string, unknown>;
    const applicationRecord = (application ?? {}) as Record<string, unknown>;
    const snapshot = isRecord(applicationRecord.candidate_snapshot)
      ? applicationRecord.candidate_snapshot as Record<string, unknown>
      : null;
    const profile = {
      ...candidateRecord,
      ...(snapshot ?? {}),
    };
    const candidateVector = parseVector(applicationRecord.candidate_embedding_snapshot ?? candidateRecord.embedding);
    const candidateEmbeddingStatus = snapshot
      ? snapshot.embedding_status
      : candidateRecord.embedding_status;

    if (!candidateVector || candidateEmbeddingStatus !== "ready") return;

    const similarity = cosineSimilarity(candidateVector, roleVector);
    if (similarity == null || similarity < threshold) return;

    candidatesWithSimilarity.push({
      id: candidateId,
      label: "",
      similarity_score: Math.round(similarity * 10000) / 10000,
      context: buildPoolCandidateContext(
        { id: candidateId, label: "", similarity_score: similarity },
        roleSkills,
        previousRole?.title ?? null,
        String(queueEntry.created_at ?? ""),
        profile,
        assessment as Record<string, unknown> | null,
        queueEntry,
      ),
    });
  }));

  const topMatches = candidatesWithSimilarity
    .sort((a, b) => b.similarity_score - a.similarity_score)
    .slice(0, 10)
    .map((match, index) => {
      const label = labelFor(index);
      return {
        ...match,
        label,
        context: match.context.replace(` [id:${match.id}]`, `${label} [id:${match.id}]`),
      };
    });

  if (topMatches.length === 0) {
    const answer = `${NOT_COVERED} Source: pool retrieval`;
    await saveHistory(serviceClient, {
      hirerId,
      roleId: request.role_id,
      mode: "pool_search",
      question: request.question,
      answer,
      sources: ["pool_retrieval"],
      matchedCandidateIds: [],
    });
    return jsonResponse({ answer, sources: ["pool_retrieval"], matched_candidates: [] }, 200);
  }

  const context = [
    "MODE: pool_search",
    "Candidate labels below are anonymous retrieval labels only. They are not ranks.",
    "",
    "Source: role requirements",
    safeJson({
      role_title: role.title,
      required_skills: stringList((role as Record<string, unknown>).required_skills),
      pending_required_skills: stringList((role as Record<string, unknown>).pending_required_skills),
      nice_to_have_skills: stringList((role as Record<string, unknown>).nice_to_have_skills),
      pending_nice_to_have_skills: stringList((role as Record<string, unknown>).pending_nice_to_have_skills),
      week_one: role.week_one,
      private_job_context: role.private_job_context,
    }, 3500),
    "",
    "Source: pool retrieval",
    "The following candidates were retrieved from this hirer's prior assessed review_queue rows within the last 6 months and filtered by stored embedding similarity above the configured threshold. Do not mention the similarity score.",
    "",
    topMatches.map((match) => match.context).join("\n\n---\n\n"),
  ].join("\n");

  const claudeAnswer = await callClaude("pool_search", request.question, context);
  const idsFromAnswer = topMatches
    .filter((match) => claudeAnswer.answer.includes(`[id:${match.id}]`) || claudeAnswer.referenced_candidate_ids.includes(match.id))
    .map((match) => match.id);
  const matchedIds = Array.from(new Set(idsFromAnswer));
  const matchedCandidates = topMatches
    .filter((match) => matchedIds.includes(match.id))
    .map((match) => ({
      id: match.id,
      label: match.label,
      similarity_score: match.similarity_score,
    }));

  await saveHistory(serviceClient, {
    hirerId,
    roleId: request.role_id,
    mode: "pool_search",
    question: request.question,
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
    matchedCandidateIds: matchedIds,
  });

  return jsonResponse({
    answer: claudeAnswer.answer,
    sources: claudeAnswer.sources,
    matched_candidates: matchedCandidates,
  }, 200);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const auth = await authenticateHirer(req);
    if (!auth.ok) return auth.response;

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const body = validateRequest(rawBody);
    if (!body) {
      return jsonResponse({ error: "Invalid ask-agent request." }, 400);
    }
    if (body.hirer_id !== auth.hirerId) {
      return jsonResponse({ error: "hirer_id does not match authenticated user." }, 403);
    }

    const serviceClient = getServiceClient();
    if (body.mode === "workspace_qa") {
      return await handleWorkspaceQa(serviceClient, auth.hirerId, body);
    }
    if (body.mode === "candidate_qa") {
      return await handleCandidateQa(serviceClient, auth.hirerId, body);
    }
    return await handlePoolSearch(serviceClient, auth.hirerId, body);
  } catch (error) {
    captureException(error, { functionName: "ask-agent" });
    console.error("ask_agent_failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ error: "Ask agent failed." }, 500);
  }
});
