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
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DEEPGRAM_API_KEY = Deno.env.get("DEEPGRAM_API_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";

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

/**
 * Common filler words to detect in transcripts.
 */
const FILLER_WORDS = [
  'um', 'uh', 'er', 'ah', 'like', 'you know', 'basically',
  'actually', 'literally', 'right', 'so', 'well', 'I mean',
];

const HEDGE_WORDS = [
  'maybe', 'probably', 'possibly', 'perhaps', 'sort of', 'kind of',
  'i think', 'i guess', 'i suppose',
];

const OPENING_FILLER_PHRASES = [
  "that's a great question",
  "that is a great question",
  "great question",
  "good question",
  "thanks for the question",
  "thank you for the question",
];

const EMBEDDING_MODEL = "text-embedding-3-small";

interface DeepgramWord {
  word: string;
  start: number;
  end: number;
}

interface TranscriptionResult {
  transcript: string;
  words: DeepgramWord[];
}

interface TranscriptFeatures {
  transcript_word_count: number;
  unique_word_ratio: number;
  filler_word_ratio: number;
  first_person_ratio: number;
  numbers_mentioned: number;
  hedge_word_ratio: number;
  sentence_count: number;
  avg_sentence_length: number;
  sentence_length_variance: number;
  opening_filler: boolean;
  words_per_minute: number | null;
  pause_count: number;
  avg_pause_duration_ms: number | null;
  longest_pause_ms: number | null;
  pause_before_numbers: number;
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

function normaliseToken(token: string): string {
  return token.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

function extractWordTokens(transcript: string): string[] {
  return transcript
    .split(/\s+/)
    .map(normaliseToken)
    .filter(Boolean);
}

function countPhraseOccurrences(text: string, phrase: string): number {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = text.match(new RegExp(`\\b${escaped}\\b`, "gi"));
  return matches?.length ?? 0;
}

function isNumericToken(token: string): boolean {
  return /^[\$€£]?\d[\d,]*(?:\.\d+)?%?(?:[kKmMbB])?$/.test(token.replace(/[.,;:!?)]$/g, ""));
}

function splitSentences(transcript: string): string[] {
  const sentences = transcript
    .split(/[.!?]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.length > 0 ? sentences : (transcript.trim() ? [transcript.trim()] : []);
}

function calculateVariance(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
}

function extractTranscriptFeatures(transcript: string, timestampWords: DeepgramWord[]): TranscriptFeatures {
  const tokens = extractWordTokens(transcript);
  const wordCount = tokens.length;
  const denominator = Math.max(wordCount, 1);
  const lowerTranscript = transcript.toLowerCase();

  const uniqueWordRatio = wordCount > 0 ? new Set(tokens).size / wordCount : 0;
  const firstPersonCount = tokens.filter((token) => ["i", "me", "my", "mine"].includes(token)).length;
  const numbersMentioned = tokens.filter(isNumericToken).length;

  let hedgeCount = 0;
  for (const hedge of HEDGE_WORDS) {
    if (hedge.includes(" ")) {
      hedgeCount += countPhraseOccurrences(lowerTranscript, hedge);
    } else {
      hedgeCount += tokens.filter((token) => token === hedge).length;
    }
  }

  const sentences = splitSentences(transcript);
  const sentenceLengths = sentences.map((sentence) => extractWordTokens(sentence).length);
  const sentenceCount = sentences.length;
  const avgSentenceLength = sentenceLengths.length > 0
    ? sentenceLengths.reduce((sum, length) => sum + length, 0) / sentenceLengths.length
    : 0;
  const sentenceLengthVariance = calculateVariance(sentenceLengths);
  const firstSentence = (sentences[0] ?? "").toLowerCase();
  const openingFiller = OPENING_FILLER_PHRASES.some((phrase) => firstSentence.startsWith(phrase));

  const sortedWords = timestampWords
    .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end >= word.start)
    .sort((a, b) => a.start - b.start);

  let wordsPerMinute: number | null = null;
  let pauseCount = 0;
  let avgPauseDurationMs: number | null = null;
  let longestPauseMs: number | null = null;
  let pauseBeforeNumbers = 0;

  if (sortedWords.length > 0) {
    const firstStart = sortedWords[0].start;
    const lastEnd = sortedWords[sortedWords.length - 1].end;
    const durationSeconds = Math.max(lastEnd - firstStart, 0);
    wordsPerMinute = durationSeconds > 0 ? wordCount / (durationSeconds / 60) : null;

    const pauseDurationsMs: number[] = [];
    for (let i = 1; i < sortedWords.length; i++) {
      const gapSeconds = sortedWords[i].start - sortedWords[i - 1].end;
      if (gapSeconds > 0.5) {
        const gapMs = Math.round(gapSeconds * 1000);
        pauseDurationsMs.push(gapMs);
        if (isNumericToken(sortedWords[i].word)) pauseBeforeNumbers++;
      }
    }

    pauseCount = pauseDurationsMs.length;
    if (pauseDurationsMs.length > 0) {
      avgPauseDurationMs = pauseDurationsMs.reduce((sum, ms) => sum + ms, 0) / pauseDurationsMs.length;
      longestPauseMs = Math.max(...pauseDurationsMs);
    }
  }

  return {
    transcript_word_count: wordCount,
    unique_word_ratio: uniqueWordRatio,
    filler_word_ratio: calculateFillerWordRatio(transcript),
    first_person_ratio: firstPersonCount / denominator,
    numbers_mentioned: numbersMentioned,
    hedge_word_ratio: hedgeCount / denominator,
    sentence_count: sentenceCount,
    avg_sentence_length: avgSentenceLength,
    sentence_length_variance: sentenceLengthVariance,
    opening_filler: openingFiller,
    words_per_minute: wordsPerMinute,
    pause_count: pauseCount,
    avg_pause_duration_ms: avgPauseDurationMs,
    longest_pause_ms: longestPauseMs,
    pause_before_numbers: pauseBeforeNumbers,
  };
}

function parseEmbedding(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const numbers = value.map(Number).filter(Number.isFinite);
    return numbers.length > 0 ? numbers : null;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parseEmbedding(parsed);
    } catch {
      return null;
    }
  }
  return null;
}

function cosineSimilarity(a: number[] | null, b: number[] | null): number | null {
  if (!a || !b || a.length !== b.length || a.length === 0) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator > 0 ? dot / denominator : null;
}

async function generateEmbedding(text: string): Promise<number[] | null> {
  if (!OPENAI_API_KEY || !text.trim() || text === "[No speech detected in recording]") return null;

  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: text.slice(0, 12000),
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`OpenAI embedding API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as { data?: Array<{ embedding?: number[] }> };
  return data.data?.[0]?.embedding ?? null;
}

function buildMcqAnswersText(mcqBreakdown: unknown): string {
  if (!Array.isArray(mcqBreakdown)) return "";

  return mcqBreakdown
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const row = item as Record<string, unknown>;
      const answerKey = typeof row.candidate_answer === "string" ? row.candidate_answer.toLowerCase() : "";
      const answerText = typeof row[`option_${answerKey}`] === "string"
        ? row[`option_${answerKey}`] as string
        : "";
      const questionText = typeof row.question_text === "string" ? row.question_text : "";
      return `${questionText} ${answerText}`.trim();
    })
    .filter(Boolean)
    .join("\n");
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
): Promise<TranscriptionResult> {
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
            alternatives?: Array<{ transcript?: string; words?: DeepgramWord[] }>;
          }>;
        };
      };

      console.info(`Deepgram raw response (attempt ${attempt}): ${JSON.stringify(data).slice(0, 500)}`);

      const transcript =
        data?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
      const words =
        data?.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];

      console.info(`Deepgram transcript: "${transcript.slice(0, 200)}" (length: ${transcript.length})`);

      if (!transcript.trim()) {
        // Deepgram returned empty — use a placeholder.
        console.warn(`Deepgram returned empty transcript for ${filename} — using placeholder.`);
        return { transcript: "[No speech detected in recording]", words: [] };
      }

      return { transcript: transcript.trim(), words };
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
  let transcription: TranscriptionResult;

  try {
    transcription = await transcribeAudioWithRetry(audioBytes, audioFilename);
  } catch (err) {
    const errMsg = `Deepgram transcription failed for job ${jobId}: ${err instanceof Error ? err.message : String(err)}`;
    console.error(errMsg);
    captureException(err, { functionName: 'voice-scorer' });
    await handleJobFailure(serviceClient, jobId, candidateId, roleId, attemptCount, errMsg);
    return jsonResponse({ error: errMsg }, 500);
  }

  const { transcript, words: timestampWords } = transcription;
  console.info(`Transcription complete. Length: ${transcript.length} chars.`);

  // -------------------------------------------------------------------------
  // 5. Extract deterministic transcript features.
  // -------------------------------------------------------------------------
  const transcriptFeatures = extractTranscriptFeatures(transcript, timestampWords);
  const fillerWordRatio = transcriptFeatures.filler_word_ratio;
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
    .select("id, mcq_completed_at, mcq_invalidated, mcq_breakdown")
    .eq("candidate_id", candidateId)
    .eq("role_id", roleId)
    .single();

  if (assessmentFetchError || !assessmentData) {
    console.error(
      `Failed to fetch assessment for candidate ${candidateId}, role ${roleId}:`,
      assessmentFetchError?.message ?? "not found"
    );
  }

  let transcriptEmbedding: number[] | null = null;
  let transcriptJdSimilarity: number | null = null;
  let transcriptMcqConsistency: number | null = null;

  try {
    transcriptEmbedding = await generateEmbedding(transcript);

    if (transcriptEmbedding) {
      const { data: roleData, error: roleFetchError } = await serviceClient
        .from("roles")
        .select("jd_embedding")
        .eq("id", roleId)
        .single();

      if (roleFetchError) {
        console.warn("Failed to fetch role jd_embedding for transcript similarity:", roleFetchError.message);
      } else {
        transcriptJdSimilarity = cosineSimilarity(transcriptEmbedding, parseEmbedding(roleData?.jd_embedding));
      }

      const mcqAnswersText = buildMcqAnswersText((assessmentData as { mcq_breakdown?: unknown } | null)?.mcq_breakdown);
      if (mcqAnswersText) {
        const mcqEmbedding = await generateEmbedding(mcqAnswersText);
        transcriptMcqConsistency = cosineSimilarity(transcriptEmbedding, mcqEmbedding);
      }
    }
  } catch (err) {
    console.warn("Transcript embedding feature extraction failed (non-fatal):", err instanceof Error ? err.message : String(err));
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
    transcript_word_count: transcriptFeatures.transcript_word_count,
    unique_word_ratio: transcriptFeatures.unique_word_ratio,
    first_person_ratio: transcriptFeatures.first_person_ratio,
    numbers_mentioned: transcriptFeatures.numbers_mentioned,
    hedge_word_ratio: transcriptFeatures.hedge_word_ratio,
    sentence_count: transcriptFeatures.sentence_count,
    avg_sentence_length: transcriptFeatures.avg_sentence_length,
    sentence_length_variance: transcriptFeatures.sentence_length_variance,
    opening_filler: transcriptFeatures.opening_filler,
    transcript_jd_similarity: transcriptJdSimilarity,
    transcript_mcq_consistency: transcriptMcqConsistency,
    words_per_minute: transcriptFeatures.words_per_minute,
    pause_count: transcriptFeatures.pause_count,
    avg_pause_duration_ms: transcriptFeatures.avg_pause_duration_ms,
    longest_pause_ms: transcriptFeatures.longest_pause_ms,
    pause_before_numbers: transcriptFeatures.pause_before_numbers,
    transcript_features_extracted_at: now,
    voice_completed_at: now,
    voice_job_id: jobId,
    updated_at: now,
  };

  if (transcriptEmbedding) {
    assessmentUpdate.transcript_embedding = JSON.stringify(transcriptEmbedding);
    assessmentUpdate.transcript_embedding_model = EMBEDDING_MODEL;
  }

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
