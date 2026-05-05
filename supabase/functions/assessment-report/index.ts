/**
 * assessment-report Edge Function
 *
 * POST /assessment-report — authenticated (requires Authorization: Bearer <candidate-jwt>)
 *
 * Logs a technical issue report for a specific role assessment.
 * Only technical faults qualify — not scoring appeals.
 *
 * Requirements: 31.19, 31.20, 31.21, 31.22
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function getCandidateClient(authHeader: string) {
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

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", ...securityHeaders() },
  });
}

function corsHeaders() {
  return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders() });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return jsonResponse({ error: "Unauthorized." }, 401);

  const candidateClient = getCandidateClient(authHeader);
  const { data: { user }, error: authError } = await candidateClient.auth.getUser();
  if (authError || !user) return jsonResponse({ error: "Unauthorized." }, 401);

  const serviceClient = getServiceClient();
  const { data: candidateData } = await serviceClient
    .from("candidates").select("id").eq("auth_user_id", user.id).single();
  if (!candidateData) return jsonResponse({ error: "Candidate not found." }, 403);

  let body: unknown;
  try { body = await req.json(); } catch { return jsonResponse({ error: "Invalid JSON." }, 400); }

  const { role_id, assessment_id, issue_description } = body as Record<string, unknown>;

  if (typeof role_id !== "string" || typeof assessment_id !== "string" || typeof issue_description !== "string") {
    return jsonResponse({ error: "role_id, assessment_id, and issue_description are required." }, 400);
  }

  if (issue_description.trim().length < 10) {
    return jsonResponse({ error: "Please provide a more detailed description of the issue." }, 400);
  }

  // Verify the assessment belongs to this candidate
  const { data: assessment } = await serviceClient
    .from("assessments")
    .select("id")
    .eq("id", assessment_id)
    .eq("candidate_id", candidateData.id)
    .eq("role_id", role_id)
    .single();

  if (!assessment) return jsonResponse({ error: "Assessment not found." }, 404);

  // Insert the report
  const { error: insertError } = await serviceClient.from("assessment_reports").insert({
    candidate_id: candidateData.id,
    role_id,
    assessment_id,
    issue_description: issue_description.trim(),
  });

  if (insertError) {
    console.error("assessment_reports insert error:", insertError.message);
    captureException(insertError, { functionName: 'assessment-report' });
    return jsonResponse({ error: "Failed to submit report." }, 500);
  }

  // Log to audit_logs
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);
  await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: candidateData.id,
    action_type: "assessment_report_submitted",
    target_entity_id: assessment_id,
    metadata: { role_id, assessment_id, candidate_id: candidateData.id },
    expires_at: expiresAt.toISOString(),
  }).catch((e: Error) => console.warn("audit log failed:", e.message));

  return jsonResponse({
    message: "We have received your report and will review within 48 hours. If a technical issue is confirmed your assessment will be reset.",
  }, 201);
});
