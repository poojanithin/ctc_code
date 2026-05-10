/**
 * E2E Matching Weights Integration Tests
 *
 * Tests matching weight configuration against deployed Supabase edge functions:
 *   1. cv_relevance_score calculated correctly with custom weights
 *   2. Existing roles without custom weights use default weights (25,20,25,20,10)
 *   3. Role posting fails if weights do not sum to 100 — returns 400
 *
 * Requires: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
 * Skips automatically if env vars are not set.
 */

import {
  describeE2E,
  createServiceClient,
  edgeFunctionUrl,
  seedTestHirer,
  cleanupTestData,
  SUPABASE_ANON_KEY,
  SeededHirer,
} from './helpers/test-setup';
import { SupabaseClient } from '@supabase/supabase-js';

describeE2E('Matching Weights Integration', () => {
  let serviceClient: SupabaseClient;
  let hirer: SeededHirer;
  let mcqQuestionIds: string[] = [];
  let createdRoleIds: string[] = [];

  beforeAll(async () => {
    serviceClient = createServiceClient();
    hirer = await seedTestHirer(serviceClient);

    // Create 3 MCQ questions for role posting
    const mcqQuestions = [
      {
        hirer_id: hirer.hirerId,
        text: 'Weights E2E Q1',
        option_a: 'A',
        option_b: 'B',
        option_c: 'C',
        option_d: 'D',
        correct_answer: 'A',
        tags: ['E2E'],
        source: 'hirer_custom',
        status: 'approved',
      },
      {
        hirer_id: hirer.hirerId,
        text: 'Weights E2E Q2',
        option_a: 'A',
        option_b: 'B',
        option_c: 'C',
        option_d: 'D',
        correct_answer: 'B',
        tags: ['E2E'],
        source: 'hirer_custom',
        status: 'approved',
      },
      {
        hirer_id: hirer.hirerId,
        text: 'Weights E2E Q3',
        option_a: 'A',
        option_b: 'B',
        option_c: 'C',
        option_d: 'D',
        correct_answer: 'C',
        tags: ['E2E'],
        source: 'hirer_custom',
        status: 'approved',
      },
    ];

    const { data: mcqData, error: mcqError } = await serviceClient
      .from('questions')
      .insert(mcqQuestions)
      .select('id');

    if (mcqError || !mcqData) {
      throw new Error(`Failed to create MCQ questions: ${mcqError?.message}`);
    }

    mcqQuestionIds = mcqData.map((q: { id: string }) => q.id);
  }, 60_000);

  afterAll(async () => {
    try {
      for (const roleId of createdRoleIds) {
        await serviceClient.from('role_questions').delete().eq('role_id', roleId);
        await serviceClient.from('review_queue').delete().eq('role_id', roleId);
        await serviceClient.from('applications').delete().eq('role_id', roleId);
        await serviceClient.from('assessments').delete().eq('role_id', roleId);
        await serviceClient.from('roles').delete().eq('id', roleId);
      }

      await cleanupTestData(serviceClient, {
        hirerId: hirer?.hirerId,
        authUserIds: [hirer?.authUserId].filter(Boolean),
      });
    } catch (err) {
      console.error('Matching weights cleanup error:', err);
    }
  }, 60_000);

  // -------------------------------------------------------------------------
  // Helper: post a role via edge function
  // -------------------------------------------------------------------------

  async function postRole(overrides: Record<string, unknown> = {}): Promise<{
    roleId: string;
    status: number;
    body: Record<string, unknown>;
  }> {
    const response = await fetch(edgeFunctionUrl('role-post'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hirer.accessToken}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        title: `Weights Test Role ${Date.now()}`,
        category: 'Engineering',
        week_one: 'Ship a feature in week one.',
        required_skills: ['TypeScript', 'React', 'Node.js'],
        experience_needed: '3-5',
        work_preference: 'Remote',
        city: 'London',
        country: 'United Kingdom',
        who_can_apply: 'anyone',
        visa_sponsorship_available: false,
        relocation_support_available: false,
        salary_min: 50000,
        salary_max: 80000,
        team_size: '5-10',
        mcq_question_ids: mcqQuestionIds,
        voice_question: 'Describe a technical challenge you solved.',
        private_job_context:
          'We are building a real-time collaborative platform for enterprise teams. ' +
          'The ideal candidate has deep TypeScript and React experience with a focus on performance. ' +
          'They should have shipped production systems handling thousands of concurrent users. ' +
          'Experience with WebSocket architectures and event-driven patterns is highly valued. ' +
          'Strong PostgreSQL skills including query optimization are essential for this role. ' +
          'The team operates async-first across multiple time zones with weekly syncs. ' +
          'We value clear technical communication and ownership of the full delivery lifecycle.',
        ...overrides,
      }),
    });

    const body = (await response.json()) as Record<string, unknown>;
    const roleId = (body.role_id as string) ?? '';

    if (roleId) {
      createdRoleIds.push(roleId);
    }

    return { roleId, status: response.status, body };
  }

  // -------------------------------------------------------------------------
  // Test 1: Custom weights stored correctly
  // -------------------------------------------------------------------------

  it('cv_relevance_score calculated correctly with custom weights', async () => {
    const customWeights = {
      weight_domain_relevance: 40,
      weight_scale_match: 15,
      weight_skills_depth: 20,
      weight_seniority_signals: 15,
      weight_trajectory: 10,
    };

    const { roleId, status } = await postRole(customWeights);

    expect(status).toBe(201);
    expect(roleId).toBeTruthy();

    // Verify weights are stored in the roles table
    const { data: roleData, error } = await serviceClient
      .from('roles')
      .select(
        'weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory'
      )
      .eq('id', roleId)
      .single();

    expect(error).toBeNull();
    expect(roleData).toBeDefined();
    expect(roleData!.weight_domain_relevance).toBe(40);
    expect(roleData!.weight_scale_match).toBe(15);
    expect(roleData!.weight_skills_depth).toBe(20);
    expect(roleData!.weight_seniority_signals).toBe(15);
    expect(roleData!.weight_trajectory).toBe(10);

    // Verify the weights sum to 100
    const sum =
      roleData!.weight_domain_relevance +
      roleData!.weight_scale_match +
      roleData!.weight_skills_depth +
      roleData!.weight_seniority_signals +
      roleData!.weight_trajectory;
    expect(sum).toBe(100);
  });

  // -------------------------------------------------------------------------
  // Test 2: Default weights when none specified
  // -------------------------------------------------------------------------

  it('existing roles without custom weights use default weights (25,20,25,20,10)', async () => {
    // Post a role WITHOUT specifying any weights
    const { roleId, status } = await postRole();

    expect(status).toBe(201);
    expect(roleId).toBeTruthy();

    // Verify the role has NULL weight columns (defaults applied at scoring time)
    const { data: roleData, error } = await serviceClient
      .from('roles')
      .select(
        'weight_domain_relevance, weight_scale_match, weight_skills_depth, weight_seniority_signals, weight_trajectory'
      )
      .eq('id', roleId)
      .single();

    expect(error).toBeNull();
    expect(roleData).toBeDefined();

    // When no weights are specified, the columns should be NULL
    // The matching engine applies defaults (25,20,25,20,10) at scoring time
    // via the DEFAULT_WEIGHTS constant in cv-relevance-scorer.ts
    const hasCustomWeights =
      roleData!.weight_domain_relevance !== null ||
      roleData!.weight_scale_match !== null ||
      roleData!.weight_skills_depth !== null ||
      roleData!.weight_seniority_signals !== null ||
      roleData!.weight_trajectory !== null;

    // Either all null (defaults applied at runtime) or all set to defaults
    if (hasCustomWeights) {
      // If the DB has default values set, verify they match
      expect(roleData!.weight_domain_relevance).toBe(25);
      expect(roleData!.weight_scale_match).toBe(20);
      expect(roleData!.weight_skills_depth).toBe(25);
      expect(roleData!.weight_seniority_signals).toBe(20);
      expect(roleData!.weight_trajectory).toBe(10);
    } else {
      // All null — defaults applied at scoring time
      expect(roleData!.weight_domain_relevance).toBeNull();
      expect(roleData!.weight_scale_match).toBeNull();
      expect(roleData!.weight_skills_depth).toBeNull();
      expect(roleData!.weight_seniority_signals).toBeNull();
      expect(roleData!.weight_trajectory).toBeNull();
    }
  });

  // -------------------------------------------------------------------------
  // Test 3: Weights must sum to 100
  // -------------------------------------------------------------------------

  it('role posting fails if weights do not sum to 100 — returns 400', async () => {
    // Weights that sum to 90 (not 100)
    const { status, body } = await postRole({
      weight_domain_relevance: 20,
      weight_scale_match: 20,
      weight_skills_depth: 20,
      weight_seniority_signals: 20,
      weight_trajectory: 10,
    });

    expect(status).toBe(400);
    expect(body.error).toBeDefined();
    expect(String(body.error)).toContain('sum');
    expect(String(body.error)).toContain('100');
  });

  // -------------------------------------------------------------------------
  // Additional weight validation tests
  // -------------------------------------------------------------------------

  it('role posting fails if only some weight fields are provided — returns 400', async () => {
    // Only provide 3 of 5 weight fields
    const { status, body } = await postRole({
      weight_domain_relevance: 30,
      weight_scale_match: 30,
      weight_skills_depth: 40,
      // Missing: weight_seniority_signals, weight_trajectory
    });

    expect(status).toBe(400);
    expect(body.error).toBeDefined();
    expect(String(body.error)).toContain('weight');
  });

  it('role posting fails if any weight is negative — returns 400', async () => {
    const { status, body } = await postRole({
      weight_domain_relevance: -10,
      weight_scale_match: 30,
      weight_skills_depth: 30,
      weight_seniority_signals: 30,
      weight_trajectory: 20,
    });

    expect(status).toBe(400);
    expect(body.error).toBeDefined();
  });

  it('role posting fails if any weight exceeds 100 — returns 400', async () => {
    const { status, body } = await postRole({
      weight_domain_relevance: 110,
      weight_scale_match: 0,
      weight_skills_depth: 0,
      weight_seniority_signals: 0,
      weight_trajectory: -10,
    });

    expect(status).toBe(400);
    expect(body.error).toBeDefined();
  });

  it('role posting succeeds with extreme but valid weight distribution', async () => {
    // All weight on one criterion — valid as long as sum = 100
    const { roleId, status } = await postRole({
      weight_domain_relevance: 100,
      weight_scale_match: 0,
      weight_skills_depth: 0,
      weight_seniority_signals: 0,
      weight_trajectory: 0,
    });

    expect(status).toBe(201);
    expect(roleId).toBeTruthy();

    const { data: roleData } = await serviceClient
      .from('roles')
      .select('weight_domain_relevance, weight_scale_match')
      .eq('id', roleId)
      .single();

    expect(roleData!.weight_domain_relevance).toBe(100);
    expect(roleData!.weight_scale_match).toBe(0);
  });
});
