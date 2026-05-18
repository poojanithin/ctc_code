/**
 * sourcing-campaign Edge Function
 *
 * Internal service-role function for role-triggered sourcing.
 *
 * Actions:
 *   - create_for_role: create/update a sourcing campaign for a posted role
 *   - upsert_lead: add a sourced lead and optionally send role-specific outreach
 *   - send_pending: send queued outreach within campaign caps
 *
 * This function never inserts sourced people into candidates, applications,
 * review_queue, or matches. That only happens when a person explicitly applies
 * through the existing candidate flow.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SENDGRID_API_KEY = Deno.env.get("SENDGRID_API_KEY") ?? "";
const SENDGRID_SEND_URL = "https://api.sendgrid.com/v3/mail/send";
const SENDGRID_FROM_EMAIL = Deno.env.get("FROM_EMAIL") ?? "noreply@cutthecrapp.me";
const SENDGRID_FROM_NAME = Deno.env.get("FROM_NAME") ?? "CutTheCrapp";
const SOURCING_PROVIDER_WEBHOOK_URL = Deno.env.get("SOURCING_PROVIDER_WEBHOOK_URL") ?? "";
const SOURCING_PROVIDER_WEBHOOK_SECRET = Deno.env.get("SOURCING_PROVIDER_WEBHOOK_SECRET") ?? "";
const SOURCING_INTERNAL_SECRET = Deno.env.get("SOURCING_INTERNAL_SECRET") ?? "";
const GITHUB_TOKEN_PRESENT = Boolean(Deno.env.get("GITHUB_TOKEN"));
const ENABLE_GITHUB_SOURCING = (Deno.env.get("ENABLE_GITHUB_SOURCING") ?? "true").toLowerCase() !== "false";
const SOURCING_DAILY_SEND_CAP = Number(Deno.env.get("SOURCING_DAILY_SEND_CAP") ?? "20");
const SOURCING_TOTAL_SEND_CAP = Number(Deno.env.get("SOURCING_TOTAL_SEND_CAP") ?? "100");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_TEMPLATE_VERSION = "sourcing_role_invite_v1";

type ServiceClient = ReturnType<typeof getServiceClient>;

type RequestBody =
  | { action: "create_for_role"; role_id: string }
  | {
      action: "upsert_lead";
      campaign_id?: string;
      role_id?: string;
      source: string;
      source_url?: string | null;
      contact_email?: string | null;
      display_name?: string | null;
      observed_skills?: string[];
      observed_location?: string | null;
      evidence?: Record<string, unknown>;
      send_immediately?: boolean;
    }
  | { action: "send_pending"; campaign_id?: string; role_id?: string; limit?: number };

type Campaign = {
  id: string;
  hirer_id: string;
  role_id: string;
  status: string;
  role_snapshot: Record<string, unknown>;
  search_query: Record<string, unknown>;
  daily_send_cap: number;
  total_send_cap: number;
};

type Lead = {
  id: string;
  campaign_id: string;
  hirer_id: string;
  role_id: string;
  contact_email: string | null;
  contact_email_hash: string | null;
  display_name: string | null;
  source: string;
  source_url: string | null;
  observed_skills: string[];
  observed_location: string | null;
  status: string;
  tracking_token: string;
  sent_at: string | null;
};

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders() },
  });
}

function isServiceRequest(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  const apiKeyHeader = req.headers.get("apikey") ?? "";
  const internalSecretHeader = req.headers.get("x-internal-secret") ?? "";
  return Boolean(
    (SUPABASE_SERVICE_ROLE_KEY &&
      (apiKeyHeader === SUPABASE_SERVICE_ROLE_KEY || authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`)) ||
      (SOURCING_INTERNAL_SECRET && internalSecretHeader === SOURCING_INTERNAL_SECRET),
  );
}

function runInBackground(promise: Promise<unknown>): void {
  const edgeRuntime = globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  };
  if (edgeRuntime.EdgeRuntime?.waitUntil) {
    edgeRuntime.EdgeRuntime.waitUntil(promise);
  }
}

function validateUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function normalizeEmail(value: string | null | undefined): string | null {
  const email = (value ?? "").trim().toLowerCase();
  if (!email) return null;
  return EMAIL_REGEX.test(email) ? email : null;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function cleanText(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return null;
  return text.slice(0, max);
}

function roleLocation(role: Record<string, unknown>): string {
  const city = cleanText(role.city);
  const country = cleanText(role.country);
  return [city, country].filter(Boolean).join(", ") || "Not specified";
}

function salaryText(role: Record<string, unknown>): string | null {
  const min = Number(role.salary_min);
  const max = Number(role.salary_max);
  const currency = cleanText(role.currency) ?? "";
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= 0) return null;
  return `${currency} ${min.toLocaleString("en-US")} - ${max.toLocaleString("en-US")}`.trim();
}

function buildSearchQuery(role: Record<string, unknown>): Record<string, unknown> {
  const requiredSkills = unique([
    ...stringList(role.required_skills),
    ...stringList(role.pending_required_skills),
  ]);
  const secondarySkills = unique([
    ...stringList(role.nice_to_have_skills),
    ...stringList(role.pending_nice_to_have_skills),
  ]);
  const locationTerms = unique([
    cleanText(role.city) ?? "",
    cleanText(role.country) ?? "",
    cleanText(role.region) ?? "",
  ].filter(Boolean));
  const title = cleanText(role.title) ?? "Role";
  const skillClause = requiredSkills.length > 0
    ? `(${requiredSkills.map((skill) => `"${skill}"`).join(" OR ")})`
    : "";
  const locationClause = locationTerms.length > 0
    ? `(${locationTerms.map((term) => `"${term}"`).join(" OR ")})`
    : "";

  return {
    title_terms: [title],
    required_skills: requiredSkills,
    secondary_skills: secondarySkills,
    location_terms: locationTerms,
    work_preference: role.work_preference ?? null,
    experience_needed: role.experience_needed ?? null,
    boolean_query: [`"${title}"`, skillClause, locationClause].filter(Boolean).join(" AND "),
  };
}

function buildRoleSnapshot(role: Record<string, unknown>): Record<string, unknown> {
  return {
    title: role.title,
    category: role.category,
    required_skills: stringList(role.required_skills),
    pending_required_skills: stringList(role.pending_required_skills),
    nice_to_have_skills: stringList(role.nice_to_have_skills),
    pending_nice_to_have_skills: stringList(role.pending_nice_to_have_skills),
    experience_needed: role.experience_needed,
    work_preference: role.work_preference,
    city: role.city,
    country: role.country,
    region: role.region,
    who_can_apply: role.who_can_apply,
    visa_sponsorship_available: role.visa_sponsorship_available,
    relocation_support_available: role.relocation_support_available,
    currency: role.currency,
    salary_min: role.salary_min,
    salary_max: role.salary_max,
    week_one: role.week_one,
    domain_requirements: role.domain_requirements ?? [],
    scale_requirement: role.scale_requirement,
    leadership_requirement: role.leadership_requirement,
    trajectory_requirement: role.trajectory_requirement,
  };
}

async function logEvent(
  serviceClient: ServiceClient,
  campaignId: string,
  leadId: string | null,
  event: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await serviceClient.from("sourcing_outreach_events").insert({
    campaign_id: campaignId,
    lead_id: leadId,
    event,
    metadata,
  });
  if (error) {
    console.warn("sourcing_outreach_events insert failed:", error.message);
  }
}

async function refreshCampaignCounters(serviceClient: ServiceClient, campaignId: string): Promise<void> {
  const [
    { count: leadsFound },
    { count: outreachSent },
    { count: clicked },
    { count: applied },
    { count: bounced },
    { count: unsubscribed },
  ] = await Promise.all([
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId),
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).not("sent_at", "is", null),
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).not("clicked_at", "is", null),
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).not("applied_at", "is", null),
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "bounced"),
    serviceClient.from("sourcing_leads").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "unsubscribed"),
  ]);

  await serviceClient
    .from("sourcing_campaigns")
    .update({
      leads_found_count: leadsFound ?? 0,
      outreach_sent_count: outreachSent ?? 0,
      clicked_count: clicked ?? 0,
      applied_count: applied ?? 0,
      bounced_count: bounced ?? 0,
      unsubscribed_count: unsubscribed ?? 0,
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaignId);
}

async function getCampaignByRoleOrId(
  serviceClient: ServiceClient,
  input: { campaign_id?: string; role_id?: string },
): Promise<Campaign | null> {
  let query = serviceClient
    .from("sourcing_campaigns")
    .select("id,hirer_id,role_id,status,role_snapshot,search_query,daily_send_cap,total_send_cap");

  if (input.campaign_id) {
    query = query.eq("id", input.campaign_id);
  } else if (input.role_id) {
    query = query.eq("role_id", input.role_id);
  } else {
    return null;
  }

  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  return data as Campaign;
}

async function createForRole(serviceClient: ServiceClient, roleId: string): Promise<Response> {
  const { data: role, error } = await serviceClient
    .from("roles")
    .select("id,hirer_id,title,category,required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,experience_needed,work_preference,city,country,region,who_can_apply,visa_sponsorship_available,relocation_support_available,currency,salary_min,salary_max,week_one,domain_requirements,scale_requirement,leadership_requirement,trajectory_requirement,is_active")
    .eq("id", roleId)
    .single();

  if (error || !role) {
    return jsonResponse({ error: "Role not found." }, 404);
  }

  const roleRecord = role as Record<string, unknown>;
  const { data: campaign, error: upsertError } = await serviceClient
    .from("sourcing_campaigns")
    .upsert({
      role_id: roleId,
      hirer_id: roleRecord.hirer_id,
      status: roleRecord.is_active === false ? "paused" : "active",
      role_snapshot: buildRoleSnapshot(roleRecord),
      search_query: buildSearchQuery(roleRecord),
      daily_send_cap: Number.isFinite(SOURCING_DAILY_SEND_CAP) ? SOURCING_DAILY_SEND_CAP : 20,
      total_send_cap: Number.isFinite(SOURCING_TOTAL_SEND_CAP) ? SOURCING_TOTAL_SEND_CAP : 100,
      updated_at: new Date().toISOString(),
    }, { onConflict: "role_id" })
    .select("id,hirer_id,role_id,status,role_snapshot,search_query,daily_send_cap,total_send_cap")
    .single();

  if (upsertError || !campaign) {
    return jsonResponse({ error: "Failed to create sourcing campaign." }, 500);
  }

  await logEvent(serviceClient, campaign.id, null, "campaign_created", {
    role_id: roleId,
    status: campaign.status,
    provider: SOURCING_PROVIDER_WEBHOOK_URL ? "external_webhook" : GITHUB_TOKEN_PRESENT && ENABLE_GITHUB_SOURCING ? "github" : "none",
    provider_webhook_configured: Boolean(SOURCING_PROVIDER_WEBHOOK_URL),
    github_sourcing_enabled: ENABLE_GITHUB_SOURCING,
    github_token_configured: GITHUB_TOKEN_PRESENT,
  });
  triggerSourcingProvider(serviceClient, campaign as Campaign);

  return jsonResponse({ campaign }, 200);
}

function triggerSourcingProvider(serviceClient: ServiceClient, campaign: Campaign): void {
  let invocation: Promise<void> | null = null;
  if (SOURCING_PROVIDER_WEBHOOK_URL) {
    invocation = triggerProviderWebhook(serviceClient, campaign);
  } else if (ENABLE_GITHUB_SOURCING && GITHUB_TOKEN_PRESENT) {
    invocation = triggerGithubSourcing(serviceClient, campaign);
  }

  if (invocation) {
    runInBackground(invocation);
  }
}

async function triggerProviderWebhook(serviceClient: ServiceClient, campaign: Campaign): Promise<void> {
  try {
    const response = await fetch(SOURCING_PROVIDER_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(SOURCING_PROVIDER_WEBHOOK_SECRET
          ? { Authorization: `Bearer ${SOURCING_PROVIDER_WEBHOOK_SECRET}` }
          : {}),
      },
      body: JSON.stringify({
        campaign_id: campaign.id,
        role_id: campaign.role_id,
        hirer_id: campaign.hirer_id,
        role_snapshot: campaign.role_snapshot,
        search_query: campaign.search_query,
        lead_ingest: {
          url: `${SUPABASE_URL}/functions/v1/sourcing-campaign`,
          action: "upsert_lead",
          auth: "service_role",
        },
      }),
    });

    if (response.ok) return;

    const text = await response.text().catch(() => "");
    const message = `sourcing provider failed with status ${response.status}${text ? `: ${text.slice(0, 240)}` : ""}`;
    await serviceClient
      .from("sourcing_campaigns")
      .update({ last_error: message, updated_at: new Date().toISOString() })
      .eq("id", campaign.id);
    console.warn("sourcing provider webhook failed:", message);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await serviceClient
      .from("sourcing_campaigns")
      .update({ last_error: message, updated_at: new Date().toISOString() })
      .eq("id", campaign.id);
    console.warn("sourcing provider webhook failed:", message);
  }
}

async function triggerGithubSourcing(serviceClient: ServiceClient, campaign: Campaign): Promise<void> {
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/github-sourcing`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(SOURCING_INTERNAL_SECRET ? { "x-internal-secret": SOURCING_INTERNAL_SECRET } : {}),
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        campaign_id: campaign.id,
        role_id: campaign.role_id,
        hirer_id: campaign.hirer_id,
        role_snapshot: campaign.role_snapshot,
        search_query: campaign.search_query,
      }),
    });

    if (response.ok) return;

    const text = await response.text().catch(() => "");
    const message = `github-sourcing failed with status ${response.status}${text ? `: ${text.slice(0, 240)}` : ""}`;
    await serviceClient
      .from("sourcing_campaigns")
      .update({ last_error: message, updated_at: new Date().toISOString() })
      .eq("id", campaign.id);
    console.warn("github sourcing failed:", message);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await serviceClient
      .from("sourcing_campaigns")
      .update({ last_error: message, updated_at: new Date().toISOString() })
      .eq("id", campaign.id);
    console.warn("github sourcing failed:", message);
  }
}

async function sendEmail(toEmail: string, subject: string, htmlBody: string, textBody: string): Promise<void> {
  if (!SENDGRID_API_KEY) {
    throw new Error("SENDGRID_API_KEY is not set.");
  }

  const payload = {
    personalizations: [{ to: [{ email: toEmail }], subject }],
    from: { email: SENDGRID_FROM_EMAIL, name: SENDGRID_FROM_NAME },
    content: [
      { type: "text/plain", value: textBody },
      { type: "text/html", value: htmlBody },
    ],
  };

  const response = await fetch(SENDGRID_SEND_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SENDGRID_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`SendGrid error ${response.status}: ${text.slice(0, 240)}`);
  }
}

function buildOutreachEmail(campaign: Campaign, lead: Lead): { subject: string; htmlBody: string; textBody: string } {
  const role = campaign.role_snapshot;
  const title = cleanText(role.title) ?? "a role";
  const requiredSkills = unique([
    ...stringList(role.required_skills),
    ...stringList(role.pending_required_skills),
  ]).slice(0, 5);
  const observedSkills = unique(lead.observed_skills ?? []).slice(0, 5);
  const location = roleLocation(role);
  const salary = salaryText(role);
  const applyUrl = `${SUPABASE_URL}/functions/v1/sourcing-track?event=click&token=${lead.tracking_token}`;
  const unsubscribeUrl = `${SUPABASE_URL}/functions/v1/sourcing-track?event=unsubscribe&token=${lead.tracking_token}`;
  const roleSkillsLine = requiredSkills.length ? requiredSkills.join(", ") : "the listed role skills";
  const observedLine = observedSkills.length
    ? `Your public profile appears to mention: ${observedSkills.join(", ")}.`
    : "Your public profile appeared relevant to this role search.";
  const salaryLine = salary ? `Salary: ${salary}` : null;
  const workPreference = cleanText(role.work_preference) ?? "Not specified";
  const weekOne = cleanText(role.week_one, 220);
  const subject = `${title} role${requiredSkills[0] ? ` using ${requiredSkills[0]}` : ""}`;

  const textLines = [
    "Hi,",
    "",
    "We found your public profile while sourcing for a role on CutTheCrapp.",
    "",
    observedLine,
    "",
    `Role: ${title}`,
    `Skills: ${roleSkillsLine}`,
    `Location: ${location}`,
    `Work mode: ${workPreference}`,
    ...(salaryLine ? [salaryLine] : []),
    ...(weekOne ? [`First work: ${weekOne}`] : []),
    "",
    "If you want to be considered, you can apply here:",
    applyUrl,
    "",
    "You will only enter the hirer's pipeline if you choose to apply.",
    "",
    "Not interested? Unsubscribe here:",
    unsubscribeUrl,
    "",
    "Pooja",
    "CutTheCrapp",
  ];

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#111827;">${escapeHtml(title)}</h1>
              <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#4b5563;">We found your public profile while sourcing for a role on CutTheCrapp.</p>
              <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#4b5563;">${escapeHtml(observedLine)}</p>
              <div style="border:1px solid #ccfbf1;background:#f0fdfa;border-radius:8px;padding:16px;margin:20px 0;">
                <p style="margin:0 0 8px;font-size:14px;color:#334155;"><strong>Skills:</strong> ${escapeHtml(roleSkillsLine)}</p>
                <p style="margin:0 0 8px;font-size:14px;color:#334155;"><strong>Location:</strong> ${escapeHtml(location)}</p>
                <p style="margin:0 0 8px;font-size:14px;color:#334155;"><strong>Work mode:</strong> ${escapeHtml(workPreference)}</p>
                ${salaryLine ? `<p style="margin:0 0 8px;font-size:14px;color:#334155;"><strong>Salary:</strong> ${escapeHtml(salary)}</p>` : ""}
                ${weekOne ? `<p style="margin:0;font-size:14px;line-height:1.5;color:#334155;"><strong>First work:</strong> ${escapeHtml(weekOne)}</p>` : ""}
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;">
                <tr>
                  <td style="background:#0f9b8e;border-radius:8px;padding:13px 24px;">
                    <a href="${escapeHtml(applyUrl)}" style="color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;display:inline-block;">Apply on CutTheCrapp</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#6b7280;">You will only enter the hirer's pipeline if you choose to apply.</p>
              <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#9ca3af;">Not interested? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0f766e;">Unsubscribe</a>.</p>
              <p style="margin:24px 0 0;font-size:14px;color:#4b5563;">Pooja<br/>CutTheCrapp</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return { subject, htmlBody, textBody: textLines.join("\n") };
}

async function sendLeadOutreach(
  serviceClient: ServiceClient,
  campaign: Campaign,
  lead: Lead,
): Promise<{ sent: boolean; reason?: string }> {
  if (campaign.status !== "active") {
    await serviceClient.from("sourcing_leads").update({
      status: "outreach_queued",
      updated_at: new Date().toISOString(),
    }).eq("id", lead.id);
    await logEvent(serviceClient, campaign.id, lead.id, "outreach_queued", { reason: "campaign_not_active" });
    return { sent: false, reason: "campaign_not_active" };
  }

  if (!lead.contact_email || !lead.contact_email_hash) {
    await serviceClient.from("sourcing_leads").update({
      status: "skipped",
      last_error: "No valid contact email.",
      updated_at: new Date().toISOString(),
    }).eq("id", lead.id);
    return { sent: false, reason: "no_contact_email" };
  }

  const { data: suppression } = await serviceClient
    .from("sourcing_suppression_list")
    .select("id")
    .eq("contact_email_hash", lead.contact_email_hash)
    .maybeSingle();

  if (suppression) {
    await serviceClient.from("sourcing_leads").update({
      status: "suppressed",
      updated_at: new Date().toISOString(),
    }).eq("id", lead.id);
    await logEvent(serviceClient, campaign.id, lead.id, "lead_suppressed", {});
    return { sent: false, reason: "suppressed" };
  }

  if (lead.sent_at) {
    return { sent: false, reason: "already_sent" };
  }

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [{ count: sentToday }, { count: sentTotal }] = await Promise.all([
    serviceClient
      .from("sourcing_leads")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id)
      .gte("sent_at", startOfDay.toISOString()),
    serviceClient
      .from("sourcing_leads")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id)
      .not("sent_at", "is", null),
  ]);

  if ((sentToday ?? 0) >= campaign.daily_send_cap || (sentTotal ?? 0) >= campaign.total_send_cap) {
    await serviceClient.from("sourcing_leads").update({
      status: "outreach_queued",
      updated_at: new Date().toISOString(),
    }).eq("id", lead.id);
    await logEvent(serviceClient, campaign.id, lead.id, "outreach_queued", {
      reason: "cap_reached",
      sent_today: sentToday ?? 0,
      sent_total: sentTotal ?? 0,
    });
    return { sent: false, reason: "cap_reached" };
  }

  const email = buildOutreachEmail(campaign, lead);

  try {
    await sendEmail(lead.contact_email, email.subject, email.htmlBody, email.textBody);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await serviceClient.from("sourcing_leads").update({
      status: "outreach_queued",
      last_error: message,
      updated_at: new Date().toISOString(),
    }).eq("id", lead.id);
    await serviceClient.from("sourcing_campaigns").update({
      last_error: message,
      updated_at: new Date().toISOString(),
    }).eq("id", campaign.id);
    await logEvent(serviceClient, campaign.id, lead.id, "outreach_failed", { error: message.slice(0, 240) });
    return { sent: false, reason: "send_failed" };
  }

  const sentAt = new Date().toISOString();
  await serviceClient.from("sourcing_leads").update({
    status: "outreach_sent",
    sent_at: sentAt,
    email_template_version: EMAIL_TEMPLATE_VERSION,
    last_error: null,
    updated_at: sentAt,
  }).eq("id", lead.id);

  await logEvent(serviceClient, campaign.id, lead.id, "outreach_sent", {
    template_version: EMAIL_TEMPLATE_VERSION,
  });
  await refreshCampaignCounters(serviceClient, campaign.id);

  return { sent: true };
}

async function upsertLead(serviceClient: ServiceClient, body: Extract<RequestBody, { action: "upsert_lead" }>): Promise<Response> {
  const campaign = await getCampaignByRoleOrId(serviceClient, {
    campaign_id: body.campaign_id,
    role_id: body.role_id,
  });
  if (!campaign) return jsonResponse({ error: "Sourcing campaign not found." }, 404);

  const source = cleanText(body.source, 80);
  if (!source) return jsonResponse({ error: "source is required." }, 400);

  const email = normalizeEmail(body.contact_email ?? null);
  const emailHash = email ? await sha256Hex(email) : null;
  const sourceUrl = cleanText(body.source_url, 1000);
  const dedupeSource = emailHash ? `email:${emailHash}` : sourceUrl ? `profile:${sourceUrl.toLowerCase()}` : null;
  if (!dedupeSource) {
    return jsonResponse({ error: "contact_email or source_url is required for dedupe." }, 400);
  }
  const dedupeKey = await sha256Hex(dedupeSource);

  const { data: existing } = await serviceClient
    .from("sourcing_leads")
    .select("id,campaign_id,hirer_id,role_id,contact_email,contact_email_hash,display_name,source,source_url,observed_skills,observed_location,status,tracking_token,sent_at")
    .eq("campaign_id", campaign.id)
    .eq("dedupe_key", dedupeKey)
    .maybeSingle();

  if (existing) {
    await refreshCampaignCounters(serviceClient, campaign.id);
    return jsonResponse({
      lead: existing,
      created: false,
      sent: false,
      reason: "already_exists",
    }, 200);
  }

  const suppressed = emailHash
    ? await serviceClient
      .from("sourcing_suppression_list")
      .select("id")
      .eq("contact_email_hash", emailHash)
      .maybeSingle()
    : { data: null };

  const insertPayload = {
    campaign_id: campaign.id,
    hirer_id: campaign.hirer_id,
    role_id: campaign.role_id,
    dedupe_key: dedupeKey,
    contact_email: email,
    contact_email_hash: emailHash,
    display_name: cleanText(body.display_name, 120),
    source,
    source_url: sourceUrl,
    observed_skills: unique(stringList(body.observed_skills)).slice(0, 20),
    observed_location: cleanText(body.observed_location, 180),
    evidence: body.evidence ?? {},
    status: suppressed.data ? "suppressed" : "discovered",
  };

  const { data: lead, error } = await serviceClient
    .from("sourcing_leads")
    .insert(insertPayload)
    .select("id,campaign_id,hirer_id,role_id,contact_email,contact_email_hash,display_name,source,source_url,observed_skills,observed_location,status,tracking_token,sent_at")
    .single();

  if (error || !lead) {
    return jsonResponse({ error: "Failed to insert sourcing lead." }, 500);
  }

  const leadRow = lead as Lead;
  await logEvent(
    serviceClient,
    campaign.id,
    leadRow.id,
    suppressed.data ? "lead_suppressed" : "lead_discovered",
    { source },
  );

  let sendResult: { sent: boolean; reason?: string } = { sent: false, reason: "send_not_requested" };
  if (body.send_immediately !== false && !suppressed.data) {
    sendResult = await sendLeadOutreach(serviceClient, campaign, leadRow);
  } else {
    await refreshCampaignCounters(serviceClient, campaign.id);
  }

  return jsonResponse({
    lead: { ...leadRow, contact_email: undefined },
    created: true,
    ...sendResult,
  }, 200);
}

async function sendPending(serviceClient: ServiceClient, body: Extract<RequestBody, { action: "send_pending" }>): Promise<Response> {
  const campaign = await getCampaignByRoleOrId(serviceClient, {
    campaign_id: body.campaign_id,
    role_id: body.role_id,
  });
  if (!campaign) return jsonResponse({ error: "Sourcing campaign not found." }, 404);

  const limit = Math.min(Math.max(Number(body.limit ?? 25), 1), 100);
  const { data: leads, error } = await serviceClient
    .from("sourcing_leads")
    .select("id,campaign_id,hirer_id,role_id,contact_email,contact_email_hash,display_name,source,source_url,observed_skills,observed_location,status,tracking_token,sent_at")
    .eq("campaign_id", campaign.id)
    .in("status", ["discovered", "outreach_queued"])
    .is("sent_at", null)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    return jsonResponse({ error: "Failed to fetch queued leads." }, 500);
  }

  let sent = 0;
  const skipped: Record<string, number> = {};
  for (const lead of (leads ?? []) as Lead[]) {
    const result = await sendLeadOutreach(serviceClient, campaign, lead);
    if (result.sent) {
      sent += 1;
    } else {
      const reason = result.reason ?? "unknown";
      skipped[reason] = (skipped[reason] ?? 0) + 1;
    }
  }

  await refreshCampaignCounters(serviceClient, campaign.id);
  return jsonResponse({ sent, skipped }, 200);
}

function validateBody(raw: unknown): RequestBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.action === "create_for_role") {
    return validateUuid(body.role_id) ? { action: "create_for_role", role_id: body.role_id } : null;
  }
  if (body.action === "upsert_lead") {
    const campaignId = validateUuid(body.campaign_id) ? body.campaign_id : undefined;
    const roleId = validateUuid(body.role_id) ? body.role_id : undefined;
    if (!campaignId && !roleId) return null;
    if (typeof body.source !== "string") return null;
    return {
      action: "upsert_lead",
      campaign_id: campaignId,
      role_id: roleId,
      source: body.source,
      source_url: typeof body.source_url === "string" ? body.source_url : null,
      contact_email: typeof body.contact_email === "string" ? body.contact_email : null,
      display_name: typeof body.display_name === "string" ? body.display_name : null,
      observed_skills: stringList(body.observed_skills),
      observed_location: typeof body.observed_location === "string" ? body.observed_location : null,
      evidence: body.evidence && typeof body.evidence === "object" && !Array.isArray(body.evidence)
        ? body.evidence as Record<string, unknown>
        : {},
      send_immediately: body.send_immediately !== false,
    };
  }
  if (body.action === "send_pending") {
    const campaignId = validateUuid(body.campaign_id) ? body.campaign_id : undefined;
    const roleId = validateUuid(body.role_id) ? body.role_id : undefined;
    if (!campaignId && !roleId) return null;
    return {
      action: "send_pending",
      campaign_id: campaignId,
      role_id: roleId,
      limit: typeof body.limit === "number" ? body.limit : undefined,
    };
  }
  return null;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isServiceRequest(req)) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const body = validateBody(rawBody);
    if (!body) return jsonResponse({ error: "Invalid sourcing campaign request." }, 400);

    const serviceClient = getServiceClient();
    if (body.action === "create_for_role") return await createForRole(serviceClient, body.role_id);
    if (body.action === "upsert_lead") return await upsertLead(serviceClient, body);
    return await sendPending(serviceClient, body);
  } catch (err) {
    captureException(err, { functionName: "sourcing-campaign" });
    console.error("sourcing_campaign_failed", err instanceof Error ? err.message : String(err));
    return jsonResponse({ error: "Sourcing campaign failed." }, 500);
  }
});
