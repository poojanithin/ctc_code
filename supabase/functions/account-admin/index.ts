/**
 * account-admin Edge Function
 *
 * Admin-only endpoint. Activates/deactivates accounts and reviews suggested
 * skills from one backend endpoint.
 *
 * POST /account-admin
 * Authorization: Bearer <admin JWT or service-role-key>
 *
 * Body:
 * {
 *   action: "list" | "activate" | "deactivate" |
 *           "list_suggested_skills" | "approve_skill" | "reject_skill" |
 *           "list_assessment_questions" | "approve_question" | "deactivate_question",
 *   email?: string,
 *   auth_user_id?: string,
 *   reason?: string,
 *   actor?: string
 * }
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import {
  buildCandidateEmbeddingDocument,
  buildRoleEmbeddingDocument,
  defaultCanonicalSkillName,
  EMBEDDING_DOCUMENT_VERSION,
  sha256Hex,
} from "../_shared/embedding-documents.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

type AccountAction =
  | "list"
  | "activate"
  | "deactivate"
  | "list_suggested_skills"
  | "approve_skill"
  | "reject_skill"
  | "list_assessment_questions"
  | "approve_question"
  | "deactivate_question";

interface AccountAdminRequest {
  action?: AccountAction;
  email?: string;
  auth_user_id?: string;
  reason?: string;
  actor?: string;
  suggested_skill_id?: string;
  canonical_skill?: string;
  category?: string;
  question_id?: string;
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

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getUserClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
}

function getBearerToken(authHeader: string | null): string | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  return authHeader.slice("Bearer ".length).trim();
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function cleanSkill(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 ? cleaned : null;
}

function skillMatches(value: string, rawSkill: string): boolean {
  return value.trim().toLowerCase() === rawSkill.trim().toLowerCase();
}

function removeSkill(values: string[] | null | undefined, rawSkill: string): string[] {
  if (!Array.isArray(values)) return [];
  return values.filter((value) => !skillMatches(value, rawSkill));
}

function addSkill(values: string[] | null | undefined, canonicalSkill: string, max: number): string[] {
  const current = Array.isArray(values) ? [...values] : [];
  if (current.some((value) => skillMatches(value, canonicalSkill))) return current;
  if (current.length >= max) return current;
  return [...current, canonicalSkill];
}

function hasPendingSkill(row: Record<string, unknown>, rawSkill: string): boolean {
  return [
    ...(Array.isArray(row.pending_skills) ? row.pending_skills : []),
    ...(Array.isArray(row.pending_secondary_skills) ? row.pending_secondary_skills : []),
    ...(Array.isArray(row.pending_required_skills) ? row.pending_required_skills : []),
    ...(Array.isArray(row.pending_nice_to_have_skills) ? row.pending_nice_to_have_skills : []),
  ].some((value) => typeof value === "string" && skillMatches(value, rawSkill));
}

async function callEmbedding(
  targetTable: "candidates" | "roles",
  targetId: string,
  column: "embedding" | "jd_embedding",
  text: string,
  sourceHash: string
): Promise<boolean> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/embed-text`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      text,
      target_table: targetTable,
      target_id: targetId,
      column,
      source_hash: sourceHash,
      document_version: EMBEDDING_DOCUMENT_VERSION,
    }),
  });
  return res.ok;
}

async function regenerateCandidateEmbedding(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<boolean> {
  const { data: candidate } = await serviceClient
    .from("candidates")
    .select("role_category,skills,pending_skills,secondary_skills,pending_secondary_skills,years_experience,work_preference,location_flexibility,requires_visa_sponsorship,what_you_want_next,extracted_projects,extracted_experience_timeline,category_fields,domain_experience,scale_experience,leadership_level,trajectory_level")
    .eq("id", candidateId)
    .single();

  if (!candidate) return false;
  const text = buildCandidateEmbeddingDocument(candidate as Record<string, unknown>);
  const sourceHash = await sha256Hex(text);
  await serviceClient
    .from("candidates")
    .update({
      embedding_status: "pending",
      embedding_source_hash: sourceHash,
      embedding_error: null,
      embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
    })
    .eq("id", candidateId);
  return callEmbedding("candidates", candidateId, "embedding", text, sourceHash);
}

async function regenerateRoleEmbedding(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<boolean> {
  const { data: role } = await serviceClient
    .from("roles")
    .select("title,category,week_one,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,experience_needed,work_preference,who_can_apply,visa_sponsorship_available,relocation_support_available,team_size,voice_question,domain_requirements,scale_requirement,leadership_requirement,trajectory_requirement")
    .eq("id", roleId)
    .single();

  if (!role) return false;
  const text = buildRoleEmbeddingDocument(role as Record<string, unknown>);
  const sourceHash = await sha256Hex(text);
  await serviceClient
    .from("roles")
    .update({
      jd_embedding_status: "pending",
      jd_embedding_source_hash: sourceHash,
      jd_embedding_error: null,
      jd_embedding_document_version: EMBEDDING_DOCUMENT_VERSION,
    })
    .eq("id", roleId);
  return callEmbedding("roles", roleId, "jd_embedding", text, sourceHash);
}

async function resolveUserId(
  serviceClient: ReturnType<typeof getServiceClient>,
  body: AccountAdminRequest
): Promise<{ userId: string; email: string | null } | { error: string; status: number }> {
  if (typeof body.auth_user_id === "string" && body.auth_user_id.trim()) {
    const userId = body.auth_user_id.trim();
    const { data, error } = await serviceClient.auth.admin.getUserById(userId);
    if (error || !data.user) return { error: "Auth user not found.", status: 404 };
    return { userId, email: data.user.email ?? null };
  }

  const email = normalizeEmail(body.email);
  if (!email) return { error: "email or auth_user_id is required.", status: 400 };

  const perPage = 1000;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage });
    if (error) return { error: "Failed to list auth users.", status: 500 };

    const user = data.users.find((item) => item.email?.toLowerCase() === email);
    if (user) return { userId: user.id, email: user.email ?? email };
    if (data.users.length < perPage) break;
  }

  return { error: "Auth user not found.", status: 404 };
}

async function isAdminRequest(
  serviceClient: ReturnType<typeof getServiceClient>,
  authHeader: string | null
): Promise<boolean> {
  if (!authHeader) return false;
  if (SUPABASE_SERVICE_ROLE_KEY && authHeader.includes(SUPABASE_SERVICE_ROLE_KEY)) return true;

  const token = getBearerToken(authHeader);
  if (!token || !SUPABASE_ANON_KEY) return false;

  const userClient = getUserClient(authHeader);
  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) return false;

  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("account_type,deactivated_at")
    .eq("auth_user_id", data.user.id)
    .maybeSingle();

  if (profileError) return false;
  return profile?.account_type === "admin" && !profile.deactivated_at;
}

async function listAuthUsers(serviceClient: ReturnType<typeof getServiceClient>) {
  const users: Array<{ id: string; email?: string }> = [];
  const perPage = 1000;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    users.push(...data.users.map((user) => ({ id: user.id, email: user.email ?? undefined })));
    if (data.users.length < perPage) break;
  }
  return users;
}

async function listAccounts(serviceClient: ReturnType<typeof getServiceClient>) {
  const [
    authUsers,
    { data: profiles, error: profilesError },
    { data: candidates, error: candidatesError },
    { data: hirers, error: hirersError },
  ] = await Promise.all([
    listAuthUsers(serviceClient),
    serviceClient
      .from("profiles")
      .select("auth_user_id,account_type,deactivated_at,deactivation_reason,deactivated_by,reactivated_at,reactivated_by,created_at,updated_at")
      .order("created_at", { ascending: false }),
    serviceClient
      .from("candidates")
      .select("auth_user_id,first_name,role_category,city,is_active,profile_complete,updated_at"),
    serviceClient
      .from("hirers")
      .select("auth_user_id,company_name,company_size,industry,contact_email,approved_at,updated_at"),
  ]);

  if (profilesError) throw profilesError;
  if (candidatesError) throw candidatesError;
  if (hirersError) throw hirersError;

  const authById = new Map(authUsers.map((user) => [user.id, user]));
  const candidateByUserId = new Map((candidates ?? []).map((candidate) => [candidate.auth_user_id, candidate]));
  const hirerByUserId = new Map((hirers ?? []).map((hirer) => [hirer.auth_user_id, hirer]));

  return (profiles ?? []).map((profile) => {
    const candidate = candidateByUserId.get(profile.auth_user_id);
    const hirer = hirerByUserId.get(profile.auth_user_id);
    const email = authById.get(profile.auth_user_id)?.email ?? hirer?.contact_email ?? null;
    const isDeactivated = Boolean(profile.deactivated_at);

    return {
      auth_user_id: profile.auth_user_id,
      email,
      account_type: profile.account_type,
      status: isDeactivated
        ? "deactivated"
        : profile.account_type === "hirer" && !hirer?.approved_at
          ? "pending"
          : "active",
      deactivated_at: profile.deactivated_at,
      deactivation_reason: profile.deactivation_reason,
      deactivated_by: profile.deactivated_by,
      reactivated_at: profile.reactivated_at,
      reactivated_by: profile.reactivated_by,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
      candidate: candidate
        ? {
            first_name: candidate.first_name,
            role_category: candidate.role_category,
            city: candidate.city,
            is_active: candidate.is_active,
            profile_complete: candidate.profile_complete,
          }
        : null,
      hirer: hirer
        ? {
            company_name: hirer.company_name,
            company_size: hirer.company_size,
            industry: hirer.industry,
            approved_at: hirer.approved_at,
          }
        : null,
    };
  });
}

async function listSuggestedSkills(serviceClient: ReturnType<typeof getServiceClient>) {
  const { data, error } = await serviceClient
    .from("suggested_skills")
    .select("id,raw_skill,frequency,status,source,suggested_by,suggested_by_role,canonical_skill,reviewed_at,reviewed_by,rejection_reason,created_at")
    .order("status", { ascending: false })
    .order("frequency", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw error;
  return data ?? [];
}

async function listAssessmentQuestions(serviceClient: ReturnType<typeof getServiceClient>) {
  const { data, error } = await serviceClient
    .from("questions")
    .select("id,text,tags,source,status,usage_count,level,difficulty,source_pack_id,question_order,scoring_dimensions,risk_areas,role_families(name),assessment_scenarios(title)")
    .eq("source", "platform")
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) throw error;
  return data ?? [];
}

async function setAssessmentQuestionStatus(
  serviceClient: ReturnType<typeof getServiceClient>,
  body: AccountAdminRequest,
  actor: string,
  status: "active" | "rejected"
) {
  if (!body.question_id?.trim()) {
    return { error: "question_id is required.", status: 400 } as const;
  }

  const { error } = await serviceClient
    .from("questions")
    .update({
      status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor,
      rejection_reason: status === "rejected" ? cleanSkill(body.reason) ?? "Deactivated by admin" : null,
    })
    .eq("id", body.question_id.trim())
    .eq("source", "platform");

  if (error) return { error: `Failed to update question: ${error.message}`, status: 500 } as const;
  return { status: "ok" } as const;
}

async function approveSuggestedSkill(
  serviceClient: ReturnType<typeof getServiceClient>,
  body: AccountAdminRequest,
  actor: string
) {
  if (!body.suggested_skill_id?.trim()) {
    return { error: "suggested_skill_id is required.", status: 400 } as const;
  }

  const { data: suggestion, error: suggestionError } = await serviceClient
    .from("suggested_skills")
    .select("id,raw_skill")
    .eq("id", body.suggested_skill_id.trim())
    .single();

  if (suggestionError || !suggestion) {
    return { error: "Suggested skill not found.", status: 404 } as const;
  }

  const rawSkill = cleanSkill(suggestion.raw_skill);
  if (!rawSkill) return { error: "Suggested skill is empty.", status: 400 } as const;

  const canonicalSkill = cleanSkill(body.canonical_skill) ?? defaultCanonicalSkillName(rawSkill);
  const category = cleanSkill(body.category) ?? "Engineering";
  const now = new Date().toISOString();

  const { error: skillError } = await serviceClient
    .from("skills")
    .upsert({ name: canonicalSkill, category }, { onConflict: "name" });

  if (skillError) return { error: `Failed to approve skill: ${skillError.message}`, status: 500 } as const;

  let candidatesUpdated = 0;
  let rolesUpdated = 0;
  let embeddingFailures = 0;

  const { data: candidates } = await serviceClient
    .from("candidates")
    .select("id,skills,pending_skills,secondary_skills,pending_secondary_skills");

  for (const candidate of candidates ?? []) {
    const row = candidate as Record<string, unknown>;
    if (!hasPendingSkill(row, rawSkill)) continue;

    const pendingPrimary = Array.isArray(row.pending_skills) ? row.pending_skills as string[] : [];
    const pendingSecondary = Array.isArray(row.pending_secondary_skills) ? row.pending_secondary_skills as string[] : [];
    const hasPrimary = pendingPrimary.some((value) => skillMatches(value, rawSkill));
    const hasSecondary = pendingSecondary.some((value) => skillMatches(value, rawSkill));

    const skills = hasPrimary ? addSkill(row.skills as string[] | null, canonicalSkill, 5) : ((row.skills as string[] | null) ?? []);
    const secondarySkills = hasSecondary ? addSkill(row.secondary_skills as string[] | null, canonicalSkill, 8) : ((row.secondary_skills as string[] | null) ?? []);

    const { error: updateError } = await serviceClient
      .from("candidates")
      .update({
        skills,
        secondary_skills: secondarySkills,
        pending_skills: hasPrimary && skills.some((value) => skillMatches(value, canonicalSkill))
          ? removeSkill(pendingPrimary, rawSkill)
          : pendingPrimary,
        pending_secondary_skills: hasSecondary && secondarySkills.some((value) => skillMatches(value, canonicalSkill))
          ? removeSkill(pendingSecondary, rawSkill)
          : pendingSecondary,
        updated_at: now,
      })
      .eq("id", candidate.id);

    if (!updateError) {
      candidatesUpdated += 1;
      const ok = await regenerateCandidateEmbedding(serviceClient, candidate.id as string);
      if (!ok) embeddingFailures += 1;
    }
  }

  const { data: roles } = await serviceClient
    .from("roles")
    .select("id,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills");

  for (const role of roles ?? []) {
    const row = role as Record<string, unknown>;
    if (!hasPendingSkill(row, rawSkill)) continue;

    const pendingRequired = Array.isArray(row.pending_required_skills) ? row.pending_required_skills as string[] : [];
    const pendingNice = Array.isArray(row.pending_nice_to_have_skills) ? row.pending_nice_to_have_skills as string[] : [];
    const hasRequired = pendingRequired.some((value) => skillMatches(value, rawSkill));
    const hasNice = pendingNice.some((value) => skillMatches(value, rawSkill));

    const requiredSkills = hasRequired ? addSkill(row.required_skills as string[] | null, canonicalSkill, 8) : ((row.required_skills as string[] | null) ?? []);
    const niceSkills = hasNice ? addSkill(row.nice_to_have_skills as string[] | null, canonicalSkill, 8) : ((row.nice_to_have_skills as string[] | null) ?? []);

    const { error: updateError } = await serviceClient
      .from("roles")
      .update({
        required_skills: requiredSkills,
        nice_to_have_skills: niceSkills,
        pending_required_skills: hasRequired && requiredSkills.some((value) => skillMatches(value, canonicalSkill))
          ? removeSkill(pendingRequired, rawSkill)
          : pendingRequired,
        pending_nice_to_have_skills: hasNice && niceSkills.some((value) => skillMatches(value, canonicalSkill))
          ? removeSkill(pendingNice, rawSkill)
          : pendingNice,
        updated_at: now,
      })
      .eq("id", role.id);

    if (!updateError) {
      rolesUpdated += 1;
      const ok = await regenerateRoleEmbedding(serviceClient, role.id as string);
      if (!ok) embeddingFailures += 1;
    }
  }

  await serviceClient
    .from("suggested_skills")
    .update({
      status: "approved",
      canonical_skill: canonicalSkill,
      reviewed_at: now,
      reviewed_by: actor,
      rejection_reason: null,
    })
    .eq("id", body.suggested_skill_id.trim());

  return {
    status: "ok",
    raw_skill: rawSkill,
    canonical_skill: canonicalSkill,
    candidates_updated: candidatesUpdated,
    roles_updated: rolesUpdated,
    embedding_failures: embeddingFailures,
  } as const;
}

async function rejectSuggestedSkill(
  serviceClient: ReturnType<typeof getServiceClient>,
  body: AccountAdminRequest,
  actor: string
) {
  if (!body.suggested_skill_id?.trim()) {
    return { error: "suggested_skill_id is required.", status: 400 } as const;
  }

  const { error } = await serviceClient
    .from("suggested_skills")
    .update({
      status: "rejected",
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor,
      rejection_reason: cleanSkill(body.reason) ?? "Rejected by admin",
    })
    .eq("id", body.suggested_skill_id.trim());

  if (error) return { error: `Failed to reject skill: ${error.message}`, status: 500 } as const;
  return { status: "ok" } as const;
}

async function deactivateAuthUser(
  serviceClient: ReturnType<typeof getServiceClient>,
  userId: string
): Promise<void> {
  const { error } = await serviceClient.auth.admin.updateUserById(userId, {
    ban_duration: "876000h",
  });
  if (error) throw error;
}

async function activateAuthUser(
  serviceClient: ReturnType<typeof getServiceClient>,
  userId: string
): Promise<void> {
  const { error } = await serviceClient.auth.admin.updateUserById(userId, {
    ban_duration: "none",
  });
  if (error) throw error;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  const authHeader = req.headers.get("Authorization");
  const serviceClient = getServiceClient();

  if (!(await isAdminRequest(serviceClient, authHeader))) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  let body: AccountAdminRequest;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validActions: AccountAction[] = [
    "list",
    "activate",
    "deactivate",
    "list_suggested_skills",
    "approve_skill",
    "reject_skill",
    "list_assessment_questions",
    "approve_question",
    "deactivate_question",
  ];
  if (!body.action || !validActions.includes(body.action)) {
    return jsonResponse({ error: `action must be one of: ${validActions.join(", ")}.` }, 400);
  }

  if (body.action === "list") {
    try {
      const accounts = await listAccounts(serviceClient);
      return jsonResponse({ accounts }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin list failed:", message);
      return jsonResponse({ error: "Failed to list accounts." }, 500);
    }
  }

  const actor = typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "admin";

  if (body.action === "list_suggested_skills") {
    try {
      const skills = await listSuggestedSkills(serviceClient);
      return jsonResponse({ skills }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin list_suggested_skills failed:", message);
      return jsonResponse({ error: "Failed to list suggested skills." }, 500);
    }
  }

  if (body.action === "list_assessment_questions") {
    try {
      const questions = await listAssessmentQuestions(serviceClient);
      return jsonResponse({ questions }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin list_assessment_questions failed:", message);
      return jsonResponse({ error: "Failed to list assessment questions." }, 500);
    }
  }

  if (body.action === "approve_question" || body.action === "deactivate_question") {
    try {
      const result = await setAssessmentQuestionStatus(
        serviceClient,
        body,
        actor,
        body.action === "approve_question" ? "active" : "rejected"
      );
      if ("error" in result) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`account-admin ${body.action} failed:`, message);
      return jsonResponse({ error: "Failed to update assessment question." }, 500);
    }
  }

  if (body.action === "approve_skill") {
    try {
      const result = await approveSuggestedSkill(serviceClient, body, actor);
      if ("error" in result) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin approve_skill failed:", message);
      return jsonResponse({ error: "Failed to approve suggested skill." }, 500);
    }
  }

  if (body.action === "reject_skill") {
    try {
      const result = await rejectSuggestedSkill(serviceClient, body, actor);
      if ("error" in result) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin reject_skill failed:", message);
      return jsonResponse({ error: "Failed to reject suggested skill." }, 500);
    }
  }

  const resolved = await resolveUserId(serviceClient, body);
  if ("error" in resolved) return jsonResponse({ error: resolved.error }, resolved.status);

  const { userId, email } = resolved;
  const now = new Date().toISOString();
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : null;

  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("account_type")
    .eq("auth_user_id", userId)
    .maybeSingle();

  if (profileError) return jsonResponse({ error: "Failed to read account profile." }, 500);
  if (!profile?.account_type) return jsonResponse({ error: "Account profile not found." }, 404);

  const accountType = profile.account_type as "candidate" | "hirer" | "admin";

  try {
    if (body.action === "deactivate") {
      await deactivateAuthUser(serviceClient, userId);

      await serviceClient
        .from("profiles")
        .update({
          deactivated_at: now,
          deactivation_reason: reason,
          deactivated_by: actor,
          updated_at: now,
        })
        .eq("auth_user_id", userId);

      if (accountType === "candidate") {
        await serviceClient
          .from("candidates")
          .update({ is_active: false, updated_at: now })
          .eq("auth_user_id", userId);
      }

      if (accountType === "hirer") {
        await serviceClient
          .from("hirers")
          .update({ approved_at: null, updated_at: now })
          .eq("auth_user_id", userId);

        const { data: hirer } = await serviceClient
          .from("hirers")
          .select("id")
          .eq("auth_user_id", userId)
          .maybeSingle();

        if (hirer?.id) {
          await serviceClient
            .from("roles")
            .update({ is_active: false })
            .eq("hirer_id", hirer.id)
            .eq("is_active", true);
        }
      }
    } else {
      await activateAuthUser(serviceClient, userId);

      await serviceClient
        .from("profiles")
        .update({
          deactivated_at: null,
          deactivation_reason: null,
          deactivated_by: null,
          reactivated_at: now,
          reactivated_by: actor,
          updated_at: now,
        })
        .eq("auth_user_id", userId);

      if (accountType === "candidate") {
        await serviceClient
          .from("candidates")
          .update({ is_active: true, last_active_at: now, updated_at: now })
          .eq("auth_user_id", userId);
      }

      if (accountType === "hirer") {
        await serviceClient
          .from("hirers")
          .update({ approved_at: now, updated_at: now })
          .eq("auth_user_id", userId);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`account-admin ${body.action} failed:`, message);
    return jsonResponse({ error: `Failed to ${body.action} account.` }, 500);
  }

  return jsonResponse({
    status: "ok",
    action: body.action,
    auth_user_id: userId,
    email,
    account_type: accountType,
  }, 200);
});
