/**
 * rate-limiter — shared sliding-window rate limiting for edge functions.
 *
 * Uses the audit_logs table as a lightweight counter store (no Redis needed
 * on Supabase free/pro tiers). Each rate-limit check inserts a sentinel row
 * and counts recent rows for the same (actor_id, action_type) pair within
 * the window. The sentinel row is cleaned up by the existing 90-day expiry.
 *
 * Limits (Requirement 18.1):
 *   - voice_upload:      5 req / hour / candidate
 *   - candidate_swipe:  50 req / hour / candidate
 *   - hirer_decision:  200 req / hour / hirer
 *   - mcq_submission:    1 attempt / candidate / role (enforced via DB unique constraint)
 *
 * Requirements: 18.1
 */

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ---------------------------------------------------------------------------
// Rate limit configs
// ---------------------------------------------------------------------------

export interface RateLimitConfig {
  /** action_type value used as the bucket key in audit_logs */
  actionType: string;
  /** Maximum requests allowed within the window */
  maxRequests: number;
  /** Window duration in seconds */
  windowSeconds: number;
}

export const RATE_LIMITS = {
  voice_upload: {
    actionType: "rate_limit:voice_upload",
    maxRequests: 5,
    windowSeconds: 3600, // 1 hour
  },
  candidate_swipe: {
    actionType: "rate_limit:candidate_swipe",
    maxRequests: 50,
    windowSeconds: 3600,
  },
  hirer_decision: {
    actionType: "rate_limit:hirer_decision",
    maxRequests: 200,
    windowSeconds: 3600,
  },
} as const satisfies Record<string, RateLimitConfig>;

// ---------------------------------------------------------------------------
// Core check function
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  allowed: boolean;
  /** Current count within the window (after this request) */
  count: number;
  /** Max allowed */
  limit: number;
  /** Seconds until the oldest request in the window expires */
  retryAfterSeconds: number;
}

/**
 * Check and record a rate-limited action.
 *
 * Returns { allowed: true } when under the limit and records the attempt.
 * Returns { allowed: false } when the limit is exceeded (does NOT record).
 *
 * @param serviceClient  Service-role Supabase client (bypasses RLS on audit_logs)
 * @param actorId        The user UUID (candidate_id or hirer_id)
 * @param config         Rate limit configuration
 * @param targetEntityId Optional target entity (e.g. role_id for scoping)
 */
export async function checkRateLimit(
  serviceClient: SupabaseClient,
  actorId: string,
  config: RateLimitConfig,
  targetEntityId?: string,
): Promise<RateLimitResult> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - config.windowSeconds * 1000);

  // Build the query — scope by actor and action type
  let query = serviceClient
    .from("audit_logs")
    .select("timestamp", { count: "exact" })
    .eq("actor_id", actorId)
    .eq("action_type", config.actionType)
    .gte("timestamp", windowStart.toISOString());

  // Optionally scope to a specific target (e.g. role_id for MCQ)
  if (targetEntityId) {
    query = query.eq("target_entity_id", targetEntityId);
  }

  const { count, error } = await query;

  if (error) {
    // On DB error, fail open (allow the request) to avoid blocking legitimate traffic
    console.error(`rate-limiter: count query failed [${config.actionType}]:`, error.message);
    return { allowed: true, count: 0, limit: config.maxRequests, retryAfterSeconds: 0 };
  }

  const currentCount = count ?? 0;

  if (currentCount >= config.maxRequests) {
    return {
      allowed: false,
      count: currentCount,
      limit: config.maxRequests,
      retryAfterSeconds: config.windowSeconds,
    };
  }

  // Record this attempt
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 90);

  await serviceClient.from("audit_logs").insert({
    timestamp: now.toISOString(),
    actor_id: actorId,
    action_type: config.actionType,
    target_entity_id: targetEntityId ?? actorId,
    metadata: {},
    expires_at: expiresAt.toISOString(),
  });

  return {
    allowed: true,
    count: currentCount + 1,
    limit: config.maxRequests,
    retryAfterSeconds: 0,
  };
}

/**
 * Build a 429 Too Many Requests response with Retry-After header.
 */
export function rateLimitResponse(result: RateLimitResult): Response {
  return new Response(
    JSON.stringify({
      error: "Too many requests. Please slow down.",
      limit: result.limit,
      retry_after_seconds: result.retryAfterSeconds,
    }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(result.retryAfterSeconds),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}
