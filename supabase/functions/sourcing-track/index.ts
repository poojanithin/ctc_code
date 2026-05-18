/**
 * sourcing-track Edge Function
 *
 * Public token endpoint for role-triggered sourcing outreach.
 *
 * Supported flows:
 *   - GET  ?event=click&token=...        records click and redirects to apply
 *   - GET  ?event=unsubscribe&token=...  records opt-out and suppresses email hash
 *   - POST { event:"applied", token, role_id } records application attribution
 *
 * This endpoint does not expose lead contact data and never creates candidates,
 * applications, review_queue rows, or matches.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";
import { captureException } from "../_shared/sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_BASE_URL = (Deno.env.get("APP_BASE_URL") ?? "https://app.cutthecrapp.me").replace(/\/$/, "");
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ServiceClient = ReturnType<typeof getServiceClient>;

type Lead = {
  id: string;
  campaign_id: string;
  role_id: string;
  contact_email_hash: string | null;
  status: string;
  clicked_at: string | null;
  applied_at: string | null;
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

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", ...corsHeaders(), ...securityHeaders() },
  });
}

function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, ...corsHeaders(), ...securityHeaders() },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

async function getLead(serviceClient: ServiceClient, token: string): Promise<Lead | null> {
  const { data, error } = await serviceClient
    .from("sourcing_leads")
    .select("id,campaign_id,role_id,contact_email_hash,status,clicked_at,applied_at")
    .eq("tracking_token", token)
    .maybeSingle();

  if (error || !data) return null;
  return data as Lead;
}

async function logEvent(
  serviceClient: ServiceClient,
  campaignId: string,
  leadId: string,
  event: "clicked" | "applied" | "unsubscribed",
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

async function handleClick(serviceClient: ServiceClient, token: string): Promise<Response> {
  const lead = await getLead(serviceClient, token);
  if (!lead) {
    return htmlResponse("This sourcing link is no longer valid.", 404);
  }

  const now = new Date().toISOString();
  const terminalStatuses = new Set(["applied", "unsubscribed", "bounced", "suppressed"]);
  const updatePayload: Record<string, unknown> = {
    clicked_at: lead.clicked_at ?? now,
    updated_at: now,
  };
  if (!terminalStatuses.has(lead.status)) {
    updatePayload.status = "clicked";
  }

  await serviceClient.from("sourcing_leads").update(updatePayload).eq("id", lead.id);
  await logEvent(serviceClient, lead.campaign_id, lead.id, "clicked", { role_id: lead.role_id });
  await refreshCampaignCounters(serviceClient, lead.campaign_id);

  const applyUrl = new URL(`/candidate/apply/${lead.role_id}`, APP_BASE_URL);
  applyUrl.searchParams.set("source", "sourcing");
  applyUrl.searchParams.set("lead", token);
  return redirectResponse(applyUrl.toString());
}

async function handleUnsubscribe(serviceClient: ServiceClient, token: string): Promise<Response> {
  const lead = await getLead(serviceClient, token);
  if (!lead) {
    return htmlResponse("This unsubscribe link is no longer valid.", 404);
  }

  if (lead.contact_email_hash) {
    await serviceClient
      .from("sourcing_suppression_list")
      .upsert({
        contact_email_hash: lead.contact_email_hash,
        reason: "unsubscribe",
        source: "sourcing_email",
      }, { onConflict: "contact_email_hash", ignoreDuplicates: true });
  }

  const now = new Date().toISOString();
  await serviceClient.from("sourcing_leads").update({
    status: "unsubscribed",
    updated_at: now,
  }).eq("id", lead.id);
  await logEvent(serviceClient, lead.campaign_id, lead.id, "unsubscribed", { role_id: lead.role_id });
  await refreshCampaignCounters(serviceClient, lead.campaign_id);

  return htmlResponse(
    "<!doctype html><html><body><h1>You are unsubscribed</h1><p>You will not receive further sourced role outreach from CutTheCrapp at this email.</p></body></html>",
  );
}

async function handleApplied(serviceClient: ServiceClient, rawBody: unknown): Promise<Response> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const body = rawBody as Record<string, unknown>;
  if (body.event !== "applied" || !isUuid(body.token) || !isUuid(body.role_id)) {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const lead = await getLead(serviceClient, body.token);
  if (!lead || lead.role_id !== body.role_id) {
    return jsonResponse({ error: "Sourcing lead not found." }, 404);
  }

  const now = new Date().toISOString();
  await serviceClient.from("sourcing_leads").update({
    status: "applied",
    applied_at: lead.applied_at ?? now,
    clicked_at: lead.clicked_at ?? now,
    updated_at: now,
  }).eq("id", lead.id);
  await logEvent(serviceClient, lead.campaign_id, lead.id, "applied", { role_id: lead.role_id });
  await refreshCampaignCounters(serviceClient, lead.campaign_id);

  return jsonResponse({ ok: true }, 200);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  try {
    const serviceClient = getServiceClient();

    if (req.method === "GET") {
      const url = new URL(req.url);
      const event = url.searchParams.get("event");
      const token = url.searchParams.get("token");
      if (!isUuid(token)) {
        return htmlResponse("This sourcing link is invalid.", 400);
      }
      if (event === "click") return await handleClick(serviceClient, token);
      if (event === "unsubscribe") return await handleUnsubscribe(serviceClient, token);
      return htmlResponse("This sourcing link is invalid.", 400);
    }

    if (req.method === "POST") {
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }
      return await handleApplied(serviceClient, rawBody);
    }

    return jsonResponse({ error: "Method not allowed." }, 405);
  } catch (err) {
    captureException(err, { functionName: "sourcing-track" });
    console.error("sourcing_track_failed", err instanceof Error ? err.message : String(err));
    return jsonResponse({ error: "Sourcing tracking failed." }, 500);
  }
});
