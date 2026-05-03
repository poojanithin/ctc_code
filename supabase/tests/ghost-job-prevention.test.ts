/**
 * Property-based tests for ghost job prevention.
 * Feature: ghost-job-prevention
 * Requirements: 38
 */

import * as fc from 'fast-check';
import {
  computeExpiresAt,
  computeRepostCooldownUntil,
  isRepostAllowed,
  countUnreviewedCandidates,
  filterCarryForwardCandidates,
  computeAccountabilityScore,
  shouldTriggerNudge,
  shouldFlagGhostJob,
  shouldExcludeFromGhostDetection,
  getInactivityAction,
  computePostingAgeLabel,
  type QueueEntry,
} from './helpers/ghost-job-logic-node';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const dateArb = fc.date({ min: new Date('2024-01-01'), max: new Date('2030-12-31') });

const queueEntryArb = fc.record({
  candidate_id: fc.uuid(),
  hirer_reviewed: fc.boolean(),
  is_complete: fc.boolean(),
  is_valid: fc.boolean(),
});

// ---------------------------------------------------------------------------
// Property 1: Expiry computation
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 1: Expiry computation', () => {
  it('computeExpiresAt always returns postedAt + 7 days exactly', () => {
    fc.assert(
      fc.property(dateArb, (postedAt) => {
        const result = computeExpiresAt(postedAt);
        const expected = postedAt.getTime() + 7 * 24 * 60 * 60 * 1000;
        expect(result.getTime()).toBe(expected);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 2: Unreviewed candidate filter
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 2: Unreviewed candidate filter', () => {
  it('countUnreviewedCandidates matches manual filter', () => {
    fc.assert(
      fc.property(fc.array(queueEntryArb, { maxLength: 50 }), (queue) => {
        const result = countUnreviewedCandidates(queue);
        const manual = queue.filter(e => !e.hirer_reviewed && e.is_complete && e.is_valid).length;
        expect(result).toBe(manual);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5: Repost chain integrity
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 5: Repost chain integrity', () => {
  it('isRepostAllowed allows count < 3 when cooldown elapsed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 }),
        dateArb,
        (count, now) => {
          const pastCooldown = new Date(now.getTime() - 1000);
          const result = isRepostAllowed(count, pastCooldown, now);
          expect(result.allowed).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 6: Repost limit enforcement
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 6: Repost limit enforcement', () => {
  it('isRepostAllowed rejects when count >= 3', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 100 }),
        dateArb,
        (count, now) => {
          const result = isRepostAllowed(count, null, now);
          expect(result.allowed).toBe(false);
          expect(result.reason).toContain('reposted 3 times');
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 7: Cooldown computation and enforcement
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 7: Cooldown computation and enforcement', () => {
  it('computeRepostCooldownUntil returns expiresAt + 24 hours', () => {
    fc.assert(
      fc.property(dateArb, (expiresAt) => {
        const result = computeRepostCooldownUntil(expiresAt);
        expect(result.getTime()).toBe(expiresAt.getTime() + 24 * 60 * 60 * 1000);
      }),
      { numRuns: 100 }
    );
  });

  it('isRepostAllowed rejects during cooldown', () => {
    fc.assert(
      fc.property(
        dateArb,
        fc.integer({ min: 1, max: 23 }),
        (expiresAt, hoursInto) => {
          const cooldownUntil = computeRepostCooldownUntil(expiresAt);
          const now = new Date(expiresAt.getTime() + hoursInto * 60 * 60 * 1000);
          const result = isRepostAllowed(0, cooldownUntil, now);
          expect(result.allowed).toBe(false);
          expect(result.hoursRemaining).toBeGreaterThan(0);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8: Ghost job nudge conditions
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 8: Ghost job nudge conditions', () => {
  it('triggers nudge when all three conditions met', () => {
    fc.assert(
      fc.property(
        dateArb,
        fc.integer({ min: 5, max: 100 }),
        (postedAt, queueSize) => {
          const now = new Date(postedAt.getTime() + 4 * 24 * 60 * 60 * 1000); // 4 days later
          expect(shouldTriggerNudge({ posted_at: postedAt, reviewed_count: 0, queue_size_with_completed_assessments: queueSize }, now)).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('does not trigger nudge when any condition is not met', () => {
    // Less than 3 days
    fc.assert(
      fc.property(dateArb, (postedAt) => {
        const now = new Date(postedAt.getTime() + 2 * 24 * 60 * 60 * 1000);
        expect(shouldTriggerNudge({ posted_at: postedAt, reviewed_count: 0, queue_size_with_completed_assessments: 10 }, now)).toBe(false);
      }),
      { numRuns: 50 }
    );
    // Has reviews
    fc.assert(
      fc.property(dateArb, fc.integer({ min: 1, max: 50 }), (postedAt, reviewed) => {
        const now = new Date(postedAt.getTime() + 5 * 24 * 60 * 60 * 1000);
        expect(shouldTriggerNudge({ posted_at: postedAt, reviewed_count: reviewed, queue_size_with_completed_assessments: 10 }, now)).toBe(false);
      }),
      { numRuns: 50 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 9: Ghost job flagging conditions
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 9: Ghost job flagging', () => {
  it('flags when 0 decisions and 5+ completed candidates', () => {
    fc.assert(
      fc.property(fc.integer({ min: 5, max: 100 }), (queueSize) => {
        expect(shouldFlagGhostJob({ decision_count: 0, queue_size_with_completed_assessments: queueSize })).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  it('does not flag when decisions > 0 or queue < 5', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 0, max: 100 }), (decisions, queueSize) => {
        expect(shouldFlagGhostJob({ decision_count: decisions, queue_size_with_completed_assessments: queueSize })).toBe(false);
      }),
      { numRuns: 100 }
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4 }), (queueSize) => {
        expect(shouldFlagGhostJob({ decision_count: 0, queue_size_with_completed_assessments: queueSize })).toBe(false);
      }),
      { numRuns: 50 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 12: Posting age label
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 12: Posting age label', () => {
  it('returns "Posted today" for roles posted less than 1 day ago with > 24h until expiry', () => {
    fc.assert(
      fc.property(dateArb, (postedAt) => {
        const now = new Date(postedAt.getTime() + 12 * 60 * 60 * 1000); // 12 hours later
        const expiresAt = computeExpiresAt(postedAt);
        expect(computePostingAgeLabel(postedAt, expiresAt, now)).toBe('Posted today');
      }),
      { numRuns: 100 }
    );
  });

  it('returns "Expires today" when < 24h until expiry', () => {
    fc.assert(
      fc.property(dateArb, (postedAt) => {
        const expiresAt = computeExpiresAt(postedAt);
        const now = new Date(expiresAt.getTime() - 12 * 60 * 60 * 1000); // 12 hours before expiry
        expect(computePostingAgeLabel(postedAt, expiresAt, now)).toBe('Expires today');
      }),
      { numRuns: 100 }
    );
  });

  it('returns "Posted X days ago" for roles posted 1+ days ago with > 24h until expiry', () => {
    fc.assert(
      fc.property(
        dateArb,
        fc.integer({ min: 1, max: 5 }),
        (postedAt, daysAgo) => {
          const now = new Date(postedAt.getTime() + daysAgo * 24 * 60 * 60 * 1000);
          const expiresAt = computeExpiresAt(postedAt);
          // Only test when > 24h until expiry (otherwise "Expires today" takes priority)
          if (expiresAt.getTime() - now.getTime() >= 24 * 60 * 60 * 1000) {
            const label = computePostingAgeLabel(postedAt, expiresAt, now);
            expect(label).toMatch(/^Posted \d+ days? ago$/);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 13: Accountability score computation
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 13: Accountability score', () => {
  it('score is always in [0, 100]', () => {
    fc.assert(
      fc.property(
        fc.record({
          ghost_job_flag_count: fc.integer({ min: 0, max: 20 }),
          repost_without_review_count: fc.integer({ min: 0, max: 20 }),
          review_rate: fc.double({ min: 0, max: 1, noNaN: true }),
          avg_response_days: fc.double({ min: 0, max: 30, noNaN: true }),
        }),
        (metrics) => {
          const score = computeAccountabilityScore(metrics);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('perfect metrics produce score of 100', () => {
    const score = computeAccountabilityScore({
      ghost_job_flag_count: 0,
      repost_without_review_count: 0,
      review_rate: 1.0,
      avg_response_days: 0,
    });
    expect(score).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// Property 14: Incomplete assessment exclusion
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 14: Incomplete assessment exclusion', () => {
  it('excludes from detection when all assessments are incomplete/invalid', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ is_complete: fc.constant(false), is_valid: fc.boolean() }),
          { minLength: 1, maxLength: 20 }
        ),
        (entries) => {
          expect(shouldExcludeFromGhostDetection(entries)).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('does not exclude when at least one assessment is complete and valid', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ is_complete: fc.boolean(), is_valid: fc.boolean() }),
          { minLength: 1, maxLength: 20 }
        ).filter(entries => entries.some(e => e.is_complete && e.is_valid)),
        (entries) => {
          expect(shouldExcludeFromGhostDetection(entries)).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 15: Withdrawal exclusion from carry-forward
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 15: Withdrawal exclusion', () => {
  it('filterCarryForwardCandidates excludes withdrawn candidates', () => {
    fc.assert(
      fc.property(
        fc.array(queueEntryArb, { minLength: 0, maxLength: 30 }),
        fc.array(fc.uuid(), { minLength: 0, maxLength: 10 }),
        (queue, withdrawnIds) => {
          const withdrawnSet = new Set(withdrawnIds);
          const result = filterCarryForwardCandidates(queue, withdrawnSet);

          // No withdrawn candidate should appear in result
          for (const entry of result) {
            expect(withdrawnSet.has(entry.candidate_id)).toBe(false);
          }

          // All results must be unreviewed, complete, and valid
          for (const entry of result) {
            expect(entry.hirer_reviewed).toBe(false);
            expect(entry.is_complete).toBe(true);
            expect(entry.is_valid).toBe(true);
          }

          // Result should be a subset of the original queue
          expect(result.length).toBeLessThanOrEqual(queue.length);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 16: Pilot mode (tested via getInactivityAction boundaries)
// ---------------------------------------------------------------------------

describe('Feature: ghost-job-prevention, Property 16: Inactivity action thresholds', () => {
  it('returns correct action for each threshold', () => {
    fc.assert(
      fc.property(dateArb, (now) => {
        // < 14 days = none
        const recent = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
        expect(getInactivityAction(recent, now)).toBe('none');

        // 14-20 days = warning_14
        const twoWeeks = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
        expect(getInactivityAction(twoWeeks, now)).toBe('warning_14');

        // 21-29 days = warning_21
        const threeWeeks = new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000);
        expect(getInactivityAction(threeWeeks, now)).toBe('warning_21');

        // 30+ days = auto_archive_30
        const month = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000);
        expect(getInactivityAction(month, now)).toBe('auto_archive_30');

        // null = auto_archive_30
        expect(getInactivityAction(null, now)).toBe('auto_archive_30');
      }),
      { numRuns: 100 }
    );
  });
});
