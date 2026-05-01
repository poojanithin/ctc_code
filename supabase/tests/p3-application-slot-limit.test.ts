/**
 * P3 — Application slot limit is never exceeded
 *
 * **Validates: Requirements 6.6, 6.7**
 *
 * Property: For any candidate, the count of applications with `status = 'pending'`
 * SHALL never exceed 5.
 *
 * This test models the invariant using in-memory data structures that simulate
 * the slot-limit enforcement in the `swipe-candidate` edge function
 * (supabase/functions/swipe-candidate/index.ts).
 *
 * The `swipe-candidate` function enforces this at the API level by:
 *   1. Counting applications WHERE candidate_id = X AND status = 'pending'
 *   2. Returning HTTP 429 when the count is already >= 5
 *
 * Uses Jest + fast-check for property-based testing.
 */

import * as fc from 'fast-check';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum number of active (pending) applications a candidate may hold. Requirement 6.6. */
const MAX_ACTIVE_APPLICATIONS = 5;

// ---------------------------------------------------------------------------
// Types — in-memory representations of the relevant DB rows
// ---------------------------------------------------------------------------

type ApplicationStatus = 'pending' | 'matched' | 'withdrawn' | 'expired' | 'rejected';

interface ApplicationRow {
  id: string;
  candidate_id: string;
  role_id: string;
  status: ApplicationStatus;
}

/** Result of a swipe-yes attempt. */
type SwipeResult =
  | { success: true; applicationId: string }
  | { success: false; reason: 'limit_reached' | 'duplicate' };

// ---------------------------------------------------------------------------
// In-memory application store
// ---------------------------------------------------------------------------

/**
 * An in-memory store of application rows, keyed by (candidate_id, role_id).
 * Mirrors the `applications` table with its UNIQUE(candidate_id, role_id) constraint.
 */
type ApplicationStore = Map<string, ApplicationRow>;

function makeStore(): ApplicationStore {
  return new Map();
}

function storeKey(candidateId: string, roleId: string): string {
  return `${candidateId}:${roleId}`;
}

/**
 * Count the number of pending applications for a given candidate.
 * Mirrors the COUNT query in swipe-candidate:
 *   SELECT count(*) FROM applications WHERE candidate_id = X AND status = 'pending'
 */
function countPendingApplications(candidateId: string, store: ApplicationStore): number {
  let count = 0;
  for (const row of store.values()) {
    if (row.candidate_id === candidateId && row.status === 'pending') {
      count++;
    }
  }
  return count;
}

/**
 * Attempt to record a candidate_yes swipe on a role.
 *
 * Mirrors the slot-limit enforcement in the swipe-candidate edge function:
 *   1. Count pending applications for the candidate
 *   2. If count >= MAX_ACTIVE_APPLICATIONS, return limit_reached (HTTP 429)
 *   3. Otherwise, upsert the application with status = 'pending'
 *
 * Returns { success: true } when the application is recorded,
 * or { success: false, reason } when rejected.
 */
function trySwipeYes(
  candidateId: string,
  roleId: string,
  store: ApplicationStore,
): SwipeResult {
  const key = storeKey(candidateId, roleId);

  // Check for duplicate (UNIQUE constraint on candidate_id, role_id)
  if (store.has(key)) {
    return { success: false, reason: 'duplicate' };
  }

  // Enforce 5-slot limit (Requirement 6.6)
  const pendingCount = countPendingApplications(candidateId, store);
  if (pendingCount >= MAX_ACTIVE_APPLICATIONS) {
    return { success: false, reason: 'limit_reached' };
  }

  // Record the application
  const applicationId = `app-${candidateId}-${roleId}`;
  store.set(key, {
    id: applicationId,
    candidate_id: candidateId,
    role_id: roleId,
    status: 'pending',
  });

  return { success: true, applicationId };
}

/**
 * Withdraw an application, freeing the candidate's slot.
 * Mirrors the application-withdraw logic (Requirement 7.2):
 *   SET status = 'withdrawn' WHERE candidate_id = X AND role_id = Y
 *
 * Returns true if the application was found and withdrawn, false otherwise.
 */
function withdrawApplication(
  candidateId: string,
  roleId: string,
  store: ApplicationStore,
): boolean {
  const key = storeKey(candidateId, roleId);
  const row = store.get(key);
  if (!row || row.status !== 'pending') {
    return false;
  }
  store.set(key, { ...row, status: 'withdrawn' });
  return true;
}

/**
 * Expire an application (simulates the 72-hour expiry job, Requirement 6.8).
 * Returns true if the application was found and expired, false otherwise.
 */
function expireApplication(
  candidateId: string,
  roleId: string,
  store: ApplicationStore,
): boolean {
  const key = storeKey(candidateId, roleId);
  const row = store.get(key);
  if (!row || row.status !== 'pending') {
    return false;
  }
  store.set(key, { ...row, status: 'expired' });
  return true;
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generate a UUID-like string. */
const uuidArb = fc.uuid();

/** Generate a small set of role IDs (to increase collision probability). */
const roleIdArb = fc.constantFrom(
  'role-001',
  'role-002',
  'role-003',
  'role-004',
  'role-005',
  'role-006',
  'role-007',
  'role-008',
);

/** Swipe operation: a (candidateId, roleId) pair representing a yes-swipe attempt. */
interface SwipeOp {
  type: 'swipe_yes';
  candidateId: string;
  roleId: string;
}

/** Withdraw operation: withdraw a specific application. */
interface WithdrawOp {
  type: 'withdraw';
  candidateId: string;
  roleId: string;
}

type Operation = SwipeOp | WithdrawOp;

/** Generate an arbitrary sequence of swipe and withdraw operations for a single candidate. */
const operationSequenceArb = (candidateId: string): fc.Arbitrary<Operation[]> =>
  fc.array(
    fc.oneof(
      // Swipe yes on a random role
      fc.record({
        type: fc.constant('swipe_yes' as const),
        candidateId: fc.constant(candidateId),
        roleId: roleIdArb,
      }),
      // Withdraw from a random role
      fc.record({
        type: fc.constant('withdraw' as const),
        candidateId: fc.constant(candidateId),
        roleId: roleIdArb,
      }),
    ),
    { minLength: 1, maxLength: 30 },
  );

/** Generate an arbitrary sequence of operations for multiple candidates. */
const multiCandidateOperationSequenceArb = fc
  .array(uuidArb, { minLength: 1, maxLength: 5 })
  .chain((candidateIds) => {
    // Deduplicate candidate IDs
    const unique = [...new Set(candidateIds)];
    return fc
      .tuple(...unique.map((id) => operationSequenceArb(id)))
      .map((sequences) => sequences.flat());
  });

// ---------------------------------------------------------------------------
// P3 — Application slot limit is never exceeded
// ---------------------------------------------------------------------------

describe('P3 — Application slot limit is never exceeded', () => {
  // -------------------------------------------------------------------------
  // Core property test
  // -------------------------------------------------------------------------

  /**
   * Property: After any arbitrary sequence of swipe-yes operations for a single
   * candidate, the count of pending applications for that candidate SHALL never
   * exceed MAX_ACTIVE_APPLICATIONS (5).
   *
   * **Validates: Requirements 6.6, 6.7**
   */
  it(
    'pending application count never exceeds 5 for any candidate after arbitrary swipe sequence (property test)',
    () => {
      fc.assert(
        fc.property(
          uuidArb,
          fc.array(roleIdArb, { minLength: 1, maxLength: 30 }),
          (candidateId, roleIds) => {
            const store = makeStore();

            // Attempt to swipe yes on each role in the sequence
            for (const roleId of roleIds) {
              trySwipeYes(candidateId, roleId, store);
            }

            // The invariant: pending count must never exceed 5
            const pendingCount = countPendingApplications(candidateId, store);
            return pendingCount <= MAX_ACTIVE_APPLICATIONS;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  /**
   * Property: After any arbitrary sequence of swipe and withdraw operations
   * for multiple candidates, no candidate ever has more than 5 pending applications.
   *
   * **Validates: Requirements 6.6, 6.7**
   */
  it(
    'pending application count never exceeds 5 for any candidate after mixed swipe/withdraw sequence (property test)',
    () => {
      fc.assert(
        fc.property(multiCandidateOperationSequenceArb, (operations) => {
          const store = makeStore();

          // Execute all operations in sequence
          for (const op of operations) {
            if (op.type === 'swipe_yes') {
              trySwipeYes(op.candidateId, op.roleId, store);
            } else {
              withdrawApplication(op.candidateId, op.roleId, store);
            }
          }

          // Collect all unique candidate IDs from the store
          const candidateIds = new Set<string>();
          for (const row of store.values()) {
            candidateIds.add(row.candidate_id);
          }

          // Assert the invariant for every candidate
          for (const candidateId of candidateIds) {
            const pendingCount = countPendingApplications(candidateId, store);
            if (pendingCount > MAX_ACTIVE_APPLICATIONS) {
              return false;
            }
          }

          return true;
        }),
        { numRuns: 300 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Boundary tests — 5th swipe succeeds, 6th is rejected
  // -------------------------------------------------------------------------

  /**
   * The 5th swipe on distinct roles succeeds; the 6th is rejected with limit_reached.
   *
   * **Validates: Requirements 6.6, 6.7**
   */
  it('5th swipe succeeds and 6th swipe is rejected with limit_reached', () => {
    const candidateId = 'cand-boundary-test';
    const store = makeStore();

    const roles = ['role-A', 'role-B', 'role-C', 'role-D', 'role-E', 'role-F'];

    // Swipes 1–5 must all succeed
    for (let i = 0; i < 5; i++) {
      const result = trySwipeYes(candidateId, roles[i], store);
      expect(result.success).toBe(true);
    }

    // Pending count must be exactly 5 after 5 successful swipes
    expect(countPendingApplications(candidateId, store)).toBe(5);

    // 6th swipe must be rejected
    const sixthResult = trySwipeYes(candidateId, roles[5], store);
    expect(sixthResult.success).toBe(false);
    if (!sixthResult.success) {
      expect(sixthResult.reason).toBe('limit_reached');
    }

    // Pending count must still be 5 after the rejected 6th swipe
    expect(countPendingApplications(candidateId, store)).toBe(5);
  });

  it('exactly 5 pending applications are allowed — no more, no less at the boundary', () => {
    const candidateId = 'cand-exact-boundary';
    const store = makeStore();

    // Fill all 5 slots
    for (let i = 1; i <= 5; i++) {
      const result = trySwipeYes(candidateId, `role-${i}`, store);
      expect(result.success).toBe(true);
    }

    expect(countPendingApplications(candidateId, store)).toBe(5);

    // Any additional swipe on a new role must fail
    const overLimitResult = trySwipeYes(candidateId, 'role-over-limit', store);
    expect(overLimitResult.success).toBe(false);
    if (!overLimitResult.success) {
      expect(overLimitResult.reason).toBe('limit_reached');
    }
  });

  // -------------------------------------------------------------------------
  // Withdrawal frees a slot
  // -------------------------------------------------------------------------

  /**
   * Withdrawing an application frees a slot, allowing a new swipe to succeed.
   *
   * **Validates: Requirements 6.6, 7.2**
   */
  it('withdrawing an application frees a slot for a new swipe', () => {
    const candidateId = 'cand-withdraw-test';
    const store = makeStore();

    // Fill all 5 slots
    for (let i = 1; i <= 5; i++) {
      const result = trySwipeYes(candidateId, `role-${i}`, store);
      expect(result.success).toBe(true);
    }

    expect(countPendingApplications(candidateId, store)).toBe(5);

    // 6th swipe is rejected
    const rejectedResult = trySwipeYes(candidateId, 'role-6', store);
    expect(rejectedResult.success).toBe(false);

    // Withdraw one application
    const withdrawn = withdrawApplication(candidateId, 'role-3', store);
    expect(withdrawn).toBe(true);

    // Pending count drops to 4
    expect(countPendingApplications(candidateId, store)).toBe(4);

    // Now the 6th swipe succeeds
    const newResult = trySwipeYes(candidateId, 'role-6', store);
    expect(newResult.success).toBe(true);

    // Pending count is back to 5
    expect(countPendingApplications(candidateId, store)).toBe(5);
  });

  /**
   * Property: After filling all 5 slots, withdrawing N applications and then
   * swiping N new roles, the pending count is always exactly 5.
   *
   * **Validates: Requirements 6.6, 7.2**
   */
  it(
    'withdrawing N applications and swiping N new roles keeps pending count at 5 (property test)',
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5 }),
          (withdrawCount) => {
            const candidateId = 'cand-withdraw-refill';
            const store = makeStore();

            // Fill all 5 slots with roles 1–5
            for (let i = 1; i <= 5; i++) {
              trySwipeYes(candidateId, `slot-role-${i}`, store);
            }

            expect(countPendingApplications(candidateId, store)).toBe(5);

            // Withdraw `withdrawCount` applications
            for (let i = 1; i <= withdrawCount; i++) {
              withdrawApplication(candidateId, `slot-role-${i}`, store);
            }

            expect(countPendingApplications(candidateId, store)).toBe(5 - withdrawCount);

            // Swipe `withdrawCount` new roles to refill
            for (let i = 1; i <= withdrawCount; i++) {
              const result = trySwipeYes(candidateId, `new-role-${i}`, store);
              expect(result.success).toBe(true);
            }

            // Pending count must be exactly 5 again
            return countPendingApplications(candidateId, store) === 5;
          },
        ),
        { numRuns: 100 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Expiry frees a slot
  // -------------------------------------------------------------------------

  /**
   * Expiring an application (72-hour expiry job) frees a slot for a new swipe.
   *
   * **Validates: Requirements 6.6, 6.8**
   */
  it('expiring an application frees a slot for a new swipe', () => {
    const candidateId = 'cand-expiry-test';
    const store = makeStore();

    // Fill all 5 slots
    for (let i = 1; i <= 5; i++) {
      trySwipeYes(candidateId, `role-${i}`, store);
    }

    expect(countPendingApplications(candidateId, store)).toBe(5);

    // 6th swipe is rejected
    const rejectedResult = trySwipeYes(candidateId, 'role-6', store);
    expect(rejectedResult.success).toBe(false);

    // Expire one application (simulates the 72-hour expiry job)
    const expired = expireApplication(candidateId, 'role-2', store);
    expect(expired).toBe(true);

    // Pending count drops to 4
    expect(countPendingApplications(candidateId, store)).toBe(4);

    // Now the 6th swipe succeeds
    const newResult = trySwipeYes(candidateId, 'role-6', store);
    expect(newResult.success).toBe(true);

    // Pending count is back to 5
    expect(countPendingApplications(candidateId, store)).toBe(5);
  });

  // -------------------------------------------------------------------------
  // Isolation — one candidate's limit does not affect another
  // -------------------------------------------------------------------------

  /**
   * Filling one candidate's slots does not affect another candidate's ability to swipe.
   *
   * **Validates: Requirements 6.6**
   */
  it('slot limit is per-candidate — one candidate at limit does not block another', () => {
    const candidateA = 'cand-A';
    const candidateB = 'cand-B';
    const store = makeStore();

    // Fill all 5 slots for candidate A
    for (let i = 1; i <= 5; i++) {
      const result = trySwipeYes(candidateA, `role-${i}`, store);
      expect(result.success).toBe(true);
    }

    // Candidate A is at the limit
    expect(countPendingApplications(candidateA, store)).toBe(5);
    const blockedResult = trySwipeYes(candidateA, 'role-6', store);
    expect(blockedResult.success).toBe(false);

    // Candidate B can still swipe freely on the same roles
    for (let i = 1; i <= 5; i++) {
      const result = trySwipeYes(candidateB, `role-${i}`, store);
      expect(result.success).toBe(true);
    }

    expect(countPendingApplications(candidateB, store)).toBe(5);
  });

  // -------------------------------------------------------------------------
  // Duplicate swipe handling
  // -------------------------------------------------------------------------

  /**
   * Swiping yes on the same role twice is rejected as a duplicate (UNIQUE constraint).
   * The duplicate does not consume an additional slot.
   *
   * **Validates: Requirements 6.3 (upsert handles duplicate gracefully)**
   */
  it('duplicate swipe on the same role is rejected and does not consume an extra slot', () => {
    const candidateId = 'cand-duplicate-test';
    const store = makeStore();

    // First swipe succeeds
    const first = trySwipeYes(candidateId, 'role-X', store);
    expect(first.success).toBe(true);
    expect(countPendingApplications(candidateId, store)).toBe(1);

    // Second swipe on the same role is rejected as duplicate
    const second = trySwipeYes(candidateId, 'role-X', store);
    expect(second.success).toBe(false);
    if (!second.success) {
      expect(second.reason).toBe('duplicate');
    }

    // Slot count is still 1 — duplicate did not consume a slot
    expect(countPendingApplications(candidateId, store)).toBe(1);
  });

  /**
   * Property: Swiping yes on the same role multiple times never increases the
   * pending count beyond 1 for that role.
   *
   * **Validates: Requirements 6.3**
   */
  it(
    'repeated swipes on the same role never increase pending count beyond 1 (property test)',
    () => {
      fc.assert(
        fc.property(
          uuidArb,
          roleIdArb,
          fc.integer({ min: 1, max: 10 }),
          (candidateId, roleId, swipeCount) => {
            const store = makeStore();

            for (let i = 0; i < swipeCount; i++) {
              trySwipeYes(candidateId, roleId, store);
            }

            // Regardless of how many times we swiped, only 1 pending application exists
            return countPendingApplications(candidateId, store) === 1;
          },
        ),
        { numRuns: 200 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Non-pending statuses do not count toward the limit
  // -------------------------------------------------------------------------

  /**
   * Applications with status other than 'pending' (withdrawn, expired, matched,
   * rejected) do not count toward the 5-slot limit.
   *
   * **Validates: Requirements 6.6**
   */
  it('withdrawn and expired applications do not count toward the 5-slot limit', () => {
    const candidateId = 'cand-status-test';
    const store = makeStore();

    // Swipe yes on 5 roles and then withdraw/expire them all
    for (let i = 1; i <= 5; i++) {
      trySwipeYes(candidateId, `role-${i}`, store);
    }

    // Withdraw 3 and expire 2
    withdrawApplication(candidateId, 'role-1', store);
    withdrawApplication(candidateId, 'role-2', store);
    withdrawApplication(candidateId, 'role-3', store);
    expireApplication(candidateId, 'role-4', store);
    expireApplication(candidateId, 'role-5', store);

    // Pending count is now 0
    expect(countPendingApplications(candidateId, store)).toBe(0);

    // Can now swipe on 5 new roles
    for (let i = 6; i <= 10; i++) {
      const result = trySwipeYes(candidateId, `role-${i}`, store);
      expect(result.success).toBe(true);
    }

    expect(countPendingApplications(candidateId, store)).toBe(5);
  });

  // -------------------------------------------------------------------------
  // Explicit example — full lifecycle
  // -------------------------------------------------------------------------

  it('full lifecycle: swipe 5, reject 6th, withdraw 1, swipe new, reject again at 5', () => {
    const candidateId = 'cand-lifecycle';
    const store = makeStore();

    // Step 1: Swipe yes on 5 roles
    for (let i = 1; i <= 5; i++) {
      expect(trySwipeYes(candidateId, `role-${i}`, store).success).toBe(true);
    }
    expect(countPendingApplications(candidateId, store)).toBe(5);

    // Step 2: 6th swipe is rejected
    expect(trySwipeYes(candidateId, 'role-6', store)).toEqual({
      success: false,
      reason: 'limit_reached',
    });

    // Step 3: Withdraw role-2
    expect(withdrawApplication(candidateId, 'role-2', store)).toBe(true);
    expect(countPendingApplications(candidateId, store)).toBe(4);

    // Step 4: Now role-6 succeeds
    expect(trySwipeYes(candidateId, 'role-6', store).success).toBe(true);
    expect(countPendingApplications(candidateId, store)).toBe(5);

    // Step 5: role-7 is rejected again
    expect(trySwipeYes(candidateId, 'role-7', store)).toEqual({
      success: false,
      reason: 'limit_reached',
    });

    // Final state: exactly 5 pending
    expect(countPendingApplications(candidateId, store)).toBe(5);
  });
});
