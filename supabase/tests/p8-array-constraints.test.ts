/**
 * P8 — Role array constraints are database-enforced
 *
 * Validates: Requirements 2.1 (candidates.skills max 5),
 *            10.1 (roles.required_skills max 8, nice_to_have_skills max 4)
 *
 * Uses Jest + Supabase service-role client (bypasses RLS) to test raw DB
 * CHECK constraints. Uses fast-check for property generation.
 */

import * as fc from 'fast-check';
import { createTestClient } from './helpers/test-client';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Generate an array of `n` distinct skill strings. */
function makeSkills(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `skill-${i + 1}`);
}

/** Detect a PostgreSQL check constraint violation in a Supabase error. */
function isCheckConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as Record<string, unknown>;
  // Supabase wraps PG errors; code 23514 = check_violation
  const code = (e['code'] as string | undefined) ?? '';
  const message = (e['message'] as string | undefined) ?? '';
  return code === '23514' || /check constraint/i.test(message) || /violates check/i.test(message);
}

// ---------------------------------------------------------------------------
// Shared state for cleanup
// ---------------------------------------------------------------------------

const supabase = createTestClient();

// Track inserted row IDs so afterEach can clean them up
const insertedCandidateIds: string[] = [];
const insertedHirerIds: string[] = [];
const insertedRoleIds: string[] = [];

// ---------------------------------------------------------------------------
// Seed helpers — create the minimum required parent rows
// ---------------------------------------------------------------------------

/** Insert a minimal auth.users row via the admin API and return its id. */
async function createAuthUser(): Promise<string> {
  const email = `test-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password: 'Test1234!',
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`Failed to create auth user: ${JSON.stringify(error)}`);
  }
  return data.user.id;
}

/** Insert a minimal hirer row and return its id. */
async function createHirer(): Promise<string> {
  const authUserId = await createAuthUser();
  const { data, error } = await supabase
    .from('hirers')
    .insert({
      auth_user_id: authUserId,
      company_name: `Test Co ${Date.now()}`,
      company_size: '1-10',
      industry: 'Tech',
      contact_email: `hirer-${Date.now()}@example.com`,
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error(`Failed to create hirer: ${JSON.stringify(error)}`);
  }
  insertedHirerIds.push(data.id);
  return data.id;
}

/** Insert a minimal candidate row with the given skills array and return its id (or throw). */
async function insertCandidate(skills: string[]): Promise<{ id: string | null; error: unknown }> {
  const authUserId = await createAuthUser();
  const { data, error } = await supabase
    .from('candidates')
    .insert({
      auth_user_id: authUserId,
      first_name: 'Test',
      role_category: 'Engineering',
      years_experience: '0-2',
      skills,
      what_you_want_next: 'growth',
      work_preference: 'Remote',
      city: 'London',
      category_fields: {},
    })
    .select('id')
    .single();

  if (data?.id) insertedCandidateIds.push(data.id);
  return { id: data?.id ?? null, error };
}

/** Insert a minimal role row with the given required_skills and nice_to_have_skills. */
async function insertRole(
  hirerId: string,
  requiredSkills: string[],
  niceToHaveSkills: string[] | null,
): Promise<{ id: string | null; error: unknown }> {
  const { data, error } = await supabase
    .from('roles')
    .insert({
      hirer_id: hirerId,
      title: 'Test Role',
      category: 'Engineering',
      week_one: 'Ship something.',
      required_skills: requiredSkills,
      nice_to_have_skills: niceToHaveSkills,
      experience_needed: '0-2',
      work_preference: 'Remote',
      city: 'London',
      salary_min: 50000,
      salary_max: 80000,
      team_size: '1-5',
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select('id')
    .single();

  if (data?.id) insertedRoleIds.push(data.id);
  return { id: data?.id ?? null, error };
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

afterEach(async () => {
  // Delete in FK-safe order: roles → hirers → candidates
  if (insertedRoleIds.length > 0) {
    await supabase.from('roles').delete().in('id', [...insertedRoleIds]);
    insertedRoleIds.length = 0;
  }
  if (insertedHirerIds.length > 0) {
    // Deleting a hirer cascades to roles, but we already deleted them above
    await supabase.from('hirers').delete().in('id', [...insertedHirerIds]);
    insertedHirerIds.length = 0;
  }
  if (insertedCandidateIds.length > 0) {
    await supabase.from('candidates').delete().in('id', [...insertedCandidateIds]);
    insertedCandidateIds.length = 0;
  }
});

// ---------------------------------------------------------------------------
// P8 — candidates.skills CHECK (array_length(skills, 1) BETWEEN 1 AND 5)
// ---------------------------------------------------------------------------

describe('P8 — candidates.skills array constraint (max 5)', () => {
  /**
   * Property: for any array with length > 5, INSERT into candidates must
   * throw a PostgreSQL check constraint error.
   *
   * Validates: Requirement 2.1
   */
  it('rejects skills arrays longer than 5 (property test)', async () => {
    await fc.assert(
      fc.asyncProperty(
        // Generate lengths 6–50
        fc.integer({ min: 6, max: 50 }),
        async (length) => {
          const skills = makeSkills(length);
          const { error } = await insertCandidate(skills);
          expect(error).not.toBeNull();
          expect(isCheckConstraintError(error)).toBe(true);
        },
      ),
      { numRuns: 10 },
    );
  });

  it('rejects skills array of length 6', async () => {
    const { error } = await insertCandidate(makeSkills(6));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects skills array of length 7', async () => {
    const { error } = await insertCandidate(makeSkills(7));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects skills array of length 10', async () => {
    const { error } = await insertCandidate(makeSkills(10));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects skills array of length 50', async () => {
    const { error } = await insertCandidate(makeSkills(50));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('accepts skills array of length 1', async () => {
    const { error } = await insertCandidate(makeSkills(1));
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts skills array of length 3', async () => {
    const { error } = await insertCandidate(makeSkills(3));
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts skills array of length 5', async () => {
    const { error } = await insertCandidate(makeSkills(5));
    expect(isCheckConstraintError(error)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P8 — roles.required_skills CHECK (array_length(required_skills, 1) BETWEEN 1 AND 8)
// ---------------------------------------------------------------------------

describe('P8 — roles.required_skills array constraint (max 8)', () => {
  let hirerId: string;

  beforeAll(async () => {
    hirerId = await createHirer();
  });

  /**
   * Property: for any array with length > 8, INSERT into roles must
   * throw a PostgreSQL check constraint error.
   *
   * Validates: Requirement 10.1
   */
  it('rejects required_skills arrays longer than 8 (property test)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 9, max: 50 }),
        async (length) => {
          const { error } = await insertRole(hirerId, makeSkills(length), null);
          expect(error).not.toBeNull();
          expect(isCheckConstraintError(error)).toBe(true);
        },
      ),
      { numRuns: 10 },
    );
  });

  it('rejects required_skills array of length 9', async () => {
    const { error } = await insertRole(hirerId, makeSkills(9), null);
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects required_skills array of length 10', async () => {
    const { error } = await insertRole(hirerId, makeSkills(10), null);
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects required_skills array of length 20', async () => {
    const { error } = await insertRole(hirerId, makeSkills(20), null);
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('accepts required_skills array of length 1', async () => {
    const { error } = await insertRole(hirerId, makeSkills(1), null);
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts required_skills array of length 5', async () => {
    const { error } = await insertRole(hirerId, makeSkills(5), null);
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts required_skills array of length 8', async () => {
    const { error } = await insertRole(hirerId, makeSkills(8), null);
    expect(isCheckConstraintError(error)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P8 — roles.nice_to_have_skills CHECK (array_length(nice_to_have_skills, 1) <= 4)
// ---------------------------------------------------------------------------

describe('P8 — roles.nice_to_have_skills array constraint (max 4)', () => {
  let hirerId: string;

  beforeAll(async () => {
    hirerId = await createHirer();
  });

  /**
   * Property: for any array with length > 4, INSERT into roles must
   * throw a PostgreSQL check constraint error.
   *
   * Validates: Requirement 10.1
   */
  it('rejects nice_to_have_skills arrays longer than 4 (property test)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 5, max: 50 }),
        async (length) => {
          const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(length));
          expect(error).not.toBeNull();
          expect(isCheckConstraintError(error)).toBe(true);
        },
      ),
      { numRuns: 10 },
    );
  });

  it('rejects nice_to_have_skills array of length 5', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(5));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects nice_to_have_skills array of length 6', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(6));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('rejects nice_to_have_skills array of length 10', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(10));
    expect(error).not.toBeNull();
    expect(isCheckConstraintError(error)).toBe(true);
  });

  it('accepts nice_to_have_skills array of length 1', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(1));
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts nice_to_have_skills array of length 2', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(2));
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts nice_to_have_skills array of length 4', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), makeSkills(4));
    expect(isCheckConstraintError(error)).toBe(false);
  });

  it('accepts nice_to_have_skills as NULL', async () => {
    const { error } = await insertRole(hirerId, makeSkills(3), null);
    expect(isCheckConstraintError(error)).toBe(false);
  });
});
