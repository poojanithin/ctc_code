/**
 * Node.js-compatible re-implementation of the ranking logic from
 * supabase/functions/matching-engine/ranking.ts.
 *
 * The Deno edge function uses Deno-specific imports (.ts extensions, Deno globals)
 * which Jest/Node cannot resolve. This file re-implements the same pure logic
 * without any Deno dependencies so Jest can test it directly.
 *
 * Requirements: 13.2
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Weights must sum to 1.0. Voice score and preference gates are not used in ranking. */
export const RANKING_WEIGHTS = {
  requirement_evidence: 0.55,
  mcq_score: 0.20,
  production_evidence: 0.10,
  seniority_fit: 0.10,
  evidence_similarity: 0.03,
  profile_completeness: 0.01,
  recency: 0.01,
} as const;

// ---------------------------------------------------------------------------
// Selectivity score
// ---------------------------------------------------------------------------

/**
 * Compute the selectivity score from raw application counts.
 *
 * selectivity_score = 1 - (yesCount / totalSeen)
 *
 * Higher score = more selective = ranked higher in review queue.
 *
 * Edge cases:
 *   - totalSeen = 0: return 1.0 (maximally selective by default — no data yet)
 *   - yesCount > totalSeen: clamp yesCount to totalSeen before dividing
 *
 * Requirements: 13.2
 */
export function computeSelectivityScore(yesCount: number, totalSeen: number): number {
  if (totalSeen <= 0) return 1.0;
  const clampedYes = Math.min(yesCount, totalSeen);
  return 1 - clampedYes / totalSeen;
}

// ---------------------------------------------------------------------------
// Other ranking component calculators (mirrored from ranking.ts)
// ---------------------------------------------------------------------------

export function normaliseSkillsOverlap(overlapCount: number, requiredSkillsCount: number): number {
  const denominator = Math.max(requiredSkillsCount, 1);
  return Math.min(overlapCount / denominator, 1.0);
}

export function normaliseMcqScore(mcqScore: number | null): number {
  if (mcqScore === null || mcqScore === undefined) return 0.0;
  return Math.min(Math.max(mcqScore / 100, 0.0), 1.0);
}

export function normaliseVoiceScore(voiceScore: number | null): number {
  if (voiceScore === null || voiceScore === undefined) return 0.0;
  return Math.min(Math.max(voiceScore / 10, 0.0), 1.0);
}

export function resolveSelectivityScore(selectivityScore: number | null): number {
  if (selectivityScore === null || selectivityScore === undefined) return 0.5;
  return Math.min(Math.max(selectivityScore, 0.0), 1.0);
}

export function computeProfileCompleteness(profileComplete: boolean): number {
  return profileComplete ? 1.0 : 0.5;
}

export function computeRecencyScore(lastActiveAt: string, now: Date = new Date()): number {
  const lastActive = new Date(lastActiveAt);
  const diffMs = now.getTime() - lastActive.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);

  if (diffDays <= 7) return 1.0;
  if (diffDays <= 30) return 0.5;
  return 0.0;
}

export interface RankingInputs {
  candidate_id: string;
  role_id: string;
  skills_overlap_count: number;
  required_skills_count: number;
  mcq_score: number | null;
  voice_score: number | null;
  selectivity_score: number | null;
  profile_complete: boolean;
  last_active_at: string;
  structured_fit_score?: number | null;
  requirement_evidence_score?: number | null;
  production_evidence_score?: number | null;
  experience_match_score?: number;
  category_match_score?: number;
  evidence_similarity_score?: number;
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

export function computeRankScore(inputs: RankingInputs, now: Date = new Date()) {
  const skillsOverlapNormalized = normaliseSkillsOverlap(inputs.skills_overlap_count, inputs.required_skills_count);
  const mcqScoreNormalized = normaliseMcqScore(inputs.mcq_score);
  const voiceScoreNormalized = normaliseVoiceScore(inputs.voice_score);
  const selectivityScore = resolveSelectivityScore(inputs.selectivity_score);
  const profileCompleteness = computeProfileCompleteness(inputs.profile_complete);
  const recencyScore = computeRecencyScore(inputs.last_active_at, now);
  const structuredFitScore = inputs.structured_fit_score != null ? clamp01(inputs.structured_fit_score) : 0.5;
  const requirementEvidenceScore = inputs.requirement_evidence_score != null ? clamp01(inputs.requirement_evidence_score) : structuredFitScore;
  const productionEvidenceScore = inputs.production_evidence_score != null ? clamp01(inputs.production_evidence_score) : 0;
  const experienceMatchScore = clamp01(inputs.experience_match_score ?? 0.5);
  const categoryMatchScore = inputs.category_match_score ?? 0;
  const evidenceSimilarityScore = clamp01(inputs.evidence_similarity_score ?? 0);

  const rankScore =
    requirementEvidenceScore * RANKING_WEIGHTS.requirement_evidence +
    mcqScoreNormalized * RANKING_WEIGHTS.mcq_score +
    productionEvidenceScore * RANKING_WEIGHTS.production_evidence +
    experienceMatchScore * RANKING_WEIGHTS.seniority_fit +
    evidenceSimilarityScore * RANKING_WEIGHTS.evidence_similarity +
    profileCompleteness * RANKING_WEIGHTS.profile_completeness +
    recencyScore * RANKING_WEIGHTS.recency;

  return {
    candidate_id: inputs.candidate_id,
    role_id: inputs.role_id,
    rank_score: rankScore,
    components: {
      skills_overlap_normalized: skillsOverlapNormalized,
      mcq_score_normalized: mcqScoreNormalized,
      voice_score_normalized: voiceScoreNormalized,
      selectivity_score: selectivityScore,
      profile_completeness: profileCompleteness,
      recency_score: recencyScore,
      structured_fit_score: structuredFitScore,
      requirement_evidence_score: requirementEvidenceScore,
      production_evidence_score: productionEvidenceScore,
      experience_match_score: experienceMatchScore,
      category_match_score: categoryMatchScore,
      evidence_similarity_score: evidenceSimilarityScore,
    },
  };
}
