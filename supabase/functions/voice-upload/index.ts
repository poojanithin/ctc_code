/**
 * voice-upload Edge Function
 *
 * POST /voice-upload (multipart/form-data)
 *
 * Form fields:
 *   - audio:         File   — the audio recording
 *   - assessment_id: string — the assessment this recording belongs to
 *   - role_id:       string — the role being assessed
 *
 * Flow:
 *   1. Authenticate candidate (JWT)
 *   2. Validate file type — accept only audio MIME types; reject all others with 400
 *   3. Validate assessment_id and role_id are present
 *   4. Verify the assessment belongs to this candidate and is not already voice-completed
 *   5. Upload audio to Supabase Storage bucket "voice-recordings" at
 *      {candidate_id}/{assessment_id}/{timestamp}.{ext}
 *   6. Insert a voice_score_jobs row (status = 'queued')
 *   7. Update assessments row: set voice_job_id = new job id
 *   8. Return 202 { job_id, status: 'queued', message }
 *
 * The database webhook (task 1.4) automatically triggers the voice-scorer Edge
 * Function when the voice_score_jobs row is inserted.
 *
 * All DB operations and storage uploads use the service role client (bypasses RLS).
 *
 * Requirements: 4.3, 18.3
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from "../_shared/rate-limiter.ts";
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

/** Storage bucket for voice recordings. Requirement 4.3 */
const VOICE_RECORDINGS_BUCKET = "voice-recordings";

/**
 * Accepted audio MIME types. Requirement 18.3 — only audio files accepted.
 * Covers the common formats a mobile browser/app may produce.
 */
const ACCEPTED_AUDIO_MIME_TYPES = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/x-m4a",
]);

/**
 * Map from MIME type to file extension for storage path construction.
 */
const MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-m4a": "m4a",
};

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
 * Used for all DB reads/writes and storage uploads.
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

/**
 * Derive a file extension from a MIME type.
 * Falls back to "bin" for any unrecognised type (should not happen after
 * MIME validation, but guards against future additions).
 */
function extFromMime(mimeType: string): string {
  return MIME_TO_EXT[mimeType] ?? "bin";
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
  const {
    data: { user },
    error: authError,
  } = await candidateClient.auth.getUser();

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
    return jsonResponse(
      { error: "Forbidden. Only candidates can upload voice recordings." },
      403
    );
  }

  return { candidateId: candidateData.id as string };
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Authenticate candidate (JWT)
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  const authResult = await authenticateCandidate(authHeader);
  if (authResult instanceof Response) {
    return authResult;
  }

  const { candidateId } = authResult;

  // -------------------------------------------------------------------------
  // Rate limit: 5 uploads / hour / candidate — Requirement 18.1
  // -------------------------------------------------------------------------
  const serviceClientForRL = getServiceClient();
  const rlResult = await checkRateLimit(serviceClientForRL, candidateId, RATE_LIMITS.voice_upload);
  if (!rlResult.allowed) return rateLimitResponse(rlResult);

  // -------------------------------------------------------------------------
  // 2. Parse multipart/form-data
  // -------------------------------------------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonResponse({ error: "Request must be multipart/form-data." }, 400);
  }

  // -------------------------------------------------------------------------
  // 3. Validate assessment_id and role_id are present
  // -------------------------------------------------------------------------
  const assessmentId = formData.get("assessment_id");
  const roleId = formData.get("role_id");

  if (!assessmentId || typeof assessmentId !== "string" || assessmentId.trim().length === 0) {
    return jsonResponse({ error: "assessment_id is required." }, 400);
  }

  if (!roleId || typeof roleId !== "string" || roleId.trim().length === 0) {
    return jsonResponse({ error: "role_id is required." }, 400);
  }

  // -------------------------------------------------------------------------
  // 4. Validate audio file — Requirement 18.3
  //    Accept only audio MIME types; reject all others with 400.
  // -------------------------------------------------------------------------
  const audioFile = formData.get("audio");

  if (!audioFile || !(audioFile instanceof File)) {
    return jsonResponse({ error: "audio file is required." }, 400);
  }

  // Normalise MIME type: strip parameters (e.g. "audio/webm; codecs=opus" → "audio/webm")
  const rawMime = audioFile.type ?? "";
  const mimeType = rawMime.split(";")[0].trim().toLowerCase();

  if (!ACCEPTED_AUDIO_MIME_TYPES.has(mimeType)) {
    return jsonResponse({ error: "Only audio files are accepted." }, 400);
  }

  // -------------------------------------------------------------------------
  // 5. Verify the assessment belongs to this candidate and is not already
  //    voice-completed. Requirement 4.3
  // -------------------------------------------------------------------------
  const serviceClient = getServiceClient();

  const { data: assessmentData, error: assessmentError } = await serviceClient
    .from("assessments")
    .select("id, candidate_id, role_id, voice_completed_at, voice_job_id")
    .eq("id", assessmentId.trim())
    .single();

  if (assessmentError || !assessmentData) {
    return jsonResponse({ error: "Assessment not found." }, 404);
  }

  if (assessmentData.candidate_id !== candidateId) {
    return jsonResponse(
      { error: "Forbidden. This assessment does not belong to you." },
      403
    );
  }

  if (assessmentData.voice_completed_at !== null) {
    return jsonResponse(
      { error: "Voice assessment already completed for this role." },
      409
    );
  }

  // Verify the role_id in the form matches the assessment's role_id
  if (assessmentData.role_id !== roleId.trim()) {
    return jsonResponse(
      { error: "role_id does not match the assessment." },
      400
    );
  }

  // -------------------------------------------------------------------------
  // 6. Upload audio file to Supabase Storage
  //    Path: {candidate_id}/{assessment_id}/{timestamp}.{ext}
  //    Requirement 4.3, 23.2
  // -------------------------------------------------------------------------
  const ext = extFromMime(mimeType);
  const timestamp = Date.now();
  const storagePath = `${candidateId}/${assessmentId.trim()}/${timestamp}.${ext}`;

  const audioBuffer = await audioFile.arrayBuffer();

  const { error: uploadError } = await serviceClient.storage
    .from(VOICE_RECORDINGS_BUCKET)
    .upload(storagePath, audioBuffer, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadError) {
    console.error("Storage upload error:", uploadError.message);
    captureException(uploadError, { functionName: 'voice-upload' });
    return jsonResponse({ error: "Failed to upload audio file." }, 500);
  }

  // -------------------------------------------------------------------------
  // 7. Insert a voice_score_jobs row with status = 'queued'
  //    The database webhook (task 1.4) will fire the voice-scorer Edge Function
  //    automatically on INSERT. Requirement 4.3
  // -------------------------------------------------------------------------
  const { data: jobData, error: jobInsertError } = await serviceClient
    .from("voice_score_jobs")
    .insert({
      candidate_id: candidateId,
      role_id: roleId.trim(),
      audio_storage_path: storagePath,
      status: "queued",
    })
    .select("id")
    .single();

  if (jobInsertError || !jobData) {
    console.error("voice_score_jobs insert error:", jobInsertError?.message);
    captureException(jobInsertError, { functionName: 'voice-upload' });

    // Best-effort cleanup: remove the uploaded file so storage is not orphaned
    await serviceClient.storage
      .from(VOICE_RECORDINGS_BUCKET)
      .remove([storagePath]);

    return jsonResponse({ error: "Failed to enqueue voice scoring job." }, 500);
  }

  const jobId: string = jobData.id;

  // -------------------------------------------------------------------------
  // 8. Update assessments row: set voice_job_id = new job id.
  //    voice_completed_at will be set by the voice-scorer after transcription.
  //    Requirement 4.3
  // -------------------------------------------------------------------------
  const { error: assessmentUpdateError } = await serviceClient
    .from("assessments")
    .update({
      voice_job_id: jobId,
      voice_failed: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", assessmentId.trim());

  if (assessmentUpdateError) {
    console.error("assessments update error:", assessmentUpdateError.message);
    console.warn(
      `voice_job_id not linked to assessment ${assessmentId}. Job ${jobId} is still queued.`
    );
  }

  // -------------------------------------------------------------------------
  // 9. Fire-and-forget: call voice-scorer to process the job immediately.
  //    The DB trigger/pg_cron fallback may not be configured, so we invoke
  //    the voice-scorer directly. This is non-blocking.
  // -------------------------------------------------------------------------
  const voiceScorerUrl = `${SUPABASE_URL}/functions/v1/voice-scorer`;
  const scorerInvocation = fetch(voiceScorerUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({ job_id: jobId }),
  }).then((res) => {
    console.info(`voice-scorer invoked for job ${jobId}, status: ${res.status}`);
  }).catch((err) => {
    console.warn(`voice-scorer invocation failed (non-fatal) for job ${jobId}:`, err instanceof Error ? err.message : String(err));
  });

  const edgeRuntime = globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  };
  if (edgeRuntime.EdgeRuntime?.waitUntil) {
    edgeRuntime.EdgeRuntime.waitUntil(scorerInvocation);
  }

  // -------------------------------------------------------------------------
  // 10. Return 202 Accepted
  //    Requirement 4.3
  // -------------------------------------------------------------------------
  return jsonResponse(
    {
      job_id: jobId,
      status: "queued",
      message: "Voice recording uploaded. Scoring in progress.",
    },
    202
  );
});
