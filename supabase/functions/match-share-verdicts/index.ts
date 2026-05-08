/**
 * match-share-verdicts Edge Function
 *
 * POST /match-share-verdicts
 *   PUBLIC. Reviewer upserts a verdict/note on a shared match.
 *   Body: { token, match_id, verdict?: 'recommend'|'pass'|null, note?: string, reviewer_email?: string }
 *
 * Authorisation model:
 *   - Token identifies the share link.
 *   - If link.reviewer_email is set, that email is authoritative and the client
 *     cannot override it. Requests must match (or omit) the bound email.
 *   - If link.reviewer_email is null (copy-link token), client must provide
 *     a reviewer_email in the body.
 *
 * Guardrails:
 *   - Link must be valid (exists) and not expired.
 *   - Match must belong to the share group.
 *   - If the hirer has already sent outreach on the match, verdicts are locked.
 *   - Unique on (share_link_id, match_id, reviewer_email) so repeat calls upsert.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const MAX_NOTE_LEN = 1000;

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(),
      ...securityHeaders(),
    },
  });
}

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function isValidEmail(s: unknown): s is string {
  return typeof s === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    let body: {
      token?: string;
      match_id?: string;
      verdict?: "recommend" | "pass" | null;
      note?: string | null;
      reviewer_email?: string;
    };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON." }, 400);
    }

    const { token, match_id, verdict, note } = body;
    if (!token || typeof token !== "string") {
      return jsonResponse({ error: "token is required." }, 400);
    }
    if (!match_id || typeof match_id !== "string") {
      return jsonResponse({ error: "match_id is required." }, 400);
    }
    if (verdict != null && verdict !== "recommend" && verdict !== "pass") {
      return jsonResponse({ error: "verdict must be 'recommend', 'pass', or null." }, 400);
    }
    if (note != null && typeof note !== "string") {
      return jsonResponse({ error: "note must be a string." }, 400);
    }
    if (typeof note === "string" && note.length > MAX_NOTE_LEN) {
      return jsonResponse({ error: `note max ${MAX_NOTE_LEN} characters.` }, 400);
    }

    const service = getServiceClient();

    // Look up link + group
    const { data: link } = await service
      .from("match_share_links")
      .select("id, group_id, reviewer_email, verified_at")
      .eq("token", token)
      .maybeSingle();
    if (!link) {
      return jsonResponse({ error: "Invalid token." }, 404);
    }

    // Require OTP verification before accepting verdicts
    if (!link.verified_at) {
      return jsonResponse({ error: "Email verification required before submitting verdicts." }, 403);
    }

    const { data: group } = await service
      .from("match_share_groups")
      .select("id, match_ids, expires_at")
      .eq("id", link.group_id)
      .single();
    if (!group) {
      return jsonResponse({ error: "Invalid token." }, 404);
    }

    if (new Date(group.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: "This review link has expired." }, 410);
    }

    if (!Array.isArray(group.match_ids) || !group.match_ids.includes(match_id)) {
      return jsonResponse({ error: "match_id is not part of this share." }, 400);
    }

    // Resolve reviewer email
    let reviewerEmail: string;
    if (link.reviewer_email) {
      // Bound reviewer — client's provided email (if any) must match or be absent
      if (body.reviewer_email && body.reviewer_email.toLowerCase() !== link.reviewer_email) {
        return jsonResponse({ error: "Email does not match bound reviewer." }, 403);
      }
      reviewerEmail = link.reviewer_email;
    } else {
      // Copy-link token — require reviewer-provided email
      if (!isValidEmail(body.reviewer_email)) {
        return jsonResponse({ error: "reviewer_email is required for this link." }, 400);
      }
      reviewerEmail = body.reviewer_email!.toLowerCase();
    }

    // Outreach lock — if hirer has already reached out, verdicts are frozen
    const { data: match } = await service
      .from("matches")
      .select("outreach_status")
      .eq("id", match_id)
      .single();
    if (match && match.outreach_status !== "not_contacted") {
      return jsonResponse({ error: "Outreach already sent. Verdicts are locked." }, 409);
    }

    // Upsert on (share_link_id, match_id, reviewer_email)
    const { error: upsertErr } = await service
      .from("match_share_verdicts")
      .upsert(
        {
          share_link_id: link.id,
          match_id,
          verdict: verdict ?? null,
          note: typeof note === "string" && note.trim().length > 0 ? note : null,
          reviewer_email: reviewerEmail,
        },
        { onConflict: "share_link_id,match_id,reviewer_email" },
      );

    if (upsertErr) {
      console.error("[match-share-verdicts] upsert failed:", upsertErr);
      return jsonResponse({ error: "Failed to save verdict." }, 500);
    }

    // Insert in-app notification for the hirer (best-effort)
    const { data: groupData } = await service
      .from("match_share_groups")
      .select("hirer_id, role_id")
      .eq("id", group.id)
      .single();
    if (groupData) {
      const verdictLabel = verdict === "recommend" ? "recommended" : verdict === "pass" ? "passed on" : "left a note on";
      await service.from("hirer_notifications").insert({
        hirer_id: groupData.hirer_id,
        type: "verdict_submitted",
        title: `Reviewer ${verdictLabel} a candidate`,
        body: `${reviewerEmail} submitted feedback.`,
        metadata: { match_id, reviewer_email: reviewerEmail, verdict },
      }).catch(() => {});
    }

    return jsonResponse({ ok: true }, 200);
  } catch (err) {
    console.error("[match-share-verdicts] unhandled error:", err);
    captureException(err, { functionName: "match-share-verdicts" });
    return jsonResponse({ error: "Internal error." }, 500);
  }
});
