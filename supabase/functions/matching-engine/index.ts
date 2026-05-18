/**
 * matching-engine Edge Function
 *
 * POST /matching-engine
 * Body: {
 *   trigger: 'candidate_swipe' | 'role_update',
 *   candidate_id?: string,
 *   role_id?: string,
 * }
 *
 * Trigger semantics:
 *   'candidate_swipe' — check this candidate against active roles where they applied
 *   'role_update' — re-score unreviewed review_queue rows for one role using
 *                   frozen candidate application snapshots
 *
 * For each eligible candidate-role pair:
 *   1. Run eligibility check (all 6 criteria must pass)
 *   2. Compute rank_score using the weighted formula
 *   3. Upsert into review_queue
 *   4. Re-rank the top 30 for the role (cap at 30 entries)
 *   5. Log eligibility result + ranking components to audit_logs
 *
 * No demographic inputs. All inputs are logged.
 * Requirements: 13.1, 13.2, 13.3, 13.4, 16.5
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  checkEligibility,
  experienceBandIndex,
  type CandidateEligibilityData,
  type RoleEligibilityData,
  type AssessmentEligibilityData,
  type EligibilityResult,
} from "./eligibility.ts";
import {
  extractRequirementEvidenceFacts,
  scoreRequirementEvidenceFacts,
  type RequirementEvidenceExtraction,
  type RequirementEvidenceShadowScore,
} from "./requirement-evidence-extractor.ts";
import { computeRankScore, computeSelectivityScore, RANKING_WEIGHTS, getRankingWeights, type RankingInputs, type RankingResult } from "./ranking.ts";
import { scoreCandidate, computeMatchPct, DEFAULT_WEIGHTS, type WeightConfig, type DimensionScores, type DimensionWeights, type CandidateData, type RoleData } from "./structured-fit-scorer.ts";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum candidates in the review_queue per role. Requirement 12.7. */
const REVIEW_QUEUE_CAP = 30;

/**
 * System actor ID used in audit_logs when the matching engine acts on its own
 * (no user-initiated actor). A fixed UUID sentinel value.
 */
const MATCHING_ENGINE_ACTOR_ID = "00000000-0000-0000-0000-000000000001";

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

/**
 * Service-role client — bypasses RLS.
 * The matching engine reads candidates, roles, assessments, and writes to
 * review_queue and audit_logs — all of which require service-role access.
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

function readNestedNumber(value: unknown, path: string[]): number | null {
  let current: unknown = value;
  for (const key of path) {
    if (!current || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "number" && Number.isFinite(current) ? current : null;
}

function isRequirementEvidenceExtraction(value: unknown): value is RequirementEvidenceExtraction {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.version !== "requirement_evidence_facts_v1") return false;
  if (!["ok", "skipped", "failed"].includes(String(candidate.status))) return false;
  if (!Array.isArray(candidate.facts)) return false;

  return candidate.facts.every((fact) => {
    if (!fact || typeof fact !== "object") return false;
    const item = fact as Record<string, unknown>;
    return typeof item.requirement === "string" &&
      ["skill_tag", "cv_project", "experience_timeline", "voice", "none"].includes(String(item.source)) &&
      ["strong", "moderate", "weak", "none"].includes(String(item.strength));
  });
}

async function fetchExistingRequirementEvidence(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<RequirementEvidenceExtraction | null> {
  const { data, error } = await serviceClient
    .from("review_queue")
    .select("score_reasoning")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .maybeSingle();

  if (error || !data) {
    if (error) {
      console.error("review_queue existing evidence fetch failed:", error.message);
    }
    return null;
  }

  const scoreReasoning = (data as { score_reasoning?: unknown }).score_reasoning;
  const evidence = scoreReasoning && typeof scoreReasoning === "object"
    ? (scoreReasoning as Record<string, unknown>).ai_requirement_evidence
    : null;
  return isRequirementEvidenceExtraction(evidence) ? evidence : null;
}

function describeExperienceFit(
  candidateYears: string,
  roleYears: string,
  candidateBandIdx: number,
  roleBandIdx: number,
  score: number,
  rankingWeight = RANKING_WEIGHTS.seniority_fit
): Record<string, unknown> {
  let label = "below_requirement";
  if (candidateBandIdx === -1 || roleBandIdx === -1) {
    label = "unknown";
  } else if (candidateBandIdx >= roleBandIdx) {
    label = "meets_or_exceeds";
  } else if (roleBandIdx - candidateBandIdx === 1) {
    label = "one_band_below";
  }

  return {
    candidate_years_experience: candidateYears || null,
    role_experience_needed: roleYears || null,
    candidate_band_index: candidateBandIdx,
    role_band_index: roleBandIdx,
    match_score: score,
    label,
    used_in_ranking: true,
    ranking_weight: rankingWeight,
  };
}

const EVIDENCE_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "your", "you", "are",
  "will", "have", "has", "had", "role", "work", "team", "build", "built", "using",
  "candidate", "company", "product", "system", "systems", "engineer", "engineering",
]);

function tokenizeEvidence(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9+#.]+/g, " ")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !EVIDENCE_STOPWORDS.has(token))
  );
}

function computeEvidenceSimilarity(
  role: RoleEligibilityData,
  candidate: CandidateEligibilityData,
  assessment: AssessmentEligibilityData | null
): number {
  const roleText = [
    role.week_one,
    (role as RoleEligibilityData & { private_job_context?: string | null }).private_job_context,
  ].filter(Boolean).join(" ");
  const candidateProjects = ((candidate as CandidateEligibilityData & { extracted_projects?: unknown }).extracted_projects as Array<{ description?: string; scale?: string | null }>) ?? [];
  const candidateTimeline = ((candidate as CandidateEligibilityData & { extracted_experience_timeline?: unknown }).extracted_experience_timeline as Array<{ domain?: string; years?: number | null }>) ?? [];
  const candidateText = [
    candidateProjects
      .map((project) => [project.description, project.scale].filter(Boolean).join(" "))
      .join(" "),
    candidateTimeline
      .map((entry) => [entry.domain, entry.years != null ? `${entry.years} years` : null].filter(Boolean).join(" "))
      .join(" "),
    assessment?.voice_summary ?? "",
    assessment?.raw_transcript ?? "",
  ].join(" ");

  const roleTokens = tokenizeEvidence(roleText);
  const candidateTokens = tokenizeEvidence(candidateText);
  if (!roleTokens.size || !candidateTokens.size) return 0;

  let overlap = 0;
  for (const token of roleTokens) {
    if (candidateTokens.has(token)) overlap += 1;
  }
  return Math.min(overlap / Math.min(roleTokens.size, candidateTokens.size), 1);
}

// ---------------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------------

/**
 * Append a structured entry to audit_logs.
 * expires_at = now + 90 days. Requirements 13.4, 16.5, 21.2, 21.3.
 */
async function appendAuditLog(
  serviceClient: ReturnType<typeof getServiceClient>,
  actorId: string,
  actionType: string,
  targetEntityId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);

  const { error } = await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: actorId,
    action_type: actionType,
    target_entity_id: targetEntityId,
    metadata,
    expires_at: expiresAt.toISOString(),
  });

  if (error) {
    // Non-fatal: log to console but do not abort the matching run.
    console.error(`audit_logs insert failed [${actionType}]:`, error.message);
  }
}

// ---------------------------------------------------------------------------
// Data fetching helpers
// ---------------------------------------------------------------------------

/** Fetch a single active role by ID. */
async function fetchRole(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<RoleEligibilityData | null> {
  const { data, error } = await serviceClient
    .from("roles")
    .select("id, category, ranking_preset, required_skills, pending_required_skills, nice_to_have_skills, pending_nice_to_have_skills, work_preference, city, country, region, who_can_apply, visa_sponsorship_available, relocation_support_available, experience_needed, private_job_context, week_one, weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory, jd_embedding, jd_embedding_status, similarity_threshold, domain_requirements, scale_requirement, leadership_requirement, trajectory_requirement")
    .eq("id", roleId)
    .eq("is_active", true)
    .single();

  if (error || !data) return null;
  return data as RoleEligibilityData;
}

/** Fetch all active roles. */
async function fetchActiveRoles(
  serviceClient: ReturnType<typeof getServiceClient>
): Promise<RoleEligibilityData[]> {
  const { data, error } = await serviceClient
    .from("roles")
    .select("id, category, ranking_preset, required_skills, pending_required_skills, nice_to_have_skills, pending_nice_to_have_skills, work_preference, city, country, region, who_can_apply, visa_sponsorship_available, relocation_support_available, experience_needed, private_job_context, week_one, weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory, jd_embedding, jd_embedding_status, similarity_threshold, domain_requirements, scale_requirement, leadership_requirement, trajectory_requirement")
    .eq("is_active", true);

  if (error || !data) return [];
  return data as RoleEligibilityData[];
}

/** Fetch a single active candidate by ID. */
async function fetchCandidate(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<CandidateEligibilityData | null> {
  const { data, error } = await serviceClient
    .from("candidates")
    .select(
      "id, role_category, skills, pending_skills, secondary_skills, pending_secondary_skills, work_preference, city, country, region, location_flexibility, requires_visa_sponsorship, years_experience, profile_complete, last_active_at, selectivity_score, cv_cooldown_until, extracted_projects, extracted_experience_timeline, embedding, embedding_status, domain_experience, scale_experience, leadership_level, trajectory_level"
    )
    .eq("id", candidateId)
    .eq("is_active", true)
    .single();

  if (error || !data) return null;

  // Exclude candidate from new queues while CV cooldown is active (Req 23.6)
  const candidate = data as CandidateEligibilityData & { cv_cooldown_until: string | null };
  if (candidate.cv_cooldown_until && new Date(candidate.cv_cooldown_until) > new Date()) {
    console.info(`Candidate ${candidateId} is in CV cooldown until ${candidate.cv_cooldown_until} — skipping.`);
    return null;
  }

  return candidate;
}

/** Fetch the assessment for a specific candidate-role pair. */
async function fetchAssessment(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<AssessmentEligibilityData | null> {
  const { data, error } = await serviceClient
    .from("assessments")
    .select("is_complete, is_valid, mcq_score, voice_score, raw_transcript, voice_summary")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .single();

  if (error || !data) return null;
  return data as AssessmentEligibilityData;
}

async function fetchApplicationSnapshotContext(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<ApplicationSnapshotContext | null> {
  const { data, error } = await serviceClient
    .from("applications")
    .select("id,candidate_yes,status,candidate_snapshot,candidate_embedding_snapshot,candidate_embedding_source_hash,candidate_embedding_model_version")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .maybeSingle();

  if (error || !data) return null;
  return data as ApplicationSnapshotContext;
}

function applyCandidateSnapshot(
  candidate: CandidateEligibilityData,
  application: ApplicationSnapshotContext | null
): CandidateEligibilityData {
  if (!application?.candidate_snapshot) return candidate;
  const snapshot = application.candidate_snapshot;
  return {
    ...candidate,
    role_category: String(snapshot.role_category ?? candidate.role_category),
    skills: Array.isArray(snapshot.skills) ? snapshot.skills as string[] : candidate.skills,
    pending_skills: Array.isArray(snapshot.pending_skills) ? snapshot.pending_skills as string[] : candidate.pending_skills,
    secondary_skills: Array.isArray(snapshot.secondary_skills) ? snapshot.secondary_skills as string[] : candidate.secondary_skills,
    pending_secondary_skills: Array.isArray(snapshot.pending_secondary_skills) ? snapshot.pending_secondary_skills as string[] : candidate.pending_secondary_skills,
    work_preference: String(snapshot.work_preference ?? candidate.work_preference),
    city: String(snapshot.city ?? candidate.city),
    country: String(snapshot.country ?? candidate.country),
    region: String(snapshot.region ?? candidate.region),
    location_flexibility: String(snapshot.location_flexibility ?? candidate.location_flexibility),
    requires_visa_sponsorship: Boolean(snapshot.requires_visa_sponsorship),
    years_experience: String(snapshot.years_experience ?? candidate.years_experience),
    profile_complete: Boolean(snapshot.profile_complete),
    last_active_at: String(snapshot.last_active_at ?? candidate.last_active_at),
    selectivity_score: typeof snapshot.selectivity_score === "number"
      ? snapshot.selectivity_score
      : candidate.selectivity_score,
    embedding_status: typeof snapshot.embedding_status === "string"
      ? snapshot.embedding_status
      : candidate.embedding_status,
    extracted_projects: snapshot.extracted_projects,
    extracted_experience_timeline: snapshot.extracted_experience_timeline,
    domain_experience: Array.isArray(snapshot.domain_experience) ? snapshot.domain_experience : (candidate as CandidateEligibilityData & { domain_experience?: unknown }).domain_experience,
    scale_experience: typeof snapshot.scale_experience === "string" ? snapshot.scale_experience : (candidate as CandidateEligibilityData & { scale_experience?: string | null }).scale_experience,
    leadership_level: typeof snapshot.leadership_level === "string" ? snapshot.leadership_level : (candidate as CandidateEligibilityData & { leadership_level?: string }).leadership_level,
    trajectory_level: typeof snapshot.trajectory_level === "string" ? snapshot.trajectory_level : (candidate as CandidateEligibilityData & { trajectory_level?: string }).trajectory_level,
  } as CandidateEligibilityData;
}

/**
 * Fetch the raw application counts needed to compute a candidate's selectivity score.
 *
 * yes_count  = number of applications where candidate_yes = true
 * total_seen = total number of applications for the candidate (any direction)
 *
 * Requirements: 13.2
 */
async function fetchSelectivityData(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<{ yesCount: number; totalSeen: number }> {
  // Count all applications for this candidate
  const { count: totalCount, error: totalError } = await serviceClient
    .from("applications")
    .select("id", { count: "exact", head: true })
    .eq("candidate_id", candidateId);

  // Count applications where candidate swiped yes
  const { count: yesCount, error: yesError } = await serviceClient
    .from("applications")
    .select("id", { count: "exact", head: true })
    .eq("candidate_id", candidateId)
    .eq("candidate_yes", true);

  if (totalError) {
    console.error(`fetchSelectivityData: total count failed for candidate ${candidateId}:`, totalError.message);
  }
  if (yesError) {
    console.error(`fetchSelectivityData: yes count failed for candidate ${candidateId}:`, yesError.message);
  }

  return {
    yesCount: yesCount ?? 0,
    totalSeen: totalCount ?? 0,
  };
}

// ---------------------------------------------------------------------------
// review_queue management
// ---------------------------------------------------------------------------

/**
 * Upsert a candidate into the review_queue for a role.
 * The rank field is set to 0 here and corrected by reRankQueue() afterwards.
 */
async function upsertReviewQueueEntry(
  serviceClient: ReturnType<typeof getServiceClient>,
  eligibility: EligibilityResult,
  ranking: RankingResult,
  rankingInputs: RankingInputs,
  lastActiveAt: string
): Promise<void> {
  const { error } = await serviceClient.from("review_queue").upsert(
    {
      role_id: eligibility.role_id,
      candidate_id: eligibility.candidate_id,
      rank: 0, // placeholder — corrected by reRankQueue()
      skills_overlap_count: eligibility.skills_overlap_count,
      mcq_score: rankingInputs.mcq_score,
      voice_score: rankingInputs.voice_score,
      selectivity_score: ranking.components.selectivity_score,
      profile_completeness: ranking.components.profile_completeness,
      structured_fit_score: ranking.components.requirement_evidence_score,
      last_active_at: lastActiveAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "role_id,candidate_id" }
  );

  if (error) {
    console.error(
      `review_queue upsert failed for candidate ${eligibility.candidate_id}, role ${eligibility.role_id}:`,
      error.message
    );
  }
}

/**
 * Re-rank all entries in the review_queue for a role:
 *   1. Fetch all current entries with their score components.
 *   2. Recompute rank_score for each (using stored component values).
 *   3. Sort descending by rank_score.
 *   4. Keep only the top REVIEW_QUEUE_CAP entries; delete the rest.
 *   5. Update the rank column (1-indexed) for each kept entry.
 *
 * This is called after every upsert to maintain the cap and correct ordering.
 * Requirement 12.7.
 */
async function reRankQueue(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<void> {
  // Fetch all current queue entries for this role
  const { data: entries, error: fetchError } = await serviceClient
    .from("review_queue")
    .select(
      "id, candidate_id, skills_overlap_count, mcq_score, voice_score, selectivity_score, profile_completeness, structured_fit_score, score_seniority_signals, score_reasoning, evidence_similarity_score, last_active_at"
    )
    .eq("role_id", roleId);

  if (fetchError || !entries || entries.length === 0) {
    if (fetchError) {
      console.error(`review_queue fetch for re-ranking failed (role ${roleId}):`, fetchError.message);
    }
    return;
  }

  // Fetch the role's required skill count for normalisation, including pending raw skills.
  const { data: roleData, error: roleError } = await serviceClient
    .from("roles")
    .select("required_skills,pending_required_skills,ranking_preset")
    .eq("id", roleId)
    .single();

  const requiredSkillsCount = roleError || !roleData
    ? 1
    : Math.max(1, [
        ...((roleData.required_skills as string[]) ?? []),
        ...(((roleData as Record<string, unknown>).pending_required_skills as string[]) ?? []),
      ].length);

  const now = new Date();

  // Compute rank_score for each entry
  type EntryWithScore = {
    id: string;
    candidate_id: string;
    rank_score: number;
    score_reasoning: Record<string, unknown>;
  };

  const scored: EntryWithScore[] = entries.map((entry: {
    id: string;
    candidate_id: string;
    skills_overlap_count: number;
    mcq_score: number | null;
    voice_score: number | null;
    selectivity_score: number | null;
    profile_completeness: number | null;
    structured_fit_score: number | null;
    score_seniority_signals: number | null;
    score_reasoning: unknown;
    evidence_similarity_score: number | null;
    last_active_at: string;
  }) => {
    const productionEvidenceScore = readNestedNumber(entry.score_reasoning, ["skills", "production_evidence_score"]);
    const experienceMatchScore = readNestedNumber(entry.score_reasoning, ["experience_fit", "match_score"]);
    const inputs: RankingInputs = {
      candidate_id: entry.candidate_id,
      role_id: roleId,
      skills_overlap_count: entry.skills_overlap_count,
      required_skills_count: requiredSkillsCount,
      mcq_score: entry.mcq_score,
      voice_score: entry.voice_score,
      selectivity_score: entry.selectivity_score,
      profile_complete: entry.profile_completeness !== null
        ? entry.profile_completeness >= 1.0
        : false,
      last_active_at: entry.last_active_at,
      structured_fit_score: entry.structured_fit_score,
      requirement_evidence_score: entry.structured_fit_score,
      production_evidence_score: productionEvidenceScore ?? 0,
      experience_match_score: experienceMatchScore ?? (entry.score_seniority_signals != null ? entry.score_seniority_signals / 100 : undefined),
      evidence_similarity_score: entry.evidence_similarity_score ?? 0,
      ranking_preset: (roleData as { ranking_preset?: string | null } | null)?.ranking_preset ?? null,
    };
    const result = computeRankScore(inputs, now);
    const existingReasoning = entry.score_reasoning && typeof entry.score_reasoning === "object" && !Array.isArray(entry.score_reasoning)
      ? entry.score_reasoning as Record<string, unknown>
      : {};
    const existingRanking = existingReasoning.ranking && typeof existingReasoning.ranking === "object" && !Array.isArray(existingReasoning.ranking)
      ? existingReasoning.ranking as Record<string, unknown>
      : {};

    return {
      id: entry.id,
      candidate_id: entry.candidate_id,
      rank_score: result.rank_score,
      score_reasoning: {
        ...existingReasoning,
        ranking: {
          ...existingRanking,
          preset: result.ranking_preset,
          weights: result.weights,
          source: existingRanking.source ?? "role_update_rerank",
          rank_score: result.rank_score,
        },
      },
    };
  });

  // Sort descending by rank_score
  scored.sort((a, b) => b.rank_score - a.rank_score);

  // Identify entries to keep (top 30) and entries to remove
  const toKeep = scored.slice(0, REVIEW_QUEUE_CAP);
  const toRemove = scored.slice(REVIEW_QUEUE_CAP);

  // Delete entries that fall outside the top 30
  if (toRemove.length > 0) {
    const removeIds = toRemove.map((e) => e.id);
    const { error: deleteError } = await serviceClient
      .from("review_queue")
      .delete()
      .in("id", removeIds);

    if (deleteError) {
      console.error(`review_queue cap delete failed (role ${roleId}):`, deleteError.message);
    }
  }

  // Update rank for each kept entry (1-indexed)
  for (let i = 0; i < toKeep.length; i++) {
    const entry = toKeep[i];
    const { error: updateError } = await serviceClient
      .from("review_queue")
      .update({ rank: i + 1, score_reasoning: entry.score_reasoning, updated_at: now.toISOString() })
      .eq("id", entry.id);

    if (updateError) {
      console.error(
        `review_queue rank update failed for entry ${entry.id}:`,
        updateError.message
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Core: process a single candidate-role pair
// ---------------------------------------------------------------------------

/**
 * Run eligibility + ranking for one candidate-role pair, update the
 * review_queue, and write to audit_logs.
 *
 * Requirements: 13.1, 13.2, 13.4, 16.5
 */
async function processPair(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData,
  options: { extractAiEvidenceFacts?: boolean; reuseExistingAiEvidenceFacts?: boolean } = {}
): Promise<{ eligible: boolean }> {
  const application = await fetchApplicationSnapshotContext(serviceClient, candidate.id, role.id);
  if (!application || application.candidate_yes !== true || application.status !== "pending") {
    return { eligible: false };
  }
  const candidateForMatch = applyCandidateSnapshot(candidate, application);

  // Fetch assessment for this pair
  const assessment = await fetchAssessment(serviceClient, candidate.id, role.id);

  // ---------------------------------------------------------------------------
  // Vector similarity pre-filter
  // If both embeddings exist, compute cosine similarity and reject if below threshold
  // ---------------------------------------------------------------------------
  const roleWithEmbedding = role as RoleEligibilityData & { jd_embedding?: unknown; jd_embedding_status?: string; similarity_threshold?: number };
  const candidateWithEmbedding = candidateForMatch as CandidateEligibilityData & { embedding?: unknown; embedding_status?: string };
  const candidateEmbedding = application.candidate_embedding_snapshot ?? candidateWithEmbedding.embedding;
  const candidateEmbeddingStatus = application.candidate_snapshot
    ? application.candidate_snapshot.embedding_status
    : candidateWithEmbedding.embedding_status;

  if (
    !roleWithEmbedding.jd_embedding ||
    !candidateEmbedding ||
    roleWithEmbedding.jd_embedding_status !== "ready" ||
    candidateEmbeddingStatus !== "ready"
  ) {
    await appendAuditLog(
      serviceClient,
      MATCHING_ENGINE_ACTOR_ID,
      "vector_prefilter_skipped",
      role.id,
      {
        candidate_id: candidate.id,
        role_id: role.id,
        role_embedding_ready: Boolean(roleWithEmbedding.jd_embedding && roleWithEmbedding.jd_embedding_status === "ready"),
        candidate_embedding_ready: Boolean(candidateEmbedding && candidateEmbeddingStatus === "ready"),
        candidate_snapshot_used: Boolean(application.candidate_snapshot),
      }
    );
  } else {
    const candidateVector = parseVector(candidateEmbedding);
    const roleVector = parseVector(roleWithEmbedding.jd_embedding);
    const similarityScore = candidateVector && roleVector ? cosineSimilarity(candidateVector, roleVector) : null;
    const threshold = roleWithEmbedding.similarity_threshold ?? 0.60;

    if (typeof similarityScore === "number") {
      await serviceClient
        .from("applications")
        .update({ similarity_score: similarityScore })
        .eq("candidate_id", candidate.id)
        .eq("role_id", role.id);

      if (similarityScore < threshold) {
        await appendAuditLog(
          serviceClient,
          MATCHING_ENGINE_ACTOR_ID,
          "vector_prefilter_below_threshold",
          role.id,
          {
            candidate_id: candidate.id,
            role_id: role.id,
            similarity_score: similarityScore,
            threshold,
            candidate_snapshot_used: Boolean(application.candidate_snapshot),
            action: "continued_to_evidence_matching",
          }
        );
      }
    }
  }

  // Run eligibility check
  const eligibility = checkEligibility(candidateForMatch, role, assessment);

  // Compute selectivity score from the applications table (Requirement 13.2)
  const { yesCount, totalSeen } = await fetchSelectivityData(serviceClient, candidate.id);
  const selectivityScore = computeSelectivityScore(yesCount, totalSeen);

  // Compute deterministic structured fit score.
  const roleWeights: DimensionWeights = {
    domain_relevance: (role as unknown as Record<string, number>).weight_domain_relevance ?? DEFAULT_WEIGHTS.weight_domain_relevance,
    skills_depth: (role as unknown as Record<string, number>).weight_skills_depth ?? DEFAULT_WEIGHTS.weight_skills_depth,
    seniority_signals: (role as unknown as Record<string, number>).weight_seniority_signals ?? DEFAULT_WEIGHTS.weight_seniority_signals,
    scale_match: (role as unknown as Record<string, number>).weight_scale_match ?? DEFAULT_WEIGHTS.weight_scale_match,
    trajectory: (role as unknown as Record<string, number>).weight_trajectory ?? DEFAULT_WEIGHTS.weight_trajectory,
  };

  const candidateData: CandidateData = {
    skills: [...(candidateForMatch.skills ?? []), ...((candidateForMatch as CandidateEligibilityData & { pending_skills?: string[] }).pending_skills ?? [])],
    secondary_skills: [
      ...(((candidateForMatch as CandidateEligibilityData & { secondary_skills?: string[] }).secondary_skills) ?? []),
      ...(((candidateForMatch as CandidateEligibilityData & { pending_secondary_skills?: string[] }).pending_secondary_skills) ?? []),
    ],
    years_experience: candidateForMatch.years_experience ?? '',
    scale_experience: (candidateForMatch as CandidateEligibilityData & { scale_experience?: string | null }).scale_experience ?? null,
    extracted_experience_timeline: ((candidateForMatch as CandidateEligibilityData & { extracted_experience_timeline?: unknown }).extracted_experience_timeline as Array<{ domain: string; years: number }>) ?? [],
    domain_experience: ((candidateForMatch as CandidateEligibilityData & { domain_experience?: unknown }).domain_experience as Array<{ domain: string; years: number }>) ?? [],
    leadership_level: (candidateForMatch as CandidateEligibilityData & { leadership_level?: string }).leadership_level ?? 'individual',
    trajectory_level: (candidateForMatch as CandidateEligibilityData & { trajectory_level?: string }).trajectory_level ?? 'ic_only',
  };

  const roleData: RoleData = {
    required_skills: [...(role.required_skills ?? []), ...((role as RoleEligibilityData & { pending_required_skills?: string[] }).pending_required_skills ?? [])],
    nice_to_have_skills: [
      ...(((role as RoleEligibilityData & { nice_to_have_skills?: string[] }).nice_to_have_skills) ?? []),
      ...(((role as RoleEligibilityData & { pending_nice_to_have_skills?: string[] }).pending_nice_to_have_skills) ?? []),
    ],
    experience_needed: role.experience_needed ?? '3-5',
    domain_requirements: ((role as unknown as Record<string, unknown>).domain_requirements as Array<{ domain: string; priority: "primary" | "secondary"; required: boolean }>) ?? [],
    scale_requirement: ((role as unknown as Record<string, unknown>).scale_requirement as string) ?? 'growth',
    leadership_requirement: ((role as unknown as Record<string, unknown>).leadership_requirement as string) ?? 'individual',
    trajectory_requirement: ((role as unknown as Record<string, unknown>).trajectory_requirement as string) ?? 'ic_lead',
  };

  const dimensionScores = scoreCandidate(candidateData, roleData);
  const matchPct = computeMatchPct(dimensionScores, roleWeights);
  // Legacy structured-fit score is still computed for audit/explainability.
  // Ranking now uses deterministic requirement evidence coverage instead.
  const legacyStructuredFitScore = matchPct / 100;
  const requirementEvidenceScore = eligibility.skill_evidence.requirement_evidence_score;
  const productionEvidenceScore = eligibility.skill_evidence.production_evidence_score;
  const roleRankingPreset = (role as RoleEligibilityData & { ranking_preset?: string | null }).ranking_preset ?? null;
  const roleRankingWeights = getRankingWeights(roleRankingPreset);

  // Compute experience match score (1.0 = exact, 0.5 = within 1 band, 0.0 = outside)
  const candidateBandIdx = experienceBandIndex(candidateForMatch.years_experience);
  const roleBandIdx = experienceBandIndex(role.experience_needed);
  const bandDiff = roleBandIdx - candidateBandIdx;
  const experienceMatchScore = candidateBandIdx >= roleBandIdx ? 1.0 : bandDiff === 1 ? 0.5 : 0.0;
  const experienceFitReasoning = describeExperienceFit(
    candidateForMatch.years_experience,
    role.experience_needed,
    candidateBandIdx,
    roleBandIdx,
    experienceMatchScore,
    roleRankingWeights.seniority_fit
  );

  // Category match score
  const categoryMatchScore = candidateForMatch.role_category.toLowerCase() === role.category.toLowerCase() ? 1.0 : 0.0;

  const evidenceSimilarityScore = computeEvidenceSimilarity(role, candidateForMatch, assessment);

  // Build ranking inputs
  const rankingInputs: RankingInputs = {
    candidate_id: candidate.id,
    role_id: role.id,
    skills_overlap_count: eligibility.skills_overlap_count,
    required_skills_count: Math.max(1, [
      ...(role.required_skills ?? []),
      ...((role as RoleEligibilityData & { pending_required_skills?: string[] }).pending_required_skills ?? []),
    ].length),
    mcq_score: assessment?.mcq_score ?? null,
    voice_score: assessment?.voice_score ?? null,
    selectivity_score: selectivityScore,
    profile_complete: candidateForMatch.profile_complete,
    last_active_at: candidateForMatch.last_active_at,
    structured_fit_score: requirementEvidenceScore,
    requirement_evidence_score: requirementEvidenceScore,
    production_evidence_score: productionEvidenceScore,
    experience_match_score: experienceMatchScore,
    category_match_score: categoryMatchScore,
    evidence_similarity_score: evidenceSimilarityScore,
    ranking_preset: roleRankingPreset,
  };

  let activeRankingInputs = rankingInputs;
  let activeRankingSource = "deterministic_skill_evidence";
  let ranking: RankingResult | null = null;
  let aiRequirementEvidence: RequirementEvidenceExtraction | null = null;
  let aiRequirementEvidenceActiveScore: (RequirementEvidenceShadowScore & {
    ranking: {
      current_rank_score: number;
      shadow_rank_score: number;
      active_rank_score: number;
      rank_score_delta: number;
      components: RankingResult["components"];
      active_in_ranking: boolean;
    };
  }) | null = null;

  if (eligibility.eligible) {
    if (options.extractAiEvidenceFacts) {
      aiRequirementEvidence = await extractRequirementEvidenceFacts(role, candidateForMatch, assessment);
    } else if (options.reuseExistingAiEvidenceFacts) {
      aiRequirementEvidence = await fetchExistingRequirementEvidence(serviceClient, candidate.id, role.id);
    }

    if (aiRequirementEvidence) {
      const factScore = scoreRequirementEvidenceFacts(aiRequirementEvidence);
      if (factScore) {
        activeRankingInputs = {
          ...rankingInputs,
          structured_fit_score: factScore.requirement_evidence_score,
          requirement_evidence_score: factScore.requirement_evidence_score,
          production_evidence_score: factScore.production_evidence_score,
        };
        activeRankingSource = "ai_requirement_evidence_facts";
      }
    }

    // Compute rank score
    ranking = computeRankScore(activeRankingInputs);

    const fallbackRanking = activeRankingSource === "ai_requirement_evidence_facts"
      ? computeRankScore(rankingInputs)
      : ranking;
    const factScore = scoreRequirementEvidenceFacts(aiRequirementEvidence);
    if (factScore) {
      aiRequirementEvidenceActiveScore = {
        ...factScore,
        ranking: {
          current_rank_score: fallbackRanking.rank_score,
          shadow_rank_score: ranking.rank_score,
          active_rank_score: ranking.rank_score,
          rank_score_delta: ranking.rank_score - fallbackRanking.rank_score,
          components: ranking.components,
          active_in_ranking: activeRankingSource === "ai_requirement_evidence_facts",
        },
      };
    }

    // Upsert into review_queue (selectivity_score stored via ranking.components)
    await upsertReviewQueueEntry(serviceClient, eligibility, ranking, activeRankingInputs, candidateForMatch.last_active_at);

    // Generate decision_id and store on application record
    const decisionId = `ctc_ev_${crypto.randomUUID()}`;
    await serviceClient
      .from("applications")
      .update({ decision_id: decisionId })
      .eq("candidate_id", candidate.id)
      .eq("role_id", role.id);

    const scoreReasoning = {
      ...dimensionScores.reasoning,
      skills: {
        ...dimensionScores.reasoning.skills,
        legacy_structured_fit_score: legacyStructuredFitScore,
        deterministic_requirement_evidence_score: requirementEvidenceScore,
        deterministic_production_evidence_score: productionEvidenceScore,
        requirement_evidence_score: activeRankingInputs.requirement_evidence_score ?? requirementEvidenceScore,
        production_evidence_score: activeRankingInputs.production_evidence_score ?? productionEvidenceScore,
        ranking_source: activeRankingSource,
        evidence_matches: eligibility.skill_evidence.matches.slice(0, 12),
      },
      ranking: {
        preset: ranking.ranking_preset,
        weights: ranking.weights,
        source: activeRankingSource,
        rank_score: ranking.rank_score,
      },
      experience_fit: experienceFitReasoning,
      ai_requirement_evidence: aiRequirementEvidence,
      ai_requirement_evidence_shadow_score: aiRequirementEvidenceActiveScore,
    };

    // Store active scores on the review row. If AI evidence extraction is unavailable,
    // active scores are the deterministic fallback scores from eligibility.
    const { error: criterionUpdateError } = await serviceClient
      .from("review_queue")
      .update({
        score_domain_relevance: dimensionScores.domain_relevance,
        score_scale_match: dimensionScores.scale_match,
        score_skills_depth: dimensionScores.skills_depth,
        score_seniority_signals: dimensionScores.seniority_signals,
        score_trajectory: dimensionScores.trajectory,
        score_leadership: dimensionScores.leadership,
        score_reasoning: scoreReasoning,
        evidence_similarity_score: evidenceSimilarityScore,
      })
      .eq("role_id", eligibility.role_id)
      .eq("candidate_id", eligibility.candidate_id);

    if (criterionUpdateError) {
      console.error("review_queue criterion scores update failed:", criterionUpdateError.message);
    }
  }

  const auditRankingPreset = ranking?.ranking_preset ?? roleRankingPreset ?? "default";
  const auditRankingWeights = ranking?.weights ?? roleRankingWeights;

  // Audit log — every eligibility check result and ranking score components.
  // Requirements 13.4, 16.5, 36.9
  await appendAuditLog(
    serviceClient,
    MATCHING_ENGINE_ACTOR_ID,
    "matching_engine_eligibility_check",
    role.id,
    {
      candidate_id: candidate.id,
      role_id: role.id,
      eligible: eligibility.eligible,
      criteria: eligibility.criteria,
      skills_overlap_count: eligibility.skills_overlap_count,
      skill_evidence: eligibility.skill_evidence,
      ranking_inputs: {
        skills_overlap_count: activeRankingInputs.skills_overlap_count,
        required_skills_count: activeRankingInputs.required_skills_count,
        mcq_score: activeRankingInputs.mcq_score,
        voice_score: activeRankingInputs.voice_score,
        selectivity_score: activeRankingInputs.selectivity_score,
        profile_complete: activeRankingInputs.profile_complete,
        last_active_at: activeRankingInputs.last_active_at,
        structured_fit_score: activeRankingInputs.structured_fit_score ?? 0.5,
        requirement_evidence_score: activeRankingInputs.requirement_evidence_score ?? activeRankingInputs.structured_fit_score ?? 0.5,
        production_evidence_score: activeRankingInputs.production_evidence_score ?? 0,
        experience_match_score: activeRankingInputs.experience_match_score ?? 0.5,
        evidence_similarity_score: activeRankingInputs.evidence_similarity_score ?? 0,
        ranking_preset: auditRankingPreset,
        ranking_weights: auditRankingWeights,
        ranking_source: activeRankingSource,
        // private_job_context_used: true/false — content never logged (Req 27.10)
        private_job_context_used: !!(role as RoleEligibilityData & { private_job_context?: string | null }).private_job_context,
      },
      // Structured fit breakdown — Requirement 36.9
      structured_fit_breakdown: {
        dimension_scores: dimensionScores,
        weights_used: roleWeights,
        match_pct: matchPct,
        claude_used: false,
      },
      ai_requirement_evidence: aiRequirementEvidence
        ? {
            status: aiRequirementEvidence.status,
            facts_count: aiRequirementEvidence.facts.length,
            error_code: aiRequirementEvidence.error_code ?? null,
            model: aiRequirementEvidence.model,
            shadow_requirement_evidence_score:
              aiRequirementEvidenceActiveScore?.requirement_evidence_score ?? null,
            shadow_production_evidence_score:
              aiRequirementEvidenceActiveScore?.production_evidence_score ?? null,
            shadow_rank_score:
              aiRequirementEvidenceActiveScore?.ranking.shadow_rank_score ?? null,
            active_in_ranking:
              aiRequirementEvidenceActiveScore?.ranking.active_in_ranking ?? false,
          }
        : { status: "not_requested" },
      ranking_result: ranking
        ? {
            ranking_preset: ranking.ranking_preset,
            weights: ranking.weights,
            rank_score: ranking.rank_score,
            components: ranking.components,
          }
        : null,
    }
  );

  return { eligible: eligibility.eligible };
}

// ---------------------------------------------------------------------------
// Trigger handlers
// ---------------------------------------------------------------------------

/**
 * 'candidate_swipe' trigger:
 * Check this candidate against all active roles they have completed assessments for.
 * Called when a candidate completes their assessment (MCQ + voice).
 */
async function handleCandidateSwipe(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<{ processed: number; eligible: number }> {
  const candidate = await fetchCandidate(serviceClient, candidateId);
  if (!candidate) {
    console.warn(`handleCandidateSwipe: candidate ${candidateId} not found or inactive.`);
    return { processed: 0, eligible: 0 };
  }

  const roles = await fetchActiveRoles(serviceClient);
  const affectedRoles = new Set<string>();
  let eligibleCount = 0;

  for (const role of roles) {
    const { eligible } = await processPair(serviceClient, candidate, role, { extractAiEvidenceFacts: true });
    if (eligible) {
      eligibleCount++;
      affectedRoles.add(role.id);
    }
  }

  // Re-rank all affected roles
  for (const roleId of affectedRoles) {
    await reRankQueue(serviceClient, roleId);
  }

  return { processed: roles.length, eligible: eligibleCount };
}

/**
 * 'role_update' trigger:
 * Re-score only unreviewed candidates already in this role's review queue.
 * Candidate-side inputs come from the frozen application snapshot when present.
 */
async function handleRoleUpdate(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<{ processed: number; eligible: number }> {
  const role = await fetchRole(serviceClient, roleId);
  if (!role) {
    console.warn(`handleRoleUpdate: role ${roleId} not found or inactive.`);
    return { processed: 0, eligible: 0 };
  }

  const { data: queueRows, error } = await serviceClient
    .from("review_queue")
    .select("candidate_id")
    .eq("role_id", roleId)
    .eq("hirer_reviewed", false);

  if (error || !queueRows?.length) {
    if (error) console.error(`handleRoleUpdate: failed to fetch queue for role ${roleId}:`, error.message);
    return { processed: 0, eligible: 0 };
  }

  let processed = 0;
  let eligibleCount = 0;

  for (const row of queueRows as Array<{ candidate_id: string }>) {
    const candidate = await fetchCandidate(serviceClient, row.candidate_id);
    if (!candidate) continue;
    processed += 1;

    const { eligible } = await processPair(
      serviceClient,
      candidate,
      role,
      { extractAiEvidenceFacts: false, reuseExistingAiEvidenceFacts: true }
    );
    if (eligible) {
      eligibleCount += 1;
    } else {
      await serviceClient
        .from("review_queue")
        .delete()
        .eq("role_id", roleId)
        .eq("candidate_id", row.candidate_id)
        .eq("hirer_reviewed", false);
    }
  }

  await reRankQueue(serviceClient, roleId);
  return { processed, eligible: eligibleCount };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

type TriggerType = "candidate_swipe" | "role_update";

interface MatchingEngineRequest {
  trigger: TriggerType;
  candidate_id?: string;
  role_id?: string;
}

interface ApplicationSnapshotContext {
  id: string;
  candidate_yes: boolean | null;
  status: string;
  candidate_snapshot: Record<string, unknown> | null;
  candidate_embedding_snapshot?: unknown;
  candidate_embedding_source_hash?: string | null;
  candidate_embedding_model_version?: string | null;
}

function validateRequestBody(
  raw: unknown
):
  | { valid: true; body: MatchingEngineRequest }
  | { valid: false; error: string; status: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object.", status: 400 };
  }

  const body = raw as Record<string, unknown>;

  if (body.trigger !== "candidate_swipe" && body.trigger !== "role_update") {
    return {
      valid: false,
      error: `trigger must be "candidate_swipe" or "role_update".`,
      status: 400,
    };
  }

  if (body.trigger === "candidate_swipe" && (typeof body.candidate_id !== "string" || body.candidate_id.trim().length === 0)) {
    return {
      valid: false,
      error: "candidate_id is required for trigger 'candidate_swipe'.",
      status: 400,
    };
  }

  if (body.trigger === "role_update" && (typeof body.role_id !== "string" || body.role_id.trim().length === 0)) {
    return {
      valid: false,
      error: "role_id is required for trigger 'role_update'.",
      status: 400,
    };
  }

  return {
    valid: true,
    body: {
      trigger: body.trigger,
      candidate_id: typeof body.candidate_id === "string" ? body.candidate_id.trim() : undefined,
      role_id: typeof body.role_id === "string" ? body.role_id.trim() : undefined,
    },
  };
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
  // Authorization: only internal calls with service-role key are allowed.
  // Prevents external abuse (e.g., passing arbitrary candidate_id).
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  const apiKeyHeader = req.headers.get("apikey");
  const expectedKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  
  let authorized = false;
  if (expectedKey && (apiKeyHeader === expectedKey || (authHeader && authHeader.includes(expectedKey)))) {
    authorized = true;
  }
  // Fallback: check if the JWT in the header has role=service_role
  if (!authorized && authHeader) {
    try {
      const token = authHeader.replace("Bearer ", "");
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.role === "service_role" && payload.ref === "qddgfxilizyqlybxrlsy") {
        authorized = true;
      }
    } catch {
      // Invalid JWT format — not authorized
    }
  }
  if (!authorized) {
    return jsonResponse({ error: "Unauthorized. Internal use only." }, 401);
  }

  // Parse request body
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateRequestBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const { trigger, candidate_id, role_id } = validation.body;
  const serviceClient = getServiceClient();

  console.info(`matching-engine triggered: ${trigger}`, {
    candidate_id,
    role_id,
  });

  try {
    let result: { processed: number; eligible: number };

    switch (trigger) {
      case "candidate_swipe":
        result = await handleCandidateSwipe(serviceClient, candidate_id!);
        break;

      case "role_update":
        result = await handleRoleUpdate(serviceClient, role_id!);
        break;

      default:
        return jsonResponse({ error: "Unknown trigger." }, 400);
    }

    console.info(`matching-engine complete: ${trigger}`, result);

    return jsonResponse(
      {
        trigger,
        processed: result.processed,
        eligible: result.eligible,
        message: "Matching engine run complete.",
      },
      200
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`matching-engine unhandled error [${trigger}]:`, message);
    captureException(err, { functionName: 'matching-engine' });
    return jsonResponse({ error: "Internal server error." }, 500);
  }
});
