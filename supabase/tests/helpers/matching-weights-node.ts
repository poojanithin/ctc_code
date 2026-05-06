/**
 * Node.js-compatible re-implementations of matching weight pure functions.
 * Mirrors the Deno implementations for Jest testing.
 *
 * Requirements: 36
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CriterionKey = 'domain_relevance' | 'scale_match' | 'skills_depth' | 'seniority_signals' | 'trajectory';

export interface CriterionScores {
  domain_relevance: number;
  scale_match: number;
  skills_depth: number;
  seniority_signals: number;
  trajectory: number;
}

export interface WeightConfig {
  weight_domain_relevance: number;
  weight_scale_match: number;
  weight_skills_depth: number;
  weight_seniority_signals: number;
  weight_trajectory: number;
}

export interface DimensionScores {
  domain_relevance: number;  // 0-100
  skills_depth: number;      // 0-100
  seniority_signals: number; // 0-100
  scale_match: number;       // 0-100
  trajectory: number;        // 0-100
}

export interface DimensionWeights {
  domain_relevance: number;
  skills_depth: number;
  seniority_signals: number;
  scale_match: number;
  trajectory: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const RANK_WEIGHTS = [35, 25, 20, 12, 8] as const;

export const RANKING_WEIGHTS = {
  skills_overlap: 0.44,
  mcq_score: 0.31,
  cv_relevance: 0.12,
  selectivity: 0.06,
  profile_completeness: 0.04,
  recency: 0.03,
} as const;

// ---------------------------------------------------------------------------
// rankToWeights
// ---------------------------------------------------------------------------

export function rankToWeights(order: CriterionKey[]): Record<CriterionKey, number> {
  const weights: Record<string, number> = {};
  order.forEach((key, index) => { weights[key] = RANK_WEIGHTS[index]; });
  return weights as Record<CriterionKey, number>;
}

// ---------------------------------------------------------------------------
// validateWeights
// ---------------------------------------------------------------------------

export function validateWeights(weights: number[]): boolean {
  if (weights.length !== 5) return false;
  for (const w of weights) {
    if (!Number.isInteger(w) || w < 0 || w > 100) return false;
  }
  return weights.reduce((a, b) => a + b, 0) === 100;
}

// ---------------------------------------------------------------------------
// validateCriterionScores
// ---------------------------------------------------------------------------

export function validateCriterionScores(raw: unknown): CriterionScores | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const obj = raw as Record<string, unknown>;

  for (const field of ['domain_relevance', 'scale_match', 'skills_depth', 'seniority_signals'] as const) {
    const val = obj[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 2) return null;
  }

  const trajectory = obj.trajectory;
  if (typeof trajectory !== 'number' || !Number.isInteger(trajectory) || trajectory < 0 || trajectory > 1) return null;

  return {
    domain_relevance: obj.domain_relevance as number,
    scale_match: obj.scale_match as number,
    skills_depth: obj.skills_depth as number,
    seniority_signals: obj.seniority_signals as number,
    trajectory: obj.trajectory as number,
  };
}

// ---------------------------------------------------------------------------
// computeWeightedCvRelevance (legacy — kept for backward compat in tests)
// ---------------------------------------------------------------------------

export function computeWeightedCvRelevance(scores: CriterionScores, weights: WeightConfig): number {
  const weightedTotal = (
    scores.domain_relevance * weights.weight_domain_relevance +
    scores.scale_match * weights.weight_scale_match +
    scores.skills_depth * weights.weight_skills_depth +
    scores.seniority_signals * weights.weight_seniority_signals +
    scores.trajectory * weights.weight_trajectory
  ) / 100;

  const maxPossible = (
    2 * weights.weight_domain_relevance +
    2 * weights.weight_scale_match +
    2 * weights.weight_skills_depth +
    2 * weights.weight_seniority_signals +
    1 * weights.weight_trajectory
  ) / 100;

  if (maxPossible === 0) return 0.5;

  const raw = weightedTotal / maxPossible;
  return Math.round(raw * 100) / 100;
}

// ---------------------------------------------------------------------------
// computeMatchPct — new deterministic scoring (0-100 scores, weights sum to 100)
// ---------------------------------------------------------------------------

/**
 * Accepts 0-100 dimension scores and weights summing to 100.
 * Returns final match % as 0-100 integer.
 */
export function computeMatchPct(scores: DimensionScores, weights: DimensionWeights): number {
  const weighted =
    (scores.domain_relevance  * weights.domain_relevance)  +
    (scores.skills_depth      * weights.skills_depth)      +
    (scores.seniority_signals * weights.seniority_signals) +
    (scores.scale_match       * weights.scale_match)       +
    (scores.trajectory        * weights.trajectory);
  // weights sum to 100, scores are 0-100
  // weighted sum range: 0-10000
  return Math.round(weighted / 100);
}

// ---------------------------------------------------------------------------
// computeRankScore (simplified for property testing)
// ---------------------------------------------------------------------------

export function computeRankScore(components: {
  skills_overlap: number;
  mcq_score: number;
  cv_relevance: number;
  selectivity: number;
  profile_completeness: number;
  recency: number;
}): number {
  return (
    components.skills_overlap * RANKING_WEIGHTS.skills_overlap +
    components.mcq_score * RANKING_WEIGHTS.mcq_score +
    components.cv_relevance * RANKING_WEIGHTS.cv_relevance +
    components.selectivity * RANKING_WEIGHTS.selectivity +
    components.profile_completeness * RANKING_WEIGHTS.profile_completeness +
    components.recency * RANKING_WEIGHTS.recency
  );
}
