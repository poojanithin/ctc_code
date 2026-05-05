/**
 * matching-engine Edge Function
 *
 * POST /matching-engine
 * Body: {
 *   trigger: 'candidate_swipe' | 'role_posted' | 'assessment_gate',
 *   candidate_id?: string,   // required for 'candidate_swipe'
 *   role_id?: string,        // required for 'role_posted'
 * }
 *
 * Trigger semantics:
 *   'candidate_swipe'   — check this candidate against all active roles
 *   'role_posted'       — check all eligible candidates against this new role
 *   'assessment_gate'   — process all unprocessed assessment_gate_events rows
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
  type CandidateEligibilityData,
  type RoleEligibilityData,
  type AssessmentEligibilityData,
  type EligibilityResult,
} from "./eligibility.ts";
import { computeRankScore, computeSelectivityScore, type RankingInputs, type RankingResult } from "./ranking.ts";
import { scoreCvRelevanceWithCriteria, DEFAULT_WEIGHTS, type CvRelevanceResult, type WeightConfig } from "./cv-relevance-scorer.ts";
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
    .select("id, category, required_skills, work_preference, city, country, region, who_can_apply, visa_sponsorship_available, relocation_support_available, experience_needed, private_job_context, week_one, weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory")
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
    .select("id, category, required_skills, work_preference, city, country, region, who_can_apply, visa_sponsorship_available, relocation_support_available, experience_needed, private_job_context, week_one, weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory")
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
      "id, role_category, skills, work_preference, city, country, region, location_flexibility, requires_visa_sponsorship, years_experience, profile_complete, last_active_at, selectivity_score, cv_cooldown_until, extracted_projects, extracted_scale, extracted_experience_timeline"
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

/** Fetch all active candidates. */
async function fetchActiveCandidates(
  serviceClient: ReturnType<typeof getServiceClient>
): Promise<CandidateEligibilityData[]> {
  const now = new Date().toISOString();
  const { data, error } = await serviceClient
    .from("candidates")
    .select(
      "id, role_category, skills, work_preference, city, country, region, location_flexibility, requires_visa_sponsorship, years_experience, profile_complete, last_active_at, selectivity_score"
    )
    .eq("is_active", true)
    // Exclude candidates in CV cooldown (Req 23.6)
    .or(`cv_cooldown_until.is.null,cv_cooldown_until.lte.${now}`);

  if (error || !data) return [];
  return data as CandidateEligibilityData[];
}

/** Fetch the assessment for a specific candidate-role pair. */
async function fetchAssessment(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<AssessmentEligibilityData | null> {
  const { data, error } = await serviceClient
    .from("assessments")
    .select("is_complete, is_valid, mcq_score, voice_score")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .single();

  if (error || !data) return null;
  return data as AssessmentEligibilityData;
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
      cv_relevance_score: ranking.components.cv_relevance_score,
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
      "id, candidate_id, skills_overlap_count, mcq_score, voice_score, selectivity_score, profile_completeness, last_active_at"
    )
    .eq("role_id", roleId);

  if (fetchError || !entries || entries.length === 0) {
    if (fetchError) {
      console.error(`review_queue fetch for re-ranking failed (role ${roleId}):`, fetchError.message);
    }
    return;
  }

  // Fetch the role's required_skills count for normalisation
  const { data: roleData, error: roleError } = await serviceClient
    .from("roles")
    .select("required_skills")
    .eq("id", roleId)
    .single();

  const requiredSkillsCount = roleError || !roleData
    ? 1
    : (roleData.required_skills as string[]).length;

  const now = new Date();

  // Compute rank_score for each entry
  type EntryWithScore = {
    id: string;
    candidate_id: string;
    rank_score: number;
  };

  const scored: EntryWithScore[] = entries.map((entry: {
    id: string;
    candidate_id: string;
    skills_overlap_count: number;
    mcq_score: number | null;
    voice_score: number | null;
    selectivity_score: number | null;
    profile_completeness: number | null;
    last_active_at: string;
  }) => {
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
    };
    const result = computeRankScore(inputs, now);
    return { id: entry.id, candidate_id: entry.candidate_id, rank_score: result.rank_score };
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
      .update({ rank: i + 1, updated_at: now.toISOString() })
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
// CV relevance scoring via Claude — Requirement 27.6, 27.7
// ---------------------------------------------------------------------------

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

/**
 * Call Claude to score how well a candidate's CV extracted data aligns
 * with the role's private job context.
 *
 * Returns a score 0.0-1.0. Returns 0.5 (neutral) on any failure.
 * Never logs the content of private_job_context — only that it was used.
 * Requirement 27.6, 27.10
 */
async function scoreCvRelevance(
  candidate: CandidateEligibilityData & {
    extracted_projects?: unknown;
    extracted_scale?: string | null;
    extracted_experience_timeline?: unknown;
  },
  role: RoleEligibilityData & {
    private_job_context?: string | null;
    week_one?: string;
  }
): Promise<number> {
  // Default to neutral if no private context or no CV data
  const hasPrivateContext = role.private_job_context && role.private_job_context.trim().length > 0;
  const hasCvData = candidate.extracted_projects || candidate.extracted_scale || candidate.extracted_experience_timeline;

  if (!hasPrivateContext || !hasCvData) {
    return 0.5;
  }

  if (!ANTHROPIC_API_KEY) {
    console.warn("ANTHROPIC_API_KEY not set — cv_relevance_score defaulting to 0.5");
    return 0.5;
  }

  const prompt = `You are a hiring signal evaluator. Compare this candidate's experience against this role's requirements.

Role requirements: ${role.private_job_context}
Required skills: ${(role.required_skills ?? []).join(", ")}
Week one: ${role.week_one ?? ""}

Candidate experience:
Projects: ${JSON.stringify(candidate.extracted_projects ?? [])}
Largest scale: ${candidate.extracted_scale ?? "not provided"}
Experience timeline: ${JSON.stringify(candidate.extracted_experience_timeline ?? [])}

Return a single JSON object:
{
  "cv_relevance_score": 0.0,
  "reasoning": "one sentence explanation"
}

Score from 0.0 to 1.0.
0.0 = no relevant experience at all
0.5 = some relevant experience
1.0 = highly relevant experience

Score objectively on experience relevance only. Do not infer or factor in gender, nationality, age, accent, name, or any demographic signal.`;

  try {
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
        max_tokens: 256,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!response.ok) {
      console.warn(`cv_relevance Claude API error ${response.status} — defaulting to 0.5`);
      return 0.5;
    }

    const data = await response.json() as { content: Array<{ type: string; text: string }> };
    const textBlock = data.content?.find((b) => b.type === "text");
    if (!textBlock) return 0.5;

    const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return 0.5;

    const parsed = JSON.parse(jsonMatch[0]) as { cv_relevance_score?: number };
    const score = parsed.cv_relevance_score;

    if (typeof score !== "number" || !Number.isFinite(score)) return 0.5;
    return Math.min(Math.max(score, 0.0), 1.0);
  } catch (err) {
    console.warn("cv_relevance scoring failed (non-fatal):", err instanceof Error ? err.message : String(err));
    return 0.5;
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
  role: RoleEligibilityData
): Promise<{ eligible: boolean }> {
  // Fetch assessment for this pair
  const assessment = await fetchAssessment(serviceClient, candidate.id, role.id);

  // Run eligibility check
  const eligibility = checkEligibility(candidate, role, assessment);

  // Compute selectivity score from the applications table (Requirement 13.2)
  const { yesCount, totalSeen } = await fetchSelectivityData(serviceClient, candidate.id);
  const selectivityScore = computeSelectivityScore(yesCount, totalSeen);

  // Compute CV relevance score via Claude with five-criterion rubric (Requirement 36.6)
  // Uses private_job_context from role — never logged, never exposed to candidates
  const roleWeights: WeightConfig = {
    weight_domain_relevance: (role as unknown as Record<string, number>).weight_domain_relevance ?? DEFAULT_WEIGHTS.weight_domain_relevance,
    weight_scale_match: (role as unknown as Record<string, number>).weight_scale_match ?? DEFAULT_WEIGHTS.weight_scale_match,
    weight_skills_depth: (role as unknown as Record<string, number>).weight_skills_depth ?? DEFAULT_WEIGHTS.weight_skills_depth,
    weight_seniority_signals: (role as unknown as Record<string, number>).weight_seniority_signals ?? DEFAULT_WEIGHTS.weight_seniority_signals,
    weight_trajectory: (role as unknown as Record<string, number>).weight_trajectory ?? DEFAULT_WEIGHTS.weight_trajectory,
  };

  const cvRelevanceResult: CvRelevanceResult = await scoreCvRelevanceWithCriteria({
    privateJobContext: (role as RoleEligibilityData & { private_job_context?: string | null }).private_job_context,
    requiredSkills: role.required_skills ?? [],
    weekOne: (role as RoleEligibilityData & { week_one?: string }).week_one ?? "",
    extractedProjects: (candidate as CandidateEligibilityData & { extracted_projects?: unknown }).extracted_projects,
    extractedScale: (candidate as CandidateEligibilityData & { extracted_scale?: string | null }).extracted_scale ?? null,
    extractedExperienceTimeline: (candidate as CandidateEligibilityData & { extracted_experience_timeline?: unknown }).extracted_experience_timeline,
    weights: roleWeights,
    anthropicApiKey: ANTHROPIC_API_KEY,
  });

  const cvRelevanceScore = cvRelevanceResult.cv_relevance_score;

  // Compute experience match score (1.0 = exact, 0.5 = within 1 band, 0.0 = outside)
  const { experienceBandIndex } = await import("./eligibility.ts");
  const candidateBandIdx = experienceBandIndex(candidate.years_experience);
  const roleBandIdx = experienceBandIndex(role.experience_needed);
  const bandDiff = Math.abs(candidateBandIdx - roleBandIdx);
  const experienceMatchScore = bandDiff === 0 ? 1.0 : bandDiff === 1 ? 0.5 : 0.0;

  // Category match score
  const categoryMatchScore = candidate.role_category.toLowerCase() === role.category.toLowerCase() ? 1.0 : 0.0;

  // Relocation boost — Requirement 32.5
  // +0.05 when candidate is open to relocation AND role offers relocation support
  const relocationBoost =
    (candidate.location_flexibility === "anywhere" || candidate.location_flexibility === "same_region" || candidate.location_flexibility === "same_country") &&
    (role as RoleEligibilityData & { relocation_support_available?: boolean }).relocation_support_available === true
      ? 0.05
      : 0.0;

  // Build ranking inputs
  const rankingInputs: RankingInputs = {
    candidate_id: candidate.id,
    role_id: role.id,
    skills_overlap_count: eligibility.skills_overlap_count,
    required_skills_count: role.required_skills.length,
    mcq_score: assessment?.mcq_score ?? null,
    voice_score: assessment?.voice_score ?? null,
    selectivity_score: selectivityScore,
    profile_complete: candidate.profile_complete,
    last_active_at: candidate.last_active_at,
    cv_relevance_score: cvRelevanceScore,
    experience_match_score: experienceMatchScore,
    category_match_score: categoryMatchScore,
    relocation_boost: relocationBoost,
  };

  let ranking: RankingResult | null = null;

  if (eligibility.eligible) {
    // Compute rank score
    ranking = computeRankScore(rankingInputs);

    // Upsert into review_queue (selectivity_score stored via ranking.components)
    await upsertReviewQueueEntry(serviceClient, eligibility, ranking, rankingInputs, candidate.last_active_at);

    // Store raw criterion scores on review_queue row — Requirement 36.6
    if (cvRelevanceResult.criterion_scores) {
      const { error: criterionUpdateError } = await serviceClient
        .from("review_queue")
        .update({
          score_domain_relevance: cvRelevanceResult.criterion_scores.domain_relevance,
          score_scale_match: cvRelevanceResult.criterion_scores.scale_match,
          score_skills_depth: cvRelevanceResult.criterion_scores.skills_depth,
          score_seniority_signals: cvRelevanceResult.criterion_scores.seniority_signals,
          score_trajectory: cvRelevanceResult.criterion_scores.trajectory,
        })
        .eq("role_id", eligibility.role_id)
        .eq("candidate_id", eligibility.candidate_id);

      if (criterionUpdateError) {
        console.error("review_queue criterion scores update failed:", criterionUpdateError.message);
      }
    }
  }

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
      ranking_inputs: {
        skills_overlap_count: rankingInputs.skills_overlap_count,
        required_skills_count: rankingInputs.required_skills_count,
        mcq_score: rankingInputs.mcq_score,
        voice_score: rankingInputs.voice_score,
        selectivity_score: rankingInputs.selectivity_score,
        profile_complete: rankingInputs.profile_complete,
        last_active_at: rankingInputs.last_active_at,
        cv_relevance_score: rankingInputs.cv_relevance_score ?? 0.5,
        // private_job_context_used: true/false — content never logged (Req 27.10)
        private_job_context_used: !!(role as RoleEligibilityData & { private_job_context?: string | null }).private_job_context,
      },
      // CV relevance breakdown — Requirement 36.9
      cv_relevance_breakdown: {
        criterion_scores: cvRelevanceResult.criterion_scores,
        weights_used: roleWeights,
        cv_relevance_score: cvRelevanceResult.cv_relevance_score,
        used_fallback: cvRelevanceResult.used_fallback,
        fallback_reason: cvRelevanceResult.fallback_reason ?? null,
        used_custom_weights: (
          roleWeights.weight_domain_relevance !== DEFAULT_WEIGHTS.weight_domain_relevance ||
          roleWeights.weight_scale_match !== DEFAULT_WEIGHTS.weight_scale_match ||
          roleWeights.weight_skills_depth !== DEFAULT_WEIGHTS.weight_skills_depth ||
          roleWeights.weight_seniority_signals !== DEFAULT_WEIGHTS.weight_seniority_signals ||
          roleWeights.weight_trajectory !== DEFAULT_WEIGHTS.weight_trajectory
        ),
      },
      ranking_result: ranking
        ? {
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
 * Check this candidate against all active roles.
 * Called when a candidate swipes right on a role.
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
    const { eligible } = await processPair(serviceClient, candidate, role);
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
 * 'role_posted' trigger:
 * Check all active candidates against this new role.
 * Called when a hirer posts a new role.
 */
async function handleRolePosted(
  serviceClient: ReturnType<typeof getServiceClient>,
  roleId: string
): Promise<{ processed: number; eligible: number }> {
  const role = await fetchRole(serviceClient, roleId);
  if (!role) {
    console.warn(`handleRolePosted: role ${roleId} not found or inactive.`);
    return { processed: 0, eligible: 0 };
  }

  const candidates = await fetchActiveCandidates(serviceClient);
  let eligibleCount = 0;

  for (const candidate of candidates) {
    const { eligible } = await processPair(serviceClient, candidate, role);
    if (eligible) eligibleCount++;
  }

  // Re-rank this role's queue once after processing all candidates
  if (eligibleCount > 0) {
    await reRankQueue(serviceClient, roleId);
  }

  return { processed: candidates.length, eligible: eligibleCount };
}

/**
 * 'assessment_gate' trigger:
 * Process all unprocessed assessment_gate_events rows.
 * Called by polling or webhook when assessments complete.
 */
async function handleAssessmentGate(
  serviceClient: ReturnType<typeof getServiceClient>
): Promise<{ processed: number; eligible: number }> {
  // Fetch all unprocessed gate events, ordered by passed_at ascending
  const { data: events, error: eventsError } = await serviceClient
    .from("assessment_gate_events")
    .select("id, candidate_id, role_id")
    .eq("processed", false)
    .order("passed_at", { ascending: true });

  if (eventsError || !events || events.length === 0) {
    if (eventsError) {
      console.error("assessment_gate_events fetch failed:", eventsError.message);
    }
    return { processed: 0, eligible: 0 };
  }

  const affectedRoles = new Set<string>();
  let eligibleCount = 0;

  for (const event of events as Array<{ id: string; candidate_id: string; role_id: string }>) {
    const candidate = await fetchCandidate(serviceClient, event.candidate_id);
    const role = await fetchRole(serviceClient, event.role_id);

    if (!candidate || !role) {
      // Mark as processed even if candidate/role is gone (deactivated/deleted)
      await serviceClient
        .from("assessment_gate_events")
        .update({ processed: true })
        .eq("id", event.id);
      continue;
    }

    const { eligible } = await processPair(serviceClient, candidate, role);
    if (eligible) {
      eligibleCount++;
      affectedRoles.add(role.id);
    }

    // Mark the gate event as processed
    const { error: markError } = await serviceClient
      .from("assessment_gate_events")
      .update({ processed: true })
      .eq("id", event.id);

    if (markError) {
      console.error(
        `Failed to mark assessment_gate_event ${event.id} as processed:`,
        markError.message
      );
    }
  }

  // Re-rank all affected roles
  for (const roleId of affectedRoles) {
    await reRankQueue(serviceClient, roleId);
  }

  return { processed: events.length, eligible: eligibleCount };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

type TriggerType = "candidate_swipe" | "role_posted" | "assessment_gate";

interface MatchingEngineRequest {
  trigger: TriggerType;
  candidate_id?: string;
  role_id?: string;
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
  const validTriggers: TriggerType[] = ["candidate_swipe", "role_posted", "assessment_gate"];

  if (!body.trigger || !validTriggers.includes(body.trigger as TriggerType)) {
    return {
      valid: false,
      error: `trigger must be one of: ${validTriggers.join(", ")}.`,
      status: 400,
    };
  }

  const trigger = body.trigger as TriggerType;

  if (trigger === "candidate_swipe") {
    if (typeof body.candidate_id !== "string" || body.candidate_id.trim().length === 0) {
      return {
        valid: false,
        error: "candidate_id is required for trigger 'candidate_swipe'.",
        status: 400,
      };
    }
  }

  if (trigger === "role_posted") {
    if (typeof body.role_id !== "string" || body.role_id.trim().length === 0) {
      return {
        valid: false,
        error: "role_id is required for trigger 'role_posted'.",
        status: 400,
      };
    }
  }

  return {
    valid: true,
    body: {
      trigger,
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

      case "role_posted":
        result = await handleRolePosted(serviceClient, role_id!);
        break;

      case "assessment_gate":
        result = await handleAssessmentGate(serviceClient);
        break;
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
