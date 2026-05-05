/**
 * voice-scorer Edge Function
 *
 * Triggered by the database webhook (task 1.4) when a voice_score_jobs row is
 * inserted. Receives POST with body: { job_id: string }
 *
 * Flow:
 *   1.  Parse job_id from request body
 *   2.  Immediately set voice_score_jobs.status = 'processing' and started_at = now()
 *       — prevents double-pickup if the webhook fires twice
 *   3.  Fetch the job row to get audio_storage_path, candidate_id, role_id, attempt_count
 *   4.  Fetch the voice question for this role from role_voice_questions JOIN voice_questions
 *   5.  Download audio from Supabase Storage
 *   6.  Call Whisper API to transcribe (with 25-second timeout on the entire Whisper+Claude chain)
 *   7.  Call Claude API with the anti-bias prompt
 *   8.  Validate Claude response against VoiceScoreOutput JSON schema (retry up to 3 times on schema mismatch)
 *   9.  Store score + summary in assessments table
 *   10. Delete audio file from storage
 *   11. Set voice_score_jobs.status = 'completed', completed_at = now()
 *   12. Update assessments: voice_completed_at, voice_score, voice_summary, voice_red_flags
 *   13. Check if MCQ is also done — if so, set is_complete = true, is_valid = true
 *   14. If timeout exceeded (25s): set status = 'failed', increment attempt_count,
 *       re-queue (set back to 'queued') if attempt_count < 3;
 *       if attempt_count >= 3, set status = 'failed' permanently and notify candidate
 *
 * Requirements: 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 16.4, 22.1, 22.2
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DEEPGRAM_API_KEY = Deno.env.get("DEEPGRAM_API_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
}
if (!DEEPGRAM_API_KEY) {
  console.error("Missing required environment variable: DEEPGRAM_API_KEY");
}
if (!ANTHROPIC_API_KEY) {
  console.error("Missing required environment variable: ANTHROPIC_API_KEY");
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Storage bucket for voice recordings. */
const VOICE_RECORDINGS_BUCKET = "voice-recordings";

/**
 * Wall-clock timeout in milliseconds for the combined Whisper + Claude chain.
 * Requirement 4.9, 23.6
 */
const PIPELINE_TIMEOUT_MS = 25_000;

/**
 * Maximum number of retries for Claude schema validation failures.
 * Requirement 22.2
 */
const CLAUDE_SCHEMA_RETRY_LIMIT = 3;

/**
 * Maximum number of job-level retry attempts before permanently failing.
 * Requirement 4.10
 */
const JOB_MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The expected JSON output from Claude. Requirement 22.1
 */
interface VoiceScoreOutput {
  relevance: number;      // 1-10
  clarity: number;        // 1-10
  specificity: number;    // 1-10
  overall_score: number;  // 1-10
  summary: string;        // 2-3 plain English sentences
  red_flags: string[];
}

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

/**
 * Service-role client — bypasses RLS.
 * All DB operations in this function use the service role because
 * voice_score_jobs has no candidate RLS policy (service role only).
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
    headers: { "Content-Type": "application/json", ...securityHeaders() },
  });
}

// ---------------------------------------------------------------------------
// VoiceScoreOutput schema validation
// Requirement 22.1, 22.2
// ---------------------------------------------------------------------------

/**
 * Validate that a parsed object conforms to the VoiceScoreOutput schema.
 * Returns the typed object on success, or null on failure.
 */
function validateVoiceScoreOutput(raw: unknown): VoiceScoreOutput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const obj = raw as Record<string, unknown>;

  // All four numeric scores must be numbers in the range [1, 10]
  for (const field of ["relevance", "clarity", "specificity", "overall_score"] as const) {
    const val = obj[field];
    if (typeof val !== "number" || !Number.isFinite(val) || val < 1 || val > 10) {
      return null;
    }
  }

  // summary must be a non-empty string
  if (typeof obj.summary !== "string" || obj.summary.trim().length === 0) {
    return null;
  }

  // red_flags must be an array of strings
  if (!Array.isArray(obj.red_flags)) {
    return null;
  }
  for (const flag of obj.red_flags) {
    if (typeof flag !== "string") {
      return null;
    }
  }

  return {
    relevance: obj.relevance as number,
    clarity: obj.clarity as number,
    specificity: obj.specificity as number,
    overall_score: obj.overall_score as number,
    summary: obj.summary as string,
    red_flags: obj.red_flags as string[],
  };
}

// ---------------------------------------------------------------------------
// Deepgram transcription (replaces Whisper)
// Requirement 4.4
// ---------------------------------------------------------------------------

/**
 * Transcribe audio bytes using the Deepgram Nova-2 API.
 * Deepgram has a generous free tier ($200 credit on signup).
 *
 * POST https://api.deepgram.com/v1/listen
 * model: nova-2, smart_format: true
 */
async function transcribeAudio(
  audioBytes: Uint8Array,
  filename: string,
  signal: AbortSignal
): Promise<string> {
  // Derive content type from filename extension
  const ext = filename.split('.').pop()?.toLowerCase() ?? 'webm';
  const mimeMap: Record<string, string> = {
    'm4a': 'audio/mp4',
    'mp4': 'audio/mp4',
    'webm': 'audio/webm',
    'mp3': 'audio/mpeg',
    'wav': 'audio/wav',
    'ogg': 'audio/ogg',
  };
  const contentType = mimeMap[ext] ?? 'audio/mp4';

  console.info(`Transcribing audio: filename=${filename}, ext=${ext}, contentType=${contentType}, bytes=${audioBytes.length}`);

  const response = await fetch(
    "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: {
        Authorization: `Token ${DEEPGRAM_API_KEY}`,
        "Content-Type": contentType,
      },
      body: audioBytes,
      signal,
    }
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Deepgram API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{ transcript?: string }>;
      }>;
    };
  };

  console.info(`Deepgram raw response: ${JSON.stringify(data).slice(0, 500)}`);

  const transcript =
    data?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";

  console.info(`Deepgram transcript: "${transcript.slice(0, 200)}" (length: ${transcript.length})`);

  if (!transcript.trim()) {
    // Deepgram returned empty — use a placeholder so the pipeline can complete.
    // This can happen with very quiet recordings or background-only audio.
    console.warn(`Deepgram returned empty transcript for ${filename} — using placeholder for scoring.`);
    return "[No speech detected in recording]";
  }

  return transcript.trim();
}

// ---------------------------------------------------------------------------
// Claude scoring
// Requirement 4.4, 4.5, 4.6, 16.4
// ---------------------------------------------------------------------------

/**
 * Build the anti-bias Claude prompt for a given question and transcript.
 * Requirement 4.6, 16.4
 */
function buildClaudePrompt(question: string, transcript: string): string {
  return `You are a hiring signal extractor. Transcript of a 60-second voice note answering: "${question}"

Score on these criteria only:
1. Relevance (1-10): Did they answer the question?
2. Clarity (1-10): Coherent and structured?
3. Specificity (1-10): Real example or vague fluff?
4. Red flags: Contradiction, evasiveness, incoherence

Return JSON only:
{
  "relevance": 0,
  "clarity": 0,
  "specificity": 0,
  "overall_score": 0,
  "summary": "2-3 plain English sentences",
  "red_flags": []
}

Score content only. Do not infer gender, accent, nationality, or background.

Transcript:
${transcript}`;
}

/**
 * Call the Claude API and return the raw response text.
 * Uses model claude-3-5-haiku-20241022.
 *
 * POST https://api.anthropic.com/v1/messages
 */
async function callClaude(
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      temperature: 0, // Requirement 36.14: deterministic output for all Claude calls
      top_k: 1,       // Requirement 36.14: deterministic output for all Claude calls
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: prompt,
        },
      ],
    }),
    signal,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as {
    content: Array<{ type: string; text: string }>;
  };

  if (!data.content || data.content.length === 0) {
    throw new Error("Claude API returned empty content array.");
  }

  const textBlock = data.content.find((block) => block.type === "text");
  if (!textBlock) {
    throw new Error("Claude API returned no text block in content.");
  }

  return textBlock.text;
}

/**
 * Score a transcript using Claude, retrying up to CLAUDE_SCHEMA_RETRY_LIMIT
 * times if the response does not conform to the VoiceScoreOutput schema.
 * Requirement 22.2
 */
async function scoreTranscriptWithClaude(
  question: string,
  transcript: string,
  signal: AbortSignal
): Promise<VoiceScoreOutput> {
  const prompt = buildClaudePrompt(question, transcript);
  let lastError: string = "";

  for (let attempt = 1; attempt <= CLAUDE_SCHEMA_RETRY_LIMIT; attempt++) {
    const rawText = await callClaude(prompt, signal);

    // Extract JSON from the response — Claude may wrap it in markdown code fences
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      lastError = `Attempt ${attempt}: Claude response contained no JSON object.`;
      console.warn(lastError, "Raw response:", rawText.slice(0, 200));
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch (e) {
      lastError = `Attempt ${attempt}: Failed to parse Claude JSON: ${e}`;
      console.warn(lastError);
      continue;
    }

    const validated = validateVoiceScoreOutput(parsed);
    if (validated) {
      return validated;
    }

    lastError = `Attempt ${attempt}: Claude response failed schema validation. Got: ${JSON.stringify(parsed).slice(0, 200)}`;
    console.warn(lastError);
  }

  throw new Error(
    `Claude schema validation failed after ${CLAUDE_SCHEMA_RETRY_LIMIT} attempts. Last error: ${lastError}`
  );
}

// ---------------------------------------------------------------------------
// Candidate notification helper
// Requirement 4.10
// ---------------------------------------------------------------------------

/**
 * Notify the candidate that their voice assessment has permanently failed
 * after exhausting all retry attempts.
 *
 * This is a best-effort operation — errors are logged but do not affect the
 * job status update.
 */
async function notifyCandidateVoiceFailed(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<void> {
  try {
    // Mark the assessment as voice_failed so the candidate can re-record
    const { error } = await serviceClient
      .from("assessments")
      .update({
        voice_failed: true,
        updated_at: new Date().toISOString(),
      })
      .eq("candidate_id", candidateId)
      .eq("role_id", roleId);

    if (error) {
      console.error("Failed to set voice_failed on assessment:", error.message);
    }

    // Look up the candidate's push tokens for notification
    const { data: tokens, error: tokenError } = await serviceClient
      .from("push_tokens")
      .select("token")
      .eq("candidate_id", candidateId);

    if (tokenError) {
      console.error("Failed to fetch push tokens for candidate:", tokenError.message);
      return;
    }

    if (!tokens || tokens.length === 0) {
      console.info(`No push tokens found for candidate ${candidateId} — skipping push notification.`);
      return;
    }

    // Send Expo push notification to each registered token
    const messages = tokens.map((t: { token: string }) => ({
      to: t.token,
      title: "Voice assessment failed",
      body: "Your voice recording could not be processed. Please re-record your voice note.",
      data: { type: "voice_failed", role_id: roleId },
    }));

    const pushResponse = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(messages),
    });

    if (!pushResponse.ok) {
      console.error("Expo push notification failed:", pushResponse.status);
    }
  } catch (err) {
    console.error("notifyCandidateVoiceFailed error:", err);
  }
}

// ---------------------------------------------------------------------------
// Job failure handler
// Requirement 4.10
// ---------------------------------------------------------------------------

/**
 * Handle a failed job:
 *   - Increment attempt_count
 *   - If attempt_count < JOB_MAX_ATTEMPTS: re-queue (set status back to 'queued')
 *   - If attempt_count >= JOB_MAX_ATTEMPTS: set status = 'failed' permanently
 *     and notify the candidate
 */
async function handleJobFailure(
  serviceClient: ReturnType<typeof getServiceClient>,
  jobId: string,
  candidateId: string,
  roleId: string,
  currentAttemptCount: number,
  errorMessage: string
): Promise<void> {
  const newAttemptCount = currentAttemptCount + 1;

  if (newAttemptCount < JOB_MAX_ATTEMPTS) {
    // Re-queue for another attempt
    const { error } = await serviceClient
      .from("voice_score_jobs")
      .update({
        status: "queued",
        attempt_count: newAttemptCount,
        last_error: errorMessage.slice(0, 1000), // cap error message length
      })
      .eq("id", jobId);

    if (error) {
      console.error(`Failed to re-queue job ${jobId}:`, error.message);
    } else {
      console.info(`Job ${jobId} re-queued (attempt ${newAttemptCount}/${JOB_MAX_ATTEMPTS}).`);
    }
  } else {
    // Permanently failed — notify candidate
    const { error } = await serviceClient
      .from("voice_score_jobs")
      .update({
        status: "failed",
        attempt_count: newAttemptCount,
        last_error: errorMessage.slice(0, 1000),
      })
      .eq("id", jobId);

    if (error) {
      console.error(`Failed to mark job ${jobId} as permanently failed:`, error.message);
    } else {
      console.warn(`Job ${jobId} permanently failed after ${newAttemptCount} attempts.`);
    }

    await notifyCandidateVoiceFailed(serviceClient, candidateId, roleId);
  }
}

// ---------------------------------------------------------------------------
// Core processing pipeline
// ---------------------------------------------------------------------------

/**
 * Run the full Deepgram + Claude pipeline with a 25-second wall-clock timeout.
 * Returns the VoiceScoreOutput on success, or throws on failure/timeout.
 *
 * Requirements: 4.4, 4.5, 4.9
 */
async function runScoringPipeline(
  audioBytes: Uint8Array,
  audioFilename: string,
  questionText: string
): Promise<VoiceScoreOutput> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PIPELINE_TIMEOUT_MS);

  try {
    // Step 1: Transcribe audio with Whisper
    const transcript = await transcribeAudio(audioBytes, audioFilename, controller.signal);

    if (!transcript || transcript.trim().length === 0) {
      throw new Error("Whisper returned an empty transcript.");
    }

    console.info(`Transcription complete. Length: ${transcript.length} chars.`);

    // Step 2: Score transcript with Claude (with schema retry)
    const scoreOutput = await scoreTranscriptWithClaude(
      questionText,
      transcript,
      controller.signal
    );

    return scoreOutput;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ---------------------------------------------------------------------------
// Main processing function
// ---------------------------------------------------------------------------

/**
 * Process a single voice scoring job end-to-end.
 */
async function processJob(jobId: string): Promise<Response> {
  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 2. Immediately claim the job by setting status = 'processing'.
  //    Use a conditional update to prevent double-pickup if the webhook fires
  //    twice — only update if the current status is 'queued'.
  //    Requirement: prevents duplicate processing
  // -------------------------------------------------------------------------
  const { data: claimData, error: claimError } = await serviceClient
    .from("voice_score_jobs")
    .update({
      status: "processing",
      started_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .eq("status", "queued")  // only claim if still queued
    .select("id, candidate_id, role_id, audio_storage_path, attempt_count")
    .single();

  if (claimError || !claimData) {
    // Job was already claimed by another invocation, or does not exist.
    // This is not an error — it's the expected double-pickup prevention.
    console.info(`Job ${jobId} could not be claimed (already processing or not found). Skipping.`);
    return jsonResponse({ message: "Job already claimed or not found." }, 200);
  }

  const {
    candidate_id: candidateId,
    role_id: roleId,
    audio_storage_path: audioStoragePath,
    attempt_count: attemptCount,
  } = claimData as {
    candidate_id: string;
    role_id: string;
    audio_storage_path: string;
    attempt_count: number;
  };

  console.info(`Processing job ${jobId} for candidate ${candidateId}, role ${roleId}.`);

  // -------------------------------------------------------------------------
  // 3. Fetch the voice question for this role.
  //    role_voice_questions JOIN voice_questions
  //    Requirement 4.1
  // -------------------------------------------------------------------------
  const { data: voiceQuestionData, error: voiceQuestionError } = await serviceClient
    .from("role_voice_questions")
    .select("voice_questions!inner(question_text)")
    .eq("role_id", roleId)
    .limit(1)
    .single();

  if (voiceQuestionError || !voiceQuestionData) {
    const errMsg = `Failed to fetch voice question for role ${roleId}: ${voiceQuestionError?.message ?? "not found"}`;
    console.error(errMsg);
    captureException(voiceQuestionError ?? new Error(errMsg), { functionName: 'voice-scorer' });
    await handleJobFailure(serviceClient, jobId, candidateId, roleId, attemptCount, errMsg);
    return jsonResponse({ error: errMsg }, 500);
  }

  const questionText = (voiceQuestionData as {
    voice_questions: { question_text: string };
  }).voice_questions.question_text;

  // -------------------------------------------------------------------------
  // 4. Download audio from Supabase Storage.
  //    Requirement 4.3
  // -------------------------------------------------------------------------
  const { data: audioData, error: downloadError } = await serviceClient.storage
    .from(VOICE_RECORDINGS_BUCKET)
    .download(audioStoragePath);

  if (downloadError || !audioData) {
    const errMsg = `Failed to download audio from storage path "${audioStoragePath}": ${downloadError?.message ?? "not found"}`;
    console.error(errMsg);
    captureException(downloadError ?? new Error(errMsg), { functionName: 'voice-scorer' });
    await handleJobFailure(serviceClient, jobId, candidateId, roleId, attemptCount, errMsg);
    return jsonResponse({ error: errMsg }, 500);
  }

  const audioBytes = new Uint8Array(await audioData.arrayBuffer());
  // Extract filename from storage path for Whisper (it uses the filename extension)
  const audioFilename = audioStoragePath.split("/").pop() ?? "audio.webm";

  // -------------------------------------------------------------------------
  // 5. Run the Whisper + Claude pipeline with a 25-second timeout.
  //    Requirements 4.4, 4.5, 4.9, 23.6
  // -------------------------------------------------------------------------
  let scoreOutput: VoiceScoreOutput;

  try {
    scoreOutput = await runScoringPipeline(audioBytes, audioFilename, questionText);
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const errMsg = isTimeout
      ? `Pipeline timeout exceeded (${PIPELINE_TIMEOUT_MS}ms) for job ${jobId}.`
      : `Pipeline error for job ${jobId}: ${err instanceof Error ? err.message : String(err)}`;

    console.error(errMsg);
    captureException(err, { functionName: 'voice-scorer' });
    await handleJobFailure(serviceClient, jobId, candidateId, roleId, attemptCount, errMsg);
    return jsonResponse({ error: errMsg }, 500);
  }

  // -------------------------------------------------------------------------
  // 6. Delete audio file from storage.
  //    Requirement 4.7 — delete raw audio within 1 hour of transcription.
  //    We delete immediately after scoring (well within the 1-hour window).
  // -------------------------------------------------------------------------
  const { error: deleteError } = await serviceClient.storage
    .from(VOICE_RECORDINGS_BUCKET)
    .remove([audioStoragePath]);

  if (deleteError) {
    // Non-fatal: log the error but continue — the score is more important.
    console.error(`Failed to delete audio file "${audioStoragePath}":`, deleteError.message);
  } else {
    console.info(`Audio file "${audioStoragePath}" deleted from storage.`);
  }

  // -------------------------------------------------------------------------
  // 7. Mark job as completed.
  //    Requirement 4.4
  // -------------------------------------------------------------------------
  const now = new Date().toISOString();

  const { error: jobCompleteError } = await serviceClient
    .from("voice_score_jobs")
    .update({
      status: "completed",
      completed_at: now,
    })
    .eq("id", jobId);

  if (jobCompleteError) {
    console.error(`Failed to mark job ${jobId} as completed:`, jobCompleteError.message);
    // Continue — the score is already computed; we still want to store it.
  }

  // -------------------------------------------------------------------------
  // 8. Fetch the assessment row to check MCQ completion status.
  //    Requirement 5.1 — is_complete requires both MCQ and voice done.
  // -------------------------------------------------------------------------
  const { data: assessmentData, error: assessmentFetchError } = await serviceClient
    .from("assessments")
    .select("id, mcq_completed_at, mcq_invalidated")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .single();

  if (assessmentFetchError || !assessmentData) {
    console.error(
      `Failed to fetch assessment for candidate ${candidateId}, role ${roleId}:`,
      assessmentFetchError?.message ?? "not found"
    );
    // Non-fatal: the score is computed; we'll store what we can.
  }

  // -------------------------------------------------------------------------
  // 9. Update assessments with voice score results.
  //    Requirements 4.5, 4.7, 4.8, 5.1
  //
  //    - voice_score: overall_score from Claude output
  //    - voice_summary: summary from Claude output
  //    - voice_red_flags: red_flags array from Claude output
  //    - voice_completed_at: now
  //    - is_complete: true if MCQ is also done and valid
  //    - is_valid: true if is_complete and MCQ not invalidated
  //
  //    The voice score and summary are exposed to the hirer but NOT to the
  //    candidate (enforced by RLS — assessments SELECT policy excludes score
  //    fields for candidates). Requirement 4.8
  // -------------------------------------------------------------------------
  const mcqAlsoDone = assessmentData?.mcq_completed_at != null;
  const mcqInvalidated = assessmentData?.mcq_invalidated === true;
  const isComplete = mcqAlsoDone;
  const isValid = isComplete && !mcqInvalidated;

  const assessmentUpdate: Record<string, unknown> = {
    voice_score: scoreOutput.overall_score,
    voice_summary: scoreOutput.summary,
    voice_red_flags: scoreOutput.red_flags,
    voice_completed_at: now,
    voice_job_id: jobId,
    updated_at: now,
  };

  if (isComplete) {
    assessmentUpdate.is_complete = true;
    assessmentUpdate.is_valid = isValid;
  }

  const { error: assessmentUpdateError } = await serviceClient
    .from("assessments")
    .update(assessmentUpdate)
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId);

  if (assessmentUpdateError) {
    console.error(
      `Failed to update assessment for candidate ${candidateId}, role ${roleId}:`,
      assessmentUpdateError.message
    );
    // Non-fatal: job is marked completed; log and return partial success.
    return jsonResponse(
      {
        job_id: jobId,
        status: "completed",
        warning: "Score computed but assessment update failed.",
      },
      200
    );
  }

  console.info(
    `Job ${jobId} completed. overall_score=${scoreOutput.overall_score}, ` +
    `is_complete=${isComplete}, is_valid=${isValid}.`
  );

  // -------------------------------------------------------------------------
  // 10. If assessment is now complete, trigger the matching engine so the
  //     candidate appears in the hirer's review queue.
  //     Fire-and-forget — never block or fail the response on this.
  //     Requirement 5.1, 13.1
  // -------------------------------------------------------------------------
  if (isComplete) {
    const matchingEngineUrl = `${SUPABASE_URL}/functions/v1/matching-engine`;
    fetch(matchingEngineUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        trigger: "candidate_swipe",
        candidate_id: candidateId,
      }),
    }).then((res) => {
      console.info(`matching-engine triggered after voice completion, status: ${res.status}`);
    }).catch((err) => {
      console.warn("matching-engine trigger failed (non-fatal):", err instanceof Error ? err.message : String(err));
    });
  }

  return jsonResponse(
    {
      job_id: jobId,
      status: "completed",
      overall_score: scoreOutput.overall_score,
      is_complete: isComplete,
    },
    200
  );
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // This function is invoked by the database webhook (service role) — no CORS
  // preflight needed, but handle it gracefully just in case.
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      },
    });
  }

  // Validate service-role authorization
  const authHeader = req.headers.get("Authorization");
  const expectedKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!authHeader || !authHeader.includes(expectedKey)) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Parse job_id from request body.
  //    The database webhook sends: { job_id: string }
  // -------------------------------------------------------------------------
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "Request body must be a JSON object." }, 400);
  }

  const rawBody = body as Record<string, unknown>;
  const jobId = rawBody.job_id;

  if (typeof jobId !== "string" || jobId.trim().length === 0) {
    return jsonResponse({ error: "job_id must be a non-empty string." }, 400);
  }

  return processJob(jobId.trim());
});
