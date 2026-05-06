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

/** Weights must sum to 1.0. Voice score removed — redistributed proportionally. */
export const RANKING_WEIGHTS = {
  skills_overlap: 0.44,
  mcq_score: 0.31,
  cv_relevance: 0.12,
  selectivity: 0.06,
  profile_completeness: 0.04,
  recency: 0.03,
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
