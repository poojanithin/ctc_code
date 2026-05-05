/**
 * E2E Test Setup — shared helpers for API integration tests.
 *
 * Provides:
 *   - Environment variable loading (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY)
 *   - Service role client factory (for seeding and cleanup)
 *   - Anon client factory (for RLS-scoped API calls)
 *   - Edge function URL builder
 *   - Test data seeder functions (hirer, candidate, role)
 *   - Cleanup function that deletes all seeded data in correct FK order
 *
 * Environment variables must be set before running e2e tests.
 * Tests skip automatically if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY are missing.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

export const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';

/** True when required env vars are missing — tests should skip. */
export const SKIP_E2E =
  !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Use this instead of `describe` to auto-skip when env vars are missing. */
export const describeE2E = SKIP_E2E ? describe.skip : describe;

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/** Service role client — bypasses RLS. Used for seeding and cleanup. */
export function createServiceClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set for e2e tests.'
    );
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** Anon client with a user JWT — respects RLS policies. */
export function createAnonClient(accessToken: string): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_ANON_KEY must be set for e2e tests.'
    );
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// ---------------------------------------------------------------------------
// Edge function URL builder
// ---------------------------------------------------------------------------

/** Build the full URL for a deployed Supabase edge function. */
export function edgeFunctionUrl(functionName: string): string {
  return `${SUPABASE_URL}/functions/v1/${functionName}`;
}

// ---------------------------------------------------------------------------
// Unique test identifiers
// ---------------------------------------------------------------------------

/** Generate a unique email for test users to avoid collisions. */
function testEmail(prefix: string): string {
  const id = Math.random().toString(36).substring(2, 10);
  return `e2e-${prefix}-${id}@test.cutthecrap.io`;
}

// ---------------------------------------------------------------------------
// Seeder: test hirer
// ---------------------------------------------------------------------------

export interface SeededHirer {
  hirerId: string;
  authUserId: string;
  accessToken: string;
  email: string;
}

/**
 * Create an auth user + hirers row for testing.
 * Returns the hirer ID, auth user ID, and a valid access token.
 */
export async function seedTestHirer(
  serviceClient: SupabaseClient
): Promise<SeededHirer> {
  const email = testEmail('hirer');
  const password = 'TestPassword123!';

  // Create auth user via admin API
  const { data: authData, error: authError } =
    await serviceClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

  if (authError || !authData.user) {
    throw new Error(`Failed to create hirer auth user: ${authError?.message}`);
  }

  const authUserId = authData.user.id;

  // Insert hirers row
  const { data: hirerData, error: hirerError } = await serviceClient
    .from('hirers')
    .insert({
      auth_user_id: authUserId,
      company_name: `E2E Test Company ${authUserId.substring(0, 8)}`,
      company_size: '11-50',
      industry: 'Technology',
      contact_email: email,
    })
    .select('id')
    .single();

  if (hirerError || !hirerData) {
    throw new Error(`Failed to create hirer row: ${hirerError?.message}`);
  }

  // Sign in to get access token
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: signInData, error: signInError } =
    await anonClient.auth.signInWithPassword({ email, password });

  if (signInError || !signInData.session) {
    throw new Error(`Failed to sign in hirer: ${signInError?.message}`);
  }

  return {
    hirerId: hirerData.id,
    authUserId,
    accessToken: signInData.session.access_token,
    email,
  };
}

// ---------------------------------------------------------------------------
// Seeder: test candidate
// ---------------------------------------------------------------------------

export interface SeededCandidate {
  candidateId: string;
  authUserId: string;
  accessToken: string;
  email: string;
}

/**
 * Create an auth user + candidates row with skills for testing.
 * Returns the candidate ID, auth user ID, and a valid access token.
 */
export async function seedTestCandidate(
  serviceClient: SupabaseClient
): Promise<SeededCandidate> {
  const email = testEmail('candidate');
  const password = 'TestPassword123!';

  // Create auth user via admin API
  const { data: authData, error: authError } =
    await serviceClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

  if (authError || !authData.user) {
    throw new Error(
      `Failed to create candidate auth user: ${authError?.message}`
    );
  }

  const authUserId = authData.user.id;

  // Insert candidates row with realistic data
  const { data: candidateData, error: candidateError } = await serviceClient
    .from('candidates')
    .insert({
      auth_user_id: authUserId,
      first_name: 'E2E',
      role_category: 'Engineering',
      skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
      work_preference: 'Remote',
      city: 'London',
      country: 'United Kingdom',
      region: 'Europe',
      years_experience: '3-5',
      what_you_want_next: 'A challenging role at a product company building at scale.',
      profile_complete: true,
      is_active: true,
      last_active_at: new Date().toISOString(),
      location_flexibility: 'anywhere',
      requires_visa_sponsorship: false,
    })
    .select('id')
    .single();

  if (candidateError || !candidateData) {
    throw new Error(
      `Failed to create candidate row: ${candidateError?.message}`
    );
  }

  // Insert candidate_identity row
  await serviceClient.from('candidate_identity').insert({
    candidate_id: candidateData.id,
    last_name: 'TestCandidate',
    contact_email: email,
  });

  // Sign in to get access token
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: signInData, error: signInError } =
    await anonClient.auth.signInWithPassword({ email, password });

  if (signInError || !signInData.session) {
    throw new Error(`Failed to sign in candidate: ${signInError?.message}`);
  }

  return {
    candidateId: candidateData.id,
    authUserId,
    accessToken: signInData.session.access_token,
    email,
  };
}

// ---------------------------------------------------------------------------
// Seeder: test role (via edge function)
// ---------------------------------------------------------------------------

export interface SeededRole {
  roleId: string;
  expiresAt: string;
}

/**
 * Post a role via the role-post edge function.
 * Creates 3 MCQ questions in question_bank first, then posts the role
 * with those questions, a voice question, private_job_context, and
 * matching weights.
 */
export async function seedTestRole(
  serviceClient: SupabaseClient,
  hirerId: string,
  accessToken: string
): Promise<SeededRole> {
  // Create 3 MCQ questions in question_bank owned by this hirer
  const mcqQuestions = [
    {
      hirer_id: hirerId,
      question_text: 'E2E Q1: What is TypeScript?',
      option_a: 'A language',
      option_b: 'A framework',
      option_c: 'A database',
      option_d: 'A protocol',
      correct_answer: 'A',
      tag: 'TypeScript',
    },
    {
      hirer_id: hirerId,
      question_text: 'E2E Q2: What is React?',
      option_a: 'A database',
      option_b: 'A UI library',
      option_c: 'An OS',
      option_d: 'A language',
      correct_answer: 'B',
      tag: 'React',
    },
    {
      hirer_id: hirerId,
      question_text: 'E2E Q3: What is Node.js?',
      option_a: 'A browser',
      option_b: 'A CSS framework',
      option_c: 'A runtime',
      option_d: 'A compiler',
      correct_answer: 'C',
      tag: 'Node.js',
    },
  ];

  const { data: mcqData, error: mcqError } = await serviceClient
    .from('question_bank')
    .insert(mcqQuestions)
    .select('id');

  if (mcqError || !mcqData || mcqData.length < 3) {
    throw new Error(`Failed to create MCQ questions: ${mcqError?.message}`);
  }

  const mcqQuestionIds = mcqData.map((q: { id: string }) => q.id);

  // Create a voice question owned by this hirer
  const { data: voiceData, error: voiceError } = await serviceClient
    .from('voice_questions')
    .insert({
      hirer_id: hirerId,
      question_text: 'E2E: Tell us about a challenging project.',
      tag: 'Problem Solving',
    })
    .select('id')
    .single();

  if (voiceError || !voiceData) {
    throw new Error(`Failed to create voice question: ${voiceError?.message}`);
  }

  // Post the role via edge function
  const response = await fetch(edgeFunctionUrl('role-post'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({
      title: `E2E Test Role ${Date.now()}`,
      category: 'Engineering',
      week_one: 'Ship a feature end-to-end in the first week.',
      required_skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
      nice_to_have_skills: ['GraphQL'],
      experience_needed: '3-5',
      work_preference: 'Remote',
      city: 'London',
      country: 'United Kingdom',
      who_can_apply: 'anyone',
      visa_sponsorship_available: false,
      relocation_support_available: false,
      salary_min: 60000,
      salary_max: 90000,
      team_size: '5-10',
      mcq_question_ids: mcqQuestionIds,
      voice_question_id: voiceData.id,
      private_job_context:
        'We need a senior full-stack engineer who has experience building real-time collaborative features at scale. ' +
        'The ideal candidate has shipped production TypeScript services handling 10k+ concurrent users. ' +
        'Experience with WebSocket-based architectures and event-driven systems is critical. ' +
        'They should be comfortable owning the full lifecycle from design through deployment and monitoring. ' +
        'Strong PostgreSQL skills including query optimization and schema design are essential. ' +
        'The team values clear communication and async-first collaboration across time zones. ' +
        'Prior startup experience is a plus but not required.',
      weight_domain_relevance: 30,
      weight_scale_match: 20,
      weight_skills_depth: 25,
      weight_seniority_signals: 15,
      weight_trajectory: 10,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `role-post edge function failed (${response.status}): ${body}`
    );
  }

  const result = (await response.json()) as {
    role_id: string;
    expires_at: string;
  };

  return {
    roleId: result.role_id,
    expiresAt: result.expires_at,
  };
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

export interface CleanupParams {
  hirerId?: string;
  candidateId?: string;
  roleId?: string;
  authUserIds?: string[];
}

/**
 * Delete all seeded test data in correct FK order.
 * Wrapped in try/catch so cleanup failures don't mask test failures.
 */
export async function cleanupTestData(
  serviceClient: SupabaseClient,
  params: CleanupParams
): Promise<void> {
  const { hirerId, candidateId, roleId, authUserIds } = params;

  try {
    // Delete in reverse FK dependency order

    // 1. match_relays (depends on matches)
    if (roleId) {
      await serviceClient.from('match_relays').delete().eq('candidate_id', candidateId ?? '');
    }
    if (hirerId) {
      await serviceClient.from('match_relays').delete().eq('hirer_id', hirerId);
    }

    // 2. matches (depends on applications, roles)
    if (roleId) {
      await serviceClient.from('matches').delete().eq('role_id', roleId);
    }

    // 3. review_queue (depends on roles, candidates)
    if (roleId) {
      await serviceClient.from('review_queue').delete().eq('role_id', roleId);
    }
    if (candidateId) {
      await serviceClient.from('review_queue').delete().eq('candidate_id', candidateId);
    }

    // 4. applications (depends on roles, candidates)
    if (roleId) {
      await serviceClient.from('applications').delete().eq('role_id', roleId);
    }
    if (candidateId) {
      await serviceClient.from('applications').delete().eq('candidate_id', candidateId);
    }

    // 5. assessments (depends on roles, candidates)
    if (roleId) {
      await serviceClient.from('assessments').delete().eq('role_id', roleId);
    }
    if (candidateId) {
      await serviceClient.from('assessments').delete().eq('candidate_id', candidateId);
    }

    // 6. role_voice_questions (depends on roles)
    if (roleId) {
      await serviceClient.from('role_voice_questions').delete().eq('role_id', roleId);
    }

    // 7. role_questions (depends on roles)
    if (roleId) {
      await serviceClient.from('role_questions').delete().eq('role_id', roleId);
    }

    // 8. voice_questions (depends on hirers)
    if (hirerId) {
      await serviceClient.from('voice_questions').delete().eq('hirer_id', hirerId);
    }

    // 9. question_bank (depends on hirers)
    if (hirerId) {
      await serviceClient.from('question_bank').delete().eq('hirer_id', hirerId);
    }

    // 10. roles (depends on hirers)
    if (roleId) {
      await serviceClient.from('roles').delete().eq('id', roleId);
    }
    if (hirerId) {
      await serviceClient.from('roles').delete().eq('hirer_id', hirerId);
    }

    // 11. candidate_identity (depends on candidates)
    if (candidateId) {
      await serviceClient
        .from('candidate_identity')
        .delete()
        .eq('candidate_id', candidateId);
    }

    // 12. candidates
    if (candidateId) {
      await serviceClient.from('candidates').delete().eq('id', candidateId);
    }

    // 13. hirers
    if (hirerId) {
      await serviceClient.from('hirers').delete().eq('id', hirerId);
    }

    // 14. audit_logs (clean up any logs created by test actors)
    if (hirerId) {
      await serviceClient.from('audit_logs').delete().eq('actor_id', hirerId);
    }
    if (candidateId) {
      await serviceClient.from('audit_logs').delete().eq('actor_id', candidateId);
    }

    // 15. auth users (last — everything else references them)
    if (authUserIds) {
      for (const userId of authUserIds) {
        await serviceClient.auth.admin.deleteUser(userId);
      }
    }
  } catch (err) {
    console.error(
      'E2E cleanup error (non-fatal):',
      err instanceof Error ? err.message : String(err)
    );
  }
}
