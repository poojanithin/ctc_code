/**
 * validate-invite Edge Function
 *
 * POST /validate-invite
 * Body: { token: string, email: string }
 *
 * Validates an invite token for hirer signup:
 *   - Token exists
 *   - Token not expired
 *   - Token not already used
 *   - If token has email binding, email must match
 *
 * On success: marks token as used, returns { valid: true }
 * On failure: returns { valid: false, error: string }
 *
 * Called by the auth page during signup (before supabase.auth.signUp).
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders() },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ valid: false, error: "Method not allowed." }, 405);
  }

  let body: { token?: string; email?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ valid: false, error: "Invalid JSON." }, 400);
  }

  const { token, email } = body;

  if (!token || typeof token !== "string") {
    return jsonResponse({ valid: false, error: "Invite token is required." }, 400);
  }

  if (!email || typeof email !== "string") {
    return jsonResponse({ valid: false, error: "Email is required." }, 400);
  }

  const service = getServiceClient();
  const normalizedEmail = email.toLowerCase().trim();

  // Look up the token
  const { data: invite, error: fetchErr } = await service
    .from("invite_tokens")
    .select("id, token, email, expires_at, used_at")
    .eq("token", token)
    .maybeSingle();

  if (fetchErr || !invite) {
    return jsonResponse({ valid: false, error: "Invalid invite token." }, 400);
  }

  // Check if already used
  if (invite.used_at) {
    return jsonResponse({ valid: false, error: "This invite has already been used." }, 400);
  }

  // Check expiry
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return jsonResponse({ valid: false, error: "This invite has expired." }, 400);
  }

  // Check email binding (if set)
  if (invite.email && invite.email.toLowerCase() !== normalizedEmail) {
    return jsonResponse({ valid: false, error: "This invite is for a different email address." }, 403);
  }

  // Mark as used
  await service
    .from("invite_tokens")
    .update({ used_at: new Date().toISOString(), used_by_email: normalizedEmail })
    .eq("id", invite.id);

  return jsonResponse({ valid: true }, 200);
});
