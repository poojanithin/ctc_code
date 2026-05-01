/**
 * P4 — Identity is never revealed before match
 *
 * **Validates: Requirements 14.4, 17.4**
 *
 * Property: For any hirer API response for a candidate where
 * `applications.matched = false`, the response SHALL NOT contain data from
 * the candidate_identity table (last_name, contact_email).
 *
 * Conversely, when `applications.matched = true`, the response SHALL contain
 * last_name and contact_email (the identity reveal is gated on matched = true).
 *
 * This test models the identity reveal guard in-memory, mirroring the logic
 * in the `hirer-decision` edge function
 * (supabase/functions/hirer-decision/index.ts) and the hirer queue serialiser
 * (supabase/tests/helpers/hirer-queue-serializer.ts).
 *
 * The `hirer-decision` function only joins `candidate_identity` INSIDE the
 * match block (when `isMutualMatch = true`). The hirer queue serialiser
 * (used for the review queue before a decision) never includes identity fields.
 *
 * CRITICAL SECURITY TEST — a failure here means personal data (last_name,
 * contact_email) leaks to hirers before a mutual match is confirmed.
 *
 * Uses Jest + fast-check for property-based testing (numRuns: 500).
 */

import * as fc from 'fast-check';
import {
  CandidateRecord,
  serializeForHirerQueue,
} from './helpers/hirer-queue-serializer';

// ---------------------------------------------------------------------------
// Types — in-memory representations of the relevant DB rows
// ---------------------------------------------------------------------------

/**
 * A row from the `candidate_identity` table.
 * Stored separately from `candidates`; only joined when matched = true.
 * Requirements 2.7, 17.4.
 */
interface CandidateIdentityRow {
  candidate_id: string;
  last_name: string;
  contact_email: string;
}

/**
 * A row from the `applications` table (relevant fields only).
 */
interface ApplicationRow {
  id: string;
  candidate_id: string;
  role_id: string;
  candidate_yes: boolean;
  hirer_yes: boolean;
  matched: boolean;
}

/**
 * The payload returned to the hirer for a candidate in the review queue
 * (before any match decision).
 */
type HirerQueuePayload = ReturnType<typeof serializeForHirerQueue>;

/**
 * The payload returned to the hirer when a mutual match occurs.
 * Includes identity fields (last_name via candidate_full_name, contact_email).
 * Requirement 14.3.
 */
interface HirerMatchRevealPayload {
  matched: true;
  candidate_full_name: string;
  contact_email: string;
  skills: string[];
  mcq_score: number;
  voice_summary: string;
}

/**
 * The payload returned to the hirer when no match occurs.
 * Must NOT include identity fields.
 */
interface HirerNoMatchPayload {
  matched: false;
  message: string;
}

type HirerDecisionResponse = HirerMatchRevealPayload | HirerNoMatchPayload;

// ---------------------------------------------------------------------------
// In-memory identity store
// ---------------------------------------------------------------------------

/**
 * An in-memory store of candidate_identity rows, keyed by candidate_id.
 * Mirrors the `candidate_identity` table.
 */
type IdentityStore = Map<string, CandidateIdentityRow>;

function makeIdentityStore(rows: CandidateIdentityRow[]): IdentityStore {
  const store = new Map<string, CandidateIdentityRow>();
  for (const row of rows) {
    store.set(row.candidate_id, row);
  }
  return store;
}

// ---------------------------------------------------------------------------
// Core logic — mirrors hirer-decision edge function behaviour
// ---------------------------------------------------------------------------

/**
 * Simulate the hirer candidate queue API response for a single candidate.
 *
 * For unmatched candidates (matched = false), this mirrors what the hirer
 * review queue returns — the serialised candidate record WITHOUT identity data.
 * The `serializeForHirerQueue` helper enforces this by construction.
 *
 * Requirement 17.4: identity join is blocked unless matched = true.
 */
function getHirerQueueEntry(
  candidate: CandidateRecord,
  application: ApplicationRow,
): HirerQueuePayload {
  // The hirer review queue NEVER joins candidate_identity.
  // serializeForHirerQueue explicitly excludes last_name and contact_email.
  return serializeForHirerQueue(candidate);
}

/**
 * Simulate the hirer-decision edge function response.
 *
 * Mirrors the logic in supabase/functions/hirer-decision/index.ts:
 *   - If isMutualMatch (candidate_yes AND hirer_yes): join candidate_identity
 *     and return HirerMatchRevealPayload with identity fields.
 *   - Otherwise: return HirerNoMatchPayload WITHOUT identity fields.
 *
 * Requirements 14.4, 17.4.
 */
function simulateHirerDecision(
  application: ApplicationRow,
  hirerDecision: 'yes' | 'no',
  identityStore: IdentityStore,
  candidateFirstName: string,
  candidateSkills: string[],
  mcqScore: number,
  voiceSummary: string,
): HirerDecisionResponse {
  const isMutualMatch = application.candidate_yes === true && hirerDecision === 'yes';

  if (isMutualMatch) {
    // Only join candidate_identity when matched = true (Requirement 17.4)
    const identity = identityStore.get(application.candidate_id);
    const lastName = identity?.last_name ?? '';
    const contactEmail = identity?.contact_email ?? '';
    const fullName = [candidateFirstName, lastName].filter(Boolean).join(' ');

    return {
      matched: true,
      candidate_full_name: fullName,
      contact_email: contactEmail,
      skills: candidateSkills,
      mcq_score: mcqScore,
      voice_summary: voiceSummary,
    };
  }

  // No match — identity fields must NOT be included
  return {
    matched: false,
    message: hirerDecision === 'yes' ? 'Decision recorded.' : 'Candidate skipped.',
  };
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const uuidArb = fc.uuid();

/** Generate a realistic last name. */
const lastNameArb = fc.constantFrom(
  'Smith', 'Jones', 'Williams', 'Brown', 'Taylor',
  'Davies', 'Evans', 'Wilson', 'Thomas', 'Roberts',
  'Johnson', 'Walker', 'Wright', 'Robinson', 'Thompson',
);

/** Generate a realistic contact email. */
const contactEmailArb = fc.emailAddress();

/** Generate a first name. */
const firstNameArb = fc.constantFrom(
  'Alice', 'Bob', 'Charlie', 'Dana', 'Eve',
  'Frank', 'Grace', 'Henry', 'Iris', 'Jack',
);

/** Generate a candidate record that includes identity fields (as they exist in the DB). */
const candidateRecordWithIdentityArb: fc.Arbitrary<CandidateRecord> = fc.record(
  {
    id: uuidArb,
    role_category: fc.constantFrom(
      'Engineering', 'Design', 'Product', 'Marketing', 'Operations', 'Finance', 'Other',
    ),
    years_experience: fc.constantFrom('0-2', '3-5', '6-10', '10+'),
    skills: fc
      .array(
        fc.constantFrom('TypeScript', 'React', 'Node.js', 'Python', 'SQL', 'Figma', 'Go'),
        { minLength: 1, maxLength: 5 },
      )
      .filter((arr) => new Set(arr).size === arr.length),
    what_you_want_next: fc.constantFrom(
      'New challenge', 'More seniority', 'Remote work', 'Better pay', 'Career change',
    ),
    work_preference: fc.constantFrom('Remote', 'Hybrid', 'On-site'),
    city: fc.constantFrom('London', 'Berlin', 'Paris', 'Amsterdam', 'Dublin'),
    category_fields: fc.constant({}),
    profile_complete: fc.boolean(),
    last_active_at: fc.date({ min: new Date('2023-01-01'), max: new Date('2025-01-01') })
      .map((d) => d.toISOString()),
    // Identity fields — present in the DB row but must be stripped for hirer queue
    last_name: lastNameArb,
    contact_email: contactEmailArb,
  },
  { requiredKeys: ['id', 'last_name', 'contact_email'] },
);

/** Generate an unmatched application (matched = false). */
const unmatchedApplicationArb: fc.Arbitrary<ApplicationRow> = fc.record({
  id: uuidArb,
  candidate_id: uuidArb,
  role_id: uuidArb,
  candidate_yes: fc.boolean(),
  hirer_yes: fc.boolean(),
  matched: fc.constant(false),
});

/** Generate a matched application (matched = true, both sides said yes). */
const matchedApplicationArb: fc.Arbitrary<ApplicationRow> = fc.record({
  id: uuidArb,
  candidate_id: uuidArb,
  role_id: uuidArb,
  candidate_yes: fc.constant(true),
  hirer_yes: fc.constant(true),
  matched: fc.constant(true),
});

/** Generate a candidate_identity row for a given candidate_id. */
const identityRowArb = (candidateId: string): fc.Arbitrary<CandidateIdentityRow> =>
  fc.record({
    candidate_id: fc.constant(candidateId),
    last_name: lastNameArb,
    contact_email: contactEmailArb,
  });

// ---------------------------------------------------------------------------
// P4 — Identity is never revealed before match
// ---------------------------------------------------------------------------

describe('P4 — Identity is never revealed before match', () => {
  // -------------------------------------------------------------------------
  // Core property: hirer queue serialiser never leaks identity fields
  // -------------------------------------------------------------------------

  /**
   * Property: For any candidate record (including identity fields last_name and
   * contact_email), the hirer queue serialiser output SHALL NOT contain
   * last_name or contact_email.
   *
   * This is the primary guard: the serialiser used for the hirer review queue
   * must strip identity fields regardless of what the underlying DB row contains.
   *
   * **Validates: Requirements 14.4, 17.4**
   */
  it(
    'hirer queue serialiser never includes last_name or contact_email for any candidate (property test)',
    () => {
      fc.assert(
        fc.property(candidateRecordWithIdentityArb, (candidate) => {
          const output = serializeForHirerQueue(candidate);
          const outputRecord = output as unknown as Record<string, unknown>;

          // last_name must be absent
          if ('last_name' in outputRecord && outputRecord['last_name'] !== undefined) {
            return false;
          }

          // contact_email must be absent
          if ('contact_email' in outputRecord && outputRecord['contact_email'] !== undefined) {
            return false;
          }

          return true;
        }),
        { numRuns: 500 },
      );
    },
  );

  /**
   * Property: For any unmatched application (matched = false), the hirer queue
   * entry for the corresponding candidate SHALL NOT contain last_name or
   * contact_email, even when the candidate record in the DB has those fields.
   *
   * This models the full flow: candidate record (with identity) → hirer queue
   * serialiser → hirer-visible payload.
   *
   * **Validates: Requirements 14.4, 17.4**
   */
  it(
    'unmatched application: hirer queue entry never contains last_name or contact_email (property test)',
    () => {
      fc.assert(
        fc.property(
          candidateRecordWithIdentityArb,
          unmatchedApplicationArb,
          (candidate, application) => {
            // Simulate the hirer queue API response for this unmatched candidate
            const queueEntry = getHirerQueueEntry(candidate, application);
            const entryRecord = queueEntry as unknown as Record<string, unknown>;

            // last_name must be absent
            if ('last_name' in entryRecord && entryRecord['last_name'] !== undefined) {
              return false;
            }

            // contact_email must be absent
            if ('contact_email' in entryRecord && entryRecord['contact_email'] !== undefined) {
              return false;
            }

            return true;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Core property: hirer-decision response for no-match never leaks identity
  // -------------------------------------------------------------------------

  /**
   * Property: When the hirer decision does NOT result in a mutual match
   * (either hirer says no, or candidate_yes = false), the response SHALL NOT
   * contain last_name or contact_email.
   *
   * This covers all non-match decision paths:
   *   - Hirer says no (regardless of candidate_yes)
   *   - Hirer says yes but candidate_yes = false (no mutual match)
   *
   * **Validates: Requirements 14.4, 17.4**
   */
  it(
    'hirer-decision response for non-mutual-match never contains last_name or contact_email (property test)',
    () => {
      fc.assert(
        fc.property(
          uuidArb,
          uuidArb,
          uuidArb,
          lastNameArb,
          contactEmailArb,
          firstNameArb,
          // Generate a scenario that is NOT a mutual match
          fc.oneof(
            // Hirer says no (candidate_yes can be anything)
            fc.record({
              candidate_yes: fc.boolean(),
              hirer_decision: fc.constant('no' as const),
            }),
            // Hirer says yes but candidate_yes = false
            fc.record({
              candidate_yes: fc.constant(false),
              hirer_decision: fc.constant('yes' as const),
            }),
          ),
          (
            applicationId,
            candidateId,
            roleId,
            lastName,
            contactEmail,
            firstName,
            scenario,
          ) => {
            const application: ApplicationRow = {
              id: applicationId,
              candidate_id: candidateId,
              role_id: roleId,
              candidate_yes: scenario.candidate_yes,
              hirer_yes: false, // will be set by the decision
              matched: false,
            };

            const identityStore = makeIdentityStore([
              { candidate_id: candidateId, last_name: lastName, contact_email: contactEmail },
            ]);

            const response = simulateHirerDecision(
              application,
              scenario.hirer_decision,
              identityStore,
              firstName,
              ['TypeScript', 'React'],
              85,
              'Strong communicator.',
            );

            // Response must indicate no match
            if (response.matched !== false) return false;

            // Response must NOT contain identity fields
            const responseRecord = response as unknown as Record<string, unknown>;

            if ('last_name' in responseRecord && responseRecord['last_name'] !== undefined) {
              return false;
            }
            if ('contact_email' in responseRecord && responseRecord['contact_email'] !== undefined) {
              return false;
            }
            if ('candidate_full_name' in responseRecord) {
              return false;
            }

            return true;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Positive property: matched response DOES contain identity fields
  // -------------------------------------------------------------------------

  /**
   * Property: When a mutual match occurs (candidate_yes = true AND hirer says yes),
   * the response SHALL contain contact_email and candidate_full_name (which
   * includes last_name).
   *
   * This validates the positive case: identity IS revealed on match.
   * Without this, the guard could trivially pass by never revealing identity at all.
   *
   * **Validates: Requirements 14.3, 14.4**
   */
  it(
    'hirer-decision response for mutual match DOES contain contact_email and candidate_full_name (property test)',
    () => {
      fc.assert(
        fc.property(
          uuidArb,
          uuidArb,
          uuidArb,
          lastNameArb,
          contactEmailArb,
          firstNameArb,
          (applicationId, candidateId, roleId, lastName, contactEmail, firstName) => {
            const application: ApplicationRow = {
              id: applicationId,
              candidate_id: candidateId,
              role_id: roleId,
              candidate_yes: true, // candidate said yes
              hirer_yes: false,    // will be set by the decision
              matched: false,
            };

            const identityStore = makeIdentityStore([
              { candidate_id: candidateId, last_name: lastName, contact_email: contactEmail },
            ]);

            const response = simulateHirerDecision(
              application,
              'yes', // hirer says yes → mutual match
              identityStore,
              firstName,
              ['TypeScript', 'React'],
              90,
              'Excellent communicator.',
            );

            // Response must indicate a match
            if (response.matched !== true) return false;

            // contact_email must be present and match the identity store
            if (response.contact_email !== contactEmail) return false;

            // candidate_full_name must include the last_name
            if (!response.candidate_full_name.includes(lastName)) return false;

            // candidate_full_name must include the first_name
            if (!response.candidate_full_name.includes(firstName)) return false;

            return true;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Property: identity fields are absent from ALL candidates in a batch queue
  // -------------------------------------------------------------------------

  /**
   * Property: For a batch of arbitrary unmatched candidates in the hirer review
   * queue, NONE of the serialised entries contain last_name or contact_email.
   *
   * This models the real hirer review queue endpoint which returns multiple
   * candidates at once.
   *
   * **Validates: Requirements 14.4, 17.4**
   */
  it(
    'batch hirer queue response: no candidate entry contains last_name or contact_email (property test)',
    () => {
      fc.assert(
        fc.property(
          fc.array(candidateRecordWithIdentityArb, { minLength: 1, maxLength: 30 }),
          (candidates) => {
            // Simulate the hirer review queue: serialise all candidates
            const queueEntries = candidates.map((candidate) =>
              serializeForHirerQueue(candidate),
            );

            // Assert no entry leaks identity fields
            for (const entry of queueEntries) {
              const entryRecord = entry as unknown as Record<string, unknown>;

              if ('last_name' in entryRecord && entryRecord['last_name'] !== undefined) {
                return false;
              }
              if ('contact_email' in entryRecord && entryRecord['contact_email'] !== undefined) {
                return false;
              }
            }

            return true;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Property: identity fields absent even when candidate has non-empty values
  // -------------------------------------------------------------------------

  /**
   * Property: Even when last_name and contact_email are non-empty strings
   * (not null, not empty), the hirer queue serialiser strips them.
   *
   * This guards against a subtle bug where the serialiser might pass through
   * fields that are truthy but not explicitly excluded.
   *
   * **Validates: Requirements 14.4, 17.4**
   */
  it(
    'hirer queue serialiser strips non-empty last_name and contact_email (property test)',
    () => {
      fc.assert(
        fc.property(
          candidateRecordWithIdentityArb,
          // Ensure last_name and contact_email are non-empty
          fc.string({ minLength: 1, maxLength: 50 }),
          fc.emailAddress(),
          (candidate, nonEmptyLastName, nonEmptyEmail) => {
            const candidateWithNonEmptyIdentity: CandidateRecord = {
              ...candidate,
              last_name: nonEmptyLastName,
              contact_email: nonEmptyEmail,
            };

            const output = serializeForHirerQueue(candidateWithNonEmptyIdentity);
            const outputRecord = output as unknown as Record<string, unknown>;

            // Even with non-empty values, identity fields must be absent
            if ('last_name' in outputRecord && outputRecord['last_name'] !== undefined) {
              return false;
            }
            if ('contact_email' in outputRecord && outputRecord['contact_email'] !== undefined) {
              return false;
            }

            return true;
          },
        ),
        { numRuns: 500 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Explicit example tests
  // -------------------------------------------------------------------------

  it('hirer queue entry for an unmatched candidate does not contain last_name or contact_email', () => {
    const candidate: CandidateRecord = {
      id: '00000000-0000-0000-0000-000000000001',
      role_category: 'Engineering',
      years_experience: '3-5',
      skills: ['TypeScript', 'React', 'Node.js'],
      what_you_want_next: 'New challenge',
      work_preference: 'Remote',
      city: 'London',
      category_fields: { strongest_area: 'backend', primary_language: 'TypeScript' },
      profile_complete: true,
      last_active_at: '2024-01-15T10:00:00.000Z',
      // Identity fields present in the DB row
      last_name: 'Smith',
      contact_email: 'alice.smith@example.com',
    };

    const application: ApplicationRow = {
      id: 'app-001',
      candidate_id: '00000000-0000-0000-0000-000000000001',
      role_id: 'role-001',
      candidate_yes: true,
      hirer_yes: false,
      matched: false,
    };

    const queueEntry = getHirerQueueEntry(candidate, application);

    expect(queueEntry).not.toHaveProperty('last_name');
    expect(queueEntry).not.toHaveProperty('contact_email');
    expect(queueEntry.id).toBe('00000000-0000-0000-0000-000000000001');
    expect(queueEntry.role_category).toBe('Engineering');
  });

  it('hirer-decision response for hirer_no does not contain identity fields', () => {
    const application: ApplicationRow = {
      id: 'app-002',
      candidate_id: 'cand-002',
      role_id: 'role-002',
      candidate_yes: true,
      hirer_yes: false,
      matched: false,
    };

    const identityStore = makeIdentityStore([
      { candidate_id: 'cand-002', last_name: 'Jones', contact_email: 'bob.jones@example.com' },
    ]);

    const response = simulateHirerDecision(
      application,
      'no',
      identityStore,
      'Bob',
      ['Python', 'SQL'],
      72,
      'Clear and concise.',
    );

    expect(response.matched).toBe(false);
    expect(response).not.toHaveProperty('last_name');
    expect(response).not.toHaveProperty('contact_email');
    expect(response).not.toHaveProperty('candidate_full_name');
  });

  it('hirer-decision response for hirer_yes but candidate_no does not contain identity fields', () => {
    const application: ApplicationRow = {
      id: 'app-003',
      candidate_id: 'cand-003',
      role_id: 'role-003',
      candidate_yes: false, // candidate did NOT say yes
      hirer_yes: false,
      matched: false,
    };

    const identityStore = makeIdentityStore([
      { candidate_id: 'cand-003', last_name: 'Williams', contact_email: 'charlie.w@example.com' },
    ]);

    const response = simulateHirerDecision(
      application,
      'yes', // hirer says yes, but no mutual match because candidate_yes = false
      identityStore,
      'Charlie',
      ['Go', 'Docker'],
      88,
      'Technically strong.',
    );

    expect(response.matched).toBe(false);
    expect(response).not.toHaveProperty('last_name');
    expect(response).not.toHaveProperty('contact_email');
    expect(response).not.toHaveProperty('candidate_full_name');
  });

  it('hirer-decision response for mutual match DOES contain contact_email and candidate_full_name', () => {
    const application: ApplicationRow = {
      id: 'app-004',
      candidate_id: 'cand-004',
      role_id: 'role-004',
      candidate_yes: true,
      hirer_yes: false,
      matched: false,
    };

    const identityStore = makeIdentityStore([
      { candidate_id: 'cand-004', last_name: 'Brown', contact_email: 'dana.brown@example.com' },
    ]);

    const response = simulateHirerDecision(
      application,
      'yes', // mutual match: candidate_yes = true AND hirer says yes
      identityStore,
      'Dana',
      ['TypeScript', 'React', 'Node.js'],
      95,
      'Exceptional communicator with strong technical depth.',
    );

    expect(response.matched).toBe(true);
    if (response.matched) {
      expect(response.contact_email).toBe('dana.brown@example.com');
      expect(response.candidate_full_name).toBe('Dana Brown');
    }
  });

  it('hirer queue entry strips identity even when candidate has all fields populated', () => {
    const candidate: CandidateRecord = {
      id: '00000000-0000-0000-0000-000000000005',
      role_category: 'Design',
      years_experience: '6-10',
      skills: ['Figma', 'Sketch'],
      what_you_want_next: 'Remote work',
      work_preference: 'Remote',
      city: 'Berlin',
      category_fields: { design_tools: 'Figma', specialisation: 'UX' },
      profile_complete: true,
      last_active_at: '2024-02-01T09:00:00.000Z',
      last_name: 'Taylor',
      contact_email: 'eve.taylor@example.com',
      // Extra demographic fields that should also be stripped
      photo: 'https://example.com/photo.jpg',
      age: 32,
      gender: 'female',
      nationality: 'German',
      marital_status: 'single',
    };

    const output = serializeForHirerQueue(candidate);

    // Identity fields must be absent
    expect(output).not.toHaveProperty('last_name');
    expect(output).not.toHaveProperty('contact_email');

    // Demographic fields must also be absent (P1 overlap)
    expect(output).not.toHaveProperty('photo');
    expect(output).not.toHaveProperty('age');
    expect(output).not.toHaveProperty('gender');
    expect(output).not.toHaveProperty('nationality');
    expect(output).not.toHaveProperty('marital_status');

    // Allowed fields must be present
    expect(output.id).toBe('00000000-0000-0000-0000-000000000005');
    expect(output.role_category).toBe('Design');
    expect(output.city).toBe('Berlin');
  });

  it('batch of 10 unmatched candidates: none expose last_name or contact_email', () => {
    const candidates: CandidateRecord[] = Array.from({ length: 10 }, (_, i) => ({
      id: `00000000-0000-0000-0000-00000000000${i + 1}`,
      role_category: 'Engineering',
      years_experience: '3-5',
      skills: ['TypeScript', 'React'],
      what_you_want_next: 'New challenge',
      work_preference: 'Remote',
      city: 'London',
      category_fields: {},
      profile_complete: true,
      last_active_at: '2024-01-15T10:00:00.000Z',
      last_name: `LastName${i}`,
      contact_email: `candidate${i}@example.com`,
    }));

    const queueEntries = candidates.map((c) => serializeForHirerQueue(c));

    for (const entry of queueEntries) {
      expect(entry).not.toHaveProperty('last_name');
      expect(entry).not.toHaveProperty('contact_email');
    }
  });

  it('identity reveal is strictly gated: same candidate, unmatched vs matched', () => {
    const candidateId = 'cand-gate-test';
    const roleId = 'role-gate-test';

    const identityStore = makeIdentityStore([
      { candidate_id: candidateId, last_name: 'Roberts', contact_email: 'frank.roberts@example.com' },
    ]);

    const unmatchedApp: ApplicationRow = {
      id: 'app-unmatched',
      candidate_id: candidateId,
      role_id: roleId,
      candidate_yes: true,
      hirer_yes: false,
      matched: false,
    };

    const matchedApp: ApplicationRow = {
      id: 'app-matched',
      candidate_id: candidateId,
      role_id: roleId,
      candidate_yes: true,
      hirer_yes: true,
      matched: true,
    };

    // Before match: no identity
    const noMatchResponse = simulateHirerDecision(
      unmatchedApp,
      'no',
      identityStore,
      'Frank',
      ['Python'],
      80,
      'Good.',
    );
    expect(noMatchResponse.matched).toBe(false);
    expect(noMatchResponse).not.toHaveProperty('contact_email');
    expect(noMatchResponse).not.toHaveProperty('candidate_full_name');

    // After match: identity revealed
    const matchResponse = simulateHirerDecision(
      matchedApp,
      'yes',
      identityStore,
      'Frank',
      ['Python'],
      80,
      'Good.',
    );
    expect(matchResponse.matched).toBe(true);
    if (matchResponse.matched) {
      expect(matchResponse.contact_email).toBe('frank.roberts@example.com');
      expect(matchResponse.candidate_full_name).toContain('Roberts');
    }
  });
});
