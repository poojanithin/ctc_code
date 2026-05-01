/**
 * Tests for selectivity score calculation
 *
 * selectivity_score = 1 - (candidate_yes_count / total_roles_seen)
 *
 * Higher score = more selective = ranked higher in review queue.
 *
 * Requirements: 13.2
 */

import * as fc from 'fast-check';
import { computeSelectivityScore } from './helpers/ranking-node';

// ---------------------------------------------------------------------------
// Unit tests — explicit examples
// ---------------------------------------------------------------------------

describe('computeSelectivityScore — unit tests', () => {
  it('returns 1.0 when totalSeen is 0 (no data yet — maximally selective by default)', () => {
    expect(computeSelectivityScore(0, 0)).toBe(1.0);
  });

  it('returns 1.0 when totalSeen is negative (treated as no data)', () => {
    expect(computeSelectivityScore(0, -1)).toBe(1.0);
  });

  it('returns 0.0 when candidate swiped yes on every role (yesCount === totalSeen)', () => {
    expect(computeSelectivityScore(10, 10)).toBe(0.0);
  });

  it('returns 0.5 when candidate swiped yes on half the roles', () => {
    expect(computeSelectivityScore(5, 10)).toBeCloseTo(0.5);
  });

  it('returns 0.9 when candidate swiped yes on 1 out of 10 roles', () => {
    expect(computeSelectivityScore(1, 10)).toBeCloseTo(0.9);
  });

  it('returns 1.0 when yesCount is 0 and totalSeen > 0 (never swiped yes)', () => {
    expect(computeSelectivityScore(0, 10)).toBe(1.0);
  });

  it('clamps to 0.0 when yesCount exceeds totalSeen', () => {
    // yesCount > totalSeen is an invalid state but must not produce negative scores
    expect(computeSelectivityScore(15, 10)).toBe(0.0);
  });

  it('returns correct value for yesCount=1, totalSeen=1', () => {
    expect(computeSelectivityScore(1, 1)).toBe(0.0);
  });

  it('returns correct value for yesCount=3, totalSeen=4', () => {
    expect(computeSelectivityScore(3, 4)).toBeCloseTo(0.25);
  });
});

// ---------------------------------------------------------------------------
// Property tests
// ---------------------------------------------------------------------------

describe('computeSelectivityScore — property tests', () => {
  /**
   * Property: result is always in [0, 1].
   *
   * **Validates: Requirements 13.2**
   */
  it('result is always in [0, 1] for any non-negative inputs (property test)', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 10_000 }),  // yesCount
        fc.nat({ max: 10_000 }),  // totalSeen
        (yesCount, totalSeen) => {
          const score = computeSelectivityScore(yesCount, totalSeen);
          return score >= 0.0 && score <= 1.0;
        },
      ),
      { numRuns: 500 },
    );
  });

  /**
   * Property: totalSeen = 0 always returns 1.0 regardless of yesCount.
   *
   * **Validates: Requirements 13.2**
   */
  it('returns 1.0 for any yesCount when totalSeen is 0 (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        (yesCount) => {
          return computeSelectivityScore(yesCount, 0) === 1.0;
        },
      ),
      { numRuns: 200 },
    );
  });

  /**
   * Property: yesCount = 0 always returns 1.0 when totalSeen > 0.
   *
   * **Validates: Requirements 13.2**
   */
  it('returns 1.0 when yesCount is 0 and totalSeen > 0 (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        (totalSeen) => {
          return computeSelectivityScore(0, totalSeen) === 1.0;
        },
      ),
      { numRuns: 200 },
    );
  });

  /**
   * Property: yesCount = totalSeen always returns 0.0 (not selective at all).
   *
   * **Validates: Requirements 13.2**
   */
  it('returns 0.0 when yesCount equals totalSeen (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        (n) => {
          return computeSelectivityScore(n, n) === 0.0;
        },
      ),
      { numRuns: 200 },
    );
  });

  /**
   * Property: yesCount > totalSeen is clamped — result is still 0.0, never negative.
   *
   * **Validates: Requirements 13.2**
   */
  it('clamps yesCount > totalSeen to produce 0.0, never negative (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }).chain((total) =>
          fc.integer({ min: total + 1, max: total + 10_000 }).map((yes) => ({ yes, total })),
        ),
        ({ yes, total }) => {
          const score = computeSelectivityScore(yes, total);
          return score === 0.0;
        },
      ),
      { numRuns: 300 },
    );
  });

  /**
   * Property (P6 — Selectivity score is monotonically correct):
   * For any two candidates A and B where A has a lower yes-ratio than B,
   * A's selectivity_score SHALL be greater than B's.
   *
   * **Validates: Requirements 13.2**
   */
  it('P6 — lower yes-ratio produces higher selectivity score (monotonicity, property test)', () => {
    fc.assert(
      fc.property(
        // Generate two (yesCount, totalSeen) pairs where A has a strictly lower ratio than B
        fc
          .tuple(
            fc.integer({ min: 1, max: 100 }),  // totalA
            fc.integer({ min: 1, max: 100 }),  // totalB
          )
          .chain(([totalA, totalB]) =>
            fc
              .tuple(
                fc.integer({ min: 0, max: totalA }),  // yesA
                fc.integer({ min: 0, max: totalB }),  // yesB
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

  /**
   * Property: score = 1 - (yesCount / totalSeen) for valid inputs.
   *
   * **Validates: Requirements 13.2**
   */
  it('matches the formula 1 - (yesCount / totalSeen) for valid inputs (property test)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }).chain((total) =>
          fc.integer({ min: 0, max: total }).map((yes) => ({ yes, total })),
        ),
        ({ yes, total }) => {
          const score = computeSelectivityScore(yes, total);
          const expected = 1 - yes / total;
          return Math.abs(score - expected) < 1e-10;
        },
      ),
      { numRuns: 500 },
    );
  });
});
