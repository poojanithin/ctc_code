/**
 * validation — shared server-side input validation utilities.
 *
 * All edge functions must validate inputs before processing.
 * Requirements: 18.2, 18.4
 */

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

/** Returns true if value is a non-empty string after trimming. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Returns true if value is a positive integer. */
export function isPositiveInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** Returns true if value is a valid UUID v4 format. */
export function isUUID(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Returns true if value is a plain object (not array, not null). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Domain-specific validators
// ---------------------------------------------------------------------------

const ROLE_CATEGORIES = new Set([
  "Engineering", "Design", "Product", "Marketing", "Operations", "Finance", "Other",
]);

const YEARS_EXPERIENCE = new Set(["0-2", "3-5", "6-10", "10+"]);

const WORK_PREFERENCES = new Set(["Remote", "Hybrid", "On-site"]);

export function isValidRoleCategory(value: unknown): boolean {
  return typeof value === "string" && ROLE_CATEGORIES.has(value);
}

export function isValidYearsExperience(value: unknown): boolean {
  return typeof value === "string" && YEARS_EXPERIENCE.has(value);
}

export function isValidWorkPreference(value: unknown): boolean {
  return typeof value === "string" && WORK_PREFERENCES.has(value);
}

/** Validates a skills array: must be string[], length 1–max. */
export function isValidSkillsArray(value: unknown, max: number): boolean {
  if (!Array.isArray(value)) return false;
  if (value.length < 1 || value.length > max) return false;
  return value.every((s) => typeof s === "string" && s.trim().length > 0);
}

/** Validates a URL string (must start with https:// or http://). */
export function isValidUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Forbidden demographic fields — Requirement 16.1, 18.2
// ---------------------------------------------------------------------------

const FORBIDDEN_CANDIDATE_FIELDS = new Set([
  "photo", "age", "gender", "nationality", "marital_status",
  "last_name", "contact_email", // identity fields — stored separately
]);

/**
 * Returns the list of forbidden demographic fields present in the payload.
 * An empty array means the payload is clean.
 */
export function findForbiddenFields(payload: Record<string, unknown>): string[] {
  return Object.keys(payload).filter((key) => FORBIDDEN_CANDIDATE_FIELDS.has(key));
}

// ---------------------------------------------------------------------------
// Request body parser
// ---------------------------------------------------------------------------

/**
 * Safely parse a JSON request body.
 * Returns { ok: true, body } or { ok: false, response } with a 400 error.
 */
export async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  try {
    const body = await req.json();
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({ error: "Invalid JSON body." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    };
  }
}
