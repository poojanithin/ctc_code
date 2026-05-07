/**
 * match-outreach Edge Function
 *
 * POST /match-outreach
 * Body: { match_id: string, action: 'outreach' | 'replied' }
 *
 * Updates the outreach status on a match record.
 * Authenticates the hirer and verifies match ownership.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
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
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // Authenticate hirer
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const hirerClient = getHirerClient(authHeader);
  const { data: { user }, error: authError } = await hirerClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = getServiceClient();

  // Resolve hirer ID
  const { data: hirerData, error: hirerError } = await serviceClient
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (hirerError || !hirerData) {
    return jsonResponse({ error: "Forbidden. Only hirers can update outreach." }, 403);
  }

  const hirerId: string = hirerData.id;

  // Parse body
  let body: { match_id: string; action: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const { match_id, action } = body;

  if (!match_id || typeof match_id !== "string") {
    return jsonResponse({ error: "match_id is required." }, 400);
  }

  if (!["outreach", "replied"].includes(action)) {
    return jsonResponse({ error: "action must be 'outreach' or 'replied'." }, 400);
  }

  // Verify match belongs to this hirer
  const { data: matchData, error: matchError } = await serviceClient
    .from("matches")
    .select("id, hirer_id")
    .eq("id", match_id)
    .single();

  if (matchError || !matchData) {
    return jsonResponse({ error: "Match not found." }, 404);
  }

  if (matchData.hirer_id !== hirerId) {
    return jsonResponse({ error: "Forbidden. This match does not belong to you." }, 403);
  }

  // Update outreach status
  const updatePayload: Record<string, unknown> = {};

  if (action === "outreach") {
    updatePayload.outreach_status = "outreach_sent";
    updatePayload.outreach_sent_at = new Date().toISOString();
  } else if (action === "replied") {
    updatePayload.outreach_status = "replied";
    updatePayload.replied_at = new Date().toISOString();
  }

  const { data: updatedMatch, error: updateError } = await serviceClient
    .from("matches")
    .update(updatePayload)
    .eq("id", match_id)
    .select("*")
    .single();

  if (updateError) {
    console.error("match-outreach update error:", updateError.message);
    return jsonResponse({ error: "Failed to update outreach status." }, 500);
  }

  // When outreach is sent, trigger an introduction email to the candidate
  // via notification-worker (best-effort, non-blocking)
  if (action === "outreach") {
    const { data: matchFull } = await serviceClient
      .from("matches")
      .select("candidate_id, role_id")
      .eq("id", match_id)
      .single();

    if (matchFull) {
      const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
      const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

      fetch(`${SUPABASE_URL}/functions/v1/notification-worker`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({
          event: "outreach_sent",
          candidate_id: matchFull.candidate_id,
          role_id: matchFull.role_id,
          match_id: match_id,
        }),
      }).catch((e) => {
        console.error("match-outreach: notification-worker call failed:", e);
      });
    }
  }

  return jsonResponse(updatedMatch, 200);
});
