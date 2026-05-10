/**
 * embed-text Edge Function
 *
 * POST /embed-text
 * Body: { text: string, target_table: string, target_id: string, column: string }
 *
 * Calls OpenAI text-embedding-3-small API to generate a 1536-dim embedding,
 * stores it in the specified table/column, and returns the embedding vector.
 *
 * Requirements: Vector similarity pre-filter support
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------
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
// Allowed tables/columns for embedding storage (security whitelist)
// ---------------------------------------------------------------------------
const ALLOWED_TARGETS: Record<string, string[]> = {
  candidates: ["embedding"],
  roles: ["jd_embedding"],
};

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

  // Validate service-role authorization — only internal calls allowed
  const authHeader = req.headers.get("Authorization");
  const expectedKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  
  let authorized = false;
  if (authHeader && expectedKey && authHeader.includes(expectedKey)) {
    authorized = true;
  }
  if (!authorized && authHeader) {
    try {
      const token = authHeader.replace("Bearer ", "");
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.role === "service_role" && payload.ref === "qddgfxilizyqlybxrlsy") {
        authorized = true;
      }
    } catch { /* invalid JWT */ }
  }
  if (!authorized) {
    return jsonResponse({ error: "Unauthorized. Internal use only." }, 401);
  }

  if (!OPENAI_API_KEY) {
    return jsonResponse({ error: "OPENAI_API_KEY not configured." }, 500);
  }

  let body: { text: string; target_table: string; target_id: string; column: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const { text, target_table, target_id, column } = body;

  if (!text || typeof text !== "string" || text.trim().length === 0) {
    return jsonResponse({ error: "text must be a non-empty string." }, 400);
  }

  if (!target_table || !target_id || !column) {
    return jsonResponse({ error: "target_table, target_id, and column are required." }, 400);
  }

  // Validate against whitelist
  const allowedColumns = ALLOWED_TARGETS[target_table];
  if (!allowedColumns || !allowedColumns.includes(column)) {
    return jsonResponse({ error: `Invalid target: ${target_table}.${column}` }, 400);
  }

  // ---------------------------------------------------------------------------
  // Call OpenAI text-embedding-3-small
  // ---------------------------------------------------------------------------
  let embedding: number[];
  try {
    const openaiRes = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: text.trim(),
      }),
    });

    if (!openaiRes.ok) {
      const errText = await openaiRes.text();
      console.error("OpenAI embedding API error:", openaiRes.status, errText);
      return jsonResponse({ error: "Failed to generate embedding." }, 502);
    }

    const openaiData = await openaiRes.json() as {
      data: Array<{ embedding: number[] }>;
    };
    embedding = openaiData.data[0].embedding;
  } catch (err) {
    console.error("OpenAI embedding request failed:", err instanceof Error ? err.message : String(err));
    return jsonResponse({ error: "Failed to generate embedding." }, 502);
  }

  // ---------------------------------------------------------------------------
  // Store embedding in the target table
  // ---------------------------------------------------------------------------
  const serviceClient = getServiceClient();

  const updatePayload: Record<string, unknown> = {
    [column]: JSON.stringify(embedding),
    embedding_model_version: "text-embedding-3-small",
  };

  const { error: updateError } = await serviceClient
    .from(target_table)
    .update(updatePayload)
    .eq("id", target_id);

  if (updateError) {
    console.error(`Failed to store embedding in ${target_table}.${column}:`, updateError.message);
    return jsonResponse({ error: "Failed to store embedding." }, 500);
  }

  return jsonResponse({ embedding, model: "text-embedding-3-small" }, 200);
});
