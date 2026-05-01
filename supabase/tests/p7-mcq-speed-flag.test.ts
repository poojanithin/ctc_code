/**
 * P7 — MCQ speed flag threshold is consistent
 *
 * Validates: Requirements 18.5
 *
 * The speed flag logic: speed_flagged = completion_time_seconds < 180
 *
 * 180 seconds = 20% of the maximum assessment time (10 questions × 90s = 900s).
 * Completing the assessment in under 180 seconds is statistically implausible
 * and flags the submission for manual review.
 *
 * Uses Jest + fast-check for property-based testing.
 */

import * as fc from 'fast-check';

// ---------------------------------------------------------------------------
// Helper — Node-compatible implementation of the speed flag logic
// ---------------------------------------------------------------------------

/** Threshold below which an MCQ submission is flagged for speed. Requirement 18.5 */
export const SPEED_FLAG_THRESHOLD = 180;

/**
 * Evaluates whether an MCQ submission should be speed-flagged.
 *
 * Mirrors the logic in the mcq-assessment Edge Function:
 *   speed_flagged = completion_time_seconds < SPEED_FLAG_THRESHOLD_SECONDS
 *
 * @param completionTimeSeconds - Total time taken to complete the MCQ, in seconds.
 * @returns An object with `speed_flagged` set to true when the time is below threshold.
 */
export function evaluateSpeedFlag(completionTimeSeconds: number): { speed_flagged: boolean } {
  return { speed_flagged: completionTimeSeconds < SPEED_FLAG_THRESHOLD };
}

// ---------------------------------------------------------------------------
// P7 — MCQ speed flag threshold is consistent
// ---------------------------------------------------------------------------

describe('P7 — MCQ speed flag threshold is consistent', () => {
  // -------------------------------------------------------------------------
  // Property tests
  // -------------------------------------------------------------------------

  /**
   * Property: for any completion time in [0, 179], speed_flagged must be true.
   *
   * Validates: Requirements 18.5
   */
  it('flags any completion time below 180 seconds (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 179 }),
        (completionTimeSeconds) => {
          const result = evaluateSpeedFlag(completionTimeSeconds);
          return result.speed_flagged === true;
        },
      ),
      { numRuns: 200 },
    );
  });

  /**
   * Property: for any completion time in [180, 900], speed_flagged must be false.
   *
   * Validates: Requirements 18.5
   */
  it('does not flag any completion time of 180 seconds or more (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 180, max: 900 }),
        (completionTimeSeconds) => {
          const result = evaluateSpeedFlag(completionTimeSeconds);
          return result.speed_flagged === false;
        },
      ),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Boundary tests
  // -------------------------------------------------------------------------

  it('flags 0 seconds → speed_flagged = true', () => {
    expect(evaluateSpeedFlag(0).speed_flagged).toBe(true);
  });

  it('flags 1 second → speed_flagged = true', () => {
    expect(evaluateSpeedFlag(1).speed_flagged).toBe(true);
  });

  it('flags 179 seconds → speed_flagged = true', () => {
    expect(evaluateSpeedFlag(179).speed_flagged).toBe(true);
  });

  it('does not flag 180 seconds → speed_flagged = false (boundary — exactly at threshold)', () => {
    expect(evaluateSpeedFlag(180).speed_flagged).toBe(false);
  });

  it('does not flag 181 seconds → speed_flagged = false', () => {
    expect(evaluateSpeedFlag(181).speed_flagged).toBe(false);
  });

  it('does not flag 900 seconds → speed_flagged = false (max possible time)', () => {
    expect(evaluateSpeedFlag(900).speed_flagged).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Constant verification
  // -------------------------------------------------------------------------

  it('SPEED_FLAG_THRESHOLD equals 180 (20% of 900 seconds max)', () => {
    expect(SPEED_FLAG_THRESHOLD).toBe(180);
  });
});
