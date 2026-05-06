/**
 * backfill-leadership Edge Function
 *
 * POST /backfill-leadership
 *
 * One-time manually-triggered edge function that backfills leadership_signals
 * for existing candidates using their already-extracted projects and scale data.
 *
 * - Fetches candidates where leadership_signals is NULL or all defaults
 * - Calls Claude with extracted_projects and extracted_scale
 * - Stores the result on candidates.leadership_signals
 * - Processes in batches of 50 with 1 second delay between batches
 * - Uses service role (no user auth needed - manual trigger only)
 * - Idempotent: skips candidates who already have non-default leadership_signals
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface LeadershipSignals {
  team_size_managed: number;
  hired_team: boolean;
  cross_functional: boolean;
  budget_ownership: boolean;
  mentoring: boolean;
  stakeholder_management: boolean;
}

interface CandidateRow {
  id: string;
  extracted_projects: Array<{ description: string; scale: string | null }> | null;
  extracted_scale: string | null;
  leadership_signals: LeadershipSignals | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const BATCH_SIZE = 50;
const BATCH_DELAY_MS = 1000;

const DEFAULT_SIGNALS: LeadershipSignals = {
  team_size_managed: 0,
  hired_team: false,
  cross_functional: false,
  budget_ownership: false,
  mentoring: false,
  stakeholder_management: false,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...securityHeaders(),
    },
  });
}

function isDefaultSignals(signals: LeadershipSignals | null): boolean {
  if (!signals) return true;
  return (
    signals.team_size_managed === 0 &&
    signals.hired_team === false &&
    signals.cross_functional === false &&
    signals.budget_ownership === false &&
    signals.mentoring === false &&
    signals.stakeholder_management === false
  );
}

function validateLeadershipSignals(raw: unknown): LeadershipSignals {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SIGNALS };
  const obj = raw as Record<string, unknown>;

  return {
    team_size_managed: Math.max(0, parseInt(String(obj.team_size_managed ?? 0), 10) || 0),
    hired_team: !!obj.hired_team,
    cross_functional: !!obj.cross_functional,
    budget_ownership: !!obj.budget_ownership,
    mentoring: !!obj.mentoring,
    stakeholder_management: !!obj.stakeholder_management,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Claude extraction
// ---------------------------------------------------------------------------

async function extractLeadershipFromClaude(
  extractedProjects: Array<{ description: string; scale: string | null }> | null,
  extractedScale: string | null,
): Promise<LeadershipSignals> {
  const projectsStr = JSON.stringify(extractedProjects ?? []);
  const scaleStr = extractedScale ?? "null";

  const prompt = `Given these project descriptions and scale context from a candidate's CV extract, identify leadership signals:

extracted_projects: ${projectsStr}
extracted_scale: ${scaleStr}

Return only a JSON object:
{
  "team_size_managed": integer,
  "hired_team": boolean,
  "cross_functional": boolean,
  "budget_ownership": boolean,
  "mentoring": boolean,
  "stakeholder_management": boolean
}

Be conservative. Only mark true if there is explicit evidence. Do not infer. If unclear, return false.`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5",
      temperature: 0,
      top_k: 1,
      max_tokens: 256,
      messages: [
        {
          role: "user",
          content: prompt,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as { content: Array<{ type: string; text: string }> };
  const textBlock = data.content?.find((b) => b.type === "text");
  if (!textBlock) throw new Error("Claude returned no text block.");

  const jsonMatch = textBlock.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Claude response contained no JSON object.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch (e) {
    throw new Error(`Failed to parse Claude JSON: ${e}`);
  }

  return validateLeadershipSignals(parsed);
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

  // Service role only — no user auth needed for manual trigger
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.includes(SUPABASE_SERVICE_ROLE_KEY)) {
    // Allow service role key in Authorization header
    const apiKey = req.headers.get("apikey");
    if (apiKey !== SUPABASE_SERVICE_ROLE_KEY) {
      return jsonResponse({ error: "Unauthorized. Service role required." }, 401);
    }
  }

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Fetch all candidates — filter in application logic for idempotency
  const { data: candidates, error: fetchError } = await serviceClient
    .from("candidates")
    .select("id, extracted_projects, extracted_scale, leadership_signals")
    .order("created_at", { ascending: true });

  if (fetchError) {
    console.error("[backfill-leadership] Failed to fetch candidates:", fetchError.message);
    return jsonResponse({ error: "Failed to fetch candidates." }, 500);
  }

  if (!candidates || candidates.length === 0) {
    return jsonResponse({ message: "No candidates found.", processed: 0, skipped: 0 }, 200);
  }

  // Filter to only candidates needing backfill (NULL or default signals)
  const needsBackfill = (candidates as CandidateRow[]).filter((c) =>
    isDefaultSignals(c.leadership_signals)
  );

  console.info(`[backfill-leadership] Total candidates: ${candidates.length}, needing backfill: ${needsBackfill.length}`);

  let processed = 0;
  let skipped = 0;
  let errors = 0;

  // Process in batches
  for (let i = 0; i < needsBackfill.length; i += BATCH_SIZE) {
    const batch = needsBackfill.slice(i, i + BATCH_SIZE);

    for (const candidate of batch) {
      // Skip candidates with no extracted data to work from
      if (!candidate.extracted_projects && !candidate.extracted_scale) {
        skipped++;
        continue;
      }

      try {
        const signals = await extractLeadershipFromClaude(
          candidate.extracted_projects,
          candidate.extracted_scale,
        );

        const { error: updateError } = await serviceClient
          .from("candidates")
          .update({ leadership_signals: signals })
          .eq("id", candidate.id);

        if (updateError) {
          console.error(`[backfill-leadership] Failed to update candidate ${candidate.id}:`, updateError.message);
          errors++;
        } else {
          processed++;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[backfill-leadership] Error processing candidate ${candidate.id}:`, msg);
        captureException(err, { functionName: 'backfill-leadership' });
        errors++;
      }
    }

    // Delay between batches (skip delay after last batch)
    if (i + BATCH_SIZE < needsBackfill.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  const result = {
    message: "Backfill complete.",
    total_candidates: candidates.length,
    needed_backfill: needsBackfill.length,
    processed,
    skipped,
    errors,
  };

  console.info(`[backfill-leadership] Complete:`, result);
  return jsonResponse(result, 200);
});
