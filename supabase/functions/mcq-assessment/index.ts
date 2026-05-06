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
 *   4. Fetch up to 10 questions from role_questions JOIN question_bank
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

/** Maximum number of MCQ questions served per assessment. Requirement 3.1 */
const MAX_QUESTIONS = 10;

/**
 * Minimum completion time in seconds below which the assessment is flagged
 * for review. 10 questions × 90 seconds each = 900 seconds max; 20% of that
 * is 180 seconds. Requirement 18.5
 */
const SPEED_FLAG_THRESHOLD_SECONDS = 180;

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
 * Used for all DB reads/writes on assessments, question_bank, role_questions.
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

  // -------------------------------------------------------------------------
  // 3. Fetch questions from role_questions JOIN question_bank
  //    Limit to MAX_QUESTIONS; serve all if fewer are available.
  //    NEVER include correct_answer in the response. Requirement 3.1, 3.8
  // -------------------------------------------------------------------------
  const { data: questionRows, error: questionsError } = await serviceClient
    .from("role_questions")
    .select(
      "question_bank!inner(id, question_text, option_a, option_b, option_c, option_d, is_decoy)"
    )
    .eq("role_id", roleId)
    .limit(MAX_QUESTIONS);

  if (questionsError) {
    console.error("role_questions fetch error:", questionsError.message);
    captureException(questionsError, { functionName: 'mcq-assessment' });
    return jsonResponse({ error: "Failed to fetch questions." }, 500);
  }

  if (!questionRows || questionRows.length === 0) {
    return jsonResponse({ error: "No questions found for this role." }, 404);
  }

  // Flatten the join result — each row has a nested question_bank object
  const questions = questionRows.map(
    (row: {
      question_bank: {
        id: string;
        question_text: string;
        option_a: string;
        option_b: string;
        option_c: string;
        option_d: string;
      };
    }) => ({
      id: row.question_bank.id,
      question_text: row.question_bank.question_text,
      option_a: row.question_bank.option_a,
      option_b: row.question_bank.option_b,
      option_c: row.question_bank.option_c,
      option_d: row.question_bank.option_d,
      // correct_answer intentionally excluded — never exposed to candidates
    })
  );

  return jsonResponse(
    {
      assessment_id: assessmentId,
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
  // 3. Fetch the correct answers for all questions in this role.
  //    We need correct_answer here (server-side only) to calculate the score.
  //    Requirement 3.7
  // -------------------------------------------------------------------------
  const { data: questionRows, error: questionsError } = await serviceClient
    .from("role_questions")
    .select("question_bank!inner(id, correct_answer, question_text, option_a, option_b, option_c, option_d)")
    .eq("role_id", body.role_id)
    .limit(MAX_QUESTIONS);

  if (questionsError) {
    console.error("role_questions fetch error (scoring):", questionsError.message);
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
    question_bank: { id: string; correct_answer: string; question_text: string; option_a: string; option_b: string; option_c: string; option_d: string };
  }>) {
    const questionId = row.question_bank.id;
    const correctAnswer = row.question_bank.correct_answer;
    const candidateAnswer = body.answers[questionId];

    if (candidateAnswer === correctAnswer) {
      correctCount++;
    }
  }

  const mcqScore = (correctCount / totalQuestions) * 100;

  // Build MCQ breakdown for per-question audit trail
  const pointsPerQuestion = Math.round(100 / totalQuestions);
  const mcqBreakdown = (questionRows as Array<{
    question_bank: { id: string; correct_answer: string; question_text: string; option_a: string; option_b: string; option_c: string; option_d: string };
  }>).map(row => {
    const questionId = row.question_bank.id;
    const correctAnswer = row.question_bank.correct_answer;
    const candidateAnswer = body.answers[questionId] ?? null;
    const isCorrect = candidateAnswer === correctAnswer;
    return {
      question_id: questionId,
      question_text: row.question_bank.question_text,
      option_a: row.question_bank.option_a,
      option_b: row.question_bank.option_b,
      option_c: row.question_bank.option_c,
      option_d: row.question_bank.option_d,
      correct_answer: correctAnswer,
      candidate_answer: candidateAnswer,
      is_correct: isCorrect,
      points_awarded: isCorrect ? pointsPerQuestion : 0,
      points_possible: pointsPerQuestion,
    };
  });

  // -------------------------------------------------------------------------
  // 5. Determine speed_flagged.
  //    Flag if completion_time_seconds < 180 (20% of max 900s for 10 questions).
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
  const decoyQuestion = (questionRows as Array<{
    question_bank: { id: string; correct_answer: string; is_decoy?: boolean };
  }>).find(row => row.question_bank.is_decoy === true);

  let decoyResponse: string | null = null;
  let decoyFlag = false;

  if (decoyQuestion) {
    const decoyId = decoyQuestion.question_bank.id;
    decoyResponse = body.answers[decoyId] ?? null;
    const decoyTimeSpent = body.question_times?.[decoyId] ?? 999;
    // Flag if answered very fast (< 10s) — AI pattern
    if (decoyResponse && decoyTimeSpent < 10) {
      decoyFlag = true;
      console.info(`[mcq-assessment] Decoy flag: question ${decoyId} answered in ${decoyTimeSpent}s`);
    }
  }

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
