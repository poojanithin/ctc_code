/**
 * Sentry error capture for Supabase Edge Functions (Deno).
 *
 * Uses the Sentry HTTP API directly since there is no official Deno SDK.
 * Sends error events via fetch to the Sentry envelope endpoint.
 *
 * PRIVACY: Never includes PII. No candidate names, emails, voice transcripts,
 * CV content, or any personal data. Only error message, stack trace, function
 * name, timestamp, and environment.
 *
 * RELIABILITY: Fails silently if Sentry is unreachable. Never throws, never
 * blocks the main function. All sends are fire-and-forget.
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const SENTRY_DSN = Deno.env.get("SENTRY_DSN_EDGE") ?? "";
const ENVIRONMENT = Deno.env.get("SENTRY_ENVIRONMENT") ?? "production";

interface SentryDsnParts {
  publicKey: string;
  host: string;
  projectId: string;
}

function parseDsn(dsn: string): SentryDsnParts | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const host = url.hostname;
    const pathParts = url.pathname.split("/").filter(Boolean);
    const projectId = pathParts[pathParts.length - 1];
    if (!publicKey || !host || !projectId) return null;
    return { publicKey, host, projectId };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SentryContext {
  /** Edge function name (e.g. "matching-engine", "hirer-decision") */
  functionName?: string;
  /** Request correlation ID */
  requestId?: string;
  /** Non-PII metadata (role_id, action_type, etc. Never names/emails/content) */
  tags?: Record<string, string>;
  /** Additional non-PII context */
  extra?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Core
// ---------------------------------------------------------------------------

/**
 * Capture an exception and send it to Sentry.
 *
 * Fails silently on any error. Never throws. Never blocks.
 * Does NOT include any PII in the payload.
 *
 * @param error - The error to capture
 * @param context - Optional non-PII context (function name, request ID, tags)
 */
export function captureException(
  error: unknown,
  context?: SentryContext
): void {
  if (!SENTRY_DSN) return;

  const dsnParts = parseDsn(SENTRY_DSN);
  if (!dsnParts) return;

  const err = error instanceof Error ? error : new Error(String(error));
  const now = new Date();
  const timestamp = now.toISOString();
  const epochSeconds = Math.floor(now.getTime() / 1000);

  // Build Sentry event payload
  const event = {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: epochSeconds,
    platform: "javascript",
    level: "error",
    server_name: "supabase-edge",
    environment: ENVIRONMENT,
    transaction: context?.functionName ?? "unknown",
    tags: {
      runtime: "deno",
      ...(context?.functionName ? { function_name: context.functionName } : {}),
      ...(context?.requestId ? { request_id: context.requestId } : {}),
      ...(context?.tags ?? {}),
    },
    extra: {
      ...(context?.requestId ? { request_id: context.requestId } : {}),
      ...(context?.extra ?? {}),
    },
    exception: {
      values: [
        {
          type: err.name,
          value: err.message,
          stacktrace: err.stack
            ? {
                frames: parseStackFrames(err.stack),
              }
            : undefined,
        },
      ],
    },
  };

  // Build envelope
  const envelopeHeader = JSON.stringify({
    event_id: event.event_id,
    sent_at: timestamp,
    dsn: SENTRY_DSN,
  });
  const itemHeader = JSON.stringify({
    type: "event",
    content_type: "application/json",
  });
  const envelope = `${envelopeHeader}\n${itemHeader}\n${JSON.stringify(event)}`;

  // Send to Sentry envelope endpoint (fire-and-forget)
  const envelopeUrl = `https://${dsnParts.host}/api/${dsnParts.projectId}/envelope/`;

  fetch(envelopeUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=cuthecrap-deno/1.0, sentry_key=${dsnParts.publicKey}`,
    },
    body: envelope,
  }).catch(() => {
    // Silently ignore - Sentry is best-effort
  });
}

// ---------------------------------------------------------------------------
// Stack trace parsing
// ---------------------------------------------------------------------------

interface StackFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

function parseStackFrames(stack: string): StackFrame[] {
  const lines = stack.split("\n").slice(1); // skip the error message line
  const frames: StackFrame[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("at ")) continue;

    const withoutAt = trimmed.substring(3);

    // Match: functionName (filename:line:col)
    const matchWithFn = withoutAt.match(/^(.+?)\s+\((.+?):(\d+):(\d+)\)$/);
    if (matchWithFn) {
      frames.push({
        function: matchWithFn[1],
        filename: matchWithFn[2],
        lineno: parseInt(matchWithFn[3], 10),
        colno: parseInt(matchWithFn[4], 10),
        in_app: !matchWithFn[2].includes("node_modules") && !matchWithFn[2].includes("esm.sh"),
      });
      continue;
    }

    // Match: filename:line:col (no function name)
    const matchNoFn = withoutAt.match(/^(.+?):(\d+):(\d+)$/);
    if (matchNoFn) {
      frames.push({
        filename: matchNoFn[1],
        lineno: parseInt(matchNoFn[2], 10),
        colno: parseInt(matchNoFn[3], 10),
        in_app: !matchNoFn[1].includes("node_modules") && !matchNoFn[1].includes("esm.sh"),
      });
      continue;
    }

    // Fallback
    frames.push({ function: withoutAt, in_app: true });
  }

  // Sentry expects frames in reverse order (oldest first)
  return frames.reverse();
}
