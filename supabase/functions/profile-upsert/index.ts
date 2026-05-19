/**
 * profile-upsert Edge Function
 *
 * POST /profile — authenticated (requires Authorization: Bearer <user-jwt>)
 *
 * Validates and upserts a candidate's structured profile. Writes public fields
 * to `candidates` (using the user-scoped client so RLS enforces own-row access)
 * and writes identity fields (last_name, contact_email) to `candidate_identity`
 * using the service-role client (required because the candidate_id FK must be
 * resolved before the identity row can be upserted).
 *
 * Requirements: 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 16.1
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isProfileComplete, validateProfileBody } from "./validation.ts";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";
import {
  fetchCanonicalSkillNames,
  normalizeSkillList,
  recordSuggestedSkills,
} from "../_shared/skill-normalizer.ts";
import {
  buildCandidateEmbeddingDocument,
  EMBEDDING_DOCUMENT_VERSION,
  sha256Hex,
} from "../_shared/embedding-documents.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const MAX_DOMAIN_EXPERIENCE_YEARS = 25;

const GENERIC_PROFILE_VALUES = new Set([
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

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * User-scoped client — uses the anon key + the caller's JWT.
 * RLS policies on `candidates` enforce that the user can only write their own row.
 */
function getUserClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used only for `candidate_identity` upsert where we need to resolve the
 * candidate_id FK before the identity row can be written.
 */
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
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", ...securityHeaders() },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

function keyForProfileValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[._/]+/g, " ")
    .replace(/[^\p{L}\p{N}+#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGenericProfileValue(value: string): boolean {
  const key = keyForProfileValue(value);
  if (!key || key.length < 2) return true;
  if (GENERIC_PROFILE_VALUES.has(key)) return true;
  if (/^\d+$/.test(key)) return true;
  return false;
}

function shouldDropProfileLabel(value: string): boolean {
  return isGenericProfileValue(value);
}

function sanitizeProfileLabels(values: string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const raw of values) {
    const value = raw.trim().replace(/\s+/g, " ");
    if (!value || shouldDropProfileLabel(value)) continue;

    const key = keyForProfileValue(value);
    if (seen.has(key)) continue;

    seen.add(key);
    cleaned.push(value);
  }

  return cleaned;
}

function sanitizeExperienceTimeline(
  timeline: Array<{ domain: string; years: number }>
): Array<{ domain: string; years: number }> {
  const byDomain = new Map<string, { domain: string; years: number }>();

  for (const entry of timeline) {
    const domain = entry.domain.trim().replace(/\s+/g, " ");
    if (!domain || shouldDropProfileLabel(domain)) continue;

    const years = Math.min(
      MAX_DOMAIN_EXPERIENCE_YEARS,
      Math.max(0, Math.round(entry.years))
    );
    if (years <= 0) continue;

    const key = keyForProfileValue(domain);
    const existing = byDomain.get(key);
    if (!existing || years > existing.years) {
      byDomain.set(key, { domain, years });
    }
  }

  return Array.from(byDomain.values());
}

async function regenerateCandidateEmbedding(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<{ ok: true; sourceHash: string } | { ok: false; error: string }> {
  const { data: candidate, error: fetchError } = await serviceClient
    .from("candidates")
    .select("role_category,skills,pending_skills,secondary_skills,pending_secondary_skills,years_experience,work_preference,location_flexibility,requires_visa_sponsorship,what_you_want_next,extracted_projects,extracted_experience_timeline,category_fields,domain_experience,scale_experience,leadership_level,trajectory_level")
    .eq("id", candidateId)
    .single();

  if (fetchError || !candidate) {
    return { ok: false, error: "Failed to read candidate for embedding." };
  }

  const embeddingText = buildCandidateEmbeddingDocument(candidate as Record<string, unknown>);
  const sourceHash = await sha256Hex(embeddingText);

  await serviceClient
    .from("candidates")
    .update({
      embedding_status: "pending",
      embedding_source_hash: sourceHash,
      embedding_error: null,
      embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
    })
    .eq("id", candidateId);

  const res = await fetch(`${SUPABASE_URL}/functions/v1/embed-text`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      text: embeddingText,
      target_table: "candidates",
      target_id: candidateId,
      column: "embedding",
      source_hash: sourceHash,
      document_version: EMBEDDING_DOCUMENT_VERSION,
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    return { ok: false, error: body.error ?? "Failed to generate candidate embedding." };
  }

  return { ok: true, sourceHash };
}

async function ensureCandidateAccountProfile(
  serviceClient: ReturnType<typeof getServiceClient>,
  authUserId: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("account_type,deactivated_at")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (profileError) {
    console.error("profiles lookup error:", profileError.message);
    captureException(profileError, { functionName: 'profile-upsert' });
    return { ok: false, status: 500, error: "Failed to verify account type." };
  }

  if (profile?.deactivated_at) {
    return { ok: false, status: 403, error: "This account has been deactivated." };
  }

  if (profile?.account_type && profile.account_type !== "candidate") {
    return { ok: false, status: 403, error: "This account is not a candidate account." };
  }

  if (profile?.account_type === "candidate") {
    return { ok: true };
  }

  const { data: hirer, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (hirerError) {
    console.error("hirers lookup error:", hirerError.message);
    captureException(hirerError, { functionName: 'profile-upsert' });
    return { ok: false, status: 500, error: "Failed to verify account type." };
  }

  if (hirer?.id) {
    return { ok: false, status: 403, error: "This account is not a candidate account." };
  }

  const { error: insertError } = await serviceClient
    .from("profiles")
    .insert({ auth_user_id: authUserId, account_type: "candidate" });

  if (insertError) {
    console.error("profiles insert error:", insertError.message);
    captureException(insertError, { functionName: 'profile-upsert' });
    return { ok: false, status: 500, error: "Failed to initialise candidate account." };
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Authenticate — extract user JWT from Authorization header
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  // Verify the JWT and get the authenticated user's ID
  const userClient = getUserClient(authHeader);
  const { data: { user }, error: authError } = await userClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const authUserId = user.id;
  const serviceClient = getServiceClient();

  const accountProfile = await ensureCandidateAccountProfile(serviceClient, authUserId);
  if (!accountProfile.ok) {
    return jsonResponse({ error: accountProfile.error }, accountProfile.status);
  }

  // -------------------------------------------------------------------------
  // 2. Parse and validate request body
  // -------------------------------------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateProfileBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const body = validation.body;

  // -------------------------------------------------------------------------
  // 2b. Normalize typed skills against canonical skills.
  //     Unknown skills are preserved in pending_* fields and suggested_skills.
  // -------------------------------------------------------------------------
  const serviceClientForSkills = serviceClient;
  let canonicalSkillNames: string[];
  try {
    canonicalSkillNames = await fetchCanonicalSkillNames(serviceClientForSkills);
  } catch (err) {
    console.error("skills lookup error:", err instanceof Error ? err.message : String(err));
    captureException(err, { functionName: 'profile-upsert' });
    return jsonResponse({ error: "Failed to validate skills." }, 500);
  }

  const primarySkillInput = sanitizeProfileLabels(body.skills);
  if (primarySkillInput.length === 0) {
    return jsonResponse(
      { error: "Please add at least one specific skill before saving your profile." },
      400
    );
  }

  const secondarySkillInput = sanitizeProfileLabels(body.secondary_skills ?? []);
  const extractedExperienceTimeline = body.extracted_experience_timeline !== undefined && body.extracted_experience_timeline !== null
    ? sanitizeExperienceTimeline(body.extracted_experience_timeline as Array<{ domain: string; years: number }>)
    : undefined;

  const normalizedPrimary = normalizeSkillList(primarySkillInput, canonicalSkillNames, 5);
  const normalizedSecondary = normalizeSkillList(
    secondarySkillInput,
    canonicalSkillNames,
    8,
    normalizedPrimary.canonical
  );

  const primaryLower = new Set([
    ...normalizedPrimary.canonical,
    ...normalizedPrimary.pending,
  ].map((s) => s.toLowerCase().trim()));
  const overlapping = [
    ...normalizedSecondary.canonical,
    ...normalizedSecondary.pending,
  ].filter((s) => primaryLower.has(s.toLowerCase().trim()));

  if (overlapping.length > 0) {
    return jsonResponse(
      {
        error: `These skills are already in primary skills and cannot be in secondary: ${overlapping.join(", ")}.`,
      },
      400
    );
  }

  // -------------------------------------------------------------------------
  // 3. Upsert into `candidates` — user-scoped client (RLS enforces own row)
  //    ON CONFLICT on auth_user_id → UPDATE
  // -------------------------------------------------------------------------
  const profileComplete = isProfileComplete(body);

  // Auto-assign region from country via regions lookup — Requirement 32.8
  const { data: regionData } = await serviceClientForSkills
    .from("regions")
    .select("region")
    .eq("country", body.country.trim())
    .single();
  const region = regionData?.region ?? "Other";

  const candidatePayload = {
    auth_user_id: authUserId,
    first_name: body.first_name.trim(),
    role_category: body.role_category,
    years_experience: body.years_experience,
    skills: normalizedPrimary.canonical,
    pending_skills: normalizedPrimary.pending,
    raw_skills_text: normalizedPrimary.rawText || null,
    what_you_want_next: body.what_you_want_next,
    work_preference: body.work_preference,
    city: body.city.trim(),
    country: body.country.trim(),
    region,
    location_flexibility: body.location_flexibility,
    requires_visa_sponsorship: body.requires_visa_sponsorship,
    category_fields: body.category_fields,
    profile_complete: profileComplete,
    last_active_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...(body.portfolio_url ? { portfolio_url: body.portfolio_url } : {}),
    ...(body.github_url ? { github_url: body.github_url } : {}),
    ...(body.linkedin_url ? { linkedin_url: body.linkedin_url } : {}),
    // extracted_projects: persist if provided, otherwise leave unchanged
    ...(body.extracted_projects !== undefined ? { extracted_projects: body.extracted_projects } : {}),
    // secondary_skills: persist if provided, otherwise leave unchanged
    ...(body.secondary_skills !== undefined ? {
      secondary_skills: normalizedSecondary.canonical,
      pending_secondary_skills: normalizedSecondary.pending,
      raw_secondary_skills_text: normalizedSecondary.rawText || null,
    } : {}),
    // Scoring fields
    ...(extractedExperienceTimeline !== undefined ? { extracted_experience_timeline: extractedExperienceTimeline } : {}),
    ...(body.domain_experience !== undefined ? { domain_experience: body.domain_experience } : {}),
    ...(body.scale_experience !== undefined ? {
      scale_experience: body.scale_experience || null,
    } : {}),
    ...(body.leadership_level !== undefined ? { leadership_level: body.leadership_level } : {}),
    ...(body.trajectory_level !== undefined ? { trajectory_level: body.trajectory_level } : {}),
  };

  const { data: candidateData, error: candidateError } = await userClient
    .from("candidates")
    .upsert(candidatePayload, { onConflict: "auth_user_id" })
    .select("id")
    .single();

  if (candidateError || !candidateData) {
    console.error("candidates upsert error:", candidateError?.message, candidateError?.code, candidateError?.details);
    captureException(candidateError, { functionName: 'profile-upsert' });
    return jsonResponse({ error: `Failed to save profile: ${candidateError?.message ?? 'unknown error'}` }, 500);
  }

  const candidateId: string = candidateData.id;

  await recordSuggestedSkills(serviceClientForSkills, normalizedPrimary.pending, {
    candidateId,
    source: "candidate_primary",
  });
  await recordSuggestedSkills(serviceClientForSkills, normalizedSecondary.pending, {
    candidateId,
    source: "candidate_secondary",
  });

  // -------------------------------------------------------------------------
  // 4. Upsert into `candidate_identity` — service-role client
  //    ON CONFLICT on candidate_id → UPDATE
  //    (RLS on candidate_identity requires candidate_id FK; we use service role
  //    here because the user-scoped client cannot resolve the candidate_id
  //    before the candidates row exists, and the identity upsert must be atomic
  //    with the candidates upsert.)
  // -------------------------------------------------------------------------
  const identityPayload = {
    candidate_id: candidateId,
    last_name: body.last_name.trim(),
    contact_email: body.contact_email.trim(),
  };

  const { error: identityError } = await serviceClient
    .from("candidate_identity")
    .upsert(identityPayload, { onConflict: "candidate_id" });

  if (identityError) {
    console.error("candidate_identity upsert error:", identityError.message);
    captureException(identityError, { functionName: 'profile-upsert' });
    return jsonResponse({ error: "Failed to save identity details." }, 500);
  }

  // -------------------------------------------------------------------------
  // 5. Generate a fresh candidate embedding before returning success.
  //    Matching only uses rows with embedding_status='ready', so profile edits
  //    cannot leave stale vectors active.
  // -------------------------------------------------------------------------
  let embeddingStatus: "not_required" | "ready" | "failed" = "not_required";
  if (profileComplete) {
    const embeddingResult = await regenerateCandidateEmbedding(serviceClient, candidateId);
    if (!embeddingResult.ok) {
      embeddingStatus = "failed";
      return jsonResponse(
        {
          error: "Profile saved, but embedding generation failed. Please try saving again.",
          details: embeddingResult.error,
          profile_complete: profileComplete,
          embedding_status: embeddingStatus,
        },
        502
      );
    }
    embeddingStatus = "ready";
  } else {
    await serviceClient
      .from("candidates")
      .update({
        embedding_status: "pending",
        embedding_error: null,
        embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
      })
      .eq("id", candidateId);
  }

  // -------------------------------------------------------------------------
  // 6. Return success
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      message: "Profile saved.",
      profile_complete: profileComplete,
      skills: normalizedPrimary.canonical,
      pending_skills: normalizedPrimary.pending,
      secondary_skills: normalizedSecondary.canonical,
      pending_secondary_skills: normalizedSecondary.pending,
      embedding_status: embeddingStatus,
    },
    200
  );
});
