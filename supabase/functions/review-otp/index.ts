/**
 * review-otp Edge Function
 *
 * Handles OTP verification for shared review links.
 *
 * POST /review-otp
 * Body: { action: 'send' | 'verify', token: string, email: string, code?: string }
 *
 * Actions:
 *   'send'   — Validates email matches the link's reviewer_email, generates
 *              a 6-digit OTP, stores it hashed, sends via SendGrid.
 *   'verify' — Checks the OTP code against the stored hash. On success,
 *              marks the link as verified (sets verified_at).
 *
 * Security:
 *   - OTP expires after 10 minutes
 *   - Max 5 verification attempts per OTP
 *   - Max 3 OTP sends per link per hour (rate limit)
 *   - OTP is stored as SHA-256 hash (never in plaintext)
 *   - Email must match the bound reviewer_email on the link
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "noreply@cutthecrapp.me";
const FROM_NAME = Deno.env.get("FROM_NAME") ?? "CutTheCrapp";

const OTP_EXPIRY_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 3;
const SENDGRID_SEND_URL = "https://api.sendgrid.com/v3/mail/send";

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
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

/** Generate a 6-digit numeric OTP. */
function generateOtp(): string {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return String(array[0] % 1000000).padStart(6, "0");
}

/** SHA-256 hash of the OTP for storage. */
async function hashOtp(otp: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(otp);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isValidEmail(s: unknown): s is string {
  return typeof s === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

// ---------------------------------------------------------------------------
// SendGrid email
// ---------------------------------------------------------------------------
async function sendOtpEmail(
  toEmail: string,
  otp: string,
  companyName: string | null,
  roleTitle: string | null
): Promise<void> {
  if (!SENDGRID_API_KEY) {
    console.error("[review-otp] SENDGRID_API_KEY not set — cannot send OTP email");
    return;
  }

  const subject = `Your verification code: ${otp}`;
  const context = companyName && roleTitle
    ? `for reviewing candidates for ${roleTitle} at ${companyName}`
    : "for reviewing candidates";

  const textBody = [
    `Your verification code is: ${otp}`,
    "",
    `Use this code to access the candidate review page ${context}.`,
    "",
    `This code expires in ${OTP_EXPIRY_MINUTES} minutes.`,
    "",
    "If you didn't request this, you can safely ignore this email.",
    "",
    `— ${FROM_NAME}`,
  ].join("\n");

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="font-family: sans-serif; color: #111; max-width: 480px; margin: 0 auto; padding: 24px;">
  <h2 style="color: #1a1a1a; margin: 0 0 16px;">Your verification code</h2>
  <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 24px; text-align: center; margin: 20px 0;">
    <p style="margin: 0; font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #1a1a1a;">${otp}</p>
  </div>
  <p style="font-size: 14px; color: #4b5563;">Use this code to access the candidate review page ${context}.</p>
  <p style="font-size: 13px; color: #9ca3af;">This code expires in ${OTP_EXPIRY_MINUTES} minutes. If you didn't request this, you can safely ignore this email.</p>
  <p style="font-size: 12px; color: #9ca3af; margin-top: 24px;">— ${FROM_NAME}</p>
</body>
</html>`.trim();

  const payload = {
    personalizations: [{ to: [{ email: toEmail }], subject }],
    from: { email: FROM_EMAIL, name: FROM_NAME },
    content: [
      { type: "text/plain", value: textBody },
      { type: "text/html", value: htmlBody },
    ],
  };

  try {
    const res = await fetch(SENDGRID_SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SENDGRID_API_KEY}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[review-otp] SendGrid error ${res.status}:`, text);
    } else {
      console.info(`[review-otp] OTP email sent to ${toEmail}`);
    }
  } catch (err) {
    console.error("[review-otp] SendGrid fetch error:", err instanceof Error ? err.message : String(err));
    captureException(err, { functionName: "review-otp" });
  }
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

  try {
    let body: {
      action?: string;
      token?: string;
      email?: string;
      code?: string;
    };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON." }, 400);
    }

    const { action, token, email, code } = body;

    if (!action || !["send", "verify"].includes(action)) {
      return jsonResponse({ error: "action must be 'send' or 'verify'." }, 400);
    }
    if (!token || typeof token !== "string") {
      return jsonResponse({ error: "token is required." }, 400);
    }
    if (!isValidEmail(email)) {
      return jsonResponse({ error: "A valid email is required." }, 400);
    }

    const service = getServiceClient();
    const normalizedEmail = email.toLowerCase().trim();

    // Look up the share link
    const { data: link } = await service
      .from("match_share_links")
      .select("id, group_id, reviewer_email, verified_at")
      .eq("token", token)
      .maybeSingle();

    if (!link) {
      return jsonResponse({ error: "Invalid link." }, 404);
    }

    // Verify email matches the bound reviewer
    if (link.reviewer_email && link.reviewer_email.toLowerCase() !== normalizedEmail) {
      return jsonResponse({ error: "This email does not have access to this review." }, 403);
    }

    // Check group expiry
    const { data: group } = await service
      .from("match_share_groups")
      .select("expires_at, hirer_id, role_id")
      .eq("id", link.group_id)
      .single();

    if (!group || new Date(group.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: "This review link has expired." }, 410);
    }

    if (action === "send") {
      return await handleSend(service, link, normalizedEmail, group);
    } else {
      return await handleVerify(service, link, normalizedEmail, code);
    }
  } catch (err) {
    console.error("[review-otp] unhandled error:", err);
    captureException(err, { functionName: "review-otp" });
    return jsonResponse({ error: "Internal error." }, 500);
  }
});

// ---------------------------------------------------------------------------
// Send OTP
// ---------------------------------------------------------------------------
async function handleSend(
  service: ReturnType<typeof getServiceClient>,
  link: { id: string; group_id: string; reviewer_email: string | null; verified_at: string | null },
  email: string,
  group: { expires_at: string; hirer_id: string; role_id: string }
): Promise<Response> {
  // Rate limit: max 3 sends per link per hour
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await service
    .from("review_otps")
    .select("id", { count: "exact", head: true })
    .eq("share_link_id", link.id)
    .eq("email", email)
    .gte("created_at", oneHourAgo);

  if ((count ?? 0) >= MAX_SENDS_PER_HOUR) {
    return jsonResponse({ error: "Too many codes sent. Try again in an hour." }, 429);
  }

  // Generate OTP
  const otp = generateOtp();
  const hash = await hashOtp(otp);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();

  // Store hashed OTP
  const { error: insertErr } = await service
    .from("review_otps")
    .insert({
      share_link_id: link.id,
      email,
      otp_hash: hash,
      expires_at: expiresAt,
    });

  if (insertErr) {
    console.error("[review-otp] insert failed:", insertErr);
    return jsonResponse({ error: "Failed to generate code." }, 500);
  }

  // Fetch context for the email
  const [{ data: hirer }, { data: role }] = await Promise.all([
    service.from("hirers").select("company_name").eq("id", group.hirer_id).single(),
    service.from("roles").select("title").eq("id", group.role_id).single(),
  ]);

  // Send email
  await sendOtpEmail(email, otp, hirer?.company_name ?? null, role?.title ?? null);

  return jsonResponse({ ok: true, expires_in_seconds: OTP_EXPIRY_MINUTES * 60 }, 200);
}

// ---------------------------------------------------------------------------
// Verify OTP
// ---------------------------------------------------------------------------
async function handleVerify(
  service: ReturnType<typeof getServiceClient>,
  link: { id: string; group_id: string; reviewer_email: string | null; verified_at: string | null },
  email: string,
  code: string | undefined
): Promise<Response> {
  if (!code || typeof code !== "string" || code.length !== 6) {
    return jsonResponse({ error: "A 6-digit code is required." }, 400);
  }

  // Find the most recent unexpired OTP for this link + email
  const { data: otpRows } = await service
    .from("review_otps")
    .select("id, otp_hash, expires_at, attempts, verified_at")
    .eq("share_link_id", link.id)
    .eq("email", email)
    .is("verified_at", null)
    .gte("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1);

  const otpRow = otpRows?.[0];
  if (!otpRow) {
    return jsonResponse({ error: "No valid code found. Request a new one." }, 400);
  }

  // Check attempts
  if (otpRow.attempts >= MAX_ATTEMPTS) {
    return jsonResponse({ error: "Too many attempts. Request a new code." }, 400);
  }

  // Increment attempts
  await service
    .from("review_otps")
    .update({ attempts: otpRow.attempts + 1 })
    .eq("id", otpRow.id);

  // Verify hash
  const inputHash = await hashOtp(code);
  if (inputHash !== otpRow.otp_hash) {
    const remaining = MAX_ATTEMPTS - (otpRow.attempts + 1);
    return jsonResponse({
      error: remaining > 0
        ? `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : "Too many attempts. Request a new code.",
    }, 400);
  }

  // Mark OTP as verified
  const now = new Date().toISOString();
  await service
    .from("review_otps")
    .update({ verified_at: now })
    .eq("id", otpRow.id);

  // Mark the share link as verified
  await service
    .from("match_share_links")
    .update({ verified_at: now })
    .eq("id", link.id);

  return jsonResponse({ ok: true, verified: true }, 200);
}
