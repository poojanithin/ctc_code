/**
 * match-dismiss Edge Function
 *
 * POST /match-dismiss
 * Body: { match_id: string }
 *
 * Hirer-authenticated. Dismisses a match the hirer doesn't want to pursue.
 * - Sets anonymised_at on the match (hides from hirer panel)
 * - Deactivates the relay address
 * - Sends push notification to candidate: "This match has closed."
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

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

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing Authorization." }, 401);
  }

  const hirerClient = getHirerClient(authHeader);
  const { data: { user } } = await hirerClient.auth.getUser();
  if (!user) return jsonResponse({ error: "Unauthorized." }, 401);

  const service = getServiceClient();

  // Resolve hirer
  const { data: hirer } = await service
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();
  if (!hirer) return jsonResponse({ error: "Only hirers can dismiss matches." }, 403);

  // Parse body
  let body: { match_id?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON." }, 400);
  }

  const { match_id } = body;
  if (!match_id || typeof match_id !== "string") {
    return jsonResponse({ error: "match_id is required." }, 400);
  }

  // Verify match belongs to this hirer
  const { data: match } = await service
    .from("matches")
    .select("id, hirer_id, candidate_id")
    .eq("id", match_id)
    .single();

  if (!match) return jsonResponse({ error: "Match not found." }, 404);
  if (match.hirer_id !== hirer.id) return jsonResponse({ error: "Forbidden." }, 403);

  // 1. Anonymise the match
  await service
    .from("matches")
    .update({ anonymised_at: new Date().toISOString() })
    .eq("id", match_id);

  // 2. Deactivate the relay
  await service
    .from("match_relays")
    .update({ is_active: false })
    .eq("match_id", match_id);

  // 3. Notify candidate via notification-worker (best-effort)
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/notification-worker`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        event: "match_closed",
        candidate_id: match.candidate_id,
        match_id: match_id,
      }),
    });
  } catch {
    // Non-fatal — notification failure shouldn't block the dismiss
  }

  return jsonResponse({ ok: true }, 200);
});
