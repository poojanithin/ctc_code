/**
 * mcq-assessment Edge Function
 *
 * Handles two operations for MCQ assessments:
 *
 *   GET  /mcq-assessment?role_id=<uuid>  — serve MCQ questions for a role
 *   POST /mcq-assessment                 — submit MCQ answers
 *
 * GET flow:
 *   1. Authenticate candidate (JWT)
 *   2. Check for existing completed, valid assessment → 409 if found
 *   3. Check for invalidated assessment (mcq_invalidated=true) → allow retake
 *   4. Create/reuse a candidate-specific attempt and serve 9 frozen questions
 *   5. Return questions WITHOUT correct_answer field
 *   6. Return { assessment_id, questions, question_count }
 *
 * POST flow:
 *   1. Authenticate candidate (JWT)
 *   2. Verify assessment_id belongs to this candidate and is not already completed
 *   3. Enforce 1 attempt per candidate per role
 *   4. Calculate score: (correct answers / total questions) * 100
 *   5. Store mcq_score, mcq_answers (jsonb), mcq_completed_at
 *   6. Set speed_flagged = true if completion_time_seconds < 180 (Requirement 18.5)
 *   7. Set is_complete = true if voice assessment is also done; otherwise store MCQ results only
 *   8. Return 200 { score_recorded: true, message: "Assessment submitted." }
 *
 * All DB operations use the service role client (bypasses RLS) because
 * assessment rows are created/updated by the system, not directly by the
 * candidate via RLS.
 *
 * Requirements: 3.1, 3.7, 3.8, 18.1
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Number of platform MCQ questions served per candidate attempt. */
const MAX_QUESTIONS = 9;

/**
 * Minimum completion time in seconds below which the assessment is flagged
 * for review. 9 questions × 90 seconds each = 810 seconds max; 20% of that
 * is 162 seconds. Requirement 18.5
 */
const SPEED_FLAG_THRESHOLD_SECONDS = 162;
const ANSWER_LETTERS = ["A", "B", "C", "D"] as const;

type AnswerLetter = typeof ANSWER_LETTERS[number];

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Candidate-scoped client — uses the anon key + the caller's JWT.
 * Used only for auth.getUser() to verify the JWT.
 */
function getCandidateClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used for all DB reads/writes on assessments and attempt/question tables.
 * Assessment rows are system-managed; candidates cannot mutate them directly.
 */
function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", ...securityHeaders() },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Authentication helper — verifies JWT and resolves candidate_id
// ---------------------------------------------------------------------------

async function authenticateCandidate(
  authHeader: string | null
): Promise<{ candidateId: string } | Response> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  // Resolve candidates.id from auth_user_id
  const serviceClient = getServiceClient();
  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (candidateError || !candidateData) {
    return jsonResponse({ error: "Forbidden. Only candidates can access assessments." }, 403);
  }

  return { candidateId: candidateData.id as string };
}

type ServiceClient = ReturnType<typeof getServiceClient>;

interface RoleForAssessment {
  id: string;
  title: string | null;
  category: string | null;
  required_skills: string[] | null;
  nice_to_have_skills: string[] | null;
  pending_required_skills?: string[] | null;
  pending_nice_to_have_skills?: string[] | null;
  experience_needed: string | null;
  week_one?: string | null;
  private_job_context?: string | null;
}

interface CandidateQuestionRow {
  id: string;
  text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: string;
  source_pack_id: string | null;
  difficulty: string | null;
  question_order: number | null;
  transition_text: string | null;
  explanation: string | null;
  scoring_dimensions: string[] | null;
  risk_areas: string[] | null;
  weight: number | null;
  usage_total_shown?: number;
  assessment_scenario_id: string | null;
  assessment_scenarios?: {
    title: string | null;
    context: string | null;
    scenario_order: number | null;
  } | null;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function assessmentLevel(experienceNeeded: string | null): string {
  if (experienceNeeded === "0-2") return "intern";
  if (experienceNeeded === "3-5") return "mid";
  return "senior";
}

async function resolveRoleFamily(
  serviceClient: ServiceClient,
  role: RoleForAssessment
): Promise<{ roleFamilyId: string | null; blueprintId: string | null; level: string; reasoning: Record<string, unknown> }> {
  const level = assessmentLevel(role.experience_needed);
  const { data: families } = await serviceClient
    .from("role_families")
    .select("id,name,aliases");

  if (!families || families.length === 0) {
    return { roleFamilyId: null, blueprintId: null, level, reasoning: { reason: "no_role_families_configured" } };
  }

  const roleText = [
    role.title,
    role.category,
    role.week_one,
    role.private_job_context,
    ...(role.required_skills ?? []),
    ...(role.nice_to_have_skills ?? []),
    ...(role.pending_required_skills ?? []),
    ...(role.pending_nice_to_have_skills ?? []),
  ].filter(Boolean).join(" ").toLowerCase();

  let best = { id: null as string | null, name: null as string | null, score: -1, signals: [] as string[] };

  for (const family of families as Array<{ id: string; name: string; aliases: string[] | null }>) {
    const names = [family.name, ...(family.aliases ?? [])].filter(Boolean);
    let score = 0;
    const signals: string[] = [];
    for (const name of names) {
      const needle = normalizeText(name);
      if (needle && roleText.includes(needle)) {
        score += 5;
        signals.push(`alias:${name}`);
      }
    }

    const { data: familySkills } = await serviceClient
      .from("role_family_skills")
      .select("skills!inner(name),weight")
      .eq("role_family_id", family.id);

    for (const row of (familySkills ?? []) as Array<{ skills: { name: string }; weight: number | null }>) {
      const skillName = normalizeText(row.skills.name);
      if (skillName && roleText.includes(skillName)) {
        score += Number(row.weight ?? 1);
        signals.push(`skill:${row.skills.name}`);
      }
    }

    if (score > best.score) {
      best = { id: family.id, name: family.name, score, signals };
    }
  }

  if (!best.id || best.score <= 0) {
    return { roleFamilyId: null, blueprintId: null, level, reasoning: { reason: "no_family_match", level } };
  }

  const { data: blueprint } = await serviceClient
    .from("assessment_blueprints")
    .select("id")
    .eq("role_family_id", best.id)
    .eq("level", level)
    .eq("status", "active")
    .maybeSingle();

  return {
    roleFamilyId: best.id,
    blueprintId: blueprint?.id ?? null,
    level,
    reasoning: {
      role_family: best.name,
      score: best.score,
      signals: best.signals,
      level,
    },
  };
}

async function getUsedQuestionIds(serviceClient: ServiceClient, candidateId: string): Promise<Set<string>> {
  const { data: attempts } = await serviceClient
    .from("candidate_assessment_attempts")
    .select("id")
    .eq("candidate_id", candidateId);

  const attemptIds = (attempts ?? []).map((row: { id: string }) => row.id);
  if (attemptIds.length === 0) return new Set();

  const { data: attemptQuestions } = await serviceClient
    .from("attempt_questions")
    .select("question_id")
    .in("attempt_id", attemptIds);

  return new Set((attemptQuestions ?? []).map((row: { question_id: string }) => row.question_id));
}

function selectScenarioAwareQuestions(
  rows: CandidateQuestionRow[],
  usedQuestionIds: Set<string>
): { selected: CandidateQuestionRow[]; reasoning: Record<string, unknown> } {
  const unused = rows.filter((row) => !usedQuestionIds.has(row.id));
  const pool = unused.length >= MAX_QUESTIONS ? unused : rows;
  const groups = new Map<string, CandidateQuestionRow[]>();

  for (const row of pool) {
    const key = row.assessment_scenario_id ?? `question:${row.id}`;
    const current = groups.get(key) ?? [];
    current.push(row);
    groups.set(key, current);
  }

  const scenarioGroups = Array.from(groups.entries()).map(([key, questions]) => ({
    key,
    questions: questions.sort((a, b) => Number(a.question_order ?? 0) - Number(b.question_order ?? 0)),
    scenarioOrder: Number(questions[0]?.assessment_scenarios?.scenario_order ?? 999),
    usagePenalty: questions.filter((q) => usedQuestionIds.has(q.id)).length,
    totalShown: questions.reduce((sum, question) => sum + Number(question.usage_total_shown ?? 0), 0),
    randomTieBreaker: Math.random(),
  }));

  scenarioGroups.sort((a, b) =>
    a.usagePenalty - b.usagePenalty ||
    a.totalShown - b.totalShown ||
    a.randomTieBreaker - b.randomTieBreaker ||
    a.scenarioOrder - b.scenarioOrder ||
    a.key.localeCompare(b.key)
  );

  const selected: CandidateQuestionRow[] = [];
  const selectedScenarioKeys: string[] = [];
  for (const group of scenarioGroups) {
    if (selected.length >= MAX_QUESTIONS) break;
    selectedScenarioKeys.push(group.key);
    for (const question of group.questions) {
      if (selected.length >= MAX_QUESTIONS) break;
      selected.push(question);
    }
  }

  return {
    selected: selected.slice(0, MAX_QUESTIONS),
    reasoning: {
      strategy: "scenario_aware",
      requested_count: MAX_QUESTIONS,
      source_pool_count: rows.length,
      unused_pool_count: unused.length,
      selected_scenarios: selectedScenarioKeys,
      avoided_previous_questions: unused.length >= MAX_QUESTIONS,
      tie_breaker: "random_among_equal_usage_scenarios",
      scenario_order_preserved: true,
    },
  };
}

function randomInt(maxExclusive: number): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return Math.floor((values[0] / 2 ** 32) * maxExclusive);
}

function shuffleAttemptOptions(row: CandidateQuestionRow): {
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: AnswerLetter;
} {
  const options: Array<{ originalLetter: AnswerLetter; text: string }> = [
    { originalLetter: "A", text: row.option_a },
    { originalLetter: "B", text: row.option_b },
    { originalLetter: "C", text: row.option_c },
    { originalLetter: "D", text: row.option_d },
  ];

  for (let index = options.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [options[index], options[swapIndex]] = [options[swapIndex], options[index]];
  }

  const correctIndex = options.findIndex((option) => option.originalLetter === row.correct_answer);
  if (correctIndex === -1) {
    throw new Error(`Invalid correct_answer '${row.correct_answer}' for question ${row.id}`);
  }

  return {
    option_a: options[0].text,
    option_b: options[1].text,
    option_c: options[2].text,
    option_d: options[3].text,
    correct_answer: ANSWER_LETTERS[correctIndex],
  };
}

async function fetchPlatformQuestions(
  serviceClient: ServiceClient,
  roleFamilyId: string | null,
  level: string
): Promise<CandidateQuestionRow[]> {
  if (!roleFamilyId) return [];

  const { data, error } = await serviceClient
    .from("questions")
    .select("id,text,option_a,option_b,option_c,option_d,correct_answer,source_pack_id,difficulty,question_order,transition_text,explanation,scoring_dimensions,risk_areas,weight,assessment_scenario_id,assessment_scenarios(title,context,scenario_order)")
    .eq("source", "platform")
    .eq("status", "active")
    .eq("role_family_id", roleFamilyId)
    .eq("level", level)
    .order("source_pack_id", { ascending: true })
    .order("question_order", { ascending: true });

  if (error) {
    console.error("platform questions fetch error:", error.message);
    return [];
  }

  const rows = (data ?? []) as CandidateQuestionRow[];
  if (rows.length === 0) return [];

  const { data: usageRows } = await serviceClient
    .from("question_usage_stats")
    .select("question_id,total_shown")
    .in("question_id", rows.map((row) => row.id));

  const usageByQuestion = new Map(
    ((usageRows ?? []) as Array<{ question_id: string; total_shown: number | null }>)
      .map((row) => [row.question_id, Number(row.total_shown ?? 0)])
  );

  return rows.map((row) => ({
    ...row,
    usage_total_shown: usageByQuestion.get(row.id) ?? 0,
  }));
}

async function incrementQuestionUsage(serviceClient: ServiceClient, questionIds: string[]) {
  for (const questionId of questionIds) {
    const { data: existing } = await serviceClient
      .from("question_usage_stats")
      .select("total_shown")
      .eq("question_id", questionId)
      .maybeSingle();

    await serviceClient
      .from("question_usage_stats")
      .upsert({
        question_id: questionId,
        total_shown: Number(existing?.total_shown ?? 0) + 1,
        last_shown_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "question_id" });
  }
}

function publicAttemptQuestion(row: {
  id: string;
  question_id: string;
  display_order: number;
  scenario_title: string | null;
  scenario_context: string | null;
  transition_text: string | null;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
}) {
  return {
    id: row.question_id,
    attempt_question_id: row.id,
    display_order: row.display_order,
    scenario_title: row.scenario_title,
    scenario_context: row.scenario_context,
    transition_text: row.transition_text,
    question_text: row.question_text,
    option_a: row.option_a,
    option_b: row.option_b,
    option_c: row.option_c,
    option_d: row.option_d,
  };
}

// ---------------------------------------------------------------------------
// GET handler — serve MCQ questions for a role
// ---------------------------------------------------------------------------

/**
 * Serve up to MAX_QUESTIONS MCQ questions for the given role.
 *
 * Logic:
 *   1. Check for an existing completed, valid assessment → 409
 *   2. Check for an invalidated assessment → allow retake (create new row)
 *   3. Check for an in-progress (not completed, not invalidated) assessment → reuse it
 *   4. Otherwise create a new assessment row
 *   5. Fetch questions, strip correct_answer, return
 *
 * Requirements: 3.1, 3.8
 */
async function handleGetAssessment(
  url: URL,
  candidateId: string
): Promise<Response> {
  const roleId = url.searchParams.get("role_id");

  if (!roleId || roleId.trim().length === 0) {
    return jsonResponse({ error: "role_id query parameter is required." }, 400);
  }

  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 1. Check for existing completed, valid assessment (Requirement 3.8 / 18.1)
  //    A completed assessment that is NOT invalidated means the candidate has
  //    already finished this test and cannot retake it.
  // -------------------------------------------------------------------------
  const { data: existingAssessments, error: assessmentLookupError } = await serviceClient
    .from("assessments")
    .select("id, mcq_completed_at, mcq_invalidated, voice_completed_at, is_complete")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId);

  if (assessmentLookupError) {
    console.error("assessments lookup error:", assessmentLookupError.message);
    captureException(assessmentLookupError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to check assessment status." }, 500);
  }

  const assessments = existingAssessments ?? [];

  // Find a completed, non-invalidated assessment (MCQ already done and valid)
  const completedValidAssessment = assessments.find(
    (a: { mcq_completed_at: string | null; mcq_invalidated: boolean }) =>
      a.mcq_completed_at !== null && !a.mcq_invalidated
  );

  if (completedValidAssessment) {
    return jsonResponse(
      { error: "Assessment already completed for this role." },
      409
    );
  }

  // -------------------------------------------------------------------------
  // 2. Determine which assessment row to use.
  //    - If there is an invalidated assessment, we create a new row (retake).
  //    - If there is an in-progress (no mcq_completed_at, not invalidated) row,
  //      reuse it so the candidate can resume.
  //    - Otherwise create a fresh row.
  // -------------------------------------------------------------------------
  let assessmentId: string;

  // Look for an in-progress (not completed, not invalidated) assessment to reuse
  const inProgressAssessment = assessments.find(
    (a: { mcq_completed_at: string | null; mcq_invalidated: boolean }) =>
      a.mcq_completed_at === null && !a.mcq_invalidated
  );

  if (inProgressAssessment) {
    // Reuse the existing in-progress assessment
    assessmentId = inProgressAssessment.id as string;
  } else {
    // Either no assessment exists, or all existing ones are invalidated.
    // Create a new assessment row for this attempt.
    const { data: newAssessment, error: insertError } = await serviceClient
      .from("assessments")
      .insert({
        candidate_id: candidateId,
        role_id: roleId,
      })
      .select("id")
      .single();

    if (insertError || !newAssessment) {
      console.error("assessments insert error:", insertError?.message);
      captureException(insertError, { functionName: 'mcq-assessment' });
      return jsonResponse({ error: "Failed to create assessment." }, 500);
    }

    assessmentId = newAssessment.id as string;
  }

  const { data: existingAttempt } = await serviceClient
    .from("candidate_assessment_attempts")
    .select("id")
    .eq("assessment_id", assessmentId)
    .eq("status", "in_progress")
    .maybeSingle();

  if (existingAttempt?.id) {
    const { data: existingAttemptQuestions, error: existingAttemptQuestionsError } = await serviceClient
      .from("attempt_questions")
      .select("id,question_id,display_order,scenario_title,scenario_context,transition_text,question_text,option_a,option_b,option_c,option_d")
      .eq("attempt_id", existingAttempt.id)
      .order("display_order", { ascending: true });

    if (existingAttemptQuestionsError) {
      console.error("attempt_questions fetch error:", existingAttemptQuestionsError.message);
      return jsonResponse({ error: "Failed to fetch assessment attempt." }, 500);
    }

    return jsonResponse(
      {
        assessment_id: assessmentId,
        attempt_id: existingAttempt.id,
        questions: (existingAttemptQuestions ?? []).map(publicAttemptQuestion),
        question_count: existingAttemptQuestions?.length ?? 0,
      },
      200
    );
  }

  const { data: role, error: roleError } = await serviceClient
    .from("roles")
    .select("id,title,category,required_skills,nice_to_have_skills,pending_required_skills,pending_nice_to_have_skills,experience_needed,week_one,private_job_context")
    .eq("id", roleId)
    .single();

  if (roleError || !role) {
    return jsonResponse({ error: "Role not found." }, 404);
  }

  const family = await resolveRoleFamily(serviceClient, role as RoleForAssessment);
  const platformRows = await fetchPlatformQuestions(serviceClient, family.roleFamilyId, family.level);
  const usedQuestionIds = await getUsedQuestionIds(serviceClient, candidateId);
  const platformSelection = selectScenarioAwareQuestions(platformRows, usedQuestionIds);
  const selectedRows = platformSelection.selected;
  const selectionReasoning: Record<string, unknown> = {
    ...family.reasoning,
    ...platformSelection.reasoning,
    source: "platform_questions",
  };

  if (selectedRows.length === 0) {
    return jsonResponse({ error: "No questions found for this role." }, 404);
  }

  const { data: attempt, error: attemptError } = await serviceClient
    .from("candidate_assessment_attempts")
    .insert({
      assessment_id: assessmentId,
      candidate_id: candidateId,
      role_id: roleId,
      role_family_id: family.roleFamilyId,
      blueprint_id: family.blueprintId,
      attempt_number: 1,
      status: "in_progress",
      selection_reasoning: {
        ...selectionReasoning,
        selected_count: selectedRows.length,
      },
    })
    .select("id")
    .single();

  if (attemptError || !attempt) {
    console.error("candidate_assessment_attempt insert error:", attemptError?.message);
    return jsonResponse({ error: "Failed to create assessment attempt." }, 500);
  }

  const skillRowsByQuestion = new Map<string, string[]>();
  const { data: skillRows } = await serviceClient
    .from("question_skills")
    .select("question_id,skill_id")
    .in("question_id", selectedRows.map((row) => row.id));

  for (const row of (skillRows ?? []) as Array<{ question_id: string; skill_id: string }>) {
    const current = skillRowsByQuestion.get(row.question_id) ?? [];
    current.push(row.skill_id);
    skillRowsByQuestion.set(row.question_id, current);
  }

  let attemptQuestionRows: Array<Record<string, unknown>>;
  try {
    attemptQuestionRows = selectedRows.map((row, index) => {
      const shuffled = shuffleAttemptOptions(row);
      return {
        attempt_id: attempt.id,
        question_id: row.id,
        display_order: index + 1,
        scenario_order: row.assessment_scenarios?.scenario_order ?? null,
        source_pack_id: row.source_pack_id,
        selection_reasoning: {
          ...selectionReasoning,
          answer_options_randomized: true,
        },
        scenario_title: row.assessment_scenarios?.title ?? null,
        scenario_context: row.assessment_scenarios?.context ?? null,
        transition_text: row.transition_text,
        question_text: row.text,
        option_a: shuffled.option_a,
        option_b: shuffled.option_b,
        option_c: shuffled.option_c,
        option_d: shuffled.option_d,
        correct_answer: shuffled.correct_answer,
        explanation: row.explanation,
        difficulty: row.difficulty,
        scoring_dimensions: row.scoring_dimensions ?? [],
        risk_areas: row.risk_areas ?? [],
        skill_ids: skillRowsByQuestion.get(row.id) ?? [],
        weight: row.weight ?? 1,
      };
    });
  } catch (err) {
    console.error("attempt question option shuffle error:", err instanceof Error ? err.message : err);
    await serviceClient.from("candidate_assessment_attempts").delete().eq("id", attempt.id);
    return jsonResponse({ error: "Failed to prepare assessment questions." }, 500);
  }

  const { data: insertedAttemptQuestions, error: attemptQuestionsError } = await serviceClient
    .from("attempt_questions")
    .insert(attemptQuestionRows)
    .select("id,question_id,display_order,scenario_title,scenario_context,transition_text,question_text,option_a,option_b,option_c,option_d")
    .order("display_order", { ascending: true });

  if (attemptQuestionsError || !insertedAttemptQuestions) {
    console.error("attempt_questions insert error:", attemptQuestionsError?.message);
    await serviceClient.from("candidate_assessment_attempts").delete().eq("id", attempt.id);
    return jsonResponse({ error: "Failed to prepare assessment questions." }, 500);
  }

  await incrementQuestionUsage(serviceClient, selectedRows.map((row) => row.id));

  const questions = insertedAttemptQuestions.map(publicAttemptQuestion);

  return jsonResponse(
    {
      assessment_id: assessmentId,
      attempt_id: attempt.id,
      questions,
      question_count: questions.length,
    },
    200
  );
}

// ---------------------------------------------------------------------------
// POST handler — submit MCQ answers
// ---------------------------------------------------------------------------

interface SubmitBody {
  assessment_id: string;
  role_id: string;
  answers: Record<string, "A" | "B" | "C" | "D">;
  completion_time_seconds: number;
  /** Per-question time in seconds — used for decoy detection. Requirement 33. */
  question_times?: Record<string, number>;
  /** Screenshot attempts during assessment. Requirement 33. */
  screenshot_attempts?: number;
}

/**
 * Validate the POST submission body.
 */
function validateSubmitBody(
  raw: unknown
): { valid: true; body: SubmitBody } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  if (typeof body.assessment_id !== "string" || body.assessment_id.trim().length === 0) {
    return { valid: false, error: "assessment_id must be a non-empty string." };
  }

  if (typeof body.role_id !== "string" || body.role_id.trim().length === 0) {
    return { valid: false, error: "role_id must be a non-empty string." };
  }

  if (!body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) {
    return { valid: false, error: "answers must be a JSON object mapping question_id to answer." };
  }

  const validAnswers = ["A", "B", "C", "D"];
  for (const [questionId, answer] of Object.entries(body.answers as Record<string, unknown>)) {
    if (typeof questionId !== "string" || questionId.trim().length === 0) {
      return { valid: false, error: "answers keys must be non-empty question ID strings." };
    }
    if (!validAnswers.includes(answer as string)) {
      return {
        valid: false,
        error: `Invalid answer "${answer}" for question ${questionId}. Must be A, B, C, or D.`,
      };
    }
  }

  if (
    typeof body.completion_time_seconds !== "number" ||
    !Number.isFinite(body.completion_time_seconds) ||
    body.completion_time_seconds < 0
  ) {
    return {
      valid: false,
      error: "completion_time_seconds must be a non-negative number.",
    };
  }

  return { valid: true, body: body as unknown as SubmitBody };
}

// ---------------------------------------------------------------------------
// Integrity score computation — Requirement 33.12
// ---------------------------------------------------------------------------

function computeIntegrityScore(params: {
  tabFlagCount: number;
  screenshotAttempts: number;
  speedFlagged: boolean;
  decoyFlag: boolean;
  gazeFlagCount: number;
  audioFlagCount: number;
}): "high_integrity" | "medium_integrity" | "review_recommended" {
  let riskScore = 0;
  if (params.tabFlagCount >= 2) riskScore += 2;
  else if (params.tabFlagCount === 1) riskScore += 1;
  if (params.screenshotAttempts >= 1) riskScore += 2;
  if (params.speedFlagged) riskScore += 1;
  if (params.decoyFlag) riskScore += 2;
  if (params.gazeFlagCount >= 3) riskScore += 1;
  if (params.audioFlagCount >= 2) riskScore += 1;
  if (riskScore === 0) return "high_integrity";
  if (riskScore <= 2) return "medium_integrity";
  return "review_recommended";
}

/**
 * Submit MCQ answers, calculate score, and store results.
 *
 * Requirements: 3.7, 3.8, 18.1, 18.5
 */
async function handlePostSubmission(
  req: Request,
  candidateId: string
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateSubmitBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const body = validation.body;
  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 1. Verify assessment_id belongs to this candidate and is not already
  //    completed. Requirement 18.1 (1 attempt per candidate per role)
  // -------------------------------------------------------------------------
  const { data: assessmentData, error: assessmentError } = await serviceClient
    .from("assessments")
    .select("id, candidate_id, role_id, mcq_completed_at, mcq_invalidated, voice_completed_at")
    .eq("id", body.assessment_id)
    .single();

  if (assessmentError || !assessmentData) {
    return jsonResponse({ error: "Assessment not found." }, 404);
  }

  if (assessmentData.candidate_id !== candidateId) {
    return jsonResponse({ error: "Forbidden. This assessment does not belong to you." }, 403);
  }

  // Check if assessment is already invalidated
  if (assessmentData.mcq_invalidated === true) {
    return jsonResponse({ error: "This assessment has been invalidated and cannot be submitted." }, 403);
  }

  if (assessmentData.mcq_completed_at !== null) {
    return jsonResponse({ error: "Assessment already completed." }, 409);
  }

  // Verify the role_id in the body matches the assessment's role_id
  if (assessmentData.role_id !== body.role_id) {
    return jsonResponse({ error: "role_id does not match the assessment." }, 400);
  }

  // -------------------------------------------------------------------------
  // 2. Enforce 1 attempt per candidate per role — check for any other
  //    completed (non-invalidated) assessment for this candidate+role.
  //    The current assessment row is excluded since it's not yet completed.
  //    Requirement 18.1
  // -------------------------------------------------------------------------
  const { data: completedRows, error: completedCheckError } = await serviceClient
    .from("assessments")
    .select("id")
    .eq("candidate_id", candidateId)
    .eq("role_id", body.role_id)
    .not("mcq_completed_at", "is", null)
    .eq("mcq_invalidated", false)
    .neq("id", body.assessment_id);

  if (completedCheckError) {
    console.error("completed assessment check error:", completedCheckError.message);
    captureException(completedCheckError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to verify attempt limit." }, 500);
  }

  if (completedRows && completedRows.length > 0) {
    return jsonResponse(
      { error: "Assessment already completed for this role." },
      409
    );
  }

  // -------------------------------------------------------------------------
  // 3. Fetch the frozen attempt questions.
  //    Correct answers are read from the attempt snapshot, not the mutable
  //    question bank. Requirement 3.7
  // -------------------------------------------------------------------------
  const { data: attemptData, error: attemptLookupError } = await serviceClient
    .from("candidate_assessment_attempts")
    .select("id")
    .eq("assessment_id", body.assessment_id)
    .eq("candidate_id", candidateId)
    .eq("role_id", body.role_id)
    .eq("status", "in_progress")
    .maybeSingle();

  if (attemptLookupError) {
    console.error("attempt lookup error:", attemptLookupError.message);
    captureException(attemptLookupError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to fetch assessment attempt." }, 500);
  }

  if (!attemptData?.id) {
    return jsonResponse({ error: "Assessment attempt not found." }, 404);
  }

  const { data: questionRows, error: questionsError } = await serviceClient
    .from("attempt_questions")
    .select("id, question_id, correct_answer, question_text, option_a, option_b, option_c, option_d, explanation, scoring_dimensions, skill_ids, weight")
    .eq("attempt_id", attemptData.id)
    .order("display_order", { ascending: true });

  if (questionsError) {
    console.error("attempt_questions fetch error (scoring):", questionsError.message);
    captureException(questionsError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to fetch questions for scoring." }, 500);
  }

  if (!questionRows || questionRows.length === 0) {
    return jsonResponse({ error: "No questions found for this role." }, 404);
  }

  // -------------------------------------------------------------------------
  // 4. Calculate score: (correct answers / total questions) * 100
  //    Unanswered questions count as incorrect. Requirement 3.7
  // -------------------------------------------------------------------------
  const totalQuestions = questionRows.length;
  let correctCount = 0;

  for (const row of questionRows as Array<{
    id: string;
    question_id: string;
    correct_answer: string;
    weight: number | null;
  }>) {
    const questionId = row.question_id;
    const correctAnswer = row.correct_answer;
    const candidateAnswer = body.answers[questionId];

    if (candidateAnswer === correctAnswer) {
      correctCount++;
    }
  }

  const mcqScore = (correctCount / totalQuestions) * 100;

  // Build MCQ breakdown for per-question audit trail
  const pointsPerQuestion = Math.round(100 / totalQuestions);
  const mcqBreakdown = (questionRows as Array<{
    id: string;
    question_id: string;
    correct_answer: string;
    question_text: string;
    option_a: string;
    option_b: string;
    option_c: string;
    option_d: string;
    explanation: string | null;
    scoring_dimensions: string[] | null;
    skill_ids: string[] | null;
    weight: number | null;
  }>).map(row => {
    const questionId = row.question_id;
    const correctAnswer = row.correct_answer;
    const candidateAnswer = body.answers[questionId] ?? null;
    const isCorrect = candidateAnswer === correctAnswer;
    return {
      question_id: questionId,
      attempt_question_id: row.id,
      question_text: row.question_text,
      option_a: row.option_a,
      option_b: row.option_b,
      option_c: row.option_c,
      option_d: row.option_d,
      correct_answer: correctAnswer,
      candidate_answer: candidateAnswer,
      is_correct: isCorrect,
      points_awarded: isCorrect ? pointsPerQuestion : 0,
      points_possible: pointsPerQuestion,
      explanation: row.explanation,
      scoring_dimensions: row.scoring_dimensions ?? [],
      skill_ids: row.skill_ids ?? [],
    };
  });

  // -------------------------------------------------------------------------
  // 5. Determine speed_flagged.
  //    Flag if completion_time_seconds < 162 (20% of max 810s for 9 questions).
  //    Requirement 18.5
  // -------------------------------------------------------------------------
  const speedFlagged = body.completion_time_seconds < SPEED_FLAG_THRESHOLD_SECONDS;

  // -------------------------------------------------------------------------
  // 6. Determine is_complete.
  //    Set is_complete = true only if voice assessment is also done.
  //    Otherwise just store MCQ results and leave is_complete as-is.
  //    Requirement 5.1
  // -------------------------------------------------------------------------
  const voiceAlsoDone = assessmentData.voice_completed_at !== null;
  const isComplete = voiceAlsoDone;

  // is_valid = is_complete AND NOT mcq_invalidated AND NOT speed_flagged
  // (speed_flagged is a review flag, not an invalidation — assessment is still
  // valid but flagged for manual review)
  const isValid = isComplete && !assessmentData.mcq_invalidated;

  // -------------------------------------------------------------------------
  // 7. Decoy question detection — Requirement 33.8, 33.9
  //    Find if any question in this assessment is a decoy.
  //    Flag if answered in < 10 seconds (AI pattern).
  // -------------------------------------------------------------------------
  let decoyResponse: string | null = null;
  let decoyFlag = false;

  // For now, skip decoy detection since the platform questions table doesn't have is_decoy.
  // This can be re-enabled when decoy questions are properly supported

  // -------------------------------------------------------------------------
  // 8. Compute integrity score — Requirement 33.12
  // -------------------------------------------------------------------------
  const screenshotAttempts = typeof body.screenshot_attempts === "number" ? body.screenshot_attempts : 0;

  // Fetch current tab_flag_count from assessment
  const tabFlagCount = (assessmentData as Record<string, unknown>).tab_flag_count as number ?? 0;

  const integrityScore = computeIntegrityScore({
    tabFlagCount,
    screenshotAttempts,
    speedFlagged,
    decoyFlag,
    gazeFlagCount: 0, // populated by gaze detection if permission granted
    audioFlagCount: 0,
  });

  // -------------------------------------------------------------------------
  // 9. Store results in assessments table.
  //    mcq_answers stored as JSONB for audit trail.
  //    Score is NOT returned to the candidate. Requirement 3.8
  // -------------------------------------------------------------------------
  const now = new Date().toISOString();

  const updatePayload: Record<string, unknown> = {
    mcq_score: mcqScore,
    mcq_answers: body.answers,
    mcq_breakdown: mcqBreakdown,
    mcq_completed_at: now,
    speed_flagged: speedFlagged,
    screenshot_attempts: screenshotAttempts,
    integrity_score: integrityScore,
    updated_at: now,
  };

  if (decoyResponse !== null) {
    updatePayload.decoy_response = decoyResponse;
    updatePayload.decoy_flag = decoyFlag;
  }

  if (isComplete) {
    updatePayload.is_complete = true;
    updatePayload.is_valid = isValid;
  }

  const { error: updateError } = await serviceClient
    .from("assessments")
    .update(updatePayload)
    .eq("id", body.assessment_id);

  if (updateError) {
    console.error("assessments update error:", updateError.message);
    captureException(updateError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to store assessment results." }, 500);
  }

  const answerRows = (questionRows as Array<{
    id: string;
    question_id: string;
    correct_answer: string;
  }>).map((row) => {
    const selectedAnswer = body.answers[row.question_id] ?? null;
    return {
      attempt_id: attemptData.id,
      attempt_question_id: row.id,
      question_id: row.question_id,
      selected_answer: selectedAnswer,
      correct_answer: row.correct_answer,
      is_correct: selectedAnswer === row.correct_answer,
      time_seconds: body.question_times?.[row.question_id] ?? null,
    };
  });

  const { error: answersInsertError } = await serviceClient
    .from("candidate_assessment_answers")
    .upsert(answerRows, { onConflict: "attempt_question_id" });

  if (answersInsertError) {
    console.error("candidate_assessment_answers upsert error:", answersInsertError.message);
    captureException(answersInsertError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to store assessment answers." }, 500);
  }

  await serviceClient
    .from("candidate_assessment_attempts")
    .update({
      status: "submitted",
      submitted_at: now,
    })
    .eq("id", attemptData.id);

  for (const answer of answerRows) {
    const { data: usage } = await serviceClient
      .from("question_usage_stats")
      .select("total_shown,total_correct,total_incorrect")
      .eq("question_id", answer.question_id)
      .maybeSingle();

    await serviceClient
      .from("question_usage_stats")
      .upsert({
        question_id: answer.question_id,
        total_shown: Number(usage?.total_shown ?? 0),
        total_correct: Number(usage?.total_correct ?? 0) + (answer.is_correct ? 1 : 0),
        total_incorrect: Number(usage?.total_incorrect ?? 0) + (answer.is_correct ? 0 : 1),
        updated_at: now,
      }, { onConflict: "question_id" });
  }

  // -------------------------------------------------------------------------
  // 10. Return success — do NOT return the score to the candidate.
  //    Requirement 3.8
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      score_recorded: true,
      message: "Assessment submitted.",
    },
    200
  );
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  // All operations require candidate authentication
  const authHeader = req.headers.get("Authorization");
  const authResult = await authenticateCandidate(authHeader);
  if (authResult instanceof Response) {
    return authResult;
  }

  const { candidateId } = authResult;
  const url = new URL(req.url);

  switch (req.method) {
    case "GET":
      return handleGetAssessment(url, candidateId);

    case "POST":
      return handlePostSubmission(req, candidateId);

    default:
      return jsonResponse({ error: "Method not allowed." }, 405);
  }
});
