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
 *   4.  Download audio from Supabase Storage
 *   5.  Call Deepgram STT to transcribe (with retry up to 3 attempts)
 *   6.  Store raw transcript as-is (no filler word cleaning)
 *   7.  Calculate filler_word_ratio = filler_word_count / total_word_count
 *   8.  Delete audio file from storage
 *   9.  Set voice_score_jobs.status = 'completed', completed_at = now()
 *   10. Update assessments: voice_completed_at, raw_transcript, filler_word_ratio
 *   11. Check if MCQ is also done — if so, set is_complete = true, is_valid = true
 *   12. If failure: set status = 'failed', increment attempt_count,
 *       re-queue (set back to 'queued') if attempt_count < 3;
 *       if attempt_count >= 3, set status = 'failed' permanently and notify candidate
 *
 * Requirements: 4.4, 4.7, 4.10, 5.1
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
const DEEPGRAM_API_KEY = Deno.env.get("DEEPGRAM_API_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";
const SENDGRID_FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "noreply@cutthecrapp.me";
const SENDGRID_FROM_NAME = Deno.env.get("FROM_NAME") ?? "CutTheCrapp";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
}
if (!DEEPGRAM_API_KEY) {
  console.error("Missing required environment variable: DEEPGRAM_API_KEY");
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Storage bucket for voice recordings. */
const VOICE_RECORDINGS_BUCKET = "voice-recordings";

/**
 * Maximum number of retries for Deepgram transcription failures.
 */
const DEEPGRAM_RETRY_LIMIT = 3;

/**
 * Maximum number of job-level retry attempts before permanently failing.
 * Requirement 4.10
 */
const JOB_MAX_ATTEMPTS = 3;
const SENDGRID_SEND_URL = "https://api.sendgrid.com/v3/mail/send";

/**
 * Common filler words to detect in transcripts.
 */
const FILLER_WORDS = [
  'um', 'uh', 'er', 'ah', 'like', 'you know', 'basically',
  'actually', 'literally', 'right', 'so', 'well', 'I mean',
];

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
// Filler word ratio calculation
// ---------------------------------------------------------------------------

/**
 * Calculate the ratio of filler words to total words in a transcript.
 * Returns a number between 0 and 1.
 */
function calculateFillerWordRatio(transcript: string): number {
  if (!transcript || transcript.trim().length === 0) return 0;

  const words = transcript.toLowerCase().split(/\s+/).filter(w => w.length > 0);
  const totalWords = words.length;
  if (totalWords === 0) return 0;

  let fillerCount = 0;
  const text = transcript.toLowerCase();

  for (const filler of FILLER_WORDS) {
    // Count occurrences of multi-word fillers
    if (filler.includes(' ')) {
      const regex = new RegExp(`\\b${filler}\\b`, 'gi');
      const matches = text.match(regex);
      if (matches) fillerCount += matches.length;
    } else {
      // Single-word fillers
      for (const word of words) {
        // Strip punctuation for comparison
        const clean = word.replace(/[^a-z]/g, '');
        if (clean === filler) fillerCount++;
      }
    }
  }

  return Math.min(fillerCount / totalWords, 1.0);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// ---------------------------------------------------------------------------
// Deepgram transcription with retry
// ---------------------------------------------------------------------------

/**
 * Transcribe audio bytes using the Deepgram Nova-2 API.
 * Retries up to DEEPGRAM_RETRY_LIMIT times on failure.
 *
 * POST https://api.deepgram.com/v1/listen
 * model: nova-2, smart_format: true
 */
async function transcribeAudioWithRetry(
  audioBytes: Uint8Array,
  filename: string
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

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= DEEPGRAM_RETRY_LIMIT; attempt++) {
    try {
      const response = await fetch(
        "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true",
        {
          method: "POST",
          headers: {
            Authorization: `Token ${DEEPGRAM_API_KEY}`,
            "Content-Type": contentType,
          },
          body: audioBytes,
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

      console.info(`Deepgram raw response (attempt ${attempt}): ${JSON.stringify(data).slice(0, 500)}`);

      const transcript =
        data?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";

      console.info(`Deepgram transcript: "${transcript.slice(0, 200)}" (length: ${transcript.length})`);

      if (!transcript.trim()) {
        // Deepgram returned empty — use a placeholder.
        console.warn(`Deepgram returned empty transcript for ${filename} — using placeholder.`);
        return "[No speech detected in recording]";
      }

      return transcript.trim();
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`Deepgram attempt ${attempt}/${DEEPGRAM_RETRY_LIMIT} failed: ${lastError.message}`);

      if (attempt < DEEPGRAM_RETRY_LIMIT) {
        // Wait before retrying (exponential backoff: 1s, 2s)
        await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  throw lastError ?? new Error(`Deepgram transcription failed after ${DEEPGRAM_RETRY_LIMIT} attempts.`);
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

    await sendVoiceFailureEmail(serviceClient, candidateId, roleId);

    // Look up the candidate's push tokens for notification
    const { data: tokens, error: tokenError } = await serviceClient
      .from("push_tokens")
      .select("token")
      .eq("candidate_id", candidateId);

    if (tokenError) {
      console.error("Failed to fetch push tokens for candidate:", tokenError.message);
    } else if (!tokens || tokens.length === 0) {
      console.info(`No push tokens found for candidate ${candidateId} — skipping push notification.`);
    } else {
      // Send Expo push notification to each registered token
      const messages = tokens.map((t: { token: string }) => ({
        to: t.token,
        title: "Voice response needs re-recording",
        body: "Your recording could not be processed because of a technical issue. Please re-record your voice response.",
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
    }
  } catch (err) {
    console.error("notifyCandidateVoiceFailed error:", err);
  }
}

async function sendVoiceFailureEmail(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  roleId: string
): Promise<void> {
  if (!SENDGRID_API_KEY) {
    console.warn("SENDGRID_API_KEY is not set — skipping voice failure email.");
    return;
  }

  try {
    const [{ data: candidate, error: candidateError }, { data: role, error: roleError }] = await Promise.all([
      serviceClient
        .from("candidates")
        .select("first_name, auth_user_id")
        .eq("id", candidateId)
        .single(),
      serviceClient
        .from("roles")
        .select("title")
        .eq("id", roleId)
        .single(),
    ]);

    if (candidateError || !candidate) {
      console.error("Voice failure email skipped: candidate lookup failed:", candidateError?.message ?? "not found");
      return;
    }

    if (roleError || !role) {
      console.error("Voice failure email skipped: role lookup failed:", roleError?.message ?? "not found");
      return;
    }

    const { data: userData, error: userError } = await serviceClient.auth.admin.getUserById(candidate.auth_user_id);
    const toEmail = userData?.user?.email;

    if (userError || !toEmail) {
      console.error("Voice failure email skipped: auth user email lookup failed:", userError?.message ?? "email not found");
      return;
    }

    const firstName = String(candidate.first_name ?? "").trim() || "there";
    const roleTitle = String(role.title ?? "the role");
    const subject = "Please re-record your voice response";
    const safeFirstName = escapeHtml(firstName);
    const safeRoleTitle = escapeHtml(roleTitle);

    const textBody = [
      `Hi ${firstName},`,
      "",
      `Your voice recording for ${roleTitle} could not be processed because of a technical issue. This will not count against your assessment.`,
      "",
      "Please open CutTheCrapp and re-record your voice response.",
      "",
      "Thanks,",
      "CutTheCrapp",
    ].join("\n");

    const htmlBody = `
      <p>Hi ${safeFirstName},</p>
      <p>Your voice recording for <strong>${safeRoleTitle}</strong> could not be processed because of a technical issue. This will not count against your assessment.</p>
      <p>Please open CutTheCrapp and re-record your voice response.</p>
      <p>Thanks,<br/>CutTheCrapp</p>
    `;

    const response = await fetch(SENDGRID_SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SENDGRID_API_KEY}`,
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: toEmail }], subject }],
        from: { email: SENDGRID_FROM_EMAIL, name: SENDGRID_FROM_NAME },
        content: [
          { type: "text/plain", value: textBody },
          { type: "text/html", value: htmlBody },
        ],
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error(`SendGrid voice failure email error ${response.status}:`, body);
      return;
    }

    console.info(`Voice failure email sent to ${toEmail}`);
  } catch (err) {
    console.error("Voice failure email failed:", err instanceof Error ? err.message : String(err));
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
// Main processing function
// ---------------------------------------------------------------------------

/**
 * Process a single voice scoring job end-to-end.
 * Pure STT + store: transcribe, calculate filler ratio, store, delete audio.
 */
async function processJob(jobId: string): Promise<Response> {
  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 2. Immediately claim the job by setting status = 'processing'.
  //    Use a conditional update to prevent double-pickup if the webhook fires
  //    twice — only update if the current status is 'queued'.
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
  // 3. Download audio from Supabase Storage.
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
  const audioFilename = audioStoragePath.split("/").pop() ?? "audio.webm";

  // -------------------------------------------------------------------------
  // 4. Transcribe audio with Deepgram (with retry up to 3 attempts).
  // -------------------------------------------------------------------------
  let transcript: string;

  try {
    transcript = await transcribeAudioWithRetry(audioBytes, audioFilename);
  } catch (err) {
    const errMsg = `Deepgram transcription failed for job ${jobId}: ${err instanceof Error ? err.message : String(err)}`;
    console.error(errMsg);
    captureException(err, { functionName: 'voice-scorer' });
    await handleJobFailure(serviceClient, jobId, candidateId, roleId, attemptCount, errMsg);
    return jsonResponse({ error: errMsg }, 500);
  }

  console.info(`Transcription complete. Length: ${transcript.length} chars.`);

  // -------------------------------------------------------------------------
  // 5. Calculate filler word ratio.
  // -------------------------------------------------------------------------
  const fillerWordRatio = calculateFillerWordRatio(transcript);
  console.info(`Filler word ratio: ${fillerWordRatio.toFixed(4)}`);

  // -------------------------------------------------------------------------
  // 6. Delete audio file from storage.
  //    Requirement 4.7 — delete raw audio after transcription.
  // -------------------------------------------------------------------------
  const { error: deleteError } = await serviceClient.storage
    .from(VOICE_RECORDINGS_BUCKET)
    .remove([audioStoragePath]);

  if (deleteError) {
    // Non-fatal: log the error but continue — the transcript is more important.
    console.error(`Failed to delete audio file "${audioStoragePath}":`, deleteError.message);
  } else {
    console.info(`Audio file "${audioStoragePath}" deleted from storage.`);
  }

  // -------------------------------------------------------------------------
  // 7. Mark job as completed.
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
    // Continue — the transcript is already computed; we still want to store it.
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
  }

  // -------------------------------------------------------------------------
  // 9. Update assessments with transcript results.
  //    - raw_transcript: the full transcript as-is
  //    - filler_word_ratio: calculated ratio
  //    - voice_completed_at: now
  //    - is_complete: true if MCQ is also done and valid
  //    - is_valid: true if is_complete and MCQ not invalidated
  // -------------------------------------------------------------------------
  const mcqAlsoDone = assessmentData?.mcq_completed_at != null;
  const mcqInvalidated = assessmentData?.mcq_invalidated === true;
  const isComplete = mcqAlsoDone;
  const isValid = isComplete && !mcqInvalidated;

  const assessmentUpdate: Record<string, unknown> = {
    raw_transcript: transcript,
    filler_word_ratio: fillerWordRatio,
    voice_completed_at: now,
    voice_job_id: jobId,
    voice_failed: false,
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
    return jsonResponse(
      {
        job_id: jobId,
        status: "completed",
        warning: "Transcript computed but assessment update failed.",
      },
      200
    );
  }

  console.info(
    `Job ${jobId} completed. transcript_length=${transcript.length}, ` +
    `filler_word_ratio=${fillerWordRatio.toFixed(4)}, ` +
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
        apikey: SUPABASE_SERVICE_ROLE_KEY,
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
      transcript_length: transcript.length,
      filler_word_ratio: fillerWordRatio,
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
  
  // Accept if the auth header contains the service role key OR if it's a valid
  // service_role JWT (the gateway already validated the JWT signature)
  let authorized = false;
  if (authHeader && expectedKey && authHeader.includes(expectedKey)) {
    authorized = true;
  }
  // Fallback: check if the JWT in the header has role=service_role
  if (!authorized && authHeader) {
    try {
      const token = authHeader.replace("Bearer ", "");
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.role === "service_role" && payload.ref === "qddgfxilizyqlybxrlsy") {
        authorized = true;
      }
    } catch {
      // Invalid JWT format — not authorized
    }
  }
  if (!authorized) {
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
