/**
 * Node.js-compatible re-implementation of validateRolePostBody from
 * supabase/functions/role-post/validation.ts, and computeExpiresAt from
 * supabase/functions/role-post/index.ts.
 *
 * The Deno edge function uses Deno-specific imports (.ts extensions, Deno globals)
 * which Jest/Node cannot resolve. This file re-implements the same pure validation
 * logic without any Deno dependencies so Jest can test it directly.
 *
 * Requirements: 10.4, 10.5, 10.6
 */

// ---------------------------------------------------------------------------
// Constants (mirrors supabase/functions/role-post/constants.ts)
// ---------------------------------------------------------------------------

export const ROLE_CATEGORIES = [
  "Engineering",
  "Design",
  "Product",
  "Marketing",
  "Operations",
  "Finance",
  "Other",
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

export const EXPERIENCE_RANGES = ["0-2", "3-5", "6-10", "10+"] as const;

export type ExperienceRange = (typeof EXPERIENCE_RANGES)[number];

export const WORK_PREFERENCE_VALUES = [
  "Remote",
  "Hybrid",
  "On-site",
] as const;

export type WorkPreference = (typeof WORK_PREFERENCE_VALUES)[number];

export const WEEK_ONE_MAX_CHARS = 280;
export const REQUIRED_SKILLS_MIN = 1;
export const REQUIRED_SKILLS_MAX = 8;
export const NICE_TO_HAVE_SKILLS_MAX = 4;
export const MCQ_QUESTIONS_MIN = 3;
export const ROLE_EXPIRY_DAYS = 7;

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RolePostBody {
  title: string;
  category: string;
  week_one: string;
  required_skills: string[];
  nice_to_have_skills?: string[];
  experience_needed: string;
  work_preference: string;
  city: string;
  salary_min: number;
  salary_max: number;
  team_size: string;
  mcq_question_ids: string[];
  voice_question: string;
}

export interface ValidationResult {
  valid: true;
  body: RolePostBody;
}

export interface ValidationError {
  valid: false;
  status: number;
  error: string;
}

export type ValidationOutcome = ValidationResult | ValidationError;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

// ---------------------------------------------------------------------------
// Main validation function
// ---------------------------------------------------------------------------

/**
 * Validate the role-post request body.
 *
 * Returns a ValidationResult on success, or a ValidationError with the
 * appropriate HTTP status code and message on failure.
 *
 * Requirements: 10.1, 10.2, 10.3, 10.4, 10.5
 */
export function validateRolePostBody(raw: unknown): ValidationOutcome {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, status: 400, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  // title — non-empty string
  if (!isNonEmptyString(body.title)) {
    return { valid: false, status: 400, error: "title must be a non-empty string." };
  }

  // category — must be one of ROLE_CATEGORIES
  if (!ROLE_CATEGORIES.includes(body.category as RoleCategory)) {
    return {
      valid: false,
      status: 400,
      error: `category must be one of: ${ROLE_CATEGORIES.join(", ")}.`,
    };
  }

  // week_one — non-empty string, max 280 chars — Requirement 10.1
  if (!isNonEmptyString(body.week_one)) {
    return { valid: false, status: 400, error: "week_one must be a non-empty string." };
  }

  if ((body.week_one as string).length > WEEK_ONE_MAX_CHARS) {
    return {
      valid: false,
      status: 400,
      error: `week_one must not exceed ${WEEK_ONE_MAX_CHARS} characters.`,
    };
  }

  // required_skills — array of 1–8 non-empty strings — Requirement 10.1
  if (!Array.isArray(body.required_skills)) {
    return { valid: false, status: 400, error: "required_skills must be an array." };
  }

  if (
    body.required_skills.length < REQUIRED_SKILLS_MIN ||
    body.required_skills.length > REQUIRED_SKILLS_MAX
  ) {
    return {
      valid: false,
      status: 400,
      error: `required_skills must contain between ${REQUIRED_SKILLS_MIN} and ${REQUIRED_SKILLS_MAX} items.`,
    };
  }

  for (const skill of body.required_skills) {
    if (typeof skill !== "string" || skill.trim().length === 0) {
      return { valid: false, status: 400, error: "Each required skill must be a non-empty string." };
    }
  }

  // nice_to_have_skills — optional; if provided, array of 0–4 non-empty strings
  if (body.nice_to_have_skills !== undefined && body.nice_to_have_skills !== null) {
    if (!Array.isArray(body.nice_to_have_skills)) {
      return { valid: false, status: 400, error: "nice_to_have_skills must be an array." };
    }

    if (body.nice_to_have_skills.length > NICE_TO_HAVE_SKILLS_MAX) {
      return {
        valid: false,
        status: 400,
        error: `nice_to_have_skills must not exceed ${NICE_TO_HAVE_SKILLS_MAX} items.`,
      };
    }

    for (const skill of body.nice_to_have_skills) {
      if (typeof skill !== "string" || skill.trim().length === 0) {
        return {
          valid: false,
          status: 400,
          error: "Each nice-to-have skill must be a non-empty string.",
        };
      }
    }
  }

  // experience_needed — must be one of EXPERIENCE_RANGES
  if (!EXPERIENCE_RANGES.includes(body.experience_needed as ExperienceRange)) {
    return {
      valid: false,
      status: 400,
      error: `experience_needed must be one of: ${EXPERIENCE_RANGES.join(", ")}.`,
    };
  }

  // work_preference — must be one of WORK_PREFERENCE_VALUES
  if (!WORK_PREFERENCE_VALUES.includes(body.work_preference as WorkPreference)) {
    return {
      valid: false,
      status: 400,
      error: `work_preference must be one of: ${WORK_PREFERENCE_VALUES.join(", ")}.`,
    };
  }

  // city — non-empty string
  if (!isNonEmptyString(body.city)) {
    return { valid: false, status: 400, error: "city must be a non-empty string." };
  }

  // salary_min — positive integer — Requirement 10.2
  if (!isPositiveInteger(body.salary_min)) {
    return { valid: false, status: 400, error: "salary_min must be a positive integer." };
  }

  // salary_max — positive integer, must be >= salary_min — Requirement 10.2
  if (!isPositiveInteger(body.salary_max)) {
    return { valid: false, status: 400, error: "salary_max must be a positive integer." };
  }

  if ((body.salary_max as number) < (body.salary_min as number)) {
    return {
      valid: false,
      status: 400,
      error: "salary_max must be greater than or equal to salary_min.",
    };
  }

  // team_size — non-empty string
  if (!isNonEmptyString(body.team_size)) {
    return { valid: false, status: 400, error: "team_size must be a non-empty string." };
  }

  // mcq_question_ids — array of at least 3 UUID strings — Requirements 10.4, 10.5
  if (!Array.isArray(body.mcq_question_ids)) {
    return { valid: false, status: 400, error: "mcq_question_ids must be an array." };
  }

  if (body.mcq_question_ids.length < MCQ_QUESTIONS_MIN) {
    return {
      valid: false,
      status: 400,
      error: "A minimum of 3 MCQ questions is required to post a role.",
    };
  }

  for (const id of body.mcq_question_ids) {
    if (!isValidUuid(id)) {
      return {
        valid: false,
        status: 400,
        error: `mcq_question_ids contains an invalid UUID: ${id}`,
      };
    }
  }

  // voice_question — required; must be non-empty string, max 150 chars
  if (!isNonEmptyString(body.voice_question)) {
    return { valid: false, status: 400, error: "voice_question is required." };
  }
  if ((body.voice_question as string).trim().length > 150) {
    return { valid: false, status: 400, error: "voice_question must not exceed 150 characters." };
  }

  // All checks passed
  return {
    valid: true,
    body: body as unknown as RolePostBody,
  };
}

// ---------------------------------------------------------------------------
// computeExpiresAt — mirrors the helper in supabase/functions/role-post/index.ts
// Requirement 10.6
// ---------------------------------------------------------------------------

/**
 * Compute expires_at as now() + ROLE_EXPIRY_DAYS days.
 * Returns an ISO 8601 string.
 */
export function computeExpiresAt(): string {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + ROLE_EXPIRY_DAYS);
  return expiresAt.toISOString();
}
