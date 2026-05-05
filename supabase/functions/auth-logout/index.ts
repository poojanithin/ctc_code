/**
 * auth-logout Edge Function
 *
 * POST endpoint that invalidates the caller's current session and refresh token
 * server-side by calling signOut() with the user's own JWT (not the service role).
 *
 * Using the user's JWT ensures the correct session is targeted — the service role
 * would not have a session to invalidate.
 *
 * Requirements: 1.5
 *
 * Request:
 *   POST /functions/v1/auth-logout
 *   Authorization: Bearer <user-jwt>
 *
 * Responses:
 *   200 { message: "Logged out." }          — session invalidated
 *   401 { error: "No token provided." }     — missing Authorization header
 *   500 { error: "Logout failed." }         — unexpected error from Supabase Auth
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY"
  );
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
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
      ...securityHeaders(),
    },
  });
}

/**
 * Create a Supabase client scoped to the user's JWT.
 *
 * This is intentionally NOT the service-role client — we need the user's
 * session context so that signOut() invalidates the correct session and
 * refresh token (Requirement 1.5).
 */
function getUserScopedClient(userJwt: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${userJwt}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          "authorization, x-client-info, apikey, content-type",
      },
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // Extract the user's JWT from the Authorization header
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "No token provided." }, 401);
  }

  const userJwt = authHeader.slice("Bearer ".length).trim();
  if (!userJwt) {
    return jsonResponse({ error: "No token provided." }, 401);
  }

  // Use the user-scoped client to sign out — this invalidates the session
  // and rotates/revokes the refresh token server-side (Requirement 1.5)
  const supabaseUser = getUserScopedClient(userJwt);

  const { error } = await supabaseUser.auth.signOut();

  if (error) {
    console.error("signOut error:", error.message);
    captureException(error, { functionName: 'auth-logout' });
    return jsonResponse({ error: "Logout failed." }, 500);
  }

  return jsonResponse({ message: "Logged out." }, 200);
});
