/**
 * role-update Edge Function
 *
 * Updates an existing role through the backend so skill normalization and
 * jd_embedding regeneration stay consistent with role creation.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import {
  fetchCanonicalSkillNames,
  normalizeSkillList,
  recordSuggestedSkills,
} from "../_shared/skill-normalizer.ts";
import {
  buildRoleEmbeddingDocument,
  EMBEDDING_DOCUMENT_VERSION,
  sha256Hex,
} from "../_shared/embedding-documents.ts";
import {
  DOMAIN_VALUES,
  LEADERSHIP_LEVELS,
  SCALE_VALUES,
  TRAJECTORY_LEVELS,
  isDomainValue,
  isLeadershipLevel,
  isScaleValue,
  isTrajectoryLevel,
} from "../_shared/matching-constants.ts";
import {
  inferRankingPresetForCategory,
  isRankingPreset,
} from "../_shared/ranking-presets.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const REQUIRED_SKILLS_MAX = 8;
const NICE_TO_HAVE_SKILLS_MAX = 8;
const PRIVATE_CONTEXT_MIN = 500;
const PRIVATE_CONTEXT_MAX = 1000;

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
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(),
      ...securityHeaders(),
    },
  });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

async function authenticateHirer(authHeader: string | null): Promise<{ hirerId: string } | Response> {
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const hirerClient = getHirerClient(authHeader);
  const { data: { user }, error } = await hirerClient.auth.getUser();
  if (error || !user) return jsonResponse({ error: "Unauthorized." }, 401);

  const serviceClient = getServiceClient();
  const { data: hirer, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id,approved_at")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirer?.id) return jsonResponse({ error: "Forbidden. Only hirers can update roles." }, 403);
  if (!hirer.approved_at) return jsonResponse({ error: "Hirer account is pending admin approval." }, 403);
  return { hirerId: hirer.id as string };
}

async function regenerateRoleEmbedding(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: role, error } = await serviceClient
    .from("roles")
    .select("title,category,week_one,private_job_context,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,experience_needed,work_preference,who_can_apply,visa_sponsorship_available,relocation_support_available,team_size,voice_question,domain_requirements,scale_requirement,leadership_requirement,trajectory_requirement")
    .eq("id", roleId)
    .single();

  if (error || !role) return { ok: false, error: "Failed to read role for embedding." };

  const embeddingText = buildRoleEmbeddingDocument(role as Record<string, unknown>);
  const sourceHash = await sha256Hex(embeddingText);

  await serviceClient
    .from("roles")
    .update({
      jd_embedding_status: "pending",
      jd_embedding_source_hash: sourceHash,
      jd_embedding_error: null,
      jd_embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
    })
    .eq("id", roleId);

  const res = await fetch(`${SUPABASE_URL}/functions/v1/embed-text`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      text: embeddingText,
      target_table: "roles",
      target_id: roleId,
      column: "jd_embedding",
      source_hash: sourceHash,
      document_version: EMBEDDING_DOCUMENT_VERSION,
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    return { ok: false, error: body.error ?? "Failed to generate role embedding." };
  }

  return { ok: true };
}

async function rerankUnreviewedCandidates(roleId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/matching-engine`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      trigger: "role_update",
      role_id: roleId,
    }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    return { ok: false, error: body.error ?? "Failed to rerank unreviewed candidates." };
  }

  return { ok: true };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders() });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authResult = await authenticateHirer(req.headers.get("Authorization"));
  if (authResult instanceof Response) return authResult;
  const { hirerId } = authResult;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (!isNonEmptyString(body.role_id)) return jsonResponse({ error: "role_id is required." }, 400);
  if (!isNonEmptyString(body.title)) return jsonResponse({ error: "title is required." }, 400);
  if (!isNonEmptyString(body.category)) return jsonResponse({ error: "category is required." }, 400);
  if (!isNonEmptyString(body.week_one)) return jsonResponse({ error: "week_one is required." }, 400);
  if (!isNonEmptyString(body.experience_needed)) return jsonResponse({ error: "experience_needed is required." }, 400);
  if (!isNonEmptyString(body.work_preference)) return jsonResponse({ error: "work_preference is required." }, 400);
  if (!isNonEmptyString(body.city)) return jsonResponse({ error: "city is required." }, 400);
  if (!isNonEmptyString(body.country)) return jsonResponse({ error: "country is required." }, 400);
  if (!isNonEmptyString(body.team_size)) return jsonResponse({ error: "team_size is required." }, 400);
  if (!Array.isArray(body.required_skills) || body.required_skills.length < 1) {
    return jsonResponse({ error: "required_skills must contain at least one skill." }, 400);
  }
  if (body.required_skills.length > REQUIRED_SKILLS_MAX) {
    return jsonResponse({ error: `required_skills can have at most ${REQUIRED_SKILLS_MAX} items.` }, 400);
  }
  if (Array.isArray(body.nice_to_have_skills) && body.nice_to_have_skills.length > NICE_TO_HAVE_SKILLS_MAX) {
    return jsonResponse({ error: `nice_to_have_skills can have at most ${NICE_TO_HAVE_SKILLS_MAX} items.` }, 400);
  }
  if (!isNonEmptyString(body.private_job_context)) {
    return jsonResponse({ error: "private_job_context is required for AI matching." }, 400);
  }
  const privateContext = body.private_job_context.trim();
  if (privateContext.length < PRIVATE_CONTEXT_MIN) {
    return jsonResponse({ error: `private_job_context must be at least ${PRIVATE_CONTEXT_MIN} characters.` }, 400);
  }
  if (privateContext.length > PRIVATE_CONTEXT_MAX) {
    return jsonResponse({ error: `private_job_context must not exceed ${PRIVATE_CONTEXT_MAX} characters.` }, 400);
  }
  const salaryMin = Number(body.salary_min);
  const salaryMax = Number(body.salary_max);
  if (!Number.isFinite(salaryMin) || salaryMin <= 0) {
    return jsonResponse({ error: "salary_min must be a positive number." }, 400);
  }
  if (!Number.isFinite(salaryMax) || salaryMax <= 0) {
    return jsonResponse({ error: "salary_max must be a positive number." }, 400);
  }
  if (salaryMax < salaryMin) {
    return jsonResponse({ error: "salary_max must be greater than or equal to salary_min." }, 400);
  }
  if (body.domain_requirements !== undefined && body.domain_requirements !== null) {
    if (!Array.isArray(body.domain_requirements)) {
      return jsonResponse({ error: "domain_requirements must be an array." }, 400);
    }
    if (body.domain_requirements.length > 5) {
      return jsonResponse({ error: "domain_requirements can have at most 5 items." }, 400);
    }
    const seenDomains = new Set<string>();
    for (let i = 0; i < body.domain_requirements.length; i++) {
      const entry = body.domain_requirements[i] as Record<string, unknown>;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return jsonResponse({ error: `domain_requirements[${i}] must be an object with { domain, priority, required }.` }, 400);
      }
      if (!isDomainValue(entry.domain)) {
        return jsonResponse({ error: `domain_requirements[${i}].domain must be one of: ${DOMAIN_VALUES.join(", ")}.` }, 400);
      }
      if (seenDomains.has(entry.domain)) {
        return jsonResponse({ error: `domain_requirements contains duplicate domain: ${entry.domain}.` }, 400);
      }
      seenDomains.add(entry.domain);
      if (entry.priority !== "primary" && entry.priority !== "secondary") {
        return jsonResponse({ error: `domain_requirements[${i}].priority must be primary or secondary.` }, 400);
      }
      if (typeof entry.required !== "boolean") {
        return jsonResponse({ error: `domain_requirements[${i}].required must be a boolean.` }, 400);
      }
    }
  }
  if (body.scale_requirement !== undefined && body.scale_requirement !== null && !isScaleValue(body.scale_requirement)) {
    return jsonResponse({ error: `scale_requirement must be one of: ${SCALE_VALUES.join(", ")}.` }, 400);
  }
  if (body.leadership_requirement !== undefined && body.leadership_requirement !== null && !isLeadershipLevel(body.leadership_requirement)) {
    return jsonResponse({ error: `leadership_requirement must be one of: ${LEADERSHIP_LEVELS.join(", ")}.` }, 400);
  }
  if (body.trajectory_requirement !== undefined && body.trajectory_requirement !== null && !isTrajectoryLevel(body.trajectory_requirement)) {
    return jsonResponse({ error: `trajectory_requirement must be one of: ${TRAJECTORY_LEVELS.join(", ")}.` }, 400);
  }
  if (body.ranking_preset !== undefined && body.ranking_preset !== null && !isRankingPreset(body.ranking_preset)) {
    return jsonResponse({ error: "ranking_preset must be one of: default, technical." }, 400);
  }

  const serviceClient = getServiceClient();
  const roleId = body.role_id.trim();

  const { data: existingRole, error: roleLookupError } = await serviceClient
    .from("roles")
    .select("id,hirer_id")
    .eq("id", roleId)
    .single();

  if (roleLookupError || !existingRole) return jsonResponse({ error: "Role not found." }, 404);
  if (existingRole.hirer_id !== hirerId) return jsonResponse({ error: "Forbidden. This role belongs to another hirer." }, 403);

  const canonicalSkillNames = await fetchCanonicalSkillNames(serviceClient);
  const normalizedRequired = normalizeSkillList(body.required_skills as string[], canonicalSkillNames, REQUIRED_SKILLS_MAX);
  const niceToHaveSkills = Array.isArray(body.nice_to_have_skills) ? body.nice_to_have_skills as string[] : [];
  const normalizedNice = normalizeSkillList(niceToHaveSkills, canonicalSkillNames, NICE_TO_HAVE_SKILLS_MAX, normalizedRequired.canonical);

  const { data: regionData } = await serviceClient
    .from("regions")
    .select("region")
    .eq("country", body.country.trim())
    .single();

  const updatePayload = {
    title: body.title.trim(),
    category: body.category,
    ranking_preset: isRankingPreset(body.ranking_preset)
      ? body.ranking_preset
      : inferRankingPresetForCategory(String(body.category)),
    week_one: body.week_one.trim(),
    experience_needed: body.experience_needed,
    work_preference: body.work_preference,
    city: body.city.trim(),
    country: body.country.trim(),
    region: regionData?.region ?? "Other",
    currency: body.currency ?? "AED",
    who_can_apply: body.who_can_apply ?? "anyone",
    visa_sponsorship_available: Boolean(body.visa_sponsorship_available),
    relocation_support_available: Boolean(body.relocation_support_available),
    salary_min: salaryMin,
    salary_max: salaryMax,
    team_size: body.team_size.trim(),
    required_skills: normalizedRequired.canonical,
    pending_required_skills: normalizedRequired.pending,
    raw_required_skills_text: normalizedRequired.rawText || null,
    nice_to_have_skills: normalizedNice.canonical,
    pending_nice_to_have_skills: normalizedNice.pending,
    raw_nice_to_have_skills_text: normalizedNice.rawText || null,
    private_job_context: privateContext,
    domain_requirements: body.domain_requirements ?? [],
    scale_requirement: body.scale_requirement ?? "growth",
    leadership_requirement: body.leadership_requirement ?? "individual",
    trajectory_requirement: body.trajectory_requirement ?? "ic_lead",
    updated_at: new Date().toISOString(),
  };

  const { error: updateError } = await serviceClient
    .from("roles")
    .update(updatePayload)
    .eq("id", roleId);

  if (updateError) return jsonResponse({ error: `Failed to update role: ${updateError.message}` }, 500);

  await recordSuggestedSkills(serviceClient, normalizedRequired.pending, { roleId, source: "role_required" });
  await recordSuggestedSkills(serviceClient, normalizedNice.pending, { roleId, source: "role_nice_to_have" });

  const embeddingResult = await regenerateRoleEmbedding(serviceClient, roleId);
  if (!embeddingResult.ok) {
    return jsonResponse({
      error: "Role updated, but embedding generation failed. Please save again.",
      details: embeddingResult.error,
      embedding_status: "failed",
    }, 502);
  }

  const rerankResult = await rerankUnreviewedCandidates(roleId);
  if (!rerankResult.ok) {
    return jsonResponse({
      error: "Role updated, but unreviewed candidates could not be reranked. Please save again.",
      details: rerankResult.error,
      embedding_status: "ready",
    }, 502);
  }

  return jsonResponse({
    status: "ok",
    role_id: roleId,
    required_skills: normalizedRequired.canonical,
    pending_required_skills: normalizedRequired.pending,
    nice_to_have_skills: normalizedNice.canonical,
    pending_nice_to_have_skills: normalizedNice.pending,
    embedding_status: "ready",
    rerank_status: "ready",
  }, 200);
});
