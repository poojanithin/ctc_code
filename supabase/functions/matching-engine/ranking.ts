/**
 * ranking.ts — Matching Engine ranking formula
 *
 * Computes a rank_score for an eligible candidate-role pair using the
 * weighted formula defined by the role ranking preset.
 *
 * Default preset:
 *   requirement_evidence 0.55, MCQ 0.20, production evidence 0.10,
 *   seniority fit 0.10, evidence similarity 0.03, profile 0.01, recency 0.01.
 *
 * Technical preset:
 *   requirement_evidence 0.40, MCQ 0.25, production evidence 0.25,
 *   seniority fit 0.08, evidence similarity 0.02.
 *
 * Where:
 *   - skills_overlap_count: overlapping skills / max(required_skills.length, 1), 0-1
 *   - mcq_score_normalized: mcq_score / 100
 *   - requirement_evidence_score: requirement-by-requirement evidence coverage, 0-1
 *   - production_evidence_score: concrete CV/project/timeline evidence, 0-1
 *   - selectivity_score: from candidates.selectivity_score (already 0-1)
 *   - profile_completeness: 1.0 if profile_complete = true, else 0.5
 *   - recency_score: 1.0 if last_active_at within 7 days,
 *                    0.5 if within 30 days, 0.0 otherwise
 *   - evidence_similarity_score: tie-breaker between role evidence and candidate impact examples
 *
 * No demographic inputs. No voice score (removed for bias-free ranking).
 * All inputs are logged. Requirements: 13.2, 13.3, 13.4.
 */

import {
  DEFAULT_RANKING_PRESET,
  RANKING_WEIGHT_PRESETS,
  getRankingWeights,
  resolveRankingPreset,
  type RankingPreset,
  type RankingWeights,
} from "../_shared/ranking-presets.ts";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Backward-compatible default weights. Role ranking uses RANKING_WEIGHT_PRESETS. */
export const RANKING_WEIGHTS = RANKING_WEIGHT_PRESETS.default;
export { DEFAULT_RANKING_PRESET, RANKING_WEIGHT_PRESETS, getRankingWeights };
export type { RankingPreset, RankingWeights };

/** Days thresholds for recency scoring. */
const RECENCY_RECENT_DAYS = 7;
const RECENCY_MODERATE_DAYS = 30;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RankingInputs {
  candidate_id: string;
  role_id: string;
  /** Raw count of overlapping skills (not yet normalised). */
  skills_overlap_count: number;
  /** Total required skills for the role (used to normalise overlap). */
  required_skills_count: number;
  /** MCQ score as a percentage 0-100, or null if not yet scored. */
  mcq_score: number | null;
  /** Voice overall score 1-10, or null if not yet scored. Kept for data compatibility but not used in ranking. */
  voice_score: number | null;
  /** Selectivity score 0-1 from candidates table, or null if not computed. */
  selectivity_score: number | null;
  /** Whether the candidate's profile is marked complete. */
  profile_complete: boolean;
  /** ISO 8601 timestamp of the candidate's last activity. */
  last_active_at: string;
  /** Structured profile-role fit score 0-1, defaults to 0.5 if not available. Requirement 27.7 */
  structured_fit_score?: number | null;
  /** Requirement-by-requirement evidence coverage 0-1. Falls back to structured_fit_score for legacy rows. */
  requirement_evidence_score?: number | null;
  /** Concrete non-voice production evidence coverage 0-1. */
  production_evidence_score?: number | null;
  /** Experience band match score 0-1. */
  experience_match_score?: number;
  /** Category match score 0 or 1. */
  category_match_score?: number;
  /** Relocation boost +0.05 when candidate open to relocation and role offers support. Req 32.5 */
  relocation_boost?: number;
  /** Evidence similarity 0-1 between role context/week-one work and candidate impact examples. Tie-breaker only. */
  evidence_similarity_score?: number;
  /** Role-level ranking preset. Defaults to the existing weighting when absent. */
  ranking_preset?: RankingPreset | string | null;
}

/**
 * Detailed breakdown of each score component, used for audit logging
 * (Requirements 13.4, 16.5) and for storing in review_queue.
 */
export interface RankingResult {
  candidate_id: string;
  role_id: string;
  ranking_preset: RankingPreset;
  weights: RankingWeights;
  rank_score: number;
  components: {
    skills_overlap_normalized: number;
    mcq_score_normalized: number;
    voice_score_normalized: number;
    selectivity_score: number;
    profile_completeness: number;
    recency_score: number;
    structured_fit_score: number;
    requirement_evidence_score: number;
    production_evidence_score: number;
    experience_match_score: number;
    category_match_score: number;
    evidence_similarity_score: number;
  };
}

// ---------------------------------------------------------------------------
// Component calculators
// ---------------------------------------------------------------------------

/**
 * Normalise skills overlap count to [0, 1].
 * skills_overlap_count / max(required_skills_count, 1)
 * Capped at 1.0 to handle edge cases where overlap exceeds required count.
 */
export function normaliseSkillsOverlap(
  overlapCount: number,
  requiredSkillsCount: number
): number {
  const denominator = Math.max(requiredSkillsCount, 1);
  return Math.min(overlapCount / denominator, 1.0);
}

/**
 * Normalise MCQ score (0-100) to [0, 1].
 * Defaults to 0.0 if null (assessment not yet scored).
 */
export function normaliseMcqScore(mcqScore: number | null): number {
  if (mcqScore === null || mcqScore === undefined) return 0.0;
  return Math.min(Math.max(mcqScore / 100, 0.0), 1.0);
}

/**
 * Normalise voice score (1-10) to [0, 1].
 * Defaults to 0.0 if null (assessment not yet scored).
 * Kept for data compatibility but NOT used in rank_score calculation.
 */
export function normaliseVoiceScore(voiceScore: number | null): number {
  if (voiceScore === null || voiceScore === undefined) return 0.0;
  return Math.min(Math.max(voiceScore / 10, 0.0), 1.0);
}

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

/**
 * Return the selectivity score, defaulting to 0.5 if null.
 * The selectivity score is already in [0, 1] from the candidates table.
 */
export function resolveSelectivityScore(selectivityScore: number | null): number {
  if (selectivityScore === null || selectivityScore === undefined) return 0.5;
  return Math.min(Math.max(selectivityScore, 0.0), 1.0);
}

/**
 * Profile completeness: 1.0 if profile_complete = true, else 0.5.
 */
export function computeProfileCompleteness(profileComplete: boolean): number {
  return profileComplete ? 1.0 : 0.5;
}

/**
 * Recency score based on last_active_at:
 *   1.0 — within 7 days
 *   0.5 — within 30 days
 *   0.0 — older than 30 days
 */
export function computeRecencyScore(lastActiveAt: string, now: Date = new Date()): number {
  const lastActive = new Date(lastActiveAt);
  const diffMs = now.getTime() - lastActive.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);

  if (diffDays <= RECENCY_RECENT_DAYS) return 1.0;
  if (diffDays <= RECENCY_MODERATE_DAYS) return 0.5;
  return 0.0;
}

// ---------------------------------------------------------------------------
// Core ranking formula
// ---------------------------------------------------------------------------

/**
 * Compute the rank_score and all component values for a candidate-role pair.
 *
 * Formula (voice_score removed for bias-free deterministic ranking):
 *   rank_score = (
 *     requirement_evidence_score * 0.55 +
 *     mcq_score_normalized * 0.20 +
 *     production_evidence_score * 0.10 +
 *     seniority_fit_score * 0.10 +
 *     evidence_similarity_score * 0.03 +
 *     profile_completeness * 0.01 +
 *     recency_score * 0.01
 *   )
 *
 * structured_fit_score defaults to 0.5 (neutral) when structured matching data
 * is absent — no penalty for missing optional evidence.
 *
 * This function is pure — it does not perform any database operations.
 * Requirements: 13.2, 13.3
 */
export function computeRankScore(inputs: RankingInputs, now: Date = new Date()): RankingResult {
  const rankingPreset = resolveRankingPreset(inputs.ranking_preset, null);
  const weights = getRankingWeights(rankingPreset);
  const skillsOverlapNormalized = normaliseSkillsOverlap(
    inputs.skills_overlap_count,
    inputs.required_skills_count
  );
  const mcqScoreNormalized = normaliseMcqScore(inputs.mcq_score);
  const voiceScoreNormalized = normaliseVoiceScore(inputs.voice_score);
  const selectivityScore = resolveSelectivityScore(inputs.selectivity_score);
  const profileCompleteness = computeProfileCompleteness(inputs.profile_complete);
  const recencyScore = computeRecencyScore(inputs.last_active_at, now);

  // Structured profile-role fit defaults to 0.5 (neutral)
  const structuredFitScore = (inputs.structured_fit_score != null && inputs.structured_fit_score !== undefined)
    ? Math.min(Math.max(inputs.structured_fit_score, 0.0), 1.0)
    : 0.5;

  // experience_match_score: 1.0 if at/above target band, 0.5 if one band below, 0.0 otherwise
  const experienceMatchScore = Math.min(Math.max(inputs.experience_match_score ?? 0.5, 0.0), 1.0);

  // category_match_score: 1.0 if category matches, 0.0 otherwise
  const categoryMatchScore = inputs.category_match_score ?? 0.0;
  const evidenceSimilarityScore = Math.min(Math.max(inputs.evidence_similarity_score ?? 0.0, 0.0), 1.0);
  const requirementEvidenceScore = (inputs.requirement_evidence_score != null && inputs.requirement_evidence_score !== undefined)
    ? Math.min(Math.max(inputs.requirement_evidence_score, 0.0), 1.0)
    : structuredFitScore;
  const productionEvidenceScore = (inputs.production_evidence_score != null && inputs.production_evidence_score !== undefined)
    ? Math.min(Math.max(inputs.production_evidence_score, 0.0), 1.0)
    : 0.0;

  // Ranking is evidence-first. Feed/application preference gates are not scored
  // again here, and raw voice score is not used for bias-sensitive ranking.
  const rankScore =
    requirementEvidenceScore * weights.requirement_evidence +
    mcqScoreNormalized * weights.mcq_score +
    productionEvidenceScore * weights.production_evidence +
    experienceMatchScore * weights.seniority_fit +
    evidenceSimilarityScore * weights.evidence_similarity +
    profileCompleteness * weights.profile_completeness +
    recencyScore * weights.recency;

  return {
    candidate_id: inputs.candidate_id,
    role_id: inputs.role_id,
    ranking_preset: rankingPreset,
    weights,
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
