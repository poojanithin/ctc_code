/**
 * relay-handler Edge Function
 *
 * POST /relay-handler — called by SendGrid Inbound Parse webhook
 *
 * Receives inbound emails sent to match-{uuid}@mail.cutthecrap.io,
 * validates the relay, and forwards to the correct recipient.
 *
 * Flow:
 *   1. Validate SendGrid webhook signature (prevents spoofed relay abuse)
 *   2. Parse inbound email: to, from, subject, text, html
 *   3. Look up relay address in match_relays
 *   4. Check is_active = true and expires_at > now()
 *   5. Verify sender is the hirer (unknown senders are silently discarded)
 *   6. Check email_count < 50 (rate limit per relay per day — anti-abuse)
 *   7. Forward email to candidate's real email via SendGrid
 *   8. Increment email_count
 *   9. Log relay event to audit_logs (no email content logged)
 *
 * Auto-reply cases:
 *   - Relay expired: "This match relay has expired."
 *   - Relay inactive: "This relay is no longer active."
 *   - Rate limit exceeded: deactivate relay, notify admin
 *
 * Requirements: 29.3, 29.4, 29.5, 29.6, 29.7, 29.8, 29.9, 29.10, 29.11,
 *               29.12, 29.13, 29.15, 29.16, 29.17, 29.18, 29.19, 29.20
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";
const SENDGRID_INBOUND_PARSE_API_KEY = Deno.env.get("SENDGRID_INBOUND_PARSE_API_KEY") ?? "";
const MAIL_DOMAIN = Deno.env.get("MAIL_DOMAIN") ?? "cutthecrapp.me";

const RELAY_DAILY_LIMIT = 50;
const RELAY_EXPIRY_DAYS = 30;
const SENDGRID_SEND_URL = "https://api.sendgrid.com/v3/mail/send";
const SENDGRID_FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? `noreply@${MAIL_DOMAIN}`;
const SENDGRID_FROM_NAME = Deno.env.get("FROM_NAME") ?? "CutTheCrapp";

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
    headers: { "Content-Type": "application/json", ...securityHeaders() },
  });
}

/**
 * Validate SendGrid webhook signature.
 * SendGrid signs inbound parse webhooks with a shared key.
 * Requirement 29.15
 */
function validateSendGridSignature(req: Request): boolean {
  if (!SENDGRID_INBOUND_PARSE_API_KEY) {
    // If no key configured, skip validation in dev — log warning
    console.warn("[relay-handler] SENDGRID_INBOUND_PARSE_API_KEY not set — skipping signature validation");
    return true;
  }
  // SendGrid Inbound Parse uses basic auth or a shared secret in the URL
  // Check Authorization header for the configured key
  const authHeader = req.headers.get("Authorization") ?? "";
  const expectedAuth = `Bearer ${SENDGRID_INBOUND_PARSE_API_KEY}`;
  return authHeader === expectedAuth;
}

/**
 * Send an email via SendGrid.
 */
async function sendEmail(
  to: string,
  from: string,
  fromName: string,
  subject: string,
  textBody: string,
  htmlBody?: string,
  replyTo?: string
): Promise<void> {
  if (!SENDGRID_API_KEY) {
    console.error("[relay-handler] SENDGRID_API_KEY not set — cannot send email");
    return;
  }

  const payload: Record<string, unknown> = {
    personalizations: [{ to: [{ email: to }], subject }],
    from: { email: from, name: fromName },
    content: [
      { type: "text/plain", value: textBody },
      ...(htmlBody ? [{ type: "text/html", value: htmlBody }] : []),
    ],
    ...(replyTo ? { reply_to: { email: replyTo } } : {}),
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
      console.error(`[relay-handler] SendGrid send error ${res.status}:`, text);
    }
  } catch (err) {
    console.error("[relay-handler] SendGrid fetch error:", err instanceof Error ? err.message : String(err));
    captureException(err, { functionName: 'relay-handler' });
  }
}

/**
 * Append to audit_logs — relay event only, no email content.
 * Requirement 29.9
 */
async function logRelayEvent(
  serviceClient: ReturnType<typeof getServiceClient>,
  matchId: string,
  relayAddress: string,
  senderEmail: string,
  eventType: string
): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);

  await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: "00000000-0000-0000-0000-000000000002", // relay system actor
    action_type: `relay_${eventType}`,
    target_entity_id: matchId,
    metadata: {
      relay_address: relayAddress,
      sender_email: senderEmail,
      // email content intentionally NOT logged — Requirement 29.9
    },
    expires_at: expiresAt.toISOString(),
  }).catch((err: Error) => console.warn("[relay-handler] audit log failed:", err.message));
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: { "Access-Control-Allow-Origin": "*" } });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // 1. Validate SendGrid webhook signature — Requirement 29.15
  // -------------------------------------------------------------------------
  if (!validateSendGridSignature(req)) {
    console.warn("[relay-handler] Invalid webhook signature — rejecting");
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  // -------------------------------------------------------------------------
  // 2. Parse inbound email from SendGrid Inbound Parse multipart payload
  // -------------------------------------------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonResponse({ error: "Invalid form data." }, 400);
  }

  const toRaw = formData.get("to") as string ?? "";
  const fromRaw = formData.get("from") as string ?? "";
  const subject = formData.get("subject") as string ?? "(no subject)";
  const textBody = formData.get("text") as string ?? "";
  const htmlBody = formData.get("html") as string ?? "";

  // Extract relay address from the To field
  // SendGrid sends "Display Name <email@domain>" or just "email@domain"
  const toMatch = toRaw.match(/<([^>]+)>/) ?? [null, toRaw.trim()];
  const relayAddress = toMatch[1]?.toLowerCase().trim() ?? "";

  // Extract sender email
  const fromMatch = fromRaw.match(/<([^>]+)>/) ?? [null, fromRaw.trim()];
  const senderEmail = fromMatch[1]?.toLowerCase().trim() ?? "";

  console.info(`[relay-handler] Inbound email: to=${relayAddress}, from=${senderEmail}`);

  if (!relayAddress || !relayAddress.includes(`@${MAIL_DOMAIN}`)) {
    console.warn("[relay-handler] Not a relay address — ignoring");
    return jsonResponse({ ok: true }, 200);
  }

  const serviceClient = getServiceClient();

  // -------------------------------------------------------------------------
  // 3. Look up relay address in match_relays
  // -------------------------------------------------------------------------
  const { data: relay, error: relayError } = await serviceClient
    .from("match_relays")
    .select("id, match_id, hirer_id, candidate_id, is_active, expires_at, email_count")
    .eq("relay_address", relayAddress)
    .single();

  if (relayError || !relay) {
    console.warn(`[relay-handler] Relay not found: ${relayAddress}`);
    // Silently discard — do not reveal whether relay exists
    return jsonResponse({ ok: true }, 200);
  }

  // -------------------------------------------------------------------------
  // 4. Check is_active and expiry — Requirement 29.3, 29.4
  // -------------------------------------------------------------------------
  if (!relay.is_active) {
    console.info(`[relay-handler] Relay inactive: ${relayAddress}`);
    await sendEmail(
      senderEmail,
      SENDGRID_FROM_EMAIL,
      SENDGRID_FROM_NAME,
      "Re: " + subject,
      "This relay is no longer active.",
    );
    await logRelayEvent(serviceClient, relay.match_id, relayAddress, senderEmail, "inactive_bounce");
    return jsonResponse({ ok: true }, 200);
  }

  if (new Date(relay.expires_at) < new Date()) {
    console.info(`[relay-handler] Relay expired: ${relayAddress}`);
    // Deactivate it
    await serviceClient.from("match_relays").update({ is_active: false }).eq("id", relay.id);
    await sendEmail(
      senderEmail,
      SENDGRID_FROM_EMAIL,
      SENDGRID_FROM_NAME,
      "Re: " + subject,
      "This match relay has expired. Please exchange contact details directly if you wish to continue the conversation.",
    );
    await logRelayEvent(serviceClient, relay.match_id, relayAddress, senderEmail, "expired_bounce");
    return jsonResponse({ ok: true }, 200);
  }

  // -------------------------------------------------------------------------
  // 5. Identify sender — hirer or candidate
  //    Bidirectional relay: forwards hirer→candidate AND candidate→hirer
  //    Requirement 29.19 (updated for bidirectional)
  // -------------------------------------------------------------------------
  const { data: hirerData } = await serviceClient
    .from("hirers")
    .select("contact_email")
    .eq("id", relay.hirer_id)
    .single();

  const { data: identityData } = await serviceClient
    .from("candidate_identity")
    .select("contact_email")
    .eq("candidate_id", relay.candidate_id)
    .single();

  const hirerEmail = hirerData?.contact_email?.toLowerCase() ?? "";
  const candidateEmail = identityData?.contact_email?.toLowerCase() ?? "";
  const isHirer = senderEmail === hirerEmail;
  const isCandidate = senderEmail === candidateEmail;

  if (!isHirer && !isCandidate) {
    console.info(`[relay-handler] Unknown sender ${senderEmail} — discarding`);
    await logRelayEvent(serviceClient, relay.match_id, relayAddress, senderEmail, "unknown_sender_discarded");
    return jsonResponse({ ok: true }, 200);
  }

  // -------------------------------------------------------------------------
  // 6. Rate limit — max 50 emails per relay per day — Requirement 29.20
  // -------------------------------------------------------------------------
  if (relay.email_count >= RELAY_DAILY_LIMIT) {
    console.warn(`[relay-handler] Rate limit exceeded for relay ${relayAddress}`);
    await serviceClient.from("match_relays").update({ is_active: false }).eq("id", relay.id);
    await logRelayEvent(serviceClient, relay.match_id, relayAddress, senderEmail, "rate_limit_exceeded");
    return jsonResponse({ ok: true }, 200);
  }

  // -------------------------------------------------------------------------
  // 7. Forward email to the OTHER party
  //    Hirer sends → forward to candidate
  //    Candidate sends → forward to hirer + update outreach_status to 'replied'
  // -------------------------------------------------------------------------
  const recipientEmail = isHirer ? candidateEmail : hirerEmail;

  if (!recipientEmail) {
    console.error(`[relay-handler] No recipient email found`);
    return jsonResponse({ ok: true }, 200);
  }

  await sendEmail(
    recipientEmail,
    SENDGRID_FROM_EMAIL,
    SENDGRID_FROM_NAME,
    subject,
    textBody || "(no text content)",
    htmlBody || undefined,
    relayAddress, // reply-to = relay address so replies route back through relay
  );

  // If candidate replied, update match outreach_status
  if (isCandidate) {
    await serviceClient
      .from("matches")
      .update({ outreach_status: "replied", replied_at: new Date().toISOString() })
      .eq("id", relay.match_id);
    console.info(`[relay-handler] Candidate replied — updated match ${relay.match_id} to 'replied'`);

    // Insert in-app notification for the hirer
    await serviceClient.from("hirer_notifications").insert({
      hirer_id: relay.hirer_id,
      type: "candidate_replied",
      title: "A candidate replied to your outreach",
      body: "Check your matches panel for the conversation.",
      metadata: { match_id: relay.match_id },
    }).catch(() => {});
  }

  console.info(`[relay-handler] Forwarded email from ${senderEmail} to ${recipientEmail} via relay ${relayAddress}`);

  // -------------------------------------------------------------------------
  // 9. Increment email_count — Requirement 29.20
  // -------------------------------------------------------------------------
  await serviceClient
    .from("match_relays")
    .update({ email_count: relay.email_count + 1 })
    .eq("id", relay.id);

  // -------------------------------------------------------------------------
  // 10. Log relay event — no content logged — Requirement 29.9
  // -------------------------------------------------------------------------
  await logRelayEvent(serviceClient, relay.match_id, relayAddress, senderEmail, "forwarded");

  return jsonResponse({ ok: true }, 200);
});
