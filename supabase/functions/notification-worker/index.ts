/**
 * notification-worker Edge Function
 *
 * Internal function — called by other edge functions (hirer-decision,
 * matching-engine, application-expiry). Not exposed directly to clients.
 *
 * POST /notification-worker
 * Authorization: Bearer <service-role-key>
 * Body: { event: string, ...event-specific fields }
 *
 * Supported events:
 *
 *   'match_created'
 *     { application_id, candidate_id, hirer_id, role_id }
 *     → Expo push to candidate: "You matched with a company — check matches."
 *     → SendGrid email to hirer with full match details
 *
 *   'application_expiry_warning'
 *     { application_id, candidate_id }
 *     → Expo push to candidate: "Application expires in 24 hours."
 *
 *   'new_role_match'
 *     { candidate_id, role_id }
 *     → Expo push to candidate: "New role matched your profile."
 *
 *   'profile_deactivated'
 *     { candidate_id }
 *     → Expo push to candidate: "Your profile is inactive. Tap to reactivate."
 *
 *   'role_expired'
 *     { role_id }
 *     → Expo push to all candidates with pending applications on that role:
 *       "This role has closed. Your slot is now free."
 *
 * All notification failures are logged but do not cause a non-2xx response —
 * notifications are best-effort and must not block the calling function.
 *
 * Requirements: 15.1, 15.2, 15.3, 15.4
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") ?? "";
const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
  );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Expo Push API endpoint. */
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** SendGrid send endpoint. */
const SENDGRID_SEND_URL = "https://api.sendgrid.com/v3/mail/send";

/** Platform sender address for SendGrid emails. */
const SENDGRID_FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "noreply@cutthecrapp.me";
const SENDGRID_FROM_NAME = Deno.env.get("FROM_NAME") ?? "CutTheCrapp";

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

/** Discriminated union of all supported notification events. */
type NotificationEvent =
  | MatchCreatedEvent
  | ApplicationExpiryWarningEvent
  | NewRoleMatchEvent
  | ProfileDeactivatedEvent
  | RoleExpiredEvent
  | VoiceFailedEvent
  | QueueEmptyEvent
  | RoleExpiredLowMatchesEvent
  | GhostJobNudgeEvent
  | RepostWarningEvent
  | NoMatchAdviceEvent
  | InactivityWarning1Event
  | InactivityWarning2Event
  | AutoArchiveNotificationEvent
  | RoleRepostedCandidateEvent
  | ShareLinkCreatedEvent
  | HirerApprovedEvent
  | HirerSignupPendingEvent
  | CandidateWelcomeEvent
  | OutreachSentEvent
  | MatchCandidateEvent;

interface MatchCreatedEvent {
  event: "match_created";
  application_id: string;
  candidate_id: string;
  hirer_id: string;
  role_id: string;
  relay_address?: string | null; // Requirement 29 — relay address for hirer email
}

interface ApplicationExpiryWarningEvent {
  event: "application_expiry_warning";
  application_id: string;
  candidate_id: string;
}

interface NewRoleMatchEvent {
  event: "new_role_match";
  candidate_id: string;
  role_id: string;
}

interface ProfileDeactivatedEvent {
  event: "profile_deactivated";
  candidate_id: string;
}

interface RoleExpiredEvent {
  event: "role_expired";
  role_id: string;
}

interface VoiceFailedEvent {
  event: "voice_failed";
  candidate_id: string;
  role_id: string;
}

interface QueueEmptyEvent {
  event: "queue_empty";
  hirer_id: string;
  role_id: string;
}

interface RoleExpiredLowMatchesEvent {
  event: "role_expired_low_matches";
  hirer_id: string;
  role_id: string;
  match_count: number;
}

// Ghost Job Prevention event types

interface GhostJobNudgeEvent {
  event: "ghost_job_nudge";
  hirer_id: string;
  role_id: string;
}

interface RepostWarningEvent {
  event: "repost_warning";
  hirer_id: string;
  role_id?: string;
}

interface NoMatchAdviceEvent {
  event: "no_match_advice";
  hirer_id: string;
  role_id: string;
}

interface InactivityWarning1Event {
  event: "inactivity_warning_1";
  hirer_id: string;
}

interface InactivityWarning2Event {
  event: "inactivity_warning_2";
  hirer_id: string;
}

interface AutoArchiveNotificationEvent {
  event: "auto_archive_notification";
  hirer_id: string;
}

interface RoleRepostedCandidateEvent {
  event: "role_reposted_candidate";
  candidate_id: string;
  role_id: string;
  original_role_id: string;
}

/**
 * Emitted by match-share-links when a hirer shares matches with reviewers.
 * Sends a plain-text email to a single recipient with the review URL.
 */
interface ShareLinkCreatedEvent {
  event: "share_link_created";
  recipient_email: string;
  hirer_company: string | null;
  role_title: string;
  candidate_count: number;
  note: string | null;
  url: string;
  expires_at: string;
}

interface HirerApprovedEvent {
  event: "hirer_approved";
  hirer_id: string;
}

interface HirerSignupPendingEvent {
  event: "hirer_signup_pending";
  hirer_email: string;
  company_name: string;
  company_size: string;
  industry: string;
}

interface CandidateWelcomeEvent {
  event: "candidate_welcome";
  candidate_id: string;
}

interface OutreachSentEvent {
  event: "outreach_sent";
  candidate_id: string;
  role_id: string;
  match_id: string;
}

interface MatchCandidateEvent {
  event: "match_candidate";
  candidate_id: string;
  role_id: string;
}

/** Expo push message payload. */
interface ExpoPushMessage {
  to: string;
  title?: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  badge?: number;
  channelId?: string;
}

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

/**
 * Service-role client — bypasses RLS.
 * Used for all DB reads (push_tokens, hirers, candidates, assessments, roles).
 */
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
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", ...securityHeaders() },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

// ---------------------------------------------------------------------------
// Request body validation
// ---------------------------------------------------------------------------

function validateEventBody(
  raw: unknown
):
  | { valid: true; event: NotificationEvent }
  | { valid: false; error: string; status: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Request body must be a JSON object.", status: 400 };
  }

  const body = raw as Record<string, unknown>;

  if (typeof body.event !== "string") {
    return { valid: false, error: "event field is required and must be a string.", status: 400 };
  }

  switch (body.event) {
    case "match_created": {
      if (
        typeof body.application_id !== "string" ||
        typeof body.candidate_id !== "string" ||
        typeof body.hirer_id !== "string" ||
        typeof body.role_id !== "string"
      ) {
        return {
          valid: false,
          error: "match_created requires: application_id, candidate_id, hirer_id, role_id.",
          status: 400,
        };
      }
      return {
        valid: true,
        event: {
          event: "match_created",
          application_id: body.application_id,
          candidate_id: body.candidate_id,
          hirer_id: body.hirer_id,
          role_id: body.role_id,
          relay_address: typeof body.relay_address === "string" ? body.relay_address : null,
        },
      };
    }

    case "application_expiry_warning": {
      if (
        typeof body.application_id !== "string" ||
        typeof body.candidate_id !== "string"
      ) {
        return {
          valid: false,
          error: "application_expiry_warning requires: application_id, candidate_id.",
          status: 400,
        };
      }
      return {
        valid: true,
        event: {
          event: "application_expiry_warning",
          application_id: body.application_id,
          candidate_id: body.candidate_id,
        },
      };
    }

    case "new_role_match": {
      if (
        typeof body.candidate_id !== "string" ||
        typeof body.role_id !== "string"
      ) {
        return {
          valid: false,
          error: "new_role_match requires: candidate_id, role_id.",
          status: 400,
        };
      }
      return {
        valid: true,
        event: {
          event: "new_role_match",
          candidate_id: body.candidate_id,
          role_id: body.role_id,
        },
      };
    }

    case "profile_deactivated": {
      if (typeof body.candidate_id !== "string") {
        return {
          valid: false,
          error: "profile_deactivated requires: candidate_id.",
          status: 400,
        };
      }
      return {
        valid: true,
        event: {
          event: "profile_deactivated",
          candidate_id: body.candidate_id,
        },
      };
    }

    case "role_expired": {
      if (typeof body.role_id !== "string") {
        return { valid: false, error: "role_expired requires: role_id.", status: 400 };
      }
      return { valid: true, event: { event: "role_expired", role_id: body.role_id } };
    }

    case "voice_failed": {
      if (typeof body.candidate_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "voice_failed requires: candidate_id, role_id.", status: 400 };
      }
      return { valid: true, event: { event: "voice_failed", candidate_id: body.candidate_id, role_id: body.role_id } };
    }

    case "queue_empty": {
      if (typeof body.hirer_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "queue_empty requires: hirer_id, role_id.", status: 400 };
      }
      return { valid: true, event: { event: "queue_empty", hirer_id: body.hirer_id, role_id: body.role_id } };
    }

    case "role_expired_low_matches": {
      if (typeof body.hirer_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "role_expired_low_matches requires: hirer_id, role_id, match_count.", status: 400 };
      }
      return { valid: true, event: { event: "role_expired_low_matches", hirer_id: body.hirer_id, role_id: body.role_id, match_count: typeof body.match_count === "number" ? body.match_count : 0 } };
    }

    // Ghost Job Prevention event types

    case "ghost_job_nudge": {
      if (typeof body.hirer_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "ghost_job_nudge requires: hirer_id, role_id.", status: 400 };
      }
      return { valid: true, event: { event: "ghost_job_nudge", hirer_id: body.hirer_id, role_id: body.role_id } };
    }

    case "repost_warning": {
      if (typeof body.hirer_id !== "string") {
        return { valid: false, error: "repost_warning requires: hirer_id.", status: 400 };
      }
      return { valid: true, event: { event: "repost_warning", hirer_id: body.hirer_id, role_id: typeof body.role_id === "string" ? body.role_id : undefined } };
    }

    case "no_match_advice": {
      if (typeof body.hirer_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "no_match_advice requires: hirer_id, role_id.", status: 400 };
      }
      return { valid: true, event: { event: "no_match_advice", hirer_id: body.hirer_id, role_id: body.role_id } };
    }

    case "inactivity_warning_1": {
      if (typeof body.hirer_id !== "string") {
        return { valid: false, error: "inactivity_warning_1 requires: hirer_id.", status: 400 };
      }
      return { valid: true, event: { event: "inactivity_warning_1", hirer_id: body.hirer_id } };
    }

    case "inactivity_warning_2": {
      if (typeof body.hirer_id !== "string") {
        return { valid: false, error: "inactivity_warning_2 requires: hirer_id.", status: 400 };
      }
      return { valid: true, event: { event: "inactivity_warning_2", hirer_id: body.hirer_id } };
    }

    case "auto_archive_notification": {
      if (typeof body.hirer_id !== "string") {
        return { valid: false, error: "auto_archive_notification requires: hirer_id.", status: 400 };
      }
      return { valid: true, event: { event: "auto_archive_notification", hirer_id: body.hirer_id } };
    }

    case "role_reposted_candidate": {
      if (typeof body.candidate_id !== "string" || typeof body.role_id !== "string" || typeof body.original_role_id !== "string") {
        return { valid: false, error: "role_reposted_candidate requires: candidate_id, role_id, original_role_id.", status: 400 };
      }
      return { valid: true, event: { event: "role_reposted_candidate", candidate_id: body.candidate_id, role_id: body.role_id, original_role_id: body.original_role_id } };
    }

    case "share_link_created": {
      if (
        typeof body.recipient_email !== "string" ||
        typeof body.role_title !== "string" ||
        typeof body.candidate_count !== "number" ||
        typeof body.url !== "string" ||
        typeof body.expires_at !== "string"
      ) {
        return {
          valid: false,
          error: "share_link_created requires: recipient_email, role_title, candidate_count, url, expires_at.",
          status: 400,
        };
      }
      return {
        valid: true,
        event: {
          event: "share_link_created",
          recipient_email: body.recipient_email,
          hirer_company: typeof body.hirer_company === "string" ? body.hirer_company : null,
          role_title: body.role_title,
          candidate_count: body.candidate_count,
          note: typeof body.note === "string" ? body.note : null,
          url: body.url,
          expires_at: body.expires_at,
        },
      };
    }

    case "hirer_approved": {
      if (typeof body.hirer_id !== "string") {
        return { valid: false, error: "hirer_approved requires: hirer_id.", status: 400 };
      }
      return { valid: true, event: { event: "hirer_approved", hirer_id: body.hirer_id } };
    }

    case "hirer_signup_pending": {
      if (typeof body.hirer_email !== "string" || typeof body.company_name !== "string") {
        return { valid: false, error: "hirer_signup_pending requires: hirer_email, company_name.", status: 400 };
      }
      return { valid: true, event: { event: "hirer_signup_pending", hirer_email: body.hirer_email, company_name: body.company_name, company_size: body.company_size ?? "", industry: body.industry ?? "" } };
    }

    case "candidate_welcome": {
      if (typeof body.candidate_id !== "string") {
        return { valid: false, error: "candidate_welcome requires: candidate_id.", status: 400 };
      }
      return { valid: true, event: { event: "candidate_welcome", candidate_id: body.candidate_id } };
    }

    case "outreach_sent": {
      if (typeof body.candidate_id !== "string" || typeof body.role_id !== "string" || typeof body.match_id !== "string") {
        return { valid: false, error: "outreach_sent requires: candidate_id, role_id, match_id.", status: 400 };
      }
      return { valid: true, event: { event: "outreach_sent", candidate_id: body.candidate_id, role_id: body.role_id, match_id: body.match_id } };
    }

    case "match_candidate": {
      if (typeof body.candidate_id !== "string" || typeof body.role_id !== "string") {
        return { valid: false, error: "match_candidate requires: candidate_id, role_id.", status: 400 };
      }
      return { valid: true, event: { event: "match_candidate", candidate_id: body.candidate_id, role_id: body.role_id } };
    }

    default:
      return {
        valid: false,
        error: `Unknown event type: ${body.event}.`,
        status: 400,
      };
  }
}

// ---------------------------------------------------------------------------
// Expo push notifications
// ---------------------------------------------------------------------------

/**
 * Fetch all Expo push tokens for a candidate from the push_tokens table.
 * A candidate may have multiple devices registered.
 */
async function fetchPushTokens(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string
): Promise<string[]> {
  const { data, error } = await serviceClient
    .from("push_tokens")
    .select("token")
    .eq("candidate_id", candidateId);

  if (error) {
    console.error(
      `push_tokens fetch failed for candidate ${candidateId}:`,
      error.message
    );
    return [];
  }

  return (data ?? []).map((row: { token: string }) => row.token);
}

/**
 * Send one or more Expo push notifications.
 * Uses the Expo Push API batch endpoint.
 * Requirement 15.1, 15.3, 15.4
 */
async function sendExpoPush(messages: ExpoPushMessage[]): Promise<void> {
  if (messages.length === 0) return;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  // Include access token if configured (required for enhanced delivery receipts)
  if (EXPO_ACCESS_TOKEN) {
    headers["Authorization"] = `Bearer ${EXPO_ACCESS_TOKEN}`;
  }

  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(messages),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `Expo Push API error (status ${response.status}):`,
        text
      );
    } else {
      const result = await response.json();
      console.info(
        `Expo push sent (${messages.length} message(s)):`,
        JSON.stringify(result)
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Expo push fetch error:", message);
  }
}

/**
 * Convenience: fetch push tokens for a candidate and send a push notification.
 * Silently skips if the candidate has no registered tokens.
 */
async function pushToCandidate(
  serviceClient: ReturnType<typeof getServiceClient>,
  candidateId: string,
  body: string,
  data?: Record<string, unknown>
): Promise<void> {
  const tokens = await fetchPushTokens(serviceClient, candidateId);

  if (tokens.length === 0) {
    console.info(
      `No push tokens found for candidate ${candidateId} — skipping push.`
    );
    return;
  }

  const messages: ExpoPushMessage[] = tokens.map((token) => ({
    to: token,
    body,
    sound: "default",
    ...(data ? { data } : {}),
  }));

  await sendExpoPush(messages);
}

// ---------------------------------------------------------------------------
// SendGrid email
// ---------------------------------------------------------------------------

/**
 * Send a transactional email via SendGrid.
 * Requirement 15.2
 */
async function sendEmail(
  toEmail: string,
  subject: string,
  htmlBody: string,
  textBody: string
): Promise<void> {
  if (!SENDGRID_API_KEY) {
    console.error("SENDGRID_API_KEY is not set — skipping email.");
    return;
  }

  const payload = {
    personalizations: [
      {
        to: [{ email: toEmail }],
        subject,
      },
    ],
    from: {
      email: SENDGRID_FROM_EMAIL,
      name: SENDGRID_FROM_NAME,
    },
    content: [
      { type: "text/plain", value: textBody },
      { type: "text/html", value: htmlBody },
    ],
  };

  try {
    const response = await fetch(SENDGRID_SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SENDGRID_API_KEY}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `SendGrid API error (status ${response.status}):`,
        text
      );
    } else {
      console.info(`SendGrid email sent to ${toEmail} — subject: "${subject}"`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("SendGrid fetch error:", message);
  }
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

/**
 * Handle 'match_created' event.
 *
 * 1. Send Expo push to candidate: "You matched with a company — check matches."
 * 2. Send SendGrid email to hirer with full match details.
 *
 * Requirements: 15.1, 15.2
 */
async function handleMatchCreated(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: MatchCreatedEvent
): Promise<void> {
  const { application_id, candidate_id, hirer_id, role_id } = ev;

  // -------------------------------------------------------------------------
  // 1. Expo push to candidate — Requirement 15.1
  // -------------------------------------------------------------------------
  await pushToCandidate(
    serviceClient,
    candidate_id,
    "You matched with a company — check matches.",
    { event: "match_created", application_id, role_id }
  );

  // -------------------------------------------------------------------------
  // 2. SendGrid email to hirer — Requirement 15.2
  //    Fetch hirer contact_email and match details for the email body.
  // -------------------------------------------------------------------------

  // Fetch hirer email
  const { data: hirerData, error: hirerError } = await serviceClient
    .from("hirers")
    .select("contact_email, company_name")
    .eq("id", hirer_id)
    .single();

  if (hirerError || !hirerData) {
    console.error(
      `handleMatchCreated: failed to fetch hirer ${hirer_id}:`,
      hirerError?.message
    );
    return;
  }

  // Fetch candidate profile (anonymised fields only — identity revealed via separate join)
  const { data: candidateData, error: candidateError } = await serviceClient
    .from("candidates")
    .select("first_name, skills, years_experience, work_preference, city, portfolio_url, github_url, linkedin_url")
    .eq("id", candidate_id)
    .single();

  if (candidateError || !candidateData) {
    console.error(
      `handleMatchCreated: failed to fetch candidate ${candidate_id}:`,
      candidateError?.message
    );
    // Still attempt to send a minimal email without candidate details
  }

  // Fetch candidate identity (only valid because matched = true — Requirement 17.4)
  const { data: identityData, error: identityError } = await serviceClient
    .from("candidate_identity")
    .select("last_name, contact_email")
    .eq("candidate_id", candidate_id)
    .single();

  if (identityError || !identityData) {
    console.error(
      `handleMatchCreated: failed to fetch candidate_identity for ${candidate_id}:`,
      identityError?.message
    );
  }

  // Fetch assessment data for MCQ score and voice summary
  const { data: assessmentData, error: assessmentError } = await serviceClient
    .from("assessments")
    .select("mcq_score, voice_summary")
    .eq("candidate_id", candidate_id)
    .eq("role_id", role_id)
    .single();

  if (assessmentError) {
    console.error(
      `handleMatchCreated: failed to fetch assessment for candidate ${candidate_id}, role ${role_id}:`,
      assessmentError.message
    );
  }

  // Fetch role title for context
  const { data: roleData, error: roleError } = await serviceClient
    .from("roles")
    .select("title")
    .eq("id", role_id)
    .single();

  if (roleError) {
    console.error(
      `handleMatchCreated: failed to fetch role ${role_id}:`,
      roleError.message
    );
  }

  // Build email content — relay address shown, NOT candidate real email (Req 29.3)
  const firstName = candidateData?.first_name ?? "Candidate";
  const relayEmail = ev.relay_address ?? "(relay address unavailable)";
  const skills = (candidateData?.skills ?? []).join(", ") || "(none listed)";
  const mcqScore = assessmentData?.mcq_score != null
    ? `${assessmentData.mcq_score}%`
    : "N/A";
  const voiceSummary = assessmentData?.voice_summary ?? "N/A";
  const roleTitle = roleData?.title ?? "your role";

  const links: string[] = [];
  if (candidateData?.portfolio_url) links.push(`Portfolio: ${candidateData.portfolio_url}`);
  if (candidateData?.github_url) links.push(`GitHub: ${candidateData.github_url}`);
  if (candidateData?.linkedin_url) links.push(`LinkedIn: ${candidateData.linkedin_url}`);
  const linksText = links.length > 0 ? links.join("\n") : "No links provided.";
  const linksHtml = links.length > 0
    ? links.map((l) => `<li>${l}</li>`).join("")
    : "<li>No links provided.</li>";

  const subject = `You matched with a candidate for ${roleTitle}`;

  const textBody = [
    `Hi ${hirerData.company_name},`,
    "",
    `You matched with a candidate for your role: ${roleTitle}.`,
    "",
    `Candidate first name: ${firstName}`,
    "",
    `To reach your match, email: ${relayEmail}`,
    "Your real email will not be revealed to the candidate unless you share it directly.",
    "The candidate's real email will not be revealed to you by the platform.",
    "",
    "Candidate Skills:",
    `  ${skills}`,
    "",
    "Assessment Results:",
    `  MCQ Score: ${mcqScore}`,
    `  Voice Summary: ${voiceSummary}`,
    "",
    linksText,
    "",
    "You matched. Reach out to the candidate directly.",
    "",
    "— The CutTheCrapp Team",
  ].join("\n");

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="font-family: sans-serif; color: #111; max-width: 600px; margin: 0 auto; padding: 24px;">
  <h2 style="color: #1a1a1a;">You matched with a candidate 🎉</h2>
  <p>Hi <strong>${hirerData.company_name}</strong>,</p>
  <p>You matched with a candidate for your role: <strong>${roleTitle}</strong>.</p>

  <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:16px;margin:20px 0;">
    <p style="margin:0 0 8px;font-weight:600;">Candidate first name: ${firstName}</p>
    <p style="margin:0 0 4px;">To reach your match, email:</p>
    <a href="mailto:${relayEmail}" style="font-size:16px;font-weight:700;color:#2563eb;">${relayEmail}</a>
    <p style="margin:8px 0 0;font-size:13px;color:#6b7280;">Your real email will not be revealed to the candidate unless you share it directly. The candidate's real email will not be revealed to you by the platform.</p>
  </div>

  <h3>Skills</h3>
  <p>${skills}</p>

  <h3>Assessment Results</h3>
  <table style="border-collapse: collapse; width: 100%;">
    <tr><td style="padding: 4px 8px; font-weight: bold;">MCQ Score</td><td style="padding: 4px 8px;">${mcqScore}</td></tr>
    <tr><td style="padding: 4px 8px; font-weight: bold;">Voice Summary</td><td style="padding: 4px 8px;">${voiceSummary}</td></tr>
  </table>

  <h3>Links</h3>
  <ul>${linksHtml}</ul>

  <p style="margin-top: 24px; font-size: 1.1em; font-weight: bold;">You matched. Reach out to the candidate directly.</p>
  <p style="color: #666; font-size: 0.9em;">— The CutTheCrapp Team</p>
</body>
</html>
`.trim();

  await sendEmail(hirerData.contact_email, subject, htmlBody, textBody);

  // Insert in-app notification for the hirer
  const { error: notificationError } = await serviceClient.from("hirer_notifications").insert({
    hirer_id: hirer_id,
    type: "match_created",
    title: `New match with ${firstName}`,
    body: `You matched with a candidate for ${roleTitle}.`,
    metadata: { role_id, candidate_id, application_id },
  });
  if (notificationError) {
    console.warn("notification insert failed:", notificationError.message);
  }
}

/**
 * Handle 'application_expiry_warning' event.
 *
 * Send Expo push to candidate: "Application expires in 24 hours."
 * Requirement 15.3
 */
async function handleApplicationExpiryWarning(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: ApplicationExpiryWarningEvent
): Promise<void> {
  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "Application expires in 24 hours.",
    { event: "application_expiry_warning", application_id: ev.application_id }
  );
}

/**
 * Handle 'new_role_match' event.
 *
 * Send Expo push to candidate: "New role matched your profile."
 * Requirement 15.4
 */
async function handleNewRoleMatch(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: NewRoleMatchEvent
): Promise<void> {
  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "New role matched your profile.",
    { event: "new_role_match", role_id: ev.role_id }
  );
}

/**
 * Handle 'profile_deactivated' event.
 *
 * Send Expo push to candidate: "Your profile is inactive. Tap to reactivate."
 * Requirement 8.1 (deactivation notification)
 */
async function handleProfileDeactivated(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: ProfileDeactivatedEvent
): Promise<void> {
  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "Your profile is inactive. Tap to reactivate.",
    { event: "profile_deactivated" }
  );
}

/**
 * Handle 'voice_failed' — notify candidate that a technical voice processing
 * failure needs a re-record. Requirement 31.1
 */
async function handleVoiceFailed(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: VoiceFailedEvent
): Promise<void> {
  const [{ data: identityData }, { data: candidateData }, { data: roleData }] = await Promise.all([
    serviceClient
      .from("candidate_identity")
      .select("contact_email")
      .eq("candidate_id", ev.candidate_id)
      .single(),
    serviceClient
      .from("candidates")
      .select("first_name")
      .eq("id", ev.candidate_id)
      .single(),
    serviceClient
      .from("roles")
      .select("title")
      .eq("id", ev.role_id)
      .single(),
  ]);

  const firstName = candidateData?.first_name ?? "there";
  const roleTitle = roleData?.title ?? "the role";

  if (identityData?.contact_email) {
    const subject = "Please re-record your voice response";
    const htmlBody = `
      <p>Hi ${escapeHtml(firstName)},</p>
      <p>Your voice recording for <strong>${escapeHtml(roleTitle)}</strong> could not be processed because of a technical issue. This will not count against your assessment.</p>
      <p>Please open CutTheCrapp and re-record your voice response.</p>
      <p>Thanks,<br/>CutTheCrapp</p>
    `;
    const textBody = [
      `Hi ${firstName},`,
      "",
      `Your voice recording for ${roleTitle} could not be processed because of a technical issue. This will not count against your assessment.`,
      "",
      "Please open CutTheCrapp and re-record your voice response.",
      "",
      "Thanks,",
      "CutTheCrapp",
    ].join("\n");

    await sendEmail(identityData.contact_email, subject, htmlBody, textBody);
  }

  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "Your recording could not be processed because of a technical issue. Please re-record your voice response.",
    { event: "voice_failed", role_id: ev.role_id }
  );
}

/**
 * Handle 'queue_empty' — email hirer: "You've reviewed all candidates."
 * Requirement 31.9
 */
async function handleQueueEmpty(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: QueueEmptyEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  const { data: roleData } = await serviceClient
    .from("roles").select("title").eq("id", ev.role_id).single();
  const roleTitle = roleData?.title ?? "your role";

  await sendEmail(
    hirerData.contact_email,
    `You've reviewed all candidates for ${roleTitle}`,
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>You have reviewed all current candidates for <strong>${roleTitle}</strong>. New candidates may still be matching — check back soon.</p><p>— The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYou have reviewed all current candidates for ${roleTitle}. New candidates may still be matching — check back soon.\n\n— The CutTheCrapp Team`
  );
}

/**
 * Handle 'role_expired_low_matches' — email hirer with match count.
 * Requirement 31.10
 */
async function handleRoleExpiredLowMatches(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: RoleExpiredLowMatchesEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  const { data: roleData } = await serviceClient
    .from("roles").select("title").eq("id", ev.role_id).single();
  const roleTitle = roleData?.title ?? "your role";
  const matchCount = ev.match_count;

  await sendEmail(
    hirerData.contact_email,
    `Your role has expired — ${matchCount} match${matchCount !== 1 ? 'es' : ''}`,
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>Your role <strong>${roleTitle}</strong> has expired with <strong>${matchCount}</strong> match${matchCount !== 1 ? 'es' : ''}. Repost to continue receiving candidates.</p><p>— The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYour role "${roleTitle}" has expired with ${matchCount} match${matchCount !== 1 ? 'es' : ''}. Repost to continue receiving candidates.\n\n— The CutTheCrapp Team`
  );
}

async function handleRoleExpired(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: RoleExpiredEvent
): Promise<void> {
  // Find all pending applications for this role
  const { data: applications, error } = await serviceClient
    .from("applications")
    .select("candidate_id")
    .eq("role_id", ev.role_id)
    .eq("status", "pending");

  if (error) {
    console.error(`handleRoleExpired: failed to fetch applications for role ${ev.role_id}:`, error.message);
    return;
  }

  const candidateIds = (applications ?? []).map((a: { candidate_id: string }) => a.candidate_id);
  console.info(`handleRoleExpired: notifying ${candidateIds.length} candidate(s) for role ${ev.role_id}`);

  for (const candidateId of candidateIds) {
    await pushToCandidate(
      serviceClient,
      candidateId,
      "This role has closed. Your slot is now free.",
      { event: "role_expired", role_id: ev.role_id }
    );
  }
}

// ---------------------------------------------------------------------------
// Ghost Job Prevention handlers
// ---------------------------------------------------------------------------

async function handleGhostJobNudge(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: GhostJobNudgeEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  const { data: roleData } = await serviceClient
    .from("roles").select("title").eq("id", ev.role_id).single();
  const roleTitle = roleData?.title ?? "your role";

  await sendEmail(
    hirerData.contact_email,
    `Candidates are waiting for your review on ${roleTitle}`,
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>You have candidates waiting for review on <strong>${roleTitle}</strong>. Taking a few minutes to review them helps you find the right match faster.</p><p><a href="https://app.cutthecrapp.me/roles/${ev.role_id}/review">Review candidates now</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYou have candidates waiting for review on ${roleTitle}. Taking a few minutes to review them helps you find the right match faster.\n\nReview candidates: https://app.cutthecrapp.me/roles/${ev.role_id}/review\n\n-- The CutTheCrapp Team`
  );
}

async function handleRepostWarning(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: RepostWarningEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  await sendEmail(
    hirerData.contact_email,
    "Your engagement score needs attention",
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>Your engagement score on CutTheCrap has dropped below our threshold. Reviewing candidates promptly and engaging with your matches helps maintain a healthy hiring presence.</p><p><a href="https://app.cutthecrapp.me/dashboard">Go to your dashboard</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYour engagement score on CutTheCrap has dropped below our threshold. Reviewing candidates promptly and engaging with your matches helps maintain a healthy hiring presence.\n\nGo to your dashboard: https://app.cutthecrapp.me/dashboard\n\n-- The CutTheCrapp Team`
  );
}

async function handleNoMatchAdvice(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: NoMatchAdviceEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  const { data: roleData } = await serviceClient
    .from("roles").select("title, required_skills").eq("id", ev.role_id).single();
  const roleTitle = roleData?.title ?? "your role";

  await sendEmail(
    hirerData.contact_email,
    `Tips to improve matches for ${roleTitle}`,
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>Your role <strong>${roleTitle}</strong> has been reposted multiple times without matches. Here are some suggestions:</p><ul><li>Review and broaden the required skills list</li><li>Consider adjusting the experience level</li><li>Update the week-one description to be more specific</li><li>Check that the salary range is competitive</li></ul><p><a href="https://app.cutthecrapp.me/dashboard">Update your role</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYour role "${roleTitle}" has been reposted multiple times without matches. Here are some suggestions:\n\n- Review and broaden the required skills list\n- Consider adjusting the experience level\n- Update the week-one description to be more specific\n- Check that the salary range is competitive\n\nUpdate your role: https://app.cutthecrapp.me/dashboard\n\n-- The CutTheCrapp Team`
  );
}

async function handleInactivityWarning1(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: InactivityWarning1Event
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  await sendEmail(
    hirerData.contact_email,
    "We noticed you have been away",
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>It has been a while since you last checked in on CutTheCrap. You may have candidates waiting for your review.</p><p><a href="https://app.cutthecrapp.me/dashboard">Check your dashboard</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nIt has been a while since you last checked in on CutTheCrap. You may have candidates waiting for your review.\n\nCheck your dashboard: https://app.cutthecrapp.me/dashboard\n\n-- The CutTheCrapp Team`
  );
}

async function handleInactivityWarning2(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: InactivityWarning2Event
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  await sendEmail(
    hirerData.contact_email,
    "Your roles may be archived soon",
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>You have not logged in for over 21 days. To keep your roles visible to candidates, please log in and review your dashboard. Roles from inactive accounts may be automatically archived.</p><p><a href="https://app.cutthecrapp.me/dashboard">Log in now</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nYou have not logged in for over 21 days. To keep your roles visible to candidates, please log in and review your dashboard. Roles from inactive accounts may be automatically archived.\n\nLog in now: https://app.cutthecrapp.me/dashboard\n\n-- The CutTheCrapp Team`
  );
}

async function handleAutoArchiveNotification(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: AutoArchiveNotificationEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  await sendEmail(
    hirerData.contact_email,
    "Your roles have been archived",
    `<p>Hi <strong>${hirerData.company_name}</strong>,</p><p>Due to extended inactivity, your active roles have been archived. This helps ensure candidates only see roles from actively hiring companies.</p><p>You can repost your roles at any time from your dashboard.</p><p><a href="https://app.cutthecrapp.me/dashboard">Go to your dashboard</a></p><p>-- The CutTheCrapp Team</p>`,
    `Hi ${hirerData.company_name},\n\nDue to extended inactivity, your active roles have been archived. This helps ensure candidates only see roles from actively hiring companies.\n\nYou can repost your roles at any time from your dashboard.\n\nGo to your dashboard: https://app.cutthecrapp.me/dashboard\n\n-- The CutTheCrapp Team`
  );
}

async function handleRoleRepostedCandidate(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: RoleRepostedCandidateEvent
): Promise<void> {
  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "A role you applied to has been refreshed. Your application is still active.",
    { event: "role_reposted_candidate", role_id: ev.role_id, original_role_id: ev.original_role_id }
  );
}

/**
 * Handle 'hirer_approved' event.
 * Send email to hirer: "Your account is active"
 */
async function handleHirerApproved(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: HirerApprovedEvent
): Promise<void> {
  const { data: hirerData } = await serviceClient
    .from("hirers").select("contact_email, company_name").eq("id", ev.hirer_id).single();
  if (!hirerData?.contact_email) return;

  const subject = "Your CutTheCrapp account is active";
  const companyName = hirerData.company_name ?? "there";

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:40px 20px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
          <tr>
            <td style="padding:40px 40px 32px;">
              <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">✅ Your account is active</h1>
              <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>${companyName}</strong>,</p>
              <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">Your CutTheCrapp hirer account has been approved. You can now post roles, review candidates, and start matching with top talent.</p>
              <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:20px 0;">
                <p style="margin:0;font-size:15px;color:#374151;">Post your first role and our matching engine will start surfacing qualified candidates within hours.</p>
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0;">
                <tr>
                  <td style="background:#0F9B8E;border-radius:8px;padding:14px 28px;">
                    <a href="https://app.cutthecrapp.me/dashboard" style="color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;display:inline-block;">Go to your dashboard</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 40px;">
              <p style="margin:0;font-size:14px;color:#9ca3af;text-align:center;">— The CutTheCrapp Team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const textBody = `Hi ${companyName},\n\nYour CutTheCrapp hirer account has been approved. You can now post roles, review candidates, and start matching with top talent.\n\nPost your first role and our matching engine will start surfacing qualified candidates within hours.\n\nGo to your dashboard: https://app.cutthecrapp.me/dashboard\n\n— The CutTheCrapp Team`;

  await sendEmail(hirerData.contact_email, subject, htmlBody, textBody);
}

/**
 * Handle 'hirer_signup_pending' event.
 * Send email to admin (founder@cutthecrapp.me): "New hirer signup pending approval"
 */
async function handleHirerSignupPending(
  ev: HirerSignupPendingEvent
): Promise<void> {
  const ADMIN_EMAIL = "founder@cutthecrapp.me";
  const subject = `🆕 New hirer signup: ${ev.company_name}`;

  const htmlBody = `<!DOCTYPE html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:0;background:#f9fafb;">
<div style="max-width:560px;margin:40px auto;background:#fff;border-radius:12px;border:1px solid #e5e7eb;padding:32px;">
  <h1 style="margin:0 0 16px;font-size:20px;color:#111827;">New hirer signup — pending approval</h1>
  <table style="width:100%;font-size:15px;color:#374151;border-collapse:collapse;">
    <tr><td style="padding:8px 0;font-weight:600;">Email:</td><td style="padding:8px 0;">${ev.hirer_email}</td></tr>
    <tr><td style="padding:8px 0;font-weight:600;">Company:</td><td style="padding:8px 0;">${ev.company_name}</td></tr>
    <tr><td style="padding:8px 0;font-weight:600;">Size:</td><td style="padding:8px 0;">${ev.company_size || 'Not specified'}</td></tr>
    <tr><td style="padding:8px 0;font-weight:600;">Industry:</td><td style="padding:8px 0;">${ev.industry || 'Not specified'}</td></tr>
  </table>
  <p style="margin:24px 0 0;font-size:14px;color:#6b7280;">Approve in Supabase Dashboard → hirers table → set approved_at.</p>
</div>
</body></html>`.trim();

  const textBody = `New hirer signup pending approval:\n\nEmail: ${ev.hirer_email}\nCompany: ${ev.company_name}\nSize: ${ev.company_size || 'N/A'}\nIndustry: ${ev.industry || 'N/A'}\n\nApprove in Supabase Dashboard → hirers table → set approved_at.`;

  await sendEmail(ADMIN_EMAIL, subject, htmlBody, textBody);
}

/**
 * Handle 'candidate_welcome' event.
 * Send email to candidate: "Welcome to CutTheCrapp"
 */
async function handleCandidateWelcome(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: CandidateWelcomeEvent
): Promise<void> {
  const { data: identityData } = await serviceClient
    .from("candidate_identity").select("contact_email").eq("candidate_id", ev.candidate_id).single();
  if (!identityData?.contact_email) return;

  const { data: candidateData } = await serviceClient
    .from("candidates").select("first_name").eq("id", ev.candidate_id).single();
  const firstName = candidateData?.first_name ?? "there";

  const subject = "Welcome to CutTheCrapp";

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:40px 20px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
          <tr>
            <td style="padding:40px 40px 32px;">
              <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">👋 Welcome to CutTheCrapp</h1>
              <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>${firstName}</strong>,</p>
              <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">We're glad you're here. CutTheCrapp matches you with companies based on your skills — no cover letters, no ghosting.</p>
              <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:20px 0;">
                <p style="margin:0;font-size:15px;color:#374151;">Complete your profile to start matching with roles that fit your experience. The more detail you add, the better your matches will be.</p>
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0;">
                <tr>
                  <td style="background:#0F9B8E;border-radius:8px;padding:14px 28px;">
                    <a href="https://app.cutthecrapp.me/profile" style="color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;display:inline-block;">Complete your profile</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 40px;">
              <p style="margin:0;font-size:14px;color:#9ca3af;text-align:center;">— The CutTheCrapp Team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const textBody = `Hi ${firstName},\n\nWelcome to CutTheCrapp! We're glad you're here.\n\nCutTheCrapp matches you with companies based on your skills — no cover letters, no ghosting.\n\nComplete your profile to start matching with roles that fit your experience. The more detail you add, the better your matches will be.\n\nComplete your profile: https://app.cutthecrapp.me/profile\n\n— The CutTheCrapp Team`;

  await sendEmail(identityData.contact_email, subject, htmlBody, textBody);
}

/**
 * Handle 'outreach_sent' event.
 * Push notification only — no email.
 */
async function handleOutreachSent(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: OutreachSentEvent
): Promise<void> {
  await pushToCandidate(
    serviceClient,
    ev.candidate_id,
    "A company reached out to you — check your email.",
    { event: "outreach_sent", role_id: ev.role_id, match_id: ev.match_id }
  );
}

/**
 * Handle 'match_candidate' event.
 * Send email to candidate: "You have a new match!"
 */
async function handleMatchCandidate(
  serviceClient: ReturnType<typeof getServiceClient>,
  ev: MatchCandidateEvent
): Promise<void> {
  const { data: identityData } = await serviceClient
    .from("candidate_identity").select("contact_email").eq("candidate_id", ev.candidate_id).single();
  if (!identityData?.contact_email) return;

  const { data: candidateData } = await serviceClient
    .from("candidates").select("first_name").eq("id", ev.candidate_id).single();
  const firstName = candidateData?.first_name ?? "there";

  const { data: roleData } = await serviceClient
    .from("roles").select("title").eq("id", ev.role_id).single();
  const roleTitle = roleData?.title ?? "a role";

  const subject = "You have a new match!";

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:40px 20px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.08);">
          <tr>
            <td style="padding:40px 40px 32px;">
              <h1 style="margin:0 0 8px;font-size:22px;color:#111827;">🎉 You have a new match!</h1>
              <p style="margin:0 0 24px;font-size:16px;color:#4b5563;">Hi <strong>${firstName}</strong>,</p>
              <p style="margin:0 0 16px;font-size:15px;color:#4b5563;">You matched with a company for <strong>${roleTitle}</strong>. They'll reach out to you soon to start the conversation.</p>
              <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:20px 0;">
                <p style="margin:0;font-size:15px;color:#374151;">Keep an eye on your matches — the company will contact you directly.</p>
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0;">
                <tr>
                  <td style="background:#0F9B8E;border-radius:8px;padding:14px 28px;">
                    <a href="https://app.cutthecrapp.me/matches" style="color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;display:inline-block;">View your matches</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 40px;">
              <p style="margin:0;font-size:14px;color:#9ca3af;text-align:center;">— The CutTheCrapp Team</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const textBody = `Hi ${firstName},\n\nYou matched with a company for ${roleTitle}. They'll reach out to you soon to start the conversation.\n\nKeep an eye on your matches — the company will contact you directly.\n\nView your matches: https://app.cutthecrapp.me/matches\n\n— The CutTheCrapp Team`;

  await sendEmail(identityData.contact_email, subject, htmlBody, textBody);
}

/**
 * Handle 'share_link_created' event.
 *
 * Emitted by match-share-links when a hirer shares matches with a reviewer
 * (tech lead, hiring manager, etc.). Sends a plain-text email with the
 * review URL, optional hirer note, and expiry date.
 *
 * Intentionally minimal — the reviewer is an internal trusted person,
 * not a candidate. Plain text, no HTML scaffolding.
 */
async function handleShareLinkCreated(
  ev: ShareLinkCreatedEvent
): Promise<void> {
  const companyLabel = ev.hirer_company ? ev.hirer_company : "A hirer";
  const expiryDate = new Date(ev.expires_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const subject = `${ev.role_title} — candidate review request`;

  const lines: string[] = [
    "Hi,",
    "",
    `${companyLabel} has shared ${ev.candidate_count} candidate${ev.candidate_count === 1 ? "" : "s"} with you for ${ev.role_title} and asked for your input.`,
  ];
  if (ev.note && ev.note.trim().length > 0) {
    lines.push("", `"${ev.note.trim()}"`);
  }
  lines.push(
    "",
    "Review candidates:",
    ev.url,
    "",
    `This link expires on ${expiryDate}.`,
    "",
    "─────────────────────────────────────────",
    "Sent via CutTheCrap · cutthecrap.app",
  );
  const textBody = lines.join("\n");

  // Minimal HTML for clients that require it — mirrors the text body.
  const htmlLines: string[] = [
    `<p>Hi,</p>`,
    `<p><strong>${escapeHtml(companyLabel)}</strong> has shared ${ev.candidate_count} candidate${ev.candidate_count === 1 ? "" : "s"} with you for <strong>${escapeHtml(ev.role_title)}</strong> and asked for your input.</p>`,
  ];
  if (ev.note && ev.note.trim().length > 0) {
    htmlLines.push(`<blockquote style="margin:16px 0;padding-left:12px;border-left:3px solid #0F9B8E;color:#444;">${escapeHtml(ev.note.trim())}</blockquote>`);
  }
  htmlLines.push(
    `<p><a href="${ev.url}" style="color:#0F9B8E;font-weight:600;">Review candidates →</a></p>`,
    `<p style="color:#666;font-size:13px;">This link expires on ${expiryDate}.</p>`,
    `<hr style="border:none;border-top:1px solid #eee;margin:24px 0;">`,
    `<p style="color:#999;font-size:12px;">Sent via CutTheCrap · cutthecrap.app</p>`,
  );
  const htmlBody = htmlLines.join("\n");

  await sendEmail(ev.recipient_email, subject, htmlBody, textBody);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  // Validate service-role authorization. Supabase internal calls may arrive as
  // a raw service role key or as a JWT with role=service_role.
  const authHeader = req.headers.get("Authorization");
  const apiKeyHeader = req.headers.get("apikey");
  const expectedKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  let authorized = false;
  if (
    expectedKey &&
    (apiKeyHeader === expectedKey || (authHeader && authHeader.includes(expectedKey)))
  ) {
    authorized = true;
  }

  if (!authorized && authHeader) {
    try {
      const token = authHeader.replace("Bearer ", "");
      const payload = JSON.parse(atob(token.split(".")[1]));
      if (payload.role === "service_role" && payload.ref === "qddgfxilizyqlybxrlsy") {
        authorized = true;
      }
    } catch {
      // Invalid JWT format — not authorized.
    }
  }

  if (!authorized) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // -------------------------------------------------------------------------
  // Parse and validate request body
  // -------------------------------------------------------------------------
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const validation = validateEventBody(rawBody);
  if (!validation.valid) {
    return jsonResponse({ error: validation.error }, validation.status);
  }

  const ev = validation.event;
  const serviceClient = getServiceClient();

  console.info(`notification-worker: handling event '${ev.event}'`, ev);

  // -------------------------------------------------------------------------
  // Dispatch to the appropriate handler
  // All handlers are best-effort — errors are logged, not propagated.
  // -------------------------------------------------------------------------
  try {
    switch (ev.event) {
      case "match_created":
        await handleMatchCreated(serviceClient, ev);
        break;

      case "application_expiry_warning":
        await handleApplicationExpiryWarning(serviceClient, ev);
        break;

      case "new_role_match":
        await handleNewRoleMatch(serviceClient, ev);
        break;

      case "profile_deactivated":
        await handleProfileDeactivated(serviceClient, ev);
        break;

      case "role_expired":
        await handleRoleExpired(serviceClient, ev);
        break;

      case "voice_failed":
        await handleVoiceFailed(serviceClient, ev);
        break;

      case "queue_empty":
        await handleQueueEmpty(serviceClient, ev);
        break;

      case "role_expired_low_matches":
        await handleRoleExpiredLowMatches(serviceClient, ev);
        break;

      case "ghost_job_nudge":
        await handleGhostJobNudge(serviceClient, ev);
        break;

      case "repost_warning":
        await handleRepostWarning(serviceClient, ev);
        break;

      case "no_match_advice":
        await handleNoMatchAdvice(serviceClient, ev);
        break;

      case "inactivity_warning_1":
        await handleInactivityWarning1(serviceClient, ev);
        break;

      case "inactivity_warning_2":
        await handleInactivityWarning2(serviceClient, ev);
        break;

      case "auto_archive_notification":
        await handleAutoArchiveNotification(serviceClient, ev);
        break;

      case "role_reposted_candidate":
        await handleRoleRepostedCandidate(serviceClient, ev);
        break;

      case "share_link_created":
        await handleShareLinkCreated(ev);
        break;

      case "hirer_approved":
        await handleHirerApproved(serviceClient, ev);
        break;

      case "hirer_signup_pending":
        await handleHirerSignupPending(ev as HirerSignupPendingEvent);
        break;

      case "candidate_welcome":
        await handleCandidateWelcome(serviceClient, ev);
        break;

      case "outreach_sent":
        await handleOutreachSent(serviceClient, ev);
        break;

      case "match_candidate":
        await handleMatchCandidate(serviceClient, ev);
        break;
    }
  } catch (err) {
    // Unhandled error in a handler — log but still return 200 so the caller
    // (hirer-decision, matching-engine, etc.) is not blocked.
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `notification-worker: unhandled error for event '${ev.event}':`,
      message
    );
    captureException(err, { functionName: 'notification-worker' });
  }

  return jsonResponse(
    { event: ev.event, status: "dispatched" },
    200
  );
});
