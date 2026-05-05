/**
 * question-bank Edge Function
 *
 * Handles CRUD operations for MCQ questions (question_bank table) and
 * voice questions (voice_questions table). All operations require hirer
 * authentication via JWT.
 *
 * Routes (determined by HTTP method + URL path):
 *
 *   POST   /question-bank/mcq          — create MCQ question
 *   PUT    /question-bank/mcq/:id      — update MCQ question
 *   DELETE /question-bank/mcq/:id      — delete MCQ question
 *   GET    /question-bank/mcq          — list MCQ questions (?tag= optional)
 *
 *   POST   /question-bank/voice        — create voice question
 *   PUT    /question-bank/voice/:id    — update voice question
 *   DELETE /question-bank/voice/:id    — delete voice question
 *   GET    /question-bank/voice        — list voice questions (?tag= optional)
 *
 * Requirements: 11.1, 11.2, 11.3, 11.4, 11.5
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
// Valid correct_answer values — must match DB CHECK constraint
// ---------------------------------------------------------------------------
const VALID_CORRECT_ANSWERS = ["A", "B", "C", "D"] as const;
type CorrectAnswer = (typeof VALID_CORRECT_ANSWERS)[number];

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

/**
 * Hirer-scoped client — uses the anon key + the caller's JWT.
 * RLS policies on question_bank and voice_questions enforce that the hirer
 * can only read/write their own rows.
 */
function getHirerClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Service-role client — bypasses RLS.
 * Used only for the active-role check (needs to join role_questions/
 * role_voice_questions → roles) and for looking up the hirer record.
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

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// ---------------------------------------------------------------------------
// Authentication helper — verifies JWT and resolves hirer_id
// ---------------------------------------------------------------------------

async function authenticateHirer(
  authHeader: string | null
): Promise<{ hirerId: string; hirerClient: ReturnType<typeof getHirerClient> } | Response> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const hirerClient = getHirerClient(authHeader);
  const { data: { user }, error: authError } = await hirerClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();
  const { data: hirerData, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirerData) {
    return jsonResponse({ error: "Forbidden. Only hirers can manage questions." }, 403);
  }

  return { hirerId: hirerData.id as string, hirerClient };
}

// ---------------------------------------------------------------------------
// MCQ question handlers
// ---------------------------------------------------------------------------

interface McqBody {
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: CorrectAnswer;
  tag: string;
}

/**
 * Validate MCQ question body — all fields required and non-empty.
 * Requirement 11.2
 */
function validateMcqBody(raw: unknown): { valid: true; body: McqBody } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  const requiredStringFields: (keyof McqBody)[] = [
    "question_text",
    "option_a",
    "option_b",
    "option_c",
    "option_d",
    "tag",
  ];

  for (const field of requiredStringFields) {
    if (!isNonEmptyString(body[field])) {
      return { valid: false, error: `${field} must be a non-empty string.` };
    }
  }

  if (!VALID_CORRECT_ANSWERS.includes(body.correct_answer as CorrectAnswer)) {
    return {
      valid: false,
      error: `correct_answer must be one of: ${VALID_CORRECT_ANSWERS.join(", ")}.`,
    };
  }

  return { valid: true, body: body as unknown as McqBody };
}

/**
 * POST /question-bank/mcq — create MCQ question
 * Requirement 11.2, 11.3
 */
async function handleCreateMcq(
  req: Request,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateMcqBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const body = validation.body;

  // Insert using hirer-scoped client — RLS enforces hirer_id ownership
  const { data, error } = await hirerClient
    .from("question_bank")
    .insert({
      hirer_id: hirerId,
      question_text: body.question_text.trim(),
      option_a: body.option_a.trim(),
      option_b: body.option_b.trim(),
      option_c: body.option_c.trim(),
      option_d: body.option_d.trim(),
      correct_answer: body.correct_answer,
      tag: body.tag.trim(),
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("question_bank insert error:", error?.message);
    captureException(error, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to save question." }, 500);
  }

  return jsonResponse({ question_id: data.id, message: "Question saved." }, 201);
}

/**
 * PUT /question-bank/mcq/:id — update MCQ question
 * Requirement 11.4 — propagate to future assessments only (completed assessments
 * are not mutated; they store scores, not question snapshots, so updating the
 * question_bank row naturally affects only future assessments).
 */
async function handleUpdateMcq(
  req: Request,
  questionId: string,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateMcqBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const body = validation.body;

  // Verify ownership — hirer-scoped client + RLS will reject if not owner,
  // but we check explicitly to return a clear 404 vs 403.
  const serviceClient = getServiceClient();
  const { data: existing, error: lookupError } = await serviceClient
    .from("question_bank")
    .select("id")
    .eq("id", questionId)
    .eq("hirer_id", hirerId)
    .single();

  if (lookupError || !existing) {
    return jsonResponse({ error: "Question not found." }, 404);
  }

  // Update using hirer-scoped client — RLS enforces ownership
  const { error: updateError } = await hirerClient
    .from("question_bank")
    .update({
      question_text: body.question_text.trim(),
      option_a: body.option_a.trim(),
      option_b: body.option_b.trim(),
      option_c: body.option_c.trim(),
      option_d: body.option_d.trim(),
      correct_answer: body.correct_answer,
      tag: body.tag.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", questionId);

  if (updateError) {
    console.error("question_bank update error:", updateError.message);
    captureException(updateError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to update question." }, 500);
  }

  return jsonResponse({ message: "Question updated." }, 200);
}

/**
 * DELETE /question-bank/mcq/:id — delete MCQ question
 * Requirement 11.5 — block deletion if attached to an active role.
 */
async function handleDeleteMcq(
  questionId: string,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  const serviceClient = getServiceClient();

  // Verify ownership
  const { data: existing, error: lookupError } = await serviceClient
    .from("question_bank")
    .select("id")
    .eq("id", questionId)
    .eq("hirer_id", hirerId)
    .single();

  if (lookupError || !existing) {
    return jsonResponse({ error: "Question not found." }, 404);
  }

  // Check if attached to any active role — service role needed to join
  // role_questions → roles (RLS would block cross-table join for hirer client)
  const { data: activeRoleLinks, error: activeRoleError } = await serviceClient
    .from("role_questions")
    .select("role_id, roles!inner(id, is_active)")
    .eq("question_id", questionId)
    .eq("roles.is_active", true);

  if (activeRoleError) {
    console.error("active role check error:", activeRoleError.message);
    captureException(activeRoleError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to check active roles." }, 500);
  }

  if (activeRoleLinks && activeRoleLinks.length > 0) {
    const activeRoleIds = activeRoleLinks.map(
      (row: { role_id: string }) => row.role_id
    );
    return jsonResponse(
      {
        error:
          "This question is attached to an active role. Remove it from the role before deleting.",
        active_role_ids: activeRoleIds,
      },
      409
    );
  }

  // Safe to delete — hirer-scoped client (RLS enforces ownership)
  const { error: deleteError } = await hirerClient
    .from("question_bank")
    .delete()
    .eq("id", questionId);

  if (deleteError) {
    console.error("question_bank delete error:", deleteError.message);
    captureException(deleteError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to delete question." }, 500);
  }

  return jsonResponse({ message: "Question deleted." }, 200);
}

/**
 * GET /question-bank/mcq — list MCQ questions for this hirer
 * Requirement 11.1, 11.6 — optional ?tag= filter
 */
async function handleListMcq(
  url: URL,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  const tag = url.searchParams.get("tag");

  let query = hirerClient
    .from("question_bank")
    .select("id, question_text, option_a, option_b, option_c, option_d, correct_answer, tag, created_at, updated_at")
    .order("created_at", { ascending: false });

  if (tag && tag.trim().length > 0) {
    query = query.eq("tag", tag.trim());
  }

  const { data, error } = await query;

  if (error) {
    console.error("question_bank list error:", error.message);
    captureException(error, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to fetch questions." }, 500);
  }

  return jsonResponse(data ?? [], 200);
}

// ---------------------------------------------------------------------------
// Voice question handlers
// ---------------------------------------------------------------------------

interface VoiceBody {
  question_text: string;
  tag: string;
}

/**
 * Validate voice question body — question_text and tag required.
 */
function validateVoiceBody(raw: unknown): { valid: true; body: VoiceBody } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  if (!isNonEmptyString(body.question_text)) {
    return { valid: false, error: "question_text must be a non-empty string." };
  }

  if (!isNonEmptyString(body.tag)) {
    return { valid: false, error: "tag must be a non-empty string." };
  }

  return { valid: true, body: body as unknown as VoiceBody };
}

/**
 * POST /question-bank/voice — create voice question
 */
async function handleCreateVoice(
  req: Request,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateVoiceBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const body = validation.body;

  const { data, error } = await hirerClient
    .from("voice_questions")
    .insert({
      hirer_id: hirerId,
      question_text: body.question_text.trim(),
      tag: body.tag.trim(),
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("voice_questions insert error:", error?.message);
    captureException(error, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to save voice question." }, 500);
  }

  return jsonResponse({ question_id: data.id, message: "Voice question saved." }, 201);
}

/**
 * PUT /question-bank/voice/:id — update voice question
 */
async function handleUpdateVoice(
  req: Request,
  questionId: string,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateVoiceBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const body = validation.body;

  // Verify ownership
  const serviceClient = getServiceClient();
  const { data: existing, error: lookupError } = await serviceClient
    .from("voice_questions")
    .select("id")
    .eq("id", questionId)
    .eq("hirer_id", hirerId)
    .single();

  if (lookupError || !existing) {
    return jsonResponse({ error: "Voice question not found." }, 404);
  }

  const { error: updateError } = await hirerClient
    .from("voice_questions")
    .update({
      question_text: body.question_text.trim(),
      tag: body.tag.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", questionId);

  if (updateError) {
    console.error("voice_questions update error:", updateError.message);
    captureException(updateError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to update voice question." }, 500);
  }

  return jsonResponse({ message: "Voice question updated." }, 200);
}

/**
 * DELETE /question-bank/voice/:id — delete voice question
 * Blocks deletion if attached to an active role.
 */
async function handleDeleteVoice(
  questionId: string,
  hirerId: string,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  const serviceClient = getServiceClient();

  // Verify ownership
  const { data: existing, error: lookupError } = await serviceClient
    .from("voice_questions")
    .select("id")
    .eq("id", questionId)
    .eq("hirer_id", hirerId)
    .single();

  if (lookupError || !existing) {
    return jsonResponse({ error: "Voice question not found." }, 404);
  }

  // Check if attached to any active role
  const { data: activeRoleLinks, error: activeRoleError } = await serviceClient
    .from("role_voice_questions")
    .select("role_id, roles!inner(id, is_active)")
    .eq("voice_question_id", questionId)
    .eq("roles.is_active", true);

  if (activeRoleError) {
    console.error("active role check error (voice):", activeRoleError.message);
    captureException(activeRoleError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to check active roles." }, 500);
  }

  if (activeRoleLinks && activeRoleLinks.length > 0) {
    const activeRoleIds = activeRoleLinks.map(
      (row: { role_id: string }) => row.role_id
    );
    return jsonResponse(
      {
        error:
          "This question is attached to an active role. Remove it from the role before deleting.",
        active_role_ids: activeRoleIds,
      },
      409
    );
  }

  // Safe to delete
  const { error: deleteError } = await hirerClient
    .from("voice_questions")
    .delete()
    .eq("id", questionId);

  if (deleteError) {
    console.error("voice_questions delete error:", deleteError.message);
    captureException(deleteError, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to delete voice question." }, 500);
  }

  return jsonResponse({ message: "Voice question deleted." }, 200);
}

/**
 * GET /question-bank/voice — list voice questions for this hirer
 * Optional ?tag= filter.
 */
async function handleListVoice(
  url: URL,
  hirerClient: ReturnType<typeof getHirerClient>
): Promise<Response> {
  const tag = url.searchParams.get("tag");

  let query = hirerClient
    .from("voice_questions")
    .select("id, question_text, tag, created_at, updated_at")
    .order("created_at", { ascending: false });

  if (tag && tag.trim().length > 0) {
    query = query.eq("tag", tag.trim());
  }

  const { data, error } = await query;

  if (error) {
    console.error("voice_questions list error:", error.message);
    captureException(error, { functionName: 'question-bank' });
    return jsonResponse({ error: "Failed to fetch voice questions." }, 500);
  }

  return jsonResponse(data ?? [], 200);
}

// ---------------------------------------------------------------------------
// Route parser
// ---------------------------------------------------------------------------

/**
 * Parse the URL path to determine the question type and optional question ID.
 *
 * Expected path patterns (Supabase Edge Functions strip the function name prefix):
 *   /mcq          → { type: "mcq", id: null }
 *   /mcq/:id      → { type: "mcq", id: "<uuid>" }
 *   /voice        → { type: "voice", id: null }
 *   /voice/:id    → { type: "voice", id: "<uuid>" }
 *
 * The full URL path will be something like:
 *   /question-bank/mcq
 *   /question-bank/mcq/some-uuid
 *   /question-bank/voice
 *   /question-bank/voice/some-uuid
 */
function parsePath(pathname: string): { type: "mcq" | "voice"; id: string | null } | null {
  // Normalise: strip leading slash and split
  const parts = pathname.replace(/^\/+/, "").split("/");

  // Find the segment after "question-bank" (or treat the path as relative)
  // Supabase may invoke the function with the full path or just the suffix.
  // We look for "mcq" or "voice" anywhere in the path segments.
  let typeIndex = -1;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === "mcq" || parts[i] === "voice") {
      typeIndex = i;
      break;
    }
  }

  if (typeIndex === -1) {
    return null;
  }

  const type = parts[typeIndex] as "mcq" | "voice";
  const id = parts[typeIndex + 1] ?? null;

  return { type, id: id && id.length > 0 ? id : null };
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  const url = new URL(req.url);
  const route = parsePath(url.pathname);

  if (!route) {
    return jsonResponse({ error: "Not found." }, 404);
  }

  // All operations require hirer authentication
  const authResult = await authenticateHirer(req.headers.get("Authorization"));
  if (authResult instanceof Response) {
    return authResult;
  }

  const { hirerId, hirerClient } = authResult;

  // ---------------------------------------------------------------------------
  // Route to the appropriate handler
  // ---------------------------------------------------------------------------

  if (route.type === "mcq") {
    switch (req.method) {
      case "GET":
        return handleListMcq(url, hirerClient);

      case "POST":
        return handleCreateMcq(req, hirerId, hirerClient);

      case "PUT": {
        if (!route.id) {
          return jsonResponse({ error: "Question ID is required for PUT." }, 400);
        }
        return handleUpdateMcq(req, route.id, hirerId, hirerClient);
      }

      case "DELETE": {
        if (!route.id) {
          return jsonResponse({ error: "Question ID is required for DELETE." }, 400);
        }
        return handleDeleteMcq(route.id, hirerId, hirerClient);
      }

      default:
        return jsonResponse({ error: "Method not allowed." }, 405);
    }
  }

  if (route.type === "voice") {
    switch (req.method) {
      case "GET":
        return handleListVoice(url, hirerClient);

      case "POST":
        return handleCreateVoice(req, hirerId, hirerClient);

      case "PUT": {
        if (!route.id) {
          return jsonResponse({ error: "Question ID is required for PUT." }, 400);
        }
        return handleUpdateVoice(req, route.id, hirerId, hirerClient);
      }

      case "DELETE": {
        if (!route.id) {
          return jsonResponse({ error: "Question ID is required for DELETE." }, 400);
        }
        return handleDeleteVoice(route.id, hirerId, hirerClient);
      }

      default:
        return jsonResponse({ error: "Method not allowed." }, 405);
    }
  }

  return jsonResponse({ error: "Not found." }, 404);
});
