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

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Returned for mode=update (Requirement 23) */
interface CVExtractOutput {
  skills: string[];
  projects: Array<{ description: string; scale: string | null }>;
  experience_timeline: Array<{ domain: string; years: number }>;
  tech_stack: string[];
  largest_scale: string | null;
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
    },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Claude extraction prompts
// ---------------------------------------------------------------------------

const UPDATE_PROMPT = `You are a CV data extractor. Extract only the following from this CV:
- skills: array of technical skills mentioned
- projects: array of {description: one line max, scale: users/requests/team size if mentioned, otherwise null}
- experience_timeline: array of {domain: string, years: number} — no company names
- tech_stack: array of technologies used
- largest_scale: the biggest system built in one line, or null if not mentioned

Return JSON only. Do not extract or infer name, email, phone, address, nationality, age, gender, photo, or any demographic information. If you cannot find a field, return an empty array or null.`;

const ONBOARDING_PROMPT = `You are a CV data extractor for a hiring platform. Extract the following fields from this CV:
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
- projects: array of {description: one line max, scale: string or null}
- experience_timeline: array of {domain: string, years: number}
- tech_stack: array of technologies used
- largest_scale: the single largest system built, one line or null

Return JSON only. No preamble. No markdown. For fields you cannot find or infer, return null. Do not infer or include photo, nationality, age, gender, marital status, or any demographic data.`;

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
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // 1. Authenticate
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();

  // For onboarding mode, the candidate row may not exist yet — that's fine
  const { data: candidateData } = await serviceClient
    .from("candidates")
    .select("id, cv_version, extracted_experience_timeline")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  // 2. Parse form data
  let formData: FormData;
  try { formData = await req.formData(); }
  catch { return jsonResponse({ error: "Request must be multipart/form-data." }, 400); }

  const cvFile = formData.get("cv");
  if (!cvFile || !(cvFile instanceof File)) {
    return jsonResponse({ error: "cv file is required." }, 400);
  }

  const mimeType = cvFile.type?.split(";")[0].trim().toLowerCase() ?? "";
  const filename = cvFile.name?.toLowerCase() ?? "";
  const isPdf = mimeType === "application/pdf" || filename.endsWith(".pdf");
  if (!isPdf) {
    return jsonResponse({ error: "Only PDF files are accepted." }, 400);
  }

  // mode param — onboarding (default for new candidates) or update
  const mode = (formData.get("mode") as string | null) === "update" ? "update" : "onboarding";

  console.info(`[cv-extract] mode=${mode}, user=${user.id}, candidate=${candidateData?.id ?? "new"}`);

  // 3. Read PDF bytes — never stored
  const pdfBytes = await cvFile.arrayBuffer();
  const pdfBase64 = btoa(String.fromCharCode(...new Uint8Array(pdfBytes)));
  console.info(`[cv-extract] PDF size: ${pdfBytes.byteLength} bytes`);

  // 4. Extract via Claude
  let extracted: CVExtractOutput | CVOnboardingOutput;
  try {
    extracted = await extractFromClaude(pdfBase64, mode);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[cv-extract] Claude extraction failed:", msg);
    return jsonResponse({ error: `Extraction failed: ${msg}` }, 500);
  }

  console.info(`[cv-extract] Extraction complete. Skills: ${extracted.skills.length}, Projects: ${extracted.projects.length}`);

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
      extracted_scale: extracted.largest_scale ?? null,
      extracted_experience_timeline: extracted.experience_timeline,
      updated_at: now.toISOString(),
    };
    if (cooldownUntil) updatePayload.cv_cooldown_until = cooldownUntil;

    const { error: updateError } = await serviceClient
      .from("candidates")
      .update(updatePayload)
      .eq("id", candidateData.id);

    if (updateError) {
      console.error("[cv-extract] Failed to update candidate:", updateError.message);
      return jsonResponse({ error: "Failed to save extracted data." }, 500);
    }
  }

  // 7. Return extracted data for client review
  return jsonResponse(
    {
      extracted,
      cv_version: currentCvVersion + 1,
      cv_cooldown_until: cooldownUntil,
      message: "CV processed. Review the extracted data and confirm to update your profile.",
    },
    200
  );
});

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

/** 48-hour cooldown on re-upload. Requirement 23.5 */
const CV_COOLDOWN_HOURS = 48;

/**
 * Experience bands in order — used to detect inflation.
 * Requirement 23.5: log if experience increases by more than 2 bands.
 */
const EXPERIENCE_BANDS = ["0-2", "3-5", "6-10", "10+"] as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CVExtractOutput {
  skills: string[];
  projects: Array<{ description: string; scale: string | null }>;
  experience_timeline: Array<{ domain: string; years: number }>;
  tech_stack: string[];
  largest_scale: string | null;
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
    },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------

function validateCVExtractOutput(raw: unknown): CVExtractOutput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  // skills — array of strings
  if (!Array.isArray(obj.skills)) return null;
  for (const s of obj.skills) {
    if (typeof s !== "string") return null;
  }

  // projects — array of {description: string, scale: string|null}
  if (!Array.isArray(obj.projects)) return null;
  for (const p of obj.projects) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    const proj = p as Record<string, unknown>;
    if (typeof proj.description !== "string") return null;
    if (proj.scale !== null && typeof proj.scale !== "string") return null;
  }

  // experience_timeline — array of {domain: string, years: number}
  if (!Array.isArray(obj.experience_timeline)) return null;
  for (const e of obj.experience_timeline) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return null;
    const exp = e as Record<string, unknown>;
    if (typeof exp.domain !== "string") return null;
    if (typeof exp.years !== "number" || !Number.isFinite(exp.years)) return null;
  }

  // tech_stack — array of strings
  if (!Array.isArray(obj.tech_stack)) return null;
  for (const t of obj.tech_stack) {
    if (typeof t !== "string") return null;
  }

  // largest_scale — string or null
  if (obj.largest_scale !== null && typeof obj.largest_scale !== "string") return null;

  return {
    skills: obj.skills as string[],
    projects: obj.projects as Array<{ description: string; scale: string | null }>,
    experience_timeline: obj.experience_timeline as Array<{ domain: string; years: number }>,
    tech_stack: obj.tech_stack as string[],
    largest_scale: obj.largest_scale as string | null,
  };
}

// ---------------------------------------------------------------------------
// Claude extraction
// ---------------------------------------------------------------------------

const EXTRACTION_PROMPT = `You are a CV data extractor. Extract only the following from this CV:
- skills: array of technical skills mentioned
- projects: array of {description: one line max, scale: users/requests/team size if mentioned, otherwise null}
- experience_timeline: array of {domain: string, years: number} — no company names
- tech_stack: array of technologies used
- largest_scale: the biggest system built in one line, or null if not mentioned

Return JSON only. Do not extract or infer name, email, phone, address, nationality, age, gender, photo, or any demographic information. If you cannot find a field, return an empty array or null.

Example output:
{
  "skills": ["TypeScript", "PostgreSQL"],
  "projects": [{"description": "Real-time messaging system", "scale": "50k concurrent users"}],
  "experience_timeline": [{"domain": "Backend Engineering", "years": 4}],
  "tech_stack": ["Node.js", "Redis", "AWS"],
  "largest_scale": "50k concurrent users on a real-time messaging platform"
}`;

async function extractFromClaude(pdfBase64: string): Promise<CVExtractOutput> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      max_tokens: 2048,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: pdfBase64,
              },
            },
            {
              type: "text",
              text: EXTRACTION_PROMPT,
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as {
    content: Array<{ type: string; text: string }>;
  };

  const textBlock = data.content?.find((b) => b.type === "text");
  if (!textBlock) throw new Error("Claude returned no text block.");

  // Extract JSON from response — Claude may wrap in markdown fences
  const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Claude response contained no JSON object.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch (e) {
    throw new Error(`Failed to parse Claude JSON: ${e}`);
  }

  const validated = validateCVExtractOutput(parsed);
  if (!validated) {
    throw new Error(`Claude response failed schema validation: ${JSON.stringify(parsed).slice(0, 300)}`);
  }

  return validated;
}

// ---------------------------------------------------------------------------
// Inflation detection
// Requirement 23.5 — log if experience years increase by more than 2 bands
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
    console.warn(
      `CV inflation detected for candidate ${candidateId}: ` +
      `${prevYears}y (band ${EXPERIENCE_BANDS[prevBand]}) → ${newYears}y (band ${EXPERIENCE_BANDS[Math.min(newBand, 3)]})`
    );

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

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Authenticate candidate
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();
  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("id, cv_version, extracted_experience_timeline")
    .eq("auth_user_id", user.id)
    .single();

  if (candidateError || !candidateData) {
    return jsonResponse({ error: "Candidate profile not found. Complete your profile first." }, 404);
  }

  const candidateId: string = candidateData.id;
  const currentCvVersion: number = candidateData.cv_version ?? 0;
  const previousTimeline = (candidateData.extracted_experience_timeline ?? []) as Array<{ domain: string; years: number }>;

  // -------------------------------------------------------------------------
  // 2. Parse multipart form data — PDF only
  // -------------------------------------------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonResponse({ error: "Request must be multipart/form-data." }, 400);
  }

  const cvFile = formData.get("cv");
  if (!cvFile || !(cvFile instanceof File)) {
    return jsonResponse({ error: "cv file is required." }, 400);
  }

  // Validate PDF — check MIME type and filename extension
  const mimeType = cvFile.type?.split(";")[0].trim().toLowerCase() ?? "";
  const filename = cvFile.name?.toLowerCase() ?? "";
  const isPdf = mimeType === "application/pdf" || filename.endsWith(".pdf");

  if (!isPdf) {
    return jsonResponse({ error: "Only PDF files are accepted." }, 400);
  }

  console.info(`[cv-extract] Processing CV for candidate ${candidateId}, current version: ${currentCvVersion}`);

  // -------------------------------------------------------------------------
  // 3. Read PDF bytes and convert to base64 — processed in memory, never stored
  //    Requirement 23.7
  // -------------------------------------------------------------------------
  const pdfBytes = await cvFile.arrayBuffer();
  const pdfBase64 = btoa(String.fromCharCode(...new Uint8Array(pdfBytes)));

  console.info(`[cv-extract] PDF size: ${pdfBytes.byteLength} bytes, sending to Claude`);

  // -------------------------------------------------------------------------
  // 4. Extract structured data via Claude
  //    Requirement 23.2, 23.3
  // -------------------------------------------------------------------------
  let extracted: CVExtractOutput;
  try {
    extracted = await extractFromClaude(pdfBase64);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[cv-extract] Claude extraction failed:", msg);
    return jsonResponse({ error: `Extraction failed: ${msg}` }, 500);
  }

  console.info(
    `[cv-extract] Extraction complete. Skills: ${extracted.skills.length}, ` +
    `Projects: ${extracted.projects.length}, Timeline entries: ${extracted.experience_timeline.length}`
  );

  // -------------------------------------------------------------------------
  // 5. Check for experience inflation on re-upload
  //    Requirement 23.5
  // -------------------------------------------------------------------------
  const isReUpload = currentCvVersion > 0;
  if (isReUpload && previousTimeline.length > 0) {
    await checkAndLogInflation(serviceClient, candidateId, previousTimeline, extracted.experience_timeline);
  }

  // -------------------------------------------------------------------------
  // 6. Update candidates row
  //    - Increment cv_version
  //    - Set cv_cooldown_until = now() + 48h on re-upload only (Req 23.5)
  //    - Store extracted structured data (Req 23.4)
  //    - Never store the raw PDF (Req 23.7)
  // -------------------------------------------------------------------------
  const now = new Date();
  const cooldownUntil = isReUpload
    ? new Date(now.getTime() + CV_COOLDOWN_HOURS * 60 * 60 * 1000).toISOString()
    : null;

  const updatePayload: Record<string, unknown> = {
    cv_version: currentCvVersion + 1,
    extracted_projects: extracted.projects,
    extracted_scale: extracted.largest_scale ?? null,
    extracted_experience_timeline: extracted.experience_timeline,
    updated_at: now.toISOString(),
  };

  if (cooldownUntil) {
    updatePayload.cv_cooldown_until = cooldownUntil;
  }

  // Also merge extracted skills into the candidate's skills array (up to 5)
  // Only pre-populate — candidate reviews and confirms before saving
  // The actual skills update happens when the candidate confirms via profile-upsert

  const { error: updateError } = await serviceClient
    .from("candidates")
    .update(updatePayload)
    .eq("id", candidateId);

  if (updateError) {
    console.error("[cv-extract] Failed to update candidate:", updateError.message);
    return jsonResponse({ error: "Failed to save extracted data." }, 500);
  }

  console.info(`[cv-extract] Candidate ${candidateId} updated. New cv_version: ${currentCvVersion + 1}`);

  // -------------------------------------------------------------------------
  // 7. Return extracted data to client for review
  //    Requirement 23.8 — candidate reviews before confirming
  //    Requirement 23.9 — expose cv_version and cv_cooldown_until
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      extracted: {
        skills: extracted.skills.slice(0, 10), // return up to 10 for candidate to pick from
        projects: extracted.projects,
        experience_timeline: extracted.experience_timeline,
        tech_stack: extracted.tech_stack,
        largest_scale: extracted.largest_scale,
      },
      cv_version: currentCvVersion + 1,
      cv_cooldown_until: cooldownUntil,
      message: "CV processed. Review the extracted data and confirm to update your profile.",
    },
    200
  );
});
