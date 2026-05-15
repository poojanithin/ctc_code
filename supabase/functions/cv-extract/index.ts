/**
 * cv-extract Edge Function
 *
 * POST /cv-extract (multipart/form-data)
 *
 * Form fields:
 *   - cv: File — PDF only
 *
 * Flow:
 *   1. Authenticate candidate (JWT)
 *   2. Validate file type — PDF only
 *   3. Convert PDF bytes to base64 and send to Claude for structured extraction
 *   4. Validate Claude response against CVExtractOutput schema
 *   5. Compare against previous version — log inflation to audit_logs
 *   6. Update candidates row with extracted data, increment cv_version,
 *      set cv_cooldown_until = now() + 48h (only on re-upload, not first upload)
 *   7. Return extracted data to client for review before saving
 *   8. Never store the raw PDF — it is processed in memory only
 *
 * Supports two extraction modes:
 *   - mode=onboarding (default): extracts full profile fields including
 *     first_name, last_name, contact_email, role_category, years_experience,
 *     work_preference, city, portfolio_url, github_url, linkedin_url
 *     (Requirement 24.2)
 *   - mode=update: extracts skills, projects, timeline only (Requirement 23)
 *
 * Requirements: 23.1–23.9, 24.2, 24.3
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CV_COOLDOWN_HOURS = 48;
const EXPERIENCE_BANDS = ["0-2", "3-5", "6-10", "10+"] as const;
const MAX_DOMAIN_EXPERIENCE_YEARS = 25;

const GENERIC_EXTRACTED_VALUES = new Set([
  "all",
  "all skills",
  "all technologies",
  "all tools",
  "combined",
  "everything",
  "general",
  "misc",
  "miscellaneous",
  "multiple",
  "n/a",
  "na",
  "none",
  "not applicable",
  "other",
  "overall",
  "skills",
  "technologies",
  "technology",
  "tools",
  "total",
  "unknown",
  "various",
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Leadership signals extracted from CV */
interface LeadershipSignals {
  team_size_managed: number;
  hired_team: boolean;
  cross_functional: boolean;
  budget_ownership: boolean;
  mentoring: boolean;
  stakeholder_management: boolean;
}

/** Returned for mode=update (Requirement 23) */
interface CVExtractOutput {
  skills: string[];
  projects: Array<{ description: string; scale: string | null }>;
  experience_timeline: Array<{ domain: string; years: number }>;
  tech_stack: string[];
  largest_scale: string | null;
  leadership_evidence: LeadershipSignals;
}

/** Returned for mode=onboarding (Requirement 24) — full profile fields */
interface CVOnboardingOutput extends CVExtractOutput {
  first_name: string | null;
  last_name: string | null;
  contact_email: string | null;
  role_category: string | null;
  years_experience: string | null;
  work_preference: string | null;
  city: string | null;
  portfolio_url: string | null;
  github_url: string | null;
  linkedin_url: string | null;
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

function getCandidateClient(authHeader: string) {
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      ...securityHeaders(),
    },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

function fileExtension(name: string): string | null {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? null;
}

function classifyExtractionError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("claude api error")) return "claude_api_error";
  if (text.includes("schema validation")) return "schema_validation";
  if (text.includes("failed to parse claude json")) return "claude_json_parse";
  if (text.includes("no json object")) return "claude_no_json";
  if (text.includes("no text block")) return "claude_no_text";
  return "extraction_failed";
}

function extractionErrorStatus(message: string): number | null {
  const match = message.match(/claude api error\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

function logCvExtract(event: string, fields: Record<string, unknown>, level: "info" | "error" | "warn" = "info"): void {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------

function validateLeadershipSignals(raw: unknown): LeadershipSignals {
  const defaults: LeadershipSignals = {
    team_size_managed: 0,
    hired_team: false,
    cross_functional: false,
    budget_ownership: false,
    mentoring: false,
    stakeholder_management: false,
  };

  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  return {
    team_size_managed: Math.max(0, parseInt(String(obj.team_size_managed ?? 0), 10) || 0),
    hired_team: !!obj.hired_team,
    cross_functional: !!obj.cross_functional,
    budget_ownership: !!obj.budget_ownership,
    mentoring: !!obj.mentoring,
    stakeholder_management: !!obj.stakeholder_management,
  };
}

function validateCVExtractOutput(raw: unknown): CVExtractOutput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.skills)) return null;
  for (const s of obj.skills) { if (typeof s !== "string") return null; }

  if (!Array.isArray(obj.projects)) return null;
  for (const p of obj.projects) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    const proj = p as Record<string, unknown>;
    if (typeof proj.description !== "string") return null;
    if (proj.scale !== null && typeof proj.scale !== "string") return null;
  }

  if (!Array.isArray(obj.experience_timeline)) return null;
  for (const e of obj.experience_timeline) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return null;
    const exp = e as Record<string, unknown>;
    if (typeof exp.domain !== "string") return null;
    if (typeof exp.years !== "number" || !Number.isFinite(exp.years)) return null;
  }

  if (!Array.isArray(obj.tech_stack)) return null;
  for (const t of obj.tech_stack) { if (typeof t !== "string") return null; }

  if (obj.largest_scale !== null && typeof obj.largest_scale !== "string") return null;

  return {
    skills: obj.skills as string[],
    projects: obj.projects as Array<{ description: string; scale: string | null }>,
    experience_timeline: obj.experience_timeline as Array<{ domain: string; years: number }>,
    tech_stack: obj.tech_stack as string[],
    largest_scale: obj.largest_scale as string | null,
    leadership_evidence: validateLeadershipSignals(obj.leadership_evidence),
  };
}

function validateCVOnboardingOutput(raw: unknown): CVOnboardingOutput | null {
  const base = validateCVExtractOutput(raw);
  if (!base) return null;

  const obj = raw as Record<string, unknown>;

  // All profile fields are nullable — Claude returns null if not found
  const stringOrNull = (v: unknown): string | null =>
    typeof v === "string" ? v : null;

  const VALID_CATEGORIES = ["Engineering","Design","Product","Marketing","Operations","Finance","Other"];
  const VALID_EXPERIENCE = ["0-2","3-5","6-10","10+"];
  const VALID_WORK_PREF = ["Remote","Hybrid","On-site"];

  const role_category = stringOrNull(obj.role_category);
  const years_experience = stringOrNull(obj.years_experience);
  const work_preference = stringOrNull(obj.work_preference);

  return {
    ...base,
    first_name: stringOrNull(obj.first_name),
    last_name: stringOrNull(obj.last_name),
    contact_email: stringOrNull(obj.contact_email),
    role_category: role_category && VALID_CATEGORIES.includes(role_category) ? role_category : null,
    years_experience: years_experience && VALID_EXPERIENCE.includes(years_experience) ? years_experience : null,
    work_preference: work_preference && VALID_WORK_PREF.includes(work_preference) ? work_preference : null,
    city: stringOrNull(obj.city),
    portfolio_url: stringOrNull(obj.portfolio_url),
    github_url: stringOrNull(obj.github_url),
    linkedin_url: stringOrNull(obj.linkedin_url),
  };
}

function normaliseScaleExperience(value: string | null): string | null {
  const text = (value ?? "").toLowerCase();
  if (!text) return null;
  if (text.includes("enterprise") || /[1-9]\d{3,}/.test(text)) return "enterprise";
  if (text.includes("series b") || text.includes("series c") || /[1-9]\d{2}/.test(text)) return "series_b";
  if (text.includes("series a") || text.includes("growth") || text.includes("startup") || /\d{2}/.test(text)) return "growth";
  return "early";
}

function inferLeadershipLevel(signals: LeadershipSignals): string {
  const teamSize = Math.max(signals.team_size_managed || 0, 0);
  if (teamSize >= 8 && (signals.hired_team || signals.budget_ownership || signals.stakeholder_management)) return "senior_leader";
  if (teamSize >= 4 && (signals.hired_team || signals.stakeholder_management || signals.mentoring)) return "manager";
  if (teamSize >= 1 || signals.cross_functional || signals.mentoring) return "tech_lead";
  return "individual";
}

function keyForExtractedValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[._/]+/g, " ")
    .replace(/[^\p{L}\p{N}+#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGenericExtractedValue(value: string): boolean {
  const key = keyForExtractedValue(value);
  if (!key || key.length < 2) return true;
  if (GENERIC_EXTRACTED_VALUES.has(key)) return true;
  if (/^\d+$/.test(key)) return true;
  return false;
}

function isLikelyJobTitle(value: string): boolean {
  const key = keyForExtractedValue(value);
  if (!key.includes(" ")) return false;
  return /\b(engineer|developer|manager|consultant|specialist|lead|architect|administrator|analyst|scientist)$/.test(key);
}

function shouldDiscardExtractedLabel(value: string): boolean {
  return isGenericExtractedValue(value) || isLikelyJobTitle(value);
}

function sanitizeExtractedLabels(values: string[]): { values: string[]; discardedCount: number } {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  let discardedCount = 0;

  for (const raw of values) {
    const value = raw.trim().replace(/\s+/g, " ");
    if (!value || shouldDiscardExtractedLabel(value)) {
      discardedCount++;
      continue;
    }

    const key = keyForExtractedValue(value);
    if (seen.has(key)) {
      discardedCount++;
      continue;
    }

    seen.add(key);
    cleaned.push(value);
  }

  return { values: cleaned, discardedCount };
}

function sanitizeExperienceTimeline(
  timeline: Array<{ domain: string; years: number }>
): { timeline: Array<{ domain: string; years: number }>; discardedCount: number } {
  const byDomain = new Map<string, { domain: string; years: number }>();
  let discardedCount = 0;

  for (const entry of timeline) {
    const domain = entry.domain.trim().replace(/\s+/g, " ");
    if (!domain || shouldDiscardExtractedLabel(domain)) {
      discardedCount++;
      continue;
    }

    const years = Math.min(
      MAX_DOMAIN_EXPERIENCE_YEARS,
      Math.max(0, Math.round(entry.years))
    );
    if (years <= 0) {
      discardedCount++;
      continue;
    }

    const key = keyForExtractedValue(domain);
    const existing = byDomain.get(key);
    if (!existing || years > existing.years) {
      byDomain.set(key, { domain, years });
    } else {
      discardedCount++;
    }
  }

  return { timeline: Array.from(byDomain.values()), discardedCount };
}

function sanitizeExtractedOutput(
  extracted: CVExtractOutput | CVOnboardingOutput
): { skillsDiscardedCount: number; totalDiscardedCount: number } {
  const skills = sanitizeExtractedLabels(extracted.skills);
  const techStack = sanitizeExtractedLabels(extracted.tech_stack);
  const timeline = sanitizeExperienceTimeline(extracted.experience_timeline);

  extracted.skills = skills.values;
  extracted.tech_stack = techStack.values;
  extracted.experience_timeline = timeline.timeline;

  return {
    skillsDiscardedCount: skills.discardedCount,
    totalDiscardedCount: skills.discardedCount + techStack.discardedCount + timeline.discardedCount,
  };
}

// ---------------------------------------------------------------------------
// Claude extraction prompts
// ---------------------------------------------------------------------------

const UPDATE_PROMPT = `You are a CV data extractor. Extract only the following from this CV:
- skills: array of technical skills mentioned
- projects: array of {description: one line max, scale: users/requests/team size if mentioned, otherwise null}
- experience_timeline: array of {domain: string, years: number} — domain is a technical area (e.g. "Backend Engineering", "Mobile Development"), NOT a company name or employer
- tech_stack: array of technologies used
- largest_scale: the biggest system built in one line, or null if not mentioned

Also extract leadership signals as a JSON object:
- leadership_evidence: {
    "team_size_managed": <integer — largest team directly managed or led. Count only direct reports, not org size. 0 if none.>,
    "hired_team": <boolean — did they build or grow a team through hiring?>,
    "cross_functional": <boolean — did they lead or coordinate across multiple functions (product, design, sales, marketing, ops)?>,
    "budget_ownership": <boolean — did they own or manage a budget (infrastructure, hiring, project)?>,
    "mentoring": <boolean — did they mentor, coach, or develop junior team members?>,
    "stakeholder_management": <boolean — did they manage upward (C-suite, board) or externally (clients, partners)?>
  }
Be conservative. Only mark true if there is explicit evidence in the CV. Do not infer. If unclear, return false.

Return JSON only. Do not extract or infer name, email, phone, address, nationality, age, gender, photo, or any demographic information. Do NOT include company names, employer names, university names, or education institution names anywhere in the output — not in projects, not in experience_timeline, not anywhere. If you cannot find a field, return an empty array or null.`;

const ONBOARDING_PROMPT = `You are a CV data extractor for a bias-free hiring platform. Extract the following fields from this CV:
- first_name: string
- last_name: string
- contact_email: string or null
- role_category: one of Engineering, Design, Product, Marketing, Operations, Finance, Other
- years_experience: one of 0-2, 3-5, 6-10, 10+
- skills: array of up to 5 technical or professional skills
- work_preference: one of Remote, Hybrid, On-site, or null if unclear
- city: string or null
- portfolio_url: string or null
- github_url: string or null
- linkedin_url: string or null
- projects: array of {description: one line max describing what was built, scale: string or null}
- experience_timeline: array of {domain: string, years: number} — domain is a technical area (e.g. "Backend Engineering"), NOT a company name
- tech_stack: array of technologies used
- largest_scale: the single largest system built, one line or null

Also extract leadership signals as a JSON object:
- leadership_evidence: {
    "team_size_managed": <integer — largest team directly managed or led. Count only direct reports, not org size. 0 if none.>,
    "hired_team": <boolean — did they build or grow a team through hiring?>,
    "cross_functional": <boolean — did they lead or coordinate across multiple functions (product, design, sales, marketing, ops)?>,
    "budget_ownership": <boolean — did they own or manage a budget (infrastructure, hiring, project)?>,
    "mentoring": <boolean — did they mentor, coach, or develop junior team members?>,
    "stakeholder_management": <boolean — did they manage upward (C-suite, board) or externally (clients, partners)?>
  }
Be conservative. Only mark true if there is explicit evidence in the CV. Do not infer. If unclear, return false.

Return JSON only. No preamble. No markdown. For fields you cannot find or infer, return null.

CRITICAL — do NOT extract or include any of the following anywhere in the output:
- Company names or employer names
- University names or education institution names
- Employment gaps or career breaks
- Candidate photo
- Nationality, age, gender, marital status, or any demographic data
- Writing style signals or formatting choices

These fields introduce unconscious bias and must never appear in the output. If you cannot describe a project or experience without naming a company, describe it by what was built and at what scale instead.`;

async function extractFromClaude(pdfBase64: string, mode: "onboarding" | "update"): Promise<CVExtractOutput | CVOnboardingOutput> {
  const prompt = mode === "onboarding" ? ONBOARDING_PROMPT : UPDATE_PROMPT;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      temperature: 0, // Requirement 36.14: deterministic output for all Claude calls
      top_k: 1,       // Requirement 36.14: deterministic output for all Claude calls
      max_tokens: 2048,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: { type: "base64", media_type: "application/pdf", data: pdfBase64 },
            },
            { type: "text", text: prompt },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as { content: Array<{ type: string; text: string }> };
  const textBlock = data.content?.find((b) => b.type === "text");
  if (!textBlock) throw new Error("Claude returned no text block.");

  const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Claude response contained no JSON object.");

  let parsed: unknown;
  try { parsed = JSON.parse(jsonMatch[0]); }
  catch (e) { throw new Error(`Failed to parse Claude JSON: ${e}`); }

  if (mode === "onboarding") {
    const validated = validateCVOnboardingOutput(parsed);
    if (!validated) throw new Error(`Claude response failed onboarding schema validation: ${JSON.stringify(parsed).slice(0, 300)}`);
    return validated;
  } else {
    const validated = validateCVExtractOutput(parsed);
    if (!validated) throw new Error(`Claude response failed schema validation: ${JSON.stringify(parsed).slice(0, 300)}`);
    return validated;
  }
}

// ---------------------------------------------------------------------------
// Skill normalisation — fuzzy match extracted skills to canonical skills table
// ---------------------------------------------------------------------------

/**
 * Explicit abbreviation map — applied before fuzzy matching.
 * Handles common shorthands that fuzzy matching alone may not catch.
 * Requirement 25.3
 */
const ABBREVIATION_MAP: Record<string, string | null> = {
  "node": "Node.js",
  "nodejs": "Node.js",
  "node js": "Node.js",
  "postgres": "PostgreSQL",
  "postgresql": "PostgreSQL",
  "pg": "PostgreSQL",
  "js": "JavaScript",
  "javascript": "JavaScript",
  "ts": "TypeScript",
  "typescript": "TypeScript",
  "k8s": "Kubernetes",
  "kube": "Kubernetes",
  "react.js": "React",
  "reactjs": "React",
  "vue.js": "Vue",
  "vuejs": "Vue",
  "next": "Next.js",
  "nextjs": "Next.js",
  "mongo": "MongoDB",
  "gcp": "GCP",
  "aws": "AWS",
  "azure": "Azure",
  "docker": "Docker",
  "terraform": "Terraform",
  "graphql": "GraphQL",
  "rest": "REST APIs",
  "rest api": "REST APIs",
  "rest apis": "REST APIs",
  "ci/cd": "CI/CD",
  "cicd": "CI/CD",
  "system design": "System Design",
  "rag": "RAG Systems",
  "rag systems": "RAG Systems",
  "llm": "LLM Pipelines",
  "llm pipelines": "LLM Pipelines",
  "prompt engineering": "Prompt Engineering",
  "vector db": "Vector Databases",
  "vector databases": "Vector Databases",
  "langchain": "LangChain",
  "openai": "OpenAI API",
  "openai api": "OpenAI API",
  "claude": "Claude API",
  "claude api": "Claude API",
  "anthropic api": "Claude API",
  "huggingface": "Hugging Face",
  "hugging face": "Hugging Face",
  "multi-agent": "Multi-Agent Architecture",
  "multi agent": "Multi-Agent Architecture",
  "fine tuning": "Fine-tuning",
  "finetuning": "Fine-tuning",
  // Ambiguous — discard
  "ml": null,
  "ai": null,
  "deep learning": null,
};

/**
 * Compute a similarity score (0–100) between a raw extracted skill and a
 * canonical skill name. Uses a layered approach:
 *   1. Exact match (case-insensitive) → 100
 *   2. One is a substring of the other (normalised) → 90
 *   3. Token overlap ratio → scaled 0–85
 */
function skillSimilarity(raw: string, canonical: string): number {
  const r = raw.toLowerCase().trim();
  const c = canonical.toLowerCase().trim();

  if (r === c) return 100;
  if (c.includes(r) || r.includes(c)) return 90;

  const rTokens = new Set(r.split(/[\s\-_.\/]+/).filter(Boolean));
  const cTokens = new Set(c.split(/[\s\-_.\/]+/).filter(Boolean));

  let overlap = 0;
  for (const t of rTokens) {
    if (cTokens.has(t)) overlap++;
    else {
      for (const ct of cTokens) {
        if (ct.includes(t) || t.includes(ct)) { overlap += 0.7; break; }
      }
    }
  }

  const union = rTokens.size + cTokens.size - overlap;
  if (union === 0) return 0;
  return Math.round((overlap / union) * 85);
}

/**
 * Normalise an array of raw extracted skills against the canonical skills table.
 * 1. Apply abbreviation map first
 * 2. Fuzzy match remainder against skills table
 * 3. Discard below threshold, log to suggested_skills
 *
 * Returns:
 *   - normalisedSkills: canonical skill names (max 5, above threshold)
 *   - discardedCount: number of raw skills with no canonical match
 */
async function normaliseSkills(
  serviceClient: ReturnType<typeof getServiceClient>,
  rawSkills: string[],
  candidateId: string | null,
  threshold = 80
): Promise<{ normalisedSkills: string[]; discardedCount: number }> {
  const sanitized = sanitizeExtractedLabels(rawSkills);
  rawSkills = sanitized.values;
  if (rawSkills.length === 0) return { normalisedSkills: [], discardedCount: sanitized.discardedCount };

  const { data: canonicalRows, error } = await serviceClient
    .from("skills")
    .select("name");

  if (error || !canonicalRows) {
    console.warn("[cv-extract] Could not fetch skills table — returning raw skills as-is:", error?.message);
    return { normalisedSkills: rawSkills.slice(0, 5), discardedCount: sanitized.discardedCount };
  }

  const canonicalNames = canonicalRows.map((r: { name: string }) => r.name);
  const normalisedSkills: string[] = [];
  const discardedRaw: string[] = [];

  for (const raw of rawSkills) {
    const key = raw.toLowerCase().trim();

    if (shouldDiscardExtractedLabel(raw)) {
      console.info(`[cv-extract] Skill discarded before matching: "${raw}"`);
      continue;
    }

    // 1. Check abbreviation map
    if (key in ABBREVIATION_MAP) {
      const mapped = ABBREVIATION_MAP[key];
      if (mapped === null) {
        // Explicitly ambiguous — discard
        console.info(`[cv-extract] Skill explicitly discarded (ambiguous): "${raw}"`);
        discardedRaw.push(raw);
        continue;
      }
      if (!normalisedSkills.includes(mapped)) {
        normalisedSkills.push(mapped);
        console.info(`[cv-extract] Skill mapped via abbreviation: "${raw}" → "${mapped}"`);
      }
      if (normalisedSkills.length >= 5) break;
      continue;
    }

    // 2. Fuzzy match against canonical list
    let bestScore = 0;
    let bestCanonical = "";

    for (const canonical of canonicalNames) {
      const score = skillSimilarity(raw, canonical);
      if (score > bestScore) {
        bestScore = score;
        bestCanonical = canonical;
      }
    }

    if (bestScore >= threshold) {
      if (!normalisedSkills.includes(bestCanonical)) {
        normalisedSkills.push(bestCanonical);
        console.info(`[cv-extract] Skill normalised: "${raw}" → "${bestCanonical}" (score: ${bestScore})`);
      }
    } else {
      discardedRaw.push(raw);
      console.info(`[cv-extract] Skill discarded: "${raw}" (best: "${bestCanonical}", score: ${bestScore})`);
    }

    if (normalisedSkills.length >= 5) break;
  }

  // 3. Log discarded skills to suggested_skills — Requirement 25.7, 25.8
  for (const raw of discardedRaw) {
    await upsertSuggestedSkill(serviceClient, raw, candidateId);
  }

  return { normalisedSkills, discardedCount: sanitized.discardedCount + discardedRaw.length };
}

/**
 * Upsert a discarded skill into suggested_skills.
 * Increments frequency if already exists.
 * Sends admin notification when frequency reaches 5. Requirement 25.9
 */
async function upsertSuggestedSkill(
  serviceClient: ReturnType<typeof getServiceClient>,
  rawSkill: string,
  candidateId: string | null
): Promise<void> {
  try {
    // Upsert — increment frequency on conflict
    const { data, error } = await serviceClient
      .from("suggested_skills")
      .upsert(
        { raw_skill: rawSkill, suggested_by: candidateId, frequency: 1 },
        { onConflict: "raw_skill", ignoreDuplicates: false }
      )
      .select("frequency")
      .single();

    if (error) {
      // If upsert fails (e.g. RLS), try a manual increment
      await serviceClient.rpc("increment_suggested_skill_frequency", { p_raw_skill: rawSkill });
      return;
    }

    // Check if frequency just hit 5 — notify admin
    if (data?.frequency === 5) {
      console.warn(`[cv-extract] Suggested skill "${rawSkill}" reached frequency 5 — admin notification triggered`);
      await notifyAdminSuggestedSkill(rawSkill, 5);
    }
  } catch (err) {
    // Non-fatal — log and continue
    console.warn(`[cv-extract] Failed to log suggested skill "${rawSkill}":`, err instanceof Error ? err.message : String(err));
  }
}

/**
 * Send admin notification when a suggested skill reaches frequency threshold.
 * Uses the notification-worker edge function. Requirement 25.9
 */
async function notifyAdminSuggestedSkill(rawSkill: string, frequency: number): Promise<void> {
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/notification-worker`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        event: "suggested_skill_threshold",
        raw_skill: rawSkill,
        frequency,
      }),
    });
  } catch (err) {
    console.warn("[cv-extract] Admin notification failed (non-fatal):", err instanceof Error ? err.message : String(err));
  }
}

// ---------------------------------------------------------------------------
// Inflation detection — Requirement 23.5
// ---------------------------------------------------------------------------

function totalExperienceYears(timeline: Array<{ domain: string; years: number }>): number {
  return timeline.reduce((sum, e) => sum + e.years, 0);
}

function experienceBandIndex(years: number): number {
  if (years <= 2) return 0;
  if (years <= 5) return 1;
  if (years <= 10) return 2;
  return 3;
}

async function checkAndLogInflation(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  previousTimeline: Array<{ domain: string; years: number }>,
  newTimeline: Array<{ domain: string; years: number }>
): Promise<void> {
  const prevYears = totalExperienceYears(previousTimeline);
  const newYears = totalExperienceYears(newTimeline);
  const prevBand = experienceBandIndex(prevYears);
  const newBand = experienceBandIndex(newYears);

  if (newBand - prevBand > 2) {
    console.warn(`CV inflation detected for candidate ${candidateId}: ${prevYears}y → ${newYears}y`);
    const now = new Date();
    const expiresAt = new Date(now);
    expiresAt.setDate(expiresAt.getDate() + 90);
    await serviceClient.from("audit_logs").insert({
      timestamp: now.toISOString(),
      actor_id: candidateId,
      action_type: "cv_experience_inflation",
      target_entity_id: candidateId,
      metadata: {
        previous_years: prevYears,
        new_years: newYears,
        previous_band: EXPERIENCE_BANDS[prevBand],
        new_band: EXPERIENCE_BANDS[Math.min(newBand, 3)],
        band_increase: newBand - prevBand,
      },
      expires_at: expiresAt.toISOString(),
    });
  }
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }
  const requestId = req.headers.get("x-ctc-request-id") ?? crypto.randomUUID();
  const startedAt = Date.now();

  if (req.method !== "POST") {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      stage: "method",
      method: req.method,
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // 1. Authenticate
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      stage: "auth_header",
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();
  if (authError || !user) {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      stage: "auth_user",
      auth_error: authError?.message ?? null,
      duration_ms: Date.now() - startedAt,
    }, "warn");
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();

  // For onboarding mode, the candidate row may not exist yet — that's fine
  const { data: candidateData, error: candidateFetchError } = await serviceClient
    .from("candidates")
    .select("id, cv_version, extracted_experience_timeline")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (candidateFetchError) {
    logCvExtract("cv_extract_candidate_lookup_failed", {
      request_id: requestId,
      user_id: user.id,
      error_message: candidateFetchError.message,
      duration_ms: Date.now() - startedAt,
    }, "warn");
  }

  // 2. Parse form data
  let formData: FormData;
  try { formData = await req.formData(); }
  catch {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      user_id: user.id,
      candidate_id: candidateData?.id ?? null,
      stage: "form_data",
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "Request must be multipart/form-data." }, 400);
  }

  const cvFile = formData.get("cv");
  if (!cvFile || !(cvFile instanceof File)) {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      user_id: user.id,
      candidate_id: candidateData?.id ?? null,
      stage: "missing_file",
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "cv file is required." }, 400);
  }

  // File size validation — max 10MB
  const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
  if (cvFile.size > MAX_FILE_SIZE) {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      user_id: user.id,
      candidate_id: candidateData?.id ?? null,
      stage: "file_size",
      file_size: cvFile.size,
      file_type: cvFile.type || null,
      file_ext: fileExtension(cvFile.name ?? ""),
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "File too large. Maximum size is 10MB." }, 400);
  }

  const mimeType = cvFile.type?.split(";")[0].trim().toLowerCase() ?? "";
  const filename = cvFile.name?.toLowerCase() ?? "";
  const isPdf = mimeType === "application/pdf" || filename.endsWith(".pdf");
  if (!isPdf) {
    logCvExtract("cv_extract_rejected", {
      request_id: requestId,
      user_id: user.id,
      candidate_id: candidateData?.id ?? null,
      stage: "file_type",
      file_size: cvFile.size,
      file_type: cvFile.type || null,
      file_ext: fileExtension(cvFile.name ?? ""),
      duration_ms: Date.now() - startedAt,
    });
    return jsonResponse({ error: "Only PDF files are accepted." }, 400);
  }

  // mode param — onboarding (default for new candidates) or update
  const mode = (formData.get("mode") as string | null) === "update" ? "update" : "onboarding";

  logCvExtract("cv_extract_started", {
    request_id: requestId,
    user_id: user.id,
    candidate_id: candidateData?.id ?? null,
    mode,
    file_size: cvFile.size,
    file_type: cvFile.type || null,
    file_ext: fileExtension(cvFile.name ?? ""),
  });
  console.info(`[cv-extract] mode=${mode}, user=${user.id}, candidate=${candidateData?.id ?? "new"}`);

  // 3. Read PDF bytes — never stored
  const pdfBytes = await cvFile.arrayBuffer();
  const pdfBase64 = arrayBufferToBase64(pdfBytes);
  logCvExtract("cv_extract_pdf_encoded", {
    request_id: requestId,
    user_id: user.id,
    candidate_id: candidateData?.id ?? null,
    pdf_bytes: pdfBytes.byteLength,
    duration_ms: Date.now() - startedAt,
  });
  console.info(`[cv-extract] PDF size: ${pdfBytes.byteLength} bytes`);

  // 4. Extract via Claude
  let extracted: CVExtractOutput | CVOnboardingOutput;
  try {
    extracted = await extractFromClaude(pdfBase64, mode);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logCvExtract("cv_extract_failed", {
      request_id: requestId,
      user_id: user.id,
      candidate_id: candidateData?.id ?? null,
      stage: "claude_extract",
      error_kind: classifyExtractionError(msg),
      provider_status: extractionErrorStatus(msg),
      duration_ms: Date.now() - startedAt,
    }, "error");
    console.error("[cv-extract] Claude extraction failed:", classifyExtractionError(msg), extractionErrorStatus(msg));
    captureException(err, { functionName: 'cv-extract' });
    return jsonResponse({ error: `Extraction failed: ${msg}` }, 500);
  }

  logCvExtract("cv_extract_claude_completed", {
    request_id: requestId,
    user_id: user.id,
    candidate_id: candidateData?.id ?? null,
    skill_count: extracted.skills.length,
    project_count: extracted.projects.length,
    timeline_count: extracted.experience_timeline.length,
    duration_ms: Date.now() - startedAt,
  });
  console.info(`[cv-extract] Extraction complete. Skills: ${extracted.skills.length}, Projects: ${extracted.projects.length}`);

  const cleanup = sanitizeExtractedOutput(extracted);
  if (cleanup.totalDiscardedCount > 0) {
    console.info(`[cv-extract] Removed ${cleanup.totalDiscardedCount} generic or non-skill extracted values before profile review.`);
  }

  // 4b. Normalise extracted skills against canonical skills table
  //     Discard skills with no canonical match above 80% confidence
  const { normalisedSkills, discardedCount } = await normaliseSkills(serviceClient, extracted.skills, candidateData?.id ?? null);
  extracted.skills = normalisedSkills;
  console.info(`[cv-extract] Skills after normalisation: [${normalisedSkills.join(", ")}], discarded: ${discardedCount}`);

  // 5. Inflation check on re-upload
  const currentCvVersion = candidateData?.cv_version ?? 0;
  const previousTimeline = (candidateData?.extracted_experience_timeline ?? []) as Array<{ domain: string; years: number }>;
  const isReUpload = currentCvVersion > 0;

  if (isReUpload && previousTimeline.length > 0 && candidateData?.id) {
    await checkAndLogInflation(serviceClient, candidateData.id, previousTimeline, extracted.experience_timeline);
  }

  // 6. Update candidate row if it exists (onboarding: row may not exist yet)
  const now = new Date();
  const cooldownUntil = isReUpload
    ? new Date(now.getTime() + CV_COOLDOWN_HOURS * 60 * 60 * 1000).toISOString()
    : null;

  if (candidateData?.id) {
    const updatePayload: Record<string, unknown> = {
      cv_version: currentCvVersion + 1,
      extracted_projects: extracted.projects,
      scale_experience: normaliseScaleExperience(extracted.largest_scale ?? null),
      extracted_experience_timeline: extracted.experience_timeline,
      leadership_level: inferLeadershipLevel(extracted.leadership_evidence),
      updated_at: now.toISOString(),
    };
    if (cooldownUntil) updatePayload.cv_cooldown_until = cooldownUntil;

    const { error: updateError } = await serviceClient
      .from("candidates")
      .update(updatePayload)
      .eq("id", candidateData.id);

    if (updateError) {
      logCvExtract("cv_extract_failed", {
        request_id: requestId,
        user_id: user.id,
        candidate_id: candidateData.id,
        stage: "candidate_update",
        error_kind: "db_update_failed",
        error_message: updateError.message,
        duration_ms: Date.now() - startedAt,
      }, "error");
      console.error("[cv-extract] Failed to update candidate:", updateError.message);
      captureException(updateError, { functionName: 'cv-extract' });
      return jsonResponse({ error: "Failed to save extracted data." }, 500);
    }
  }

  // 7. Return extracted data for client review
  logCvExtract("cv_extract_completed", {
    request_id: requestId,
    user_id: user.id,
    candidate_id: candidateData?.id ?? null,
    mode,
    returned_skill_count: extracted.skills.length,
    discarded_skill_count: cleanup.skillsDiscardedCount + discardedCount,
    updated_existing_candidate: !!candidateData?.id,
    duration_ms: Date.now() - startedAt,
  });
  return jsonResponse(
    {
      extracted,
      cv_version: currentCvVersion + 1,
      cv_cooldown_until: cooldownUntil,
      skills_discarded_count: cleanup.skillsDiscardedCount + discardedCount,
      message: "CV processed. Review the extracted data and confirm to update your profile.",
    },
    200
  );
});
