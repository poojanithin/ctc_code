/**
 * role-post — constants, enums, and limits
 *
 * Requirements: 10.1, 10.4
 */

// ---------------------------------------------------------------------------
// Role categories — must match CHECK constraint in the DB schema
// (mirrors ROLE_CATEGORIES in profile-upsert/constants.ts)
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

// ---------------------------------------------------------------------------
// Experience ranges — must match CHECK constraint in the DB schema
// ---------------------------------------------------------------------------

export const EXPERIENCE_RANGES = ["0-2", "3-5", "6-10", "10+"] as const;

export type ExperienceRange = (typeof EXPERIENCE_RANGES)[number];

// ---------------------------------------------------------------------------
// Work preference values — must match CHECK constraint in the DB schema
// ---------------------------------------------------------------------------

export const WORK_PREFERENCE_VALUES = [
  "Remote",
  "Hybrid",
  "On-site",
] as const;

export type WorkPreference = (typeof WORK_PREFERENCE_VALUES)[number];

// ---------------------------------------------------------------------------
// Field limits — Requirement 10.1
// ---------------------------------------------------------------------------

/** Maximum character length for the week_one field. */
export const WEEK_ONE_MAX_CHARS = 280;

/** Minimum number of items in required_skills. */
export const REQUIRED_SKILLS_MIN = 1;

/** Maximum number of items in required_skills. */
export const REQUIRED_SKILLS_MAX = 8;

/** Maximum number of items in nice_to_have_skills. */
export const NICE_TO_HAVE_SKILLS_MAX = 4;

/** Minimum number of MCQ questions that must be attached to a role. */
export const MCQ_QUESTIONS_MIN = 3;

/** Number of days until a posted role expires. */
export const ROLE_EXPIRY_DAYS = 7;

// ---------------------------------------------------------------------------
// UUID regex — used to validate mcq_question_ids and voice_question_id
// ---------------------------------------------------------------------------

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
