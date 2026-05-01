/**
 * P2 — Assessment gate is never bypassed
 *
 * **Validates: Requirements 5.1, 5.2**
 *
 * Property: For any candidate-role pair in the review_queue, there MUST exist
 * a corresponding assessments row where `is_complete = true AND is_valid = true`.
 *
 * This test models the invariant using in-memory data structures that simulate
 * the database constraint enforced by the assessment gate trigger
 * (supabase/migrations/20240006000000_assessment_gate_trigger.sql) and the
 * matching engine eligibility check
 * (supabase/functions/matching-engine/eligibility.ts).
 *
 * Uses Jest + fast-check for property-based testing.
 */

import * as fc from 'fast-check';
import {
  checkEligibility,
  CandidateEligibilityData,
  RoleEligibilityData,
  AssessmentEligibilityData,
} from './helpers/eligibility-node';

// ---------------------------------------------------------------------------
// Types — in-memory representations of the relevant DB rows
// ---------------------------------------------------------------------------

interface AssessmentRow {
  candidate_id: string;
  role_id: string;
  is_complete: boolean;
  is_valid: boolean;
  mcq_invalidated: boolean;
  voice_failed: boolean;
}

interface ReviewQueueEntry {
  candidate_id: string;
  role_id: string;
}

// ---------------------------------------------------------------------------
// In-memory gate logic
//
// Mirrors the check_assessment_gate() trigger function and the
// assessmentGatePassed criterion in checkEligibility().
// ---------------------------------------------------------------------------

/**
 * Returns true when an assessment row satisfies the gate conditions:
 *   is_complete = true AND is_valid = true
 *
 * This is the invariant asserted by P2.
 */
function assessmentPassesGate(a: AssessmentRow): boolean {
  return a.is_complete === true && a.is_valid === true;
}

/**
 * Simulate inserting a candidate into the review_queue.
 * Returns the entry only when the assessment gate is passed — mirroring the
 * matching engine's eligibility check (criterion 6: assessment gate passed).
 *
 * If no assessment exists, or the gate conditions are not met, the candidate
 * is NOT added to the queue.
 */
function tryEnqueueCandidate(
  candidateId: string,
  roleId: string,
  assessments: AssessmentRow[],
): ReviewQueueEntry | null {
  const assessment = assessments.find(
    (a) => a.candidate_id === candidateId && a.role_id === roleId,
  );

  if (!assessment || !assessmentPassesGate(assessment)) {
    return null; // gate not passed — candidate stays out of review_queue
  }

  return { candidate_id: candidateId, role_id: roleId };
}

/**
 * Build a review_queue from a list of (candidate, role) pairs and an
 * assessments store. Only pairs that pass the gate are enqueued.
 */
function buildReviewQueue(
  pairs: Array<{ candidate_id: string; role_id: string }>,
  assessments: AssessmentRow[],
): ReviewQueueEntry[] {
  const queue: ReviewQueueEntry[] = [];
  for (const pair of pairs) {
    const entry = tryEnqueueCandidate(pair.candidate_id, pair.role_id, assessments);
    if (entry !== null) {
      queue.push(entry);
    }
  }
  return queue;
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generate a UUID-like string (simplified for test purposes). */
const uuidArb = fc.uuid();

/** Generate a pair of (candidate_id, role_id). */
const candidateRolePairArb = fc.record({
  candidate_id: uuidArb,
  role_id: uuidArb,
});

/**
 * Generate an assessment row that PASSES the gate.
 * Both is_complete and is_valid must be true.
 */
const passingAssessmentArb = (
  candidateId: string,
  roleId: string,
): fc.Arbitrary<AssessmentRow> =>
  fc.record({
    candidate_id: fc.constant(candidateId),
    role_id: fc.constant(roleId),
    is_complete: fc.constant(true),
    is_valid: fc.constant(true),
    mcq_invalidated: fc.constant(false),
    voice_failed: fc.constant(false),
  });

/**
 * Generate an assessment row that FAILS the gate.
 * At least one of is_complete or is_valid is false.
 */
const failingAssessmentArb = (
  candidateId: string,
  roleId: string,
): fc.Arbitrary<AssessmentRow> =>
  fc
    .record({
      candidate_id: fc.constant(candidateId),
      role_id: fc.constant(roleId),
      // At least one of these must be false — use oneof to cover all failure modes
      is_complete: fc.boolean(),
      is_valid: fc.boolean(),
      mcq_invalidated: fc.boolean(),
      voice_failed: fc.boolean(),
    })
    .filter((a) => !a.is_complete || !a.is_valid); // ensure gate fails

/**
 * Generate a list of (candidate_id, role_id) pairs with corresponding
 * passing assessments. Every pair in this list should end up in the queue.
 */
const pairsWithPassingAssessmentsArb = fc
  .array(candidateRolePairArb, { minLength: 1, maxLength: 20 })
  .chain((pairs) => {
    // Deduplicate pairs by (candidate_id, role_id) to avoid duplicate assessment rows
    const unique = Array.from(
      new Map(pairs.map((p) => [`${p.candidate_id}:${p.role_id}`, p])).values(),
    );
    return fc
      .tuple(...unique.map((p) => passingAssessmentArb(p.candidate_id, p.role_id)))
      .map((assessments) => ({ pairs: unique, assessments }));
  });

/**
 * Generate a list of (candidate_id, role_id) pairs with corresponding
 * FAILING assessments. None of these pairs should end up in the queue.
 */
const pairsWithFailingAssessmentsArb = fc
  .array(candidateRolePairArb, { minLength: 1, maxLength: 20 })
  .chain((pairs) => {
    const unique = Array.from(
      new Map(pairs.map((p) => [`${p.candidate_id}:${p.role_id}`, p])).values(),
    );
    return fc
      .tuple(...unique.map((p) => failingAssessmentArb(p.candidate_id, p.role_id)))
      .map((assessments) => ({ pairs: unique, assessments }));
  });

// ---------------------------------------------------------------------------
// P2 — Assessment gate is never bypassed
// ---------------------------------------------------------------------------

describe('P2 — Assessment gate is never bypassed', () => {
  // -------------------------------------------------------------------------
  // Core property test
  // -------------------------------------------------------------------------

  /**
   * Property: For any entry in the review_queue, the corresponding assessments
   * row MUST have is_complete = true AND is_valid = true.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'every review_queue entry has a passing assessment (is_complete=true, is_valid=true) (property test)',
    () => {
      fc.assert(
        fc.property(pairsWithPassingAssessmentsArb, ({ pairs, assessments }) => {
          const queue = buildReviewQueue(pairs, assessments);

          // Every entry in the queue must have a passing assessment
          for (const entry of queue) {
            const assessment = assessments.find(
              (a) =>
                a.candidate_id === entry.candidate_id &&
                a.role_id === entry.role_id,
            );

            if (!assessment) return false;
            if (!assessment.is_complete) return false;
            if (!assessment.is_valid) return false;
          }

          return true;
        }),
        { numRuns: 300 },
      );
    },
  );

  /**
   * Property: Candidates with failing assessments are NEVER added to the
   * review_queue, regardless of how many pairs are attempted.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'candidates with failing assessments are never enqueued (property test)',
    () => {
      fc.assert(
        fc.property(pairsWithFailingAssessmentsArb, ({ pairs, assessments }) => {
          const queue = buildReviewQueue(pairs, assessments);

          // The queue must be empty — no failing assessment should pass the gate
          return queue.length === 0;
        }),
        { numRuns: 300 },
      );
    },
  );

  /**
   * Property: A candidate with no assessment record is never enqueued.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'candidates with no assessment record are never enqueued (property test)',
    () => {
      fc.assert(
        fc.property(
          fc.array(candidateRolePairArb, { minLength: 1, maxLength: 20 }),
          (pairs) => {
            // Pass an empty assessments store — no assessments exist
            const queue = buildReviewQueue(pairs, []);
            return queue.length === 0;
          },
        ),
        { numRuns: 300 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Mixed scenario property test
  // -------------------------------------------------------------------------

  /**
   * Property: In a mixed store (some passing, some failing assessments),
   * only the pairs with passing assessments appear in the queue.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'only pairs with passing assessments appear in the queue (mixed store, property test)',
    () => {
      fc.assert(
        fc.property(
          // Generate two independent sets of pairs
          fc
            .tuple(
              fc.array(candidateRolePairArb, { minLength: 1, maxLength: 10 }),
              fc.array(candidateRolePairArb, { minLength: 1, maxLength: 10 }),
            )
            .chain(([passingPairs, failingPairs]) => {
              // Deduplicate within each set and across sets to avoid key collisions
              const uniquePassing = Array.from(
                new Map(
                  passingPairs.map((p) => [`${p.candidate_id}:${p.role_id}`, p]),
                ).values(),
              );
              const uniqueFailing = Array.from(
                new Map(
                  failingPairs
                    // Remove any pair that also appears in the passing set
                    .filter(
                      (p) =>
                        !uniquePassing.some(
                          (pp) =>
                            pp.candidate_id === p.candidate_id &&
                            pp.role_id === p.role_id,
                        ),
                    )
                    .map((p) => [`${p.candidate_id}:${p.role_id}`, p]),
                ).values(),
              );

              if (uniquePassing.length === 0) {
                // Skip degenerate case where all pairs collide
                return fc.constant(null);
              }

              return fc
                .tuple(
                  fc.tuple(
                    ...uniquePassing.map((p) =>
                      passingAssessmentArb(p.candidate_id, p.role_id),
                    ),
                  ),
                  uniqueFailing.length > 0
                    ? fc.tuple(
                        ...uniqueFailing.map((p) =>
                          failingAssessmentArb(p.candidate_id, p.role_id),
                        ),
                      )
                    : fc.constant([] as AssessmentRow[]),
                )
                .map(([passingAssessments, failingAssessments]) => ({
                  passingPairs: uniquePassing,
                  failingPairs: uniqueFailing,
                  assessments: [
                    ...(Array.isArray(passingAssessments)
                      ? passingAssessments
                      : [passingAssessments]),
                    ...(Array.isArray(failingAssessments)
                      ? failingAssessments
                      : [failingAssessments]),
                  ] as AssessmentRow[],
                }));
            }),
          (scenario) => {
            if (scenario === null) return true; // skip degenerate case

            const { passingPairs, failingPairs, assessments } = scenario;
            const allPairs = [...passingPairs, ...failingPairs];
            const queue = buildReviewQueue(allPairs, assessments);

            // Every entry in the queue must correspond to a passing pair
            for (const entry of queue) {
              const isFromPassingSet = passingPairs.some(
                (p) =>
                  p.candidate_id === entry.candidate_id &&
                  p.role_id === entry.role_id,
              );
              if (!isFromPassingSet) return false;

              // And its assessment must pass the gate
              const assessment = assessments.find(
                (a) =>
                  a.candidate_id === entry.candidate_id &&
                  a.role_id === entry.role_id,
              );
              if (!assessment || !assessment.is_complete || !assessment.is_valid) {
                return false;
              }
            }

            // No failing pair should appear in the queue
            for (const pair of failingPairs) {
              const inQueue = queue.some(
                (e) =>
                  e.candidate_id === pair.candidate_id &&
                  e.role_id === pair.role_id,
              );
              if (inQueue) return false;
            }

            return true;
          },
        ),
        { numRuns: 200 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // checkEligibility integration — gate criterion
  // -------------------------------------------------------------------------

  /**
   * Property: checkEligibility returns eligible=false whenever the assessment
   * gate is not passed (null assessment, is_complete=false, or is_valid=false).
   *
   * This validates that the matching engine's eligibility function enforces
   * the gate at the code level, not just at the DB trigger level.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'checkEligibility marks candidate ineligible when assessment gate is not passed (property test)',
    () => {
      // A candidate and role that satisfy all OTHER eligibility criteria
      const candidate: CandidateEligibilityData = {
        id: 'cand-001',
        role_category: 'Engineering',
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker'],
        work_preference: 'Remote',
        city: 'London',
        years_experience: '3-5',
        profile_complete: true,
        last_active_at: new Date().toISOString(),
        selectivity_score: 0.8,
      };

      const role: RoleEligibilityData = {
        id: 'role-001',
        category: 'Engineering',
        required_skills: ['TypeScript', 'React', 'Node.js'],
        work_preference: 'Remote',
        city: 'London',
        experience_needed: '3-5',
      };

      // Generate arbitrary assessment states that fail the gate
      const failingAssessmentDataArb: fc.Arbitrary<AssessmentEligibilityData | null> =
        fc.oneof(
          // null — no assessment at all
          fc.constant(null),
          // is_complete = false
          fc.record({
            is_complete: fc.constant(false),
            is_valid: fc.boolean(),
            mcq_score: fc.option(fc.float({ min: 0, max: 100 }), { nil: null }),
            voice_score: fc.option(fc.float({ min: 0, max: 100 }), { nil: null }),
          }),
          // is_valid = false
          fc.record({
            is_complete: fc.boolean(),
            is_valid: fc.constant(false),
            mcq_score: fc.option(fc.float({ min: 0, max: 100 }), { nil: null }),
            voice_score: fc.option(fc.float({ min: 0, max: 100 }), { nil: null }),
          }),
        );

      fc.assert(
        fc.property(failingAssessmentDataArb, (assessment) => {
          const result = checkEligibility(candidate, role, assessment);

          // The assessment gate criterion must be false
          if (result.criteria.assessment_gate_passed !== false) return false;

          // The overall eligibility must be false (gate is a hard requirement)
          if (result.eligible !== false) return false;

          return true;
        }),
        { numRuns: 300 },
      );
    },
  );

  /**
   * Property: checkEligibility sets assessment_gate_passed=true when
   * is_complete=true AND is_valid=true.
   *
   * **Validates: Requirements 5.1, 5.2**
   */
  it(
    'checkEligibility sets assessment_gate_passed=true when is_complete=true and is_valid=true (property test)',
    () => {
      const candidate: CandidateEligibilityData = {
        id: 'cand-002',
        role_category: 'Engineering',
        skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker'],
        work_preference: 'Remote',
        city: 'London',
        years_experience: '3-5',
        profile_complete: true,
        last_active_at: new Date().toISOString(),
        selectivity_score: 0.8,
      };

      const role: RoleEligibilityData = {
        id: 'role-002',
        category: 'Engineering',
        required_skills: ['TypeScript', 'React', 'Node.js'],
        work_preference: 'Remote',
        city: 'London',
        experience_needed: '3-5',
      };

      const passingAssessmentDataArb: fc.Arbitrary<AssessmentEligibilityData> =
        fc.record({
          is_complete: fc.constant(true),
          is_valid: fc.constant(true),
          mcq_score: fc.option(
            fc.float({ min: 0, max: 100, noNaN: true }),
            { nil: null },
          ),
          voice_score: fc.option(
            fc.float({ min: 0, max: 100, noNaN: true }),
            { nil: null },
          ),
        });

      fc.assert(
        fc.property(passingAssessmentDataArb, (assessment) => {
          const result = checkEligibility(candidate, role, assessment);

          // The gate criterion must be true
          return result.criteria.assessment_gate_passed === true;
        }),
        { numRuns: 300 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Explicit example tests
  // -------------------------------------------------------------------------

  it('enqueues a candidate with a passing assessment', () => {
    const candidateId = '00000000-0000-0000-0000-000000000001';
    const roleId = '00000000-0000-0000-0000-000000000002';

    const assessments: AssessmentRow[] = [
      {
        candidate_id: candidateId,
        role_id: roleId,
        is_complete: true,
        is_valid: true,
        mcq_invalidated: false,
        voice_failed: false,
      },
    ];

    const queue = buildReviewQueue([{ candidate_id: candidateId, role_id: roleId }], assessments);

    expect(queue).toHaveLength(1);
    expect(queue[0].candidate_id).toBe(candidateId);
    expect(queue[0].role_id).toBe(roleId);
  });

  it('does not enqueue a candidate with is_complete=false', () => {
    const candidateId = '00000000-0000-0000-0000-000000000003';
    const roleId = '00000000-0000-0000-0000-000000000004';

    const assessments: AssessmentRow[] = [
      {
        candidate_id: candidateId,
        role_id: roleId,
        is_complete: false,
        is_valid: true,
        mcq_invalidated: false,
        voice_failed: false,
      },
    ];

    const queue = buildReviewQueue([{ candidate_id: candidateId, role_id: roleId }], assessments);

    expect(queue).toHaveLength(0);
  });

  it('does not enqueue a candidate with is_valid=false', () => {
    const candidateId = '00000000-0000-0000-0000-000000000005';
    const roleId = '00000000-0000-0000-0000-000000000006';

    const assessments: AssessmentRow[] = [
      {
        candidate_id: candidateId,
        role_id: roleId,
        is_complete: true,
        is_valid: false,
        mcq_invalidated: false,
        voice_failed: false,
      },
    ];

    const queue = buildReviewQueue([{ candidate_id: candidateId, role_id: roleId }], assessments);

    expect(queue).toHaveLength(0);
  });

  it('does not enqueue a candidate with no assessment record', () => {
    const candidateId = '00000000-0000-0000-0000-000000000007';
    const roleId = '00000000-0000-0000-0000-000000000008';

    const queue = buildReviewQueue([{ candidate_id: candidateId, role_id: roleId }], []);

    expect(queue).toHaveLength(0);
  });

  it('does not enqueue a candidate when both is_complete and is_valid are false', () => {
    const candidateId = '00000000-0000-0000-0000-000000000009';
    const roleId = '00000000-0000-0000-0000-000000000010';

    const assessments: AssessmentRow[] = [
      {
        candidate_id: candidateId,
        role_id: roleId,
        is_complete: false,
        is_valid: false,
        mcq_invalidated: true,
        voice_failed: true,
      },
    ];

    const queue = buildReviewQueue([{ candidate_id: candidateId, role_id: roleId }], assessments);

    expect(queue).toHaveLength(0);
  });

  it('enqueues only the passing candidates from a mixed set', () => {
    const passing = { candidate_id: 'cand-pass', role_id: 'role-001' };
    const failing = { candidate_id: 'cand-fail', role_id: 'role-001' };
    const noAssessment = { candidate_id: 'cand-none', role_id: 'role-001' };

    const assessments: AssessmentRow[] = [
      {
        candidate_id: passing.candidate_id,
        role_id: passing.role_id,
        is_complete: true,
        is_valid: true,
        mcq_invalidated: false,
        voice_failed: false,
      },
      {
        candidate_id: failing.candidate_id,
        role_id: failing.role_id,
        is_complete: true,
        is_valid: false, // gate fails
        mcq_invalidated: false,
        voice_failed: false,
      },
    ];

    const queue = buildReviewQueue([passing, failing, noAssessment], assessments);

    expect(queue).toHaveLength(1);
    expect(queue[0].candidate_id).toBe(passing.candidate_id);
  });

  it('assessment for a different role does not satisfy the gate for the target role', () => {
    const candidateId = 'cand-cross-role';
    const targetRoleId = 'role-target';
    const otherRoleId = 'role-other';

    // Assessment exists for a DIFFERENT role — should not satisfy the gate for targetRoleId
    const assessments: AssessmentRow[] = [
      {
        candidate_id: candidateId,
        role_id: otherRoleId, // different role
        is_complete: true,
        is_valid: true,
        mcq_invalidated: false,
        voice_failed: false,
      },
    ];

    const queue = buildReviewQueue(
      [{ candidate_id: candidateId, role_id: targetRoleId }],
      assessments,
    );

    expect(queue).toHaveLength(0);
  });
});
