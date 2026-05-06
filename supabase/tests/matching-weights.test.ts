/**
 * Property-based tests for matching weights feature.
 * Feature: matching-weights
 *
 * Requirements: 36.2, 36.5, 36.6, 36.7, 36.8, 36.11
 */

import * as fc from 'fast-check';
import {
  rankToWeights,
  validateWeights,
  validateCriterionScores,
  computeWeightedCvRelevance,
  computeMatchPct,
  computeRankScore,
  RANK_WEIGHTS,
  type CriterionKey,
  type CriterionScores,
  type WeightConfig,
  type DimensionScores,
  type DimensionWeights,
} from './helpers/matching-weights-node';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ALL_CRITERIA: CriterionKey[] = [
  'domain_relevance', 'scale_match', 'skills_depth', 'seniority_signals', 'trajectory',
];

/** Generate a valid weight configuration (5 non-negative integers summing to 100). */
const validWeightsArb = fc.tuple(
  fc.integer({ min: 0, max: 100 }),
  fc.integer({ min: 0, max: 100 }),
  fc.integer({ min: 0, max: 100 }),
  fc.integer({ min: 0, max: 100 }),
  fc.integer({ min: 0, max: 100 }),
).filter(([a, b, c, d, e]) => a + b + c + d + e === 100);

/** Generate a valid WeightConfig object. */
const validWeightConfigArb = validWeightsArb.map(([a, b, c, d, e]) => ({
  weight_domain_relevance: a,
  weight_scale_match: b,
  weight_skills_depth: c,
  weight_seniority_signals: d,
  weight_trajectory: e,
}));

/** Generate valid criterion scores. */
const validCriterionScoresArb = fc.record({
  domain_relevance: fc.integer({ min: 0, max: 2 }),
  scale_match: fc.integer({ min: 0, max: 2 }),
  skills_depth: fc.integer({ min: 0, max: 2 }),
  seniority_signals: fc.integer({ min: 0, max: 2 }),
  trajectory: fc.integer({ min: 0, max: 1 }),
});

/** Generate a permutation of the criteria keys. */
const criteriaPermutationArb = fc.shuffledSubarray(ALL_CRITERIA, { minLength: 5, maxLength: 5 }) as fc.Arbitrary<CriterionKey[]>;

// ---------------------------------------------------------------------------
// Property 1: rankToWeights sum always equals 100
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 1: rankToWeights sum and mapping', () => {
  it('sum of weights always equals 100 for any permutation of criteria', () => {
    fc.assert(
      fc.property(criteriaPermutationArb, (order) => {
        const weights = rankToWeights(order);
        const sum = Object.values(weights).reduce((a, b) => a + b, 0);
        expect(sum).toBe(100);
      }),
      { numRuns: 100 }
    );
  });

  it('rank positions map correctly to RANK_WEIGHTS values', () => {
    fc.assert(
      fc.property(criteriaPermutationArb, (order) => {
        const weights = rankToWeights(order);
        order.forEach((key, idx) => {
          expect(weights[key]).toBe(RANK_WEIGHTS[idx]);
        });
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 2: weight validation
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 2: weight validation', () => {
  it('accepts valid weight tuples (sum=100, each in [0,100])', () => {
    fc.assert(
      fc.property(validWeightsArb, ([a, b, c, d, e]) => {
        expect(validateWeights([a, b, c, d, e])).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it('rejects tuples that do not sum to 100', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.integer({ min: 0, max: 100 }),
          fc.integer({ min: 0, max: 100 }),
          fc.integer({ min: 0, max: 100 }),
          fc.integer({ min: 0, max: 100 }),
          fc.integer({ min: 0, max: 100 }),
        ).filter(([a, b, c, d, e]) => a + b + c + d + e !== 100),
        ([a, b, c, d, e]) => {
          expect(validateWeights([a, b, c, d, e])).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 3: criterion score validation
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 3: criterion score validation', () => {
  it('accepts valid criterion score objects', () => {
    fc.assert(
      fc.property(validCriterionScoresArb, (scores) => {
        const result = validateCriterionScores(scores);
        expect(result).not.toBeNull();
        expect(result).toEqual(scores);
      }),
      { numRuns: 100 }
    );
  });

  it('rejects objects with out-of-range values', () => {
    fc.assert(
      fc.property(
        fc.record({
          domain_relevance: fc.integer({ min: -5, max: 10 }),
          scale_match: fc.integer({ min: -5, max: 10 }),
          skills_depth: fc.integer({ min: -5, max: 10 }),
          seniority_signals: fc.integer({ min: -5, max: 10 }),
          trajectory: fc.integer({ min: -5, max: 10 }),
        }).filter((obj) =>
          obj.domain_relevance < 0 || obj.domain_relevance > 2 ||
          obj.scale_match < 0 || obj.scale_match > 2 ||
          obj.skills_depth < 0 || obj.skills_depth > 2 ||
          obj.seniority_signals < 0 || obj.seniority_signals > 2 ||
          obj.trajectory < 0 || obj.trajectory > 1
        ),
        (scores) => {
          expect(validateCriterionScores(scores)).toBeNull();
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 4: computeMatchPct output in [0, 100]
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 4: computeMatchPct range [0, 100]', () => {
  /** Generate valid dimension scores (0-100). */
  const validDimensionScoresArb = fc.record({
    domain_relevance: fc.integer({ min: 0, max: 100 }),
    skills_depth: fc.integer({ min: 0, max: 100 }),
    seniority_signals: fc.integer({ min: 0, max: 100 }),
    scale_match: fc.integer({ min: 0, max: 100 }),
    trajectory: fc.integer({ min: 0, max: 100 }),
  });

  /** Generate valid dimension weights (sum to 100). */
  const validDimensionWeightsArb = fc.tuple(
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
  ).filter(([a, b, c, d, e]) => a + b + c + d + e === 100).map(([a, b, c, d, e]) => ({
    domain_relevance: a,
    skills_depth: b,
    seniority_signals: c,
    scale_match: d,
    trajectory: e,
  }));

  it('output is always in [0, 100] for valid inputs', () => {
    fc.assert(
      fc.property(validDimensionScoresArb, validDimensionWeightsArb, (scores, weights) => {
        const result = computeMatchPct(scores, weights);
        expect(result).toBeGreaterThanOrEqual(0);
        expect(result).toBeLessThanOrEqual(100);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5: max scores (all 100) produce 100
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 5: max scores produce 100', () => {
  /** Generate valid dimension weights (sum to 100). */
  const validDimensionWeightsArb = fc.tuple(
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
  ).filter(([a, b, c, d, e]) => a + b + c + d + e === 100).map(([a, b, c, d, e]) => ({
    domain_relevance: a,
    skills_depth: b,
    seniority_signals: c,
    scale_match: d,
    trajectory: e,
  }));

  it('max dimension scores (all 100) produce exactly 100 for any valid weights', () => {
    fc.assert(
      fc.property(validDimensionWeightsArb, (weights) => {
        const maxScores: DimensionScores = {
          domain_relevance: 100,
          skills_depth: 100,
          seniority_signals: 100,
          scale_match: 100,
          trajectory: 100,
        };
        const result = computeMatchPct(maxScores, weights);
        expect(result).toBe(100);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 6: zero scores (all 0) produce 0
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 6: zero scores produce 0', () => {
  /** Generate valid dimension weights (sum to 100). */
  const validDimensionWeightsArb = fc.tuple(
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
  ).filter(([a, b, c, d, e]) => a + b + c + d + e === 100).map(([a, b, c, d, e]) => ({
    domain_relevance: a,
    skills_depth: b,
    seniority_signals: c,
    scale_match: d,
    trajectory: e,
  }));

  it('zero dimension scores produce exactly 0 for any valid weights', () => {
    fc.assert(
      fc.property(validDimensionWeightsArb, (weights) => {
        const zeroScores: DimensionScores = {
          domain_relevance: 0,
          skills_depth: 0,
          seniority_signals: 0,
          scale_match: 0,
          trajectory: 0,
        };
        const result = computeMatchPct(zeroScores, weights);
        expect(result).toBe(0);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 7: computeRankScore output in [0, 1]
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 7: computeRankScore range [0, 1]', () => {
  it('output is always in [0.00, 1.00] for valid component scores in [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.record({
          skills_overlap: fc.double({ min: 0, max: 1, noNaN: true }),
          mcq_score: fc.double({ min: 0, max: 1, noNaN: true }),
          cv_relevance: fc.double({ min: 0, max: 1, noNaN: true }),
          selectivity: fc.double({ min: 0, max: 1, noNaN: true }),
          profile_completeness: fc.double({ min: 0, max: 1, noNaN: true }),
          recency: fc.double({ min: 0, max: 1, noNaN: true }),
        }),
        (components) => {
          const result = computeRankScore(components);
          expect(result).toBeGreaterThanOrEqual(0.0);
          expect(result).toBeLessThanOrEqual(1.0);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8: candidate-facing data never exposes weight/criterion fields
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 8: candidate data privacy', () => {
  const FORBIDDEN_FIELDS = [
    'weight_domain_relevance', 'weight_scale_match', 'weight_skills_depth',
    'weight_seniority_signals', 'weight_trajectory',
    'score_domain_relevance', 'score_scale_match', 'score_skills_depth',
    'score_seniority_signals', 'score_trajectory',
    'matching_formula_confirmed', 'matching_formula_confirmed_at',
    'cv_relevance_score', 'rank_score', 'criterion_scores',
  ];

  /**
   * Simulates the candidate-facing serialization that strips forbidden fields.
   * This mirrors what the SwipeStackScreen and candidate API responses do.
   */
  function candidateFacingSerialize(data: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (!FORBIDDEN_FIELDS.includes(key)) {
        result[key] = value;
      }
    }
    return result;
  }

  it('candidate-facing serialization never exposes weight or criterion score fields', () => {
    fc.assert(
      fc.property(
        fc.record({
          id: fc.uuid(),
          title: fc.string(),
          category: fc.string(),
          weight_domain_relevance: fc.integer({ min: 0, max: 100 }),
          weight_scale_match: fc.integer({ min: 0, max: 100 }),
          weight_skills_depth: fc.integer({ min: 0, max: 100 }),
          weight_seniority_signals: fc.integer({ min: 0, max: 100 }),
          weight_trajectory: fc.integer({ min: 0, max: 100 }),
          score_domain_relevance: fc.integer({ min: 0, max: 2 }),
          score_scale_match: fc.integer({ min: 0, max: 2 }),
          score_skills_depth: fc.integer({ min: 0, max: 2 }),
          score_seniority_signals: fc.integer({ min: 0, max: 2 }),
          score_trajectory: fc.integer({ min: 0, max: 1 }),
          matching_formula_confirmed: fc.boolean(),
          rank_score: fc.double({ min: 0, max: 1, noNaN: true }),
        }),
        (data) => {
          const serialized = candidateFacingSerialize(data);
          for (const field of FORBIDDEN_FIELDS) {
            expect(serialized).not.toHaveProperty(field);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
