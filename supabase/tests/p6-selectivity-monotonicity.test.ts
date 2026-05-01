/**
 * P6 — Selectivity score is monotonically correct
 *
 * Property: For any two candidates A and B where A has a strictly lower
 * yes-ratio than B (yesA/totalA < yesB/totalB), A's selectivity_score
 * SHALL be strictly greater than B's.
 *
 * **Validates: Requirements 13.2**
 *
 * Formula: selectivity_score = 1 - (yesCount / totalSeen)
 */

import * as fc from 'fast-check';
import { computeSelectivityScore } from './helpers/ranking-node';

// ---------------------------------------------------------------------------
// P6 — Monotonicity property test
// ---------------------------------------------------------------------------

describe('P6 — selectivity score monotonicity', () => {
  /**
   * Core property: lower yes-ratio → higher selectivity score.
   *
   * Generate candidate pairs (A, B) where A has a strictly lower yes-ratio
   * than B, then assert scoreA > scoreB.
   *
   * **Validates: Requirements 13.2**
   */
  it('P6 — lower yes-ratio produces strictly higher selectivity score (property test)', () => {
    fc.assert(
      fc.property(
        fc
          .tuple(
            fc.integer({ min: 1, max: 100 }), // totalA
            fc.integer({ min: 1, max: 100 }), // totalB
          )
          .chain(([totalA, totalB]) =>
            fc
              .tuple(
                fc.integer({ min: 0, max: totalA }), // yesA
                fc.integer({ min: 0, max: totalB }), // yesB
              )
              .filter(([yesA, yesB]) => yesA / totalA < yesB / totalB)
              .map(([yesA, yesB]) => ({ yesA, totalA, yesB, totalB })),
          ),
        ({ yesA, totalA, yesB, totalB }) => {
          const scoreA = computeSelectivityScore(yesA, totalA);
          const scoreB = computeSelectivityScore(yesB, totalB);
          // A is more selective (lower ratio) → A's score must be strictly higher
          return scoreA > scoreB;
        },
      ),
      { numRuns: 500 },
    );
  });

  // ---------------------------------------------------------------------------
  // Edge cases
  // ---------------------------------------------------------------------------

  /**
   * Equal yes-ratios → equal selectivity scores.
   *
   * **Validates: Requirements 13.2**
   */
  it('equal yes-ratios produce equal selectivity scores (edge case)', () => {
    fc.assert(
      fc.property(
        // Generate two pairs with the same ratio p/q (scaled by different multipliers)
        fc.integer({ min: 1, max: 20 })  // numerator p
          .chain((p) =>
            fc.integer({ min: p, max: 20 }) // denominator q >= p
              .chain((q) =>
                fc.tuple(
                  fc.integer({ min: 1, max: 10 }), // multiplier for A
                  fc.integer({ min: 1, max: 10 }), // multiplier for B
                ).map(([mA, mB]) => ({
                  yesA: p * mA,
                  totalA: q * mA,
                  yesB: p * mB,
                  totalB: q * mB,
                })),
              ),
          ),
        ({ yesA, totalA, yesB, totalB }) => {
          const scoreA = computeSelectivityScore(yesA, totalA);
          const scoreB = computeSelectivityScore(yesB, totalB);
          return Math.abs(scoreA - scoreB) < 1e-10;
        },
      ),
      { numRuns: 500 },
    );
  });

  /**
   * Boundary: zero yes-count (never swiped yes) → score = 1.0 (maximum).
   * Any candidate with yesCount > 0 must have a lower score.
   *
   * **Validates: Requirements 13.2**
   */
  it('zero yes-count (ratio 0) always beats any positive yes-ratio (boundary)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1000 }), // totalA (A never swiped yes)
        fc.integer({ min: 1, max: 1000 }).chain((totalB) =>
          fc.integer({ min: 1, max: totalB }).map((yesB) => ({ totalB, yesB })),
        ),
        (totalA, { totalB, yesB }) => {
          const scoreA = computeSelectivityScore(0, totalA);   // ratio = 0
          const scoreB = computeSelectivityScore(yesB, totalB); // ratio > 0
          // A has ratio 0, B has ratio > 0 → scoreA must be strictly greater
          return scoreA > scoreB;
        },
      ),
      { numRuns: 500 },
    );
  });

  /**
   * Boundary: full yes-count (ratio 1) → score = 0.0 (minimum).
   * Any candidate with yesCount < totalSeen must have a higher score.
   *
   * **Validates: Requirements 13.2**
   */
  it('full yes-count (ratio 1) always loses to any sub-1 yes-ratio (boundary)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1000 }), // totalB (B swiped yes on everything)
        fc.integer({ min: 1, max: 1000 }).chain((totalA) =>
          fc.integer({ min: 0, max: totalA - 1 }).map((yesA) => ({ totalA, yesA })),
        ),
        (totalB, { totalA, yesA }) => {
          const scoreA = computeSelectivityScore(yesA, totalA);   // ratio < 1
          const scoreB = computeSelectivityScore(totalB, totalB); // ratio = 1
          // A has ratio < 1, B has ratio = 1 → scoreA must be strictly greater
          return scoreA > scoreB;
        },
      ),
      { numRuns: 500 },
    );
  });

  /**
   * Boundary: totalSeen = 0 → score = 1.0 regardless of yesCount.
   * A candidate with no data is treated as maximally selective.
   *
   * **Validates: Requirements 13.2**
   */
  it('totalSeen = 0 always returns 1.0 (no-data boundary)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        (yesCount) => computeSelectivityScore(yesCount, 0) === 1.0,
      ),
      { numRuns: 500 },
    );
  });
});
