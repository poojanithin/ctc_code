/**
 * account-admin Edge Function
 *
 * Service-role only. Activates/deactivates candidate, hirer, or admin accounts
 * from one backend endpoint.
 *
 * POST /account-admin
 * Authorization: Bearer <service-role-key>
 *
 * Body:
 * {
 *   action: "list" | "activate" | "deactivate",
 *   email?: string,
 *   auth_user_id?: string,
 *   reason?: string,
 *   actor?: string
 * }
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { securityHeaders } from "../_shared/security-headers.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

type AccountAction = "list" | "activate" | "deactivate";

interface AccountAdminRequest {
  action?: AccountAction;
  email?: string;
  auth_user_id?: string;
  reason?: string;
  actor?: string;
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

function getUserClient(authHeader: string) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
}

function getBearerToken(authHeader: string | null): string | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  return authHeader.slice("Bearer ".length).trim();
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

async function resolveUserId(
  serviceClient: ReturnType<typeof getServiceClient>,
  body: AccountAdminRequest
): Promise<{ userId: string; email: string | null } | { error: string; status: number }> {
  if (typeof body.auth_user_id === "string" && body.auth_user_id.trim()) {
    const userId = body.auth_user_id.trim();
    const { data, error } = await serviceClient.auth.admin.getUserById(userId);
    if (error || !data.user) return { error: "Auth user not found.", status: 404 };
    return { userId, email: data.user.email ?? null };
  }

  const email = normalizeEmail(body.email);
  if (!email) return { error: "email or auth_user_id is required.", status: 400 };

  const perPage = 1000;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage });
    if (error) return { error: "Failed to list auth users.", status: 500 };

    const user = data.users.find((item) => item.email?.toLowerCase() === email);
    if (user) return { userId: user.id, email: user.email ?? email };
    if (data.users.length < perPage) break;
  }

  return { error: "Auth user not found.", status: 404 };
}

async function isAdminRequest(
  serviceClient: ReturnType<typeof getServiceClient>,
  authHeader: string | null
): Promise<boolean> {
  if (!authHeader) return false;
  if (SUPABASE_SERVICE_ROLE_KEY && authHeader.includes(SUPABASE_SERVICE_ROLE_KEY)) return true;

  const token = getBearerToken(authHeader);
  if (!token || !SUPABASE_ANON_KEY) return false;

  const userClient = getUserClient(authHeader);
  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) return false;

  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("account_type,deactivated_at")
    .eq("auth_user_id", data.user.id)
    .maybeSingle();

  if (profileError) return false;
  return profile?.account_type === "admin" && !profile.deactivated_at;
}

async function listAuthUsers(serviceClient: ReturnType<typeof getServiceClient>) {
  const users: Array<{ id: string; email?: string }> = [];
  const perPage = 1000;
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await serviceClient.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    users.push(...data.users.map((user) => ({ id: user.id, email: user.email ?? undefined })));
    if (data.users.length < perPage) break;
  }
  return users;
}

async function listAccounts(serviceClient: ReturnType<typeof getServiceClient>) {
  const [
    authUsers,
    { data: profiles, error: profilesError },
    { data: candidates, error: candidatesError },
    { data: hirers, error: hirersError },
  ] = await Promise.all([
    listAuthUsers(serviceClient),
    serviceClient
      .from("profiles")
      .select("auth_user_id,account_type,deactivated_at,deactivation_reason,deactivated_by,reactivated_at,reactivated_by,created_at,updated_at")
      .order("created_at", { ascending: false }),
    serviceClient
      .from("candidates")
      .select("auth_user_id,first_name,role_category,city,is_active,profile_complete,updated_at"),
    serviceClient
      .from("hirers")
      .select("auth_user_id,company_name,company_size,industry,contact_email,approved_at,updated_at"),
  ]);

  if (profilesError) throw profilesError;
  if (candidatesError) throw candidatesError;
  if (hirersError) throw hirersError;

  const authById = new Map(authUsers.map((user) => [user.id, user]));
  const candidateByUserId = new Map((candidates ?? []).map((candidate) => [candidate.auth_user_id, candidate]));
  const hirerByUserId = new Map((hirers ?? []).map((hirer) => [hirer.auth_user_id, hirer]));

  return (profiles ?? []).map((profile) => {
    const candidate = candidateByUserId.get(profile.auth_user_id);
    const hirer = hirerByUserId.get(profile.auth_user_id);
    const email = authById.get(profile.auth_user_id)?.email ?? hirer?.contact_email ?? null;
    const isDeactivated = Boolean(profile.deactivated_at);

    return {
      auth_user_id: profile.auth_user_id,
      email,
      account_type: profile.account_type,
      status: isDeactivated
        ? "deactivated"
        : profile.account_type === "hirer" && !hirer?.approved_at
          ? "pending"
          : "active",
      deactivated_at: profile.deactivated_at,
      deactivation_reason: profile.deactivation_reason,
      deactivated_by: profile.deactivated_by,
      reactivated_at: profile.reactivated_at,
      reactivated_by: profile.reactivated_by,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
      candidate: candidate
        ? {
            first_name: candidate.first_name,
            role_category: candidate.role_category,
            city: candidate.city,
            is_active: candidate.is_active,
            profile_complete: candidate.profile_complete,
          }
        : null,
      hirer: hirer
        ? {
            company_name: hirer.company_name,
            company_size: hirer.company_size,
            industry: hirer.industry,
            approved_at: hirer.approved_at,
          }
        : null,
    };
  });
}

async function deactivateAuthUser(
  serviceClient: ReturnType<typeof getServiceClient>,
  userId: string
): Promise<void> {
  const { error } = await serviceClient.auth.admin.updateUserById(userId, {
    ban_duration: "876000h",
  });
  if (error) throw error;
}

async function activateAuthUser(
  serviceClient: ReturnType<typeof getServiceClient>,
  userId: string
): Promise<void> {
  const { error } = await serviceClient.auth.admin.updateUserById(userId, {
    ban_duration: "none",
  });
  if (error) throw error;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  const authHeader = req.headers.get("Authorization");
  const serviceClient = getServiceClient();

  if (!(await isAdminRequest(serviceClient, authHeader))) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  let body: AccountAdminRequest;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (body.action !== "list" && body.action !== "activate" && body.action !== "deactivate") {
    return jsonResponse({ error: "action must be list, activate, or deactivate." }, 400);
  }

  if (body.action === "list") {
    try {
      const accounts = await listAccounts(serviceClient);
      return jsonResponse({ accounts }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("account-admin list failed:", message);
      return jsonResponse({ error: "Failed to list accounts." }, 500);
    }
  }

  const resolved = await resolveUserId(serviceClient, body);
  if ("error" in resolved) return jsonResponse({ error: resolved.error }, resolved.status);

  const { userId, email } = resolved;
  const now = new Date().toISOString();
  const actor = typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "service-role";
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : null;

  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("account_type")
    .eq("auth_user_id", userId)
    .maybeSingle();

  if (profileError) return jsonResponse({ error: "Failed to read account profile." }, 500);
  if (!profile?.account_type) return jsonResponse({ error: "Account profile not found." }, 404);

  const accountType = profile.account_type as "candidate" | "hirer" | "admin";

  try {
    if (body.action === "deactivate") {
      await deactivateAuthUser(serviceClient, userId);

      await serviceClient
        .from("profiles")
        .update({
          deactivated_at: now,
          deactivation_reason: reason,
          deactivated_by: actor,
          updated_at: now,
        })
        .eq("auth_user_id", userId);

      if (accountType === "candidate") {
        await serviceClient
          .from("candidates")
          .update({ is_active: false, updated_at: now })
          .eq("auth_user_id", userId);
      }

      if (accountType === "hirer") {
        await serviceClient
          .from("hirers")
          .update({ approved_at: null, updated_at: now })
          .eq("auth_user_id", userId);

        const { data: hirer } = await serviceClient
          .from("hirers")
          .select("id")
          .eq("auth_user_id", userId)
          .maybeSingle();

        if (hirer?.id) {
          await serviceClient
            .from("roles")
            .update({ is_active: false })
            .eq("hirer_id", hirer.id)
            .eq("is_active", true);
        }
      }
    } else {
      await activateAuthUser(serviceClient, userId);

      await serviceClient
        .from("profiles")
        .update({
          deactivated_at: null,
          deactivation_reason: null,
          deactivated_by: null,
          reactivated_at: now,
          reactivated_by: actor,
          updated_at: now,
        })
        .eq("auth_user_id", userId);

      if (accountType === "candidate") {
        await serviceClient
          .from("candidates")
          .update({ is_active: true, last_active_at: now, updated_at: now })
          .eq("auth_user_id", userId);
      }

      if (accountType === "hirer") {
        await serviceClient
          .from("hirers")
          .update({ approved_at: now, updated_at: now })
          .eq("auth_user_id", userId);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`account-admin ${body.action} failed:`, message);
    return jsonResponse({ error: `Failed to ${body.action} account.` }, 500);
  }

  return jsonResponse({
    status: "ok",
    action: body.action,
    auth_user_id: userId,
    email,
    account_type: accountType,
  }, 200);
});
