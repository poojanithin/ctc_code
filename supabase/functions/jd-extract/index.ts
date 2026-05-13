/**
 * jd-extract Edge Function
 *
 * POST /jd-extract — authenticated (requires hirer JWT)
 *
 * Accepts a PDF job description via multipart form data, sends it to Claude
 * for structured extraction, and returns the extracted fields as JSON.
 *
 * Requirements:
 * - PDF only, max 10MB
 * - Claude claude-sonnet-4-20250514, temperature 0 for determinism
 * - Never returns raw Claude response
 * - Logs extraction attempt to audit_logs (never logs PDF content)
 * - Applies security headers
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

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
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      },
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Authenticate — verify hirer JWT
  // -------------------------------------------------------------------------
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing or invalid Authorization header." }, 401);
  }

  const hirerClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: { user }, error: authError } = await hirerClient.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verify user is a hirer
  const { data: hirerData } = await serviceClient
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();

  if (!hirerData) {
    return jsonResponse({ error: "Forbidden. Only hirers can extract JDs." }, 403);
  }

  // -------------------------------------------------------------------------
  // 2. Parse multipart form data
  // -------------------------------------------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonResponse({ error: "Invalid form data. Send as multipart/form-data with a 'file' field." }, 400);
  }

  const file = formData.get("file");
  if (!file || !(file instanceof File)) {
    return jsonResponse({ error: "No file provided. Include a 'file' field with a PDF." }, 400);
  }

  // Validate file type
  if (file.type !== "application/pdf") {
    return jsonResponse({ error: "Only PDF files are accepted." }, 400);
  }

  // Validate file size
  if (file.size > MAX_FILE_SIZE) {
    return jsonResponse({ error: "File too large. Maximum size is 10MB." }, 400);
  }

  // -------------------------------------------------------------------------
  // 3. Convert to base64
  // -------------------------------------------------------------------------
  const arrayBuffer = await file.arrayBuffer();
  const uint8Array = new Uint8Array(arrayBuffer);
  let base64 = "";
  const chunkSize = 8192;
  for (let i = 0; i < uint8Array.length; i += chunkSize) {
    const chunk = uint8Array.slice(i, i + chunkSize);
    base64 += String.fromCharCode(...chunk);
  }
  const base64PdfData = btoa(base64);

  // -------------------------------------------------------------------------
  // 4. Call Claude API
  // -------------------------------------------------------------------------
  if (!ANTHROPIC_API_KEY) {
    return jsonResponse({ error: "Extraction service unavailable." }, 503);
  }

  // Audit log — never log PDF content
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);
  await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: hirerData.id,
    action_type: "jd_extraction_attempt",
    target_entity_id: hirerData.id,
    metadata: { file_size: file.size, file_name: file.name },
    expires_at: expiresAt.toISOString(),
  });

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        temperature: 0,
        system: "You are extracting structured data from a job description for a hiring platform. Return ONLY valid JSON. No markdown. No explanation. No preamble. No backticks. If a field cannot be confidently extracted return null. Never guess. Never hallucinate.",
        messages: [{
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: base64PdfData,
              },
            },
            {
              type: "text",
              text: `Extract the following fields from this job description and return as JSON:
{
  "role_title": "string",
  "category": "one of: Engineering, Product, Design, Data, Marketing, Sales, Operations, Finance, Legal, HR, Other",
  "experience_band": "one of: 0-2, 3-5, 6-10, 10+",
  "required_skills": ["array of strings, max 8, normalised lowercase, most important first"],
  "nice_to_have_skills": ["array of strings, max 8, normalised lowercase"],
  "week_one": "string max 280 chars - what will this person do in week one. Infer from responsibilities. Be specific and concrete.",
  "private_context": "string max 1000 chars - synthesise ideal candidate profile from requirements. Include seniority signals, must-have experience, what good looks like. Write as internal notes for matching.",
  "salary_min": "number or null - only if explicitly stated",
  "salary_max": "number or null - only if explicitly stated",
  "currency": "one of: AED, USD, GBP, EUR, PKR, SAR, QAR, INR, Other - infer from location or explicit mention, null if unclear",
  "work_preference": "one of: Remote, Hybrid, On-site - null if not stated",
  "city": "string or null",
  "country": "string or null",
  "who_can_apply": "one of: local_only, same_country, same_region, anyone - infer from location requirements. Fully remote = anyone. Location required = same_country. Specific city required = local_only.",
  "visa_sponsorship": "boolean or null - true only if explicitly offered",
  "relocation_support": "boolean or null - true only if explicitly offered",
  "team_size": "one of: 1-5, 6-15, 16-50, 51-200, 200+ - infer from company description if mentioned, null if unclear"
}`,
            },
          ],
        }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("Claude API error:", response.status, errText);
      captureException(new Error(`Claude JD extraction failed: ${response.status}`), { functionName: "jd-extract" });
      return jsonResponse({ error: "Extraction failed. Please try again or fill in manually." }, 500);
    }

    const data = await response.json() as { content: Array<{ type: string; text: string }> };
    const textBlock = data.content?.find((b) => b.type === "text");
    if (!textBlock) {
      return jsonResponse({ error: "Extraction returned empty response." }, 422);
    }

    // Strip markdown backticks if present
    let jsonText = textBlock.text.trim();
    if (jsonText.startsWith("```")) {
      jsonText = jsonText.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
    }

    // Parse JSON
    let extracted: Record<string, unknown>;
    try {
      extracted = JSON.parse(jsonText);
    } catch {
      console.error("Failed to parse Claude JSON:", jsonText.slice(0, 200));
      return jsonResponse({ error: "Could not parse extraction result. Please fill in manually." }, 422);
    }

    return jsonResponse(extracted, 200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("jd-extract error:", msg);
    captureException(err, { functionName: "jd-extract" });
    return jsonResponse({ error: "Extraction failed. Please try again." }, 500);
  }
});
