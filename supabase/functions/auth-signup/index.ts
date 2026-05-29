/**
 * auth-signup Edge Function
 *
 * Handles two request types:
 *   1. { type: "email", email, password, role } — create a new user via email/password
 *   2. { type: "oauth_complete", user_id, company_name, company_size, industry } — complete
 *      hirer profile after Google OAuth first login
 *
 * Requirements: 1.1, 1.2, 1.3, 9.1, 9.2, 9.3, 9.4
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { validateEmail } from "./email-validation.ts";
import { captureException } from "../_shared/sentry.ts";
import { checkRateLimit, rateLimitResponse } from "../_shared/rate-limiter.ts";
import { securityHeaders } from "../_shared/security-headers.ts";

// ---------------------------------------------------------------------------
// Environment — all secrets from env vars only (Requirement 18.4)
// ---------------------------------------------------------------------------
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"
  );
}

/** Service-role client — used for admin operations only. Never exposed to clients. */
function getAdminClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

// ---------------------------------------------------------------------------
// Request body types
// ---------------------------------------------------------------------------
interface EmailSignupBody {
  type: "email";
  email: string;
  password: string;
  role: "candidate" | "hirer";
  ignore_warning?: boolean;
}

interface OAuthCompleteBody {
  type: "oauth_complete";
  user_id: string;
  company_name: string;
  company_size: string;
  industry: string;
  whatsapp_number?: string;
}

type RequestBody = EmailSignupBody | OAuthCompleteBody;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function jsonResponse(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(), ...securityHeaders(), ...extraHeaders },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
  };
}

async function notifyHirerSignupPending(input: {
  hirer_email: string;
  company_name: string;
  company_size: string;
  industry: string;
}): Promise<void> {
  const notificationWorkerUrl = `${SUPABASE_URL}/functions/v1/notification-worker`;

  try {
    const response = await fetch(notificationWorkerUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        event: "hirer_signup_pending",
        ...input,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(
        `notification-worker hirer_signup_pending failed (status ${response.status}):`,
        text
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("notification-worker hirer_signup_pending error:", message);
  }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * Handle email/password signup.
 * Requirements: 1.1, 1.3, 9.1, 9.3, 9.4
 */
async function handleEmailSignup(body: EmailSignupBody): Promise<Response> {
  const { email, password, role } = body;

  // 1. Validate email format + domain
  const validation = validateEmail(email);

  if (!validation.valid) {
    const errorMessage =
      validation.disposableError ?? validation.formatError ?? "Invalid email.";
    return jsonResponse({ error: errorMessage }, 400);
  }

  // 2. Consumer domain warning for hirers — return early with warning, do NOT block
  if (validation.consumerWarning && role === "hirer" && !(body as EmailSignupBody & { ignore_warning?: boolean }).ignore_warning) {
    // We still proceed to create the account but surface the warning.
    // The client should re-submit with proceed=true after showing the warning.
    // Here we return the warning immediately so the client can prompt the user.
    return jsonResponse(
      {
        warning: validation.consumerWarning,
        proceed: true,
      },
      200
    );
  }

  // 3. Create user via Supabase Admin API
  const supabaseAdmin = getAdminClient();

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // auto-confirm for now; can be toggled per environment
    user_metadata: { role },
  });

  if (error) {
    // Duplicate email — Supabase returns "User already registered"
    if (
      error.message.toLowerCase().includes("already registered") ||
      error.message.toLowerCase().includes("already exists") ||
      error.status === 422
    ) {
      return jsonResponse(
        { error: "An account with this email already exists." },
        409
      );
    }

    console.error("createUser error:", error.message);
    captureException(error, { functionName: 'auth-signup' });
    return jsonResponse({ error: "Failed to create account." }, 500);
  }

  const { error: profileError } = await supabaseAdmin
    .from("profiles")
    .upsert(
      { auth_user_id: data.user.id, account_type: role },
      { onConflict: "auth_user_id", ignoreDuplicates: true }
    );

  if (profileError) {
    console.error("profiles upsert error:", profileError.message);
    captureException(profileError, { functionName: 'auth-signup' });
    return jsonResponse({ error: "Account created, but profile setup failed. Please contact support." }, 500);
  }

  return jsonResponse(
    {
      user_id: data.user.id,
      message: "Account created.",
    },
    201
  );
}

/**
 * Handle Google OAuth first-login company details completion (hirers only).
 * Requirements: 9.2
 */
async function handleOAuthComplete(body: OAuthCompleteBody): Promise<Response> {
  const { user_id, company_name, company_size, industry } = body;

  // Validate required fields
  if (!user_id || !company_name || !company_size || !industry) {
    return jsonResponse(
      {
        error:
          "Missing required fields: user_id, company_name, company_size, industry.",
      },
      400
    );
  }

  const supabaseAdmin = getAdminClient();

  // Verify the user exists in Supabase Auth before inserting hirer record
  const { data: userData, error: userError } =
    await supabaseAdmin.auth.admin.getUserById(user_id);

  if (userError || !userData.user) {
    return jsonResponse({ error: "User not found." }, 404);
  }

  const contactEmail = userData.user.email;
  if (!contactEmail) {
    return jsonResponse({ error: "User has no associated email." }, 400);
  }
  const autoApproved = userData.user.user_metadata?.auto_approved === true;
  const metadataWhatsapp = userData.user.user_metadata?.whatsapp_number;
  const whatsappNumber =
    typeof body.whatsapp_number === "string" && body.whatsapp_number.trim()
      ? body.whatsapp_number.trim()
      : typeof metadataWhatsapp === "string" && metadataWhatsapp.trim()
        ? metadataWhatsapp.trim()
        : null;

  // Insert into hirers table using service role (bypasses RLS for this admin op)
  const { error: insertError } = await supabaseAdmin.from("hirers").insert({
    auth_user_id: user_id,
    company_name,
    company_size,
    industry,
    contact_email: contactEmail,
    ...(whatsappNumber ? { whatsapp_number: whatsappNumber } : {}),
    last_login_at: new Date().toISOString(),
    ...(autoApproved ? { approved_at: new Date().toISOString() } : {}),
  });

  if (insertError) {
    // Duplicate — hirer record already exists for this user
    if (
      insertError.code === "23505" ||
      insertError.message.toLowerCase().includes("duplicate") ||
      insertError.message.toLowerCase().includes("unique")
    ) {
      return jsonResponse(
        { error: "Hirer profile already exists for this account." },
        409
      );
    }

    console.error("hirers insert error:", insertError.message);
    captureException(insertError, { functionName: 'auth-signup' });
    return jsonResponse({ error: "Failed to save company details." }, 500);
  }

  if (!autoApproved) {
    await notifyHirerSignupPending({
      hirer_email: contactEmail,
      company_name,
      company_size,
      industry,
    });
  }

  return jsonResponse({ message: "Company details saved." }, 200);
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  // Rate limit: 5 signup attempts per hour per IP
  const signupRateLimitKey = `signup:${req.headers.get('x-forwarded-for') ?? 'unknown'}`;
  const serviceClientForRateLimit = getAdminClient();
  const rlResult = await checkRateLimit(serviceClientForRateLimit, signupRateLimitKey, {
    actionType: 'rate_limit:auth_signup',
    maxRequests: 5,
    windowSeconds: 3600,
  });
  if (!rlResult.allowed) return rateLimitResponse(rlResult);

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (!body || typeof body.type !== "string") {
    return jsonResponse({ error: "Missing required field: type." }, 400);
  }

  switch (body.type) {
    case "email":
      return handleEmailSignup(body as EmailSignupBody);

    case "oauth_complete":
      return handleOAuthComplete(body as OAuthCompleteBody);

    default:
      return jsonResponse(
        { error: `Unknown request type: ${(body as RequestBody).type}` },
        400
      );
  }
});
