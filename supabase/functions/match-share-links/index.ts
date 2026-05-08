/**
 * match-share-links Edge Function
 *
 * Three routes, one function (dispatched by path + method):
 *
 *   POST   /match-share-links
 *     Hirer-authenticated. Creates a new share group and one token per
 *     recipient email (plus, if requested, a generic copy-link token).
 *     Triggers one notification-worker email per recipient.
 *
 *   GET    /match-share-links/:token
 *     PUBLIC. Returns the comparison-table payload for the reviewer.
 *     404 if not found, 410 if expired.
 *
 *   GET    /match-share-links/summary?role_id=...  (hirer-authenticated)
 *     Returns verdict counts per match for the hirer's matches panel.
 *
 * Privacy guarantees:
 *   - Public GET never returns candidate names, audio, demographics,
 *     other reviewers' emails, or other reviewers' verdicts.
 *   - Write ownership is enforced: match_ids must belong to the calling hirer.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUBLIC_SITE_URL = Deno.env.get("PUBLIC_SITE_URL") ?? "https://cutthecrap.app";

const TOKEN_BYTES = 24; // 24 bytes → 32-char base64url
const MAX_RECIPIENTS = 25;
const MAX_NOTE_LEN = 300;

// ---------------------------------------------------------------------------
// Clients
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
function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

function randomToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  // base64url without padding
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function isValidEmail(s: string): boolean {
  return typeof s === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  const url = new URL(req.url);
  // Strip `/functions/v1/match-share-links` prefix
  const path = url.pathname.replace(/^.*match-share-links/, "") || "/";

  try {
    if (req.method === "POST" && path === "/") {
      return await handleCreate(req);
    }

    if (req.method === "GET" && path === "/summary") {
      return await handleSummary(req, url);
    }

    if (req.method === "GET" && /^\/[\w-]+$/.test(path)) {
      const token = path.slice(1);
      return await handleGetByToken(token);
    }

    return jsonResponse({ error: "Not found." }, 404);
  } catch (err) {
    console.error("[match-share-links] unhandled error:", err);
    captureException(err, { functionName: "match-share-links" });
    return jsonResponse({ error: "Internal error." }, 500);
  }
});

// ---------------------------------------------------------------------------
// POST /match-share-links — create a share
// ---------------------------------------------------------------------------
async function handleCreate(req: Request): Promise<Response> {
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
    .select("id, company_name, contact_email")
    .eq("auth_user_id", user.id)
    .single();
  if (!hirer) {
    return jsonResponse({ error: "Only hirers can share matches." }, 403);
  }

  // Parse body
  let body: {
    role_id?: string;
    match_ids?: string[];
    shared_with_emails?: string[];
    include_copy_link?: boolean;
    note?: string;
    expiry_days?: number;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON." }, 400);
  }

  const roleId = body.role_id;
  const matchIds = Array.isArray(body.match_ids) ? body.match_ids : [];
  const recipients = Array.isArray(body.shared_with_emails)
    ? Array.from(new Set(body.shared_with_emails.map((e) => e.trim().toLowerCase())))
    : [];
  // Copy-link removed — all tokens are email-bound for OTP security
  const includeCopyLink = false;
  const note = typeof body.note === "string" ? body.note.trim() : null;
  const expiryDays = body.expiry_days ?? 7;

  // Validate
  if (!roleId || typeof roleId !== "string") {
    return jsonResponse({ error: "role_id is required." }, 400);
  }
  if (matchIds.length < 1) {
    return jsonResponse({ error: "At least one match must be selected." }, 400);
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return jsonResponse({ error: `At most ${MAX_RECIPIENTS} recipients per share.` }, 400);
  }
  for (const e of recipients) {
    if (!isValidEmail(e)) {
      return jsonResponse({ error: `Invalid email: ${e}` }, 400);
    }
  }
  if (recipients.length === 0) {
    return jsonResponse({ error: "Provide at least one recipient email." }, 400);
  }
  if (![3, 7, 14].includes(expiryDays)) {
    return jsonResponse({ error: "expiry_days must be 3, 7, or 14." }, 400);
  }
  if (note && note.length > MAX_NOTE_LEN) {
    return jsonResponse({ error: `Note max ${MAX_NOTE_LEN} characters.` }, 400);
  }

  // Verify all match_ids belong to this hirer and role
  const { data: matchOwnership, error: matchErr } = await service
    .from("matches")
    .select("id, hirer_id, role_id")
    .in("id", matchIds);
  if (matchErr) {
    return jsonResponse({ error: "Failed to validate matches." }, 500);
  }
  if (!matchOwnership || matchOwnership.length !== matchIds.length) {
    return jsonResponse({ error: "One or more matches not found." }, 400);
  }
  for (const m of matchOwnership) {
    if (m.hirer_id !== hirer.id || m.role_id !== roleId) {
      return jsonResponse({ error: "One or more matches do not belong to this role." }, 403);
    }
  }

  // Fetch role title for emails
  const { data: role } = await service
    .from("roles")
    .select("title")
    .eq("id", roleId)
    .single();
  const roleTitle = role?.title ?? "your role";

  // Create group
  const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000).toISOString();
  const { data: group, error: groupErr } = await service
    .from("match_share_groups")
    .insert({
      hirer_id: hirer.id,
      role_id: roleId,
      match_ids: matchIds,
      note,
      expiry_days: expiryDays,
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  if (groupErr || !group) {
    console.error("[match-share-links] group insert failed:", groupErr);
    return jsonResponse({ error: "Failed to create share." }, 500);
  }

  // Create tokens: one per recipient + optional generic copy-link
  const linkRows = recipients.map((email) => ({
    group_id: group.id,
    token: randomToken(),
    reviewer_email: email,
  }));
  let copyLinkToken: string | null = null;
  if (includeCopyLink) {
    copyLinkToken = randomToken();
    linkRows.push({
      group_id: group.id,
      token: copyLinkToken,
      reviewer_email: null,
    });
  }

  const { data: links, error: linksErr } = await service
    .from("match_share_links")
    .insert(linkRows)
    .select("token, reviewer_email");
  if (linksErr || !links) {
    console.error("[match-share-links] links insert failed:", linksErr);
    return jsonResponse({ error: "Failed to create share links." }, 500);
  }

  // Fire off one notification per recipient via notification-worker.
  // Best-effort: email send failures don't fail the share itself.
  for (const link of links) {
    if (!link.reviewer_email) continue;
    const url = `${PUBLIC_SITE_URL}/review/${link.token}`;
    fetch(`${SUPABASE_URL}/functions/v1/notification-worker`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        event: "share_link_created",
        recipient_email: link.reviewer_email,
        hirer_company: hirer.company_name,
        role_title: roleTitle,
        candidate_count: matchIds.length,
        note,
        url,
        expires_at: expiresAt,
      }),
    }).catch((e) => {
      console.error("[match-share-links] notify failed:", e);
    });
  }

  const copyUrl = copyLinkToken
    ? `${PUBLIC_SITE_URL}/review/${copyLinkToken}`
    : null;

  return jsonResponse(
    {
      group_id: group.id,
      expires_at: expiresAt,
      recipients: links
        .filter((l) => l.reviewer_email)
        .map((l) => ({ email: l.reviewer_email, url: `${PUBLIC_SITE_URL}/review/${l.token}` })),
      copy_link_url: copyUrl,
    },
    201,
  );
}

// ---------------------------------------------------------------------------
// GET /match-share-links/:token — public reviewer payload
// ---------------------------------------------------------------------------
async function handleGetByToken(token: string): Promise<Response> {
  const service = getServiceClient();

  const { data: link } = await service
    .from("match_share_links")
    .select("id, token, reviewer_email, group_id, verified_at")
    .eq("token", token)
    .maybeSingle();
  if (!link) {
    return jsonResponse({ error: "Not found." }, 404);
  }

  const { data: group } = await service
    .from("match_share_groups")
    .select("id, hirer_id, role_id, match_ids, note, expires_at")
    .eq("id", link.group_id)
    .single();
  if (!group) {
    return jsonResponse({ error: "Not found." }, 404);
  }

  if (new Date(group.expires_at).getTime() <= Date.now()) {
    return jsonResponse({ error: "This review link has expired." }, 410);
  }

  // -------------------------------------------------------------------------
  // OTP verification gate — if not verified, return only header info
  // Reviewer must complete OTP flow before seeing candidate data.
  // A link is considered verified if verified_at is set AND within 24 hours.
  // -------------------------------------------------------------------------
  const isVerified = link.verified_at &&
    (Date.now() - new Date(link.verified_at).getTime()) < 24 * 60 * 60 * 1000;

  if (!isVerified) {
    // Return minimal info — enough to show the verification UI
    const [{ data: hirer }, { data: role }] = await Promise.all([
      service.from("hirers").select("company_name").eq("id", group.hirer_id).single(),
      service.from("roles").select("title").eq("id", group.role_id).single(),
    ]);

    return jsonResponse({
      token,
      reviewer_email: link.reviewer_email,
      role_title: role?.title ?? null,
      company_name: hirer?.company_name ?? null,
      note: group.note ?? null,
      expires_at: group.expires_at,
      candidate_count: group.match_ids.length,
      requires_verification: true,
      candidates: [], // Empty — gated behind OTP
      own_verdicts: [],
    }, 200);
  }

  // Hirer company and role title for the header
  const [{ data: hirer }, { data: role }] = await Promise.all([
    service.from("hirers").select("company_name").eq("id", group.hirer_id).single(),
    service.from("roles").select("title").eq("id", group.role_id).single(),
  ]);

  // Load matches with dimension scores from review_queue + assessment data.
  // Preserve the hirer-provided order (group.match_ids).
  const matchIds: string[] = group.match_ids;

  const { data: matches } = await service
    .from("matches")
    .select("id, application_id, candidate_id, role_id, outreach_status")
    .in("id", matchIds);

  const byMatchId = new Map(
    (matches ?? []).map((m) => [m.id, m]),
  );

  // Compute per-candidate payloads
  const candidates = await Promise.all(
    matchIds.map(async (mid, idx) => {
      const m = byMatchId.get(mid);
      if (!m) return null;

      const [
        { data: candidate },
        { data: queue },
        { data: assessment },
      ] = await Promise.all([
        service
          .from("candidates")
          .select("skills, years_experience")
          .eq("id", m.candidate_id)
          .single(),
        service
          .from("review_queue")
          .select(
            "score_domain_relevance, score_scale_match, score_skills_depth, score_seniority_signals, score_trajectory",
          )
          .eq("application_id", m.application_id)
          .maybeSingle(),
        service
          .from("assessments")
          .select("mcq_score, voice_summary, raw_transcript")
          .eq("candidate_id", m.candidate_id)
          .eq("role_id", m.role_id)
          .maybeSingle(),
      ]);

      // Compute overall match % as mean of the five dimension scores on a 0-3 scale
      const dims = [
        queue?.score_domain_relevance,
        queue?.score_scale_match,
        queue?.score_skills_depth,
        queue?.score_seniority_signals,
        queue?.score_trajectory,
      ];
      const filled = dims.filter((d): d is number => typeof d === "number");
      const matchPct = filled.length > 0
        ? Math.round((filled.reduce((a, b) => a + b, 0) / (filled.length * 3)) * 100)
        : null;

      return {
        match_id: m.id,
        candidate_number: idx + 1,
        match_pct: matchPct,
        // Scale dimension scores (0-3) to 0-100 for display parity with spec
        scores: {
          domain: queue?.score_domain_relevance != null ? Math.round((queue.score_domain_relevance / 3) * 100) : null,
          scale: queue?.score_scale_match != null ? Math.round((queue.score_scale_match / 3) * 100) : null,
          skills: queue?.score_skills_depth != null ? Math.round((queue.score_skills_depth / 3) * 100) : null,
          seniority: queue?.score_seniority_signals != null ? Math.round((queue.score_seniority_signals / 3) * 100) : null,
          trajectory: queue?.score_trajectory != null ? Math.round((queue.score_trajectory / 3) * 100) : null,
        },
        mcq_score: assessment?.mcq_score ?? null,
        skills: (candidate?.skills ?? []) as string[],
        years_experience: candidate?.years_experience ?? null,
        voice_summary: assessment?.voice_summary ?? null,
        voice_transcript: assessment?.raw_transcript ?? null,
        outreach_status: m.outreach_status ?? "not_contacted",
      };
    }),
  );

  // Verdicts — this reviewer only (scoped by link.id + reviewer_email if bound)
  let verdictRows: Array<{ match_id: string; verdict: string | null; note: string | null }> = [];
  if (link.reviewer_email) {
    const { data } = await service
      .from("match_share_verdicts")
      .select("match_id, verdict, note")
      .eq("share_link_id", link.id)
      .eq("reviewer_email", link.reviewer_email);
    verdictRows = data ?? [];
  }

  return jsonResponse({
    token,
    reviewer_email: link.reviewer_email, // null for copy-link use
    role_title: role?.title ?? null,
    company_name: hirer?.company_name ?? null,
    note: group.note ?? null,
    expires_at: group.expires_at,
    requires_verification: false,
    candidates: candidates.filter((c) => c !== null),
    own_verdicts: verdictRows,
  }, 200);
}

// ---------------------------------------------------------------------------
// GET /match-share-links/summary?role_id=... — hirer view aggregate
// ---------------------------------------------------------------------------
async function handleSummary(req: Request, url: URL): Promise<Response> {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing Authorization." }, 401);
  }
  const hirerClient = getHirerClient(authHeader);
  const { data: { user } } = await hirerClient.auth.getUser();
  if (!user) return jsonResponse({ error: "Unauthorized." }, 401);

  const service = getServiceClient();
  const { data: hirer } = await service
    .from("hirers")
    .select("id")
    .eq("auth_user_id", user.id)
    .single();
  if (!hirer) {
    return jsonResponse({ error: "Only hirers can view summaries." }, 403);
  }

  const roleId = url.searchParams.get("role_id");

  // Join: groups (hirer's) → links → verdicts
  let groupQuery = service
    .from("match_share_groups")
    .select("id, role_id, match_ids, expires_at")
    .eq("hirer_id", hirer.id);
  if (roleId) groupQuery = groupQuery.eq("role_id", roleId);
  const { data: groups } = await groupQuery;

  if (!groups || groups.length === 0) {
    return jsonResponse({ verdicts_by_match: {} }, 200);
  }

  const groupIds = groups.map((g) => g.id);

  const { data: links } = await service
    .from("match_share_links")
    .select("id, group_id")
    .in("group_id", groupIds);

  const linkIds = (links ?? []).map((l) => l.id);
  if (linkIds.length === 0) {
    return jsonResponse({ verdicts_by_match: {} }, 200);
  }

  const { data: verdicts } = await service
    .from("match_share_verdicts")
    .select("match_id, verdict, note, reviewer_email, share_link_id, updated_at")
    .in("share_link_id", linkIds);

  // Aggregate per match_id
  const byMatch: Record<string, {
    recommend: number;
    pass: number;
    note_only: number;
    details: Array<{ reviewer_email: string; verdict: string | null; note: string | null; updated_at: string }>;
  }> = {};

  for (const v of verdicts ?? []) {
    const entry = byMatch[v.match_id] ??= {
      recommend: 0,
      pass: 0,
      note_only: 0,
      details: [],
    };
    if (v.verdict === "recommend") entry.recommend++;
    else if (v.verdict === "pass") entry.pass++;
    else if (v.note) entry.note_only++;
    entry.details.push({
      reviewer_email: v.reviewer_email,
      verdict: v.verdict,
      note: v.note,
      updated_at: v.updated_at,
    });
  }

  return jsonResponse({ verdicts_by_match: byMatch }, 200);
}
