/**
 * questions Edge Function
 *
 * Handles operations for the new questions table (platform + hirer_custom MCQs).
 *
 * Routes:
 *   GET    /questions?tags=X,Y&hirer_id=Z  — returns { custom: [...], platform: [...] }
 *   POST   /questions                       — creates hirer_custom question
 *   PATCH  /questions/:id/usage             — increments usage_count
 *   GET    /questions/mine?hirer_id=Z       — returns all hirer's custom questions
 *   DELETE /questions/:id                   — soft delete (sets status='rejected')
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------
function getHirerClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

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
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      ...securityHeaders(),
    },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Authentication helper
// ---------------------------------------------------------------------------
async function authenticateHirer(
  authHeader: string | null
): Promise<{ hirerId: string } | Response> {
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
    return jsonResponse({ error: "Forbidden. Only hirers can access questions." }, 403);
  }

  return { hirerId: hirerData.id as string };
}

// ---------------------------------------------------------------------------
// Route: GET /questions?tags=X,Y&hirer_id=Z
// Returns { custom: [...], platform: [...] }
// ---------------------------------------------------------------------------
async function handleGetQuestions(url: URL, hirerId: string): Promise<Response> {
  const tagsParam = url.searchParams.get("tags");
  const hirerIdParam = url.searchParams.get("hirer_id") || hirerId;

  if (!tagsParam || tagsParam.trim().length === 0) {
    return jsonResponse({ custom: [], platform: [] }, 200);
  }

  const tags = tagsParam.split(",").map(t => t.trim()).filter(Boolean);
  if (tags.length === 0) {
    return jsonResponse({ custom: [], platform: [] }, 200);
  }

  const serviceClient = getServiceClient();

  // Custom questions: hirer's own with status IN ('approved', 'pending_review'), matching ANY tag
  const { data: custom, error: customErr } = await serviceClient
    .from("questions")
    .select("*")
    .eq("source", "hirer_custom")
    .eq("hirer_id", hirerIdParam)
    .in("status", ["approved", "pending_review"])
    .overlaps("tags", tags)
    .order("usage_count", { ascending: false });

  if (customErr) {
    console.error("questions custom fetch error:", customErr.message);
    captureException(customErr, { functionName: "questions" });
  }

  // Platform questions: source='platform' AND status='active', matching ANY tag
  const { data: platform, error: platformErr } = await serviceClient
    .from("questions")
    .select("*")
    .eq("source", "platform")
    .eq("status", "active")
    .overlaps("tags", tags)
    .order("usage_count", { ascending: false });

  if (platformErr) {
    console.error("questions platform fetch error:", platformErr.message);
    captureException(platformErr, { functionName: "questions" });
  }

  return jsonResponse({
    custom: custom ?? [],
    platform: platform ?? [],
  }, 200);
}

// ---------------------------------------------------------------------------
// Route: GET /questions/mine?hirer_id=Z
// Returns all hirer's custom questions
// ---------------------------------------------------------------------------
async function handleGetMine(url: URL, hirerId: string): Promise<Response> {
  const hirerIdParam = url.searchParams.get("hirer_id") || hirerId;

  const serviceClient = getServiceClient();
  const { data, error } = await serviceClient
    .from("questions")
    .select("*")
    .eq("source", "hirer_custom")
    .eq("hirer_id", hirerIdParam)
    .neq("status", "rejected")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("questions mine fetch error:", error.message);
    captureException(error, { functionName: "questions" });
    return jsonResponse({ error: "Failed to fetch questions." }, 500);
  }

  return jsonResponse(data ?? [], 200);
}

// ---------------------------------------------------------------------------
// Route: POST /questions — creates hirer_custom question
// ---------------------------------------------------------------------------
async function handleCreateQuestion(req: Request, hirerId: string): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const { text, option_a, option_b, option_c, option_d, correct_answer, tags } = body as {
    text?: string;
    option_a?: string;
    option_b?: string;
    option_c?: string;
    option_d?: string;
    correct_answer?: string;
    tags?: string[];
  };

  // Validate required fields
  if (!text || !option_a || !option_b || !option_c || !option_d || !correct_answer || !tags || tags.length === 0) {
    return jsonResponse({ error: "All fields (text, option_a, option_b, option_c, option_d, correct_answer, tags) are required." }, 400);
  }

  if (!["A", "B", "C", "D"].includes(correct_answer)) {
    return jsonResponse({ error: "correct_answer must be one of: A, B, C, D." }, 400);
  }

  const serviceClient = getServiceClient();
  const { data, error } = await serviceClient
    .from("questions")
    .insert({
      text: text.trim(),
      option_a: option_a.trim(),
      option_b: option_b.trim(),
      option_c: option_c.trim(),
      option_d: option_d.trim(),
      correct_answer,
      tags,
      source: "hirer_custom",
      hirer_id: hirerId,
      status: "pending_review",
    })
    .select("*")
    .single();

  if (error || !data) {
    console.error("questions insert error:", error?.message);
    captureException(error, { functionName: "questions" });
    return jsonResponse({ error: "Failed to create question." }, 500);
  }

  return jsonResponse(data, 201);
}

// ---------------------------------------------------------------------------
// Route: PATCH /questions/:id/usage — increments usage_count
// ---------------------------------------------------------------------------
async function handleIncrementUsage(questionId: string): Promise<Response> {
  const serviceClient = getServiceClient();

  const { error } = await serviceClient.rpc("increment_question_usage", { question_id: questionId });

  // Fallback: if RPC doesn't exist, do manual increment
  if (error) {
    const { data: existing } = await serviceClient
      .from("questions")
      .select("usage_count")
      .eq("id", questionId)
      .single();

    if (!existing) {
      return jsonResponse({ error: "Question not found." }, 404);
    }

    const { error: updateErr } = await serviceClient
      .from("questions")
      .update({ usage_count: (existing.usage_count || 0) + 1 })
      .eq("id", questionId);

    if (updateErr) {
      console.error("questions usage increment error:", updateErr.message);
      captureException(updateErr, { functionName: "questions" });
      return jsonResponse({ error: "Failed to increment usage." }, 500);
    }
  }

  return jsonResponse({ message: "Usage incremented." }, 200);
}

// ---------------------------------------------------------------------------
// Route: DELETE /questions/:id — soft delete (sets status='rejected')
// ---------------------------------------------------------------------------
async function handleDeleteQuestion(questionId: string, hirerId: string): Promise<Response> {
  const serviceClient = getServiceClient();

  // Verify ownership
  const { data: existing, error: lookupErr } = await serviceClient
    .from("questions")
    .select("id, hirer_id")
    .eq("id", questionId)
    .single();

  if (lookupErr || !existing) {
    return jsonResponse({ error: "Question not found." }, 404);
  }

  if (existing.hirer_id !== hirerId) {
    return jsonResponse({ error: "Forbidden. You can only delete your own questions." }, 403);
  }

  const { error: updateErr } = await serviceClient
    .from("questions")
    .update({ status: "rejected" })
    .eq("id", questionId);

  if (updateErr) {
    console.error("questions soft delete error:", updateErr.message);
    captureException(updateErr, { functionName: "questions" });
    return jsonResponse({ error: "Failed to delete question." }, 500);
  }

  return jsonResponse({ message: "Question deleted." }, 200);
}

// ---------------------------------------------------------------------------
// Route parser
// ---------------------------------------------------------------------------
function parsePath(pathname: string): { route: string; id?: string } {
  const parts = pathname.replace(/^\/+/, "").split("/");

  // Find "questions" segment
  let questionsIdx = -1;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === "questions") {
      questionsIdx = i;
      break;
    }
  }

  if (questionsIdx === -1) {
    return { route: "not_found" };
  }

  const remaining = parts.slice(questionsIdx + 1);

  // GET /questions/mine
  if (remaining[0] === "mine") {
    return { route: "mine" };
  }

  // PATCH /questions/:id/usage
  if (remaining.length === 2 && remaining[1] === "usage") {
    return { route: "usage", id: remaining[0] };
  }

  // DELETE /questions/:id or GET /questions
  if (remaining.length === 1 && remaining[0].length > 0) {
    return { route: "single", id: remaining[0] };
  }

  return { route: "list" };
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  // Authenticate
  const authResult = await authenticateHirer(req.headers.get("Authorization"));
  if (authResult instanceof Response) {
    return authResult;
  }
  const { hirerId } = authResult;

  const url = new URL(req.url);
  const parsed = parsePath(url.pathname);

  switch (req.method) {
    case "GET": {
      if (parsed.route === "mine") {
        return handleGetMine(url, hirerId);
      }
      return handleGetQuestions(url, hirerId);
    }

    case "POST": {
      return handleCreateQuestion(req, hirerId);
    }

    case "PATCH": {
      if (parsed.route === "usage" && parsed.id) {
        return handleIncrementUsage(parsed.id);
      }
      return jsonResponse({ error: "Not found." }, 404);
    }

    case "DELETE": {
      if (parsed.route === "single" && parsed.id) {
        return handleDeleteQuestion(parsed.id, hirerId);
      }
      return jsonResponse({ error: "Question ID required." }, 400);
    }

    default:
      return jsonResponse({ error: "Method not allowed." }, 405);
  }
});
