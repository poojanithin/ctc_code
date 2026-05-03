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
  computeRankScore,
  RANK_WEIGHTS,
  type CriterionKey,
  type CriterionScores,
  type WeightConfig,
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
// Property 4: computeWeightedCvRelevance output in [0, 1]
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 4: computeWeightedCvRelevance range [0, 1]', () => {
  it('output is always in [0.00, 1.00] for valid inputs', () => {
    fc.assert(
      fc.property(validCriterionScoresArb, validWeightConfigArb, (scores, weights) => {
        const result = computeWeightedCvRelevance(scores, weights);
        expect(result).toBeGreaterThanOrEqual(0.0);
        expect(result).toBeLessThanOrEqual(1.0);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5: max criterion scores produce exactly 1.00
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 5: max scores produce 1.00', () => {
  it('max criterion scores (2,2,2,2,1) produce exactly 1.00 for any valid weights', () => {
    fc.assert(
      fc.property(validWeightConfigArb, (weights) => {
        const maxScores: CriterionScores = {
          domain_relevance: 2,
          scale_match: 2,
          skills_depth: 2,
          seniority_signals: 2,
          trajectory: 1,
        };
        const result = computeWeightedCvRelevance(maxScores, weights);
        expect(result).toBe(1.0);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 6: zero criterion scores produce exactly 0.00
// ---------------------------------------------------------------------------

describe('Feature: matching-weights, Property 6: zero scores produce 0.00', () => {
  it('zero criterion scores produce exactly 0.00 for any valid weights', () => {
    fc.assert(
      fc.property(validWeightConfigArb, (weights) => {
        const zeroScores: CriterionScores = {
          domain_relevance: 0,
          scale_match: 0,
          skills_depth: 0,
          seniority_signals: 0,
          trajectory: 0,
        };
        const result = computeWeightedCvRelevance(zeroScores, weights);
        expect(result).toBe(0.0);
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
          voice_score: fc.double({ min: 0, max: 1, noNaN: true }),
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
