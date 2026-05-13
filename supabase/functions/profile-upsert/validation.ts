/**
 * profile-upsert — validation logic
 *
 * Requirements: 2.1, 2.2, 2.3, 2.6, 2.8, 16.1
 */

import {
  CATEGORY_FIELDS,
  LOCATION_FLEXIBILITY_VALUES,
  PROHIBITED_FIELDS,
  ROLE_CATEGORIES,
  RoleCategory,
  WHAT_YOU_WANT_NEXT_VALUES,
  WORK_PREFERENCE_VALUES,
  YEARS_EXPERIENCE_VALUES,
} from "./constants.ts";
import {
  DOMAIN_VALUES,
  LEADERSHIP_LEVELS,
  SCALE_VALUES,
  TRAJECTORY_LEVELS,
  isDomainValue,
  isLeadershipLevel,
  isScaleValue,
  isTrajectoryLevel,
} from "../_shared/matching-constants.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProfileUpsertBody {
  first_name: string;
  last_name: string;
  contact_email: string;
  role_category: string;
  years_experience: string;
  skills: string[];
  what_you_want_next: string;
  work_preference: string;
  city: string;
  country: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  category_fields: Record<string, unknown>;
  portfolio_url?: string;
  github_url?: string;
  linkedin_url?: string;
  extracted_projects?: Array<{ description: string; scale: string | null }>;
  secondary_skills?: string[];
  domain_experience?: Array<{ domain: string; years: number }>;
  scale_experience?: string | null;
  leadership_level?: string;
  trajectory_level?: string;
  [key: string]: unknown;
}

export interface ValidationResult {
  valid: true;
  body: ProfileUpsertBody;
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

/**
 * Validate that a URL starts with https:// (simple prefix check).
 * Full URL parsing is used to catch malformed URLs beyond the prefix.
 */
function isValidHttpsUrl(value: string): boolean {
  if (!value.startsWith("https://")) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main validation function
// ---------------------------------------------------------------------------

/**
 * Validate the profile-upsert request body.
 *
 * Returns a ValidationResult on success, or a ValidationError with the
 * appropriate HTTP status code and message on failure.
 *
 * Requirements: 2.1, 2.2, 2.3, 2.6, 2.8, 16.1
 */
export function validateProfileBody(raw: unknown): ValidationOutcome {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, status: 400, error: "Request body must be a JSON object." };
  }

  const body = raw as Record<string, unknown>;

  // -------------------------------------------------------------------------
  // 1. Reject prohibited fields — Requirement 16.1
  // -------------------------------------------------------------------------
  for (const field of PROHIBITED_FIELDS) {
    if (field in body) {
      return {
        valid: false,
        status: 400,
        error: `Field not permitted: ${field}`,
      };
    }
  }

  // -------------------------------------------------------------------------
  // 2. Required non-empty string fields
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.first_name)) {
    return { valid: false, status: 400, error: "first_name must be a non-empty string." };
  }

  if (!isNonEmptyString(body.last_name)) {
    return { valid: false, status: 400, error: "last_name must be a non-empty string." };
  }

  if (!isNonEmptyString(body.contact_email)) {
    return { valid: false, status: 400, error: "contact_email must be a non-empty string." };
  }

  if (!isNonEmptyString(body.city)) {
    return { valid: false, status: 400, error: "city must be a non-empty string." };
  }

  // country — required — Requirement 32.2
  if (!isNonEmptyString(body.country)) {
    return { valid: false, status: 400, error: "country must be a non-empty string." };
  }

  // location_flexibility — required enum — Requirement 32.2
  if (!LOCATION_FLEXIBILITY_VALUES.includes(body.location_flexibility as typeof LOCATION_FLEXIBILITY_VALUES[number])) {
    return {
      valid: false,
      status: 400,
      error: `location_flexibility must be one of: ${LOCATION_FLEXIBILITY_VALUES.join(", ")}.`,
    };
  }

  // requires_visa_sponsorship — required boolean — Requirement 32.2
  if (typeof body.requires_visa_sponsorship !== "boolean") {
    return { valid: false, status: 400, error: "requires_visa_sponsorship must be a boolean." };
  }

  // -------------------------------------------------------------------------
  // 3. Enum fields — Requirements 2.2, 2.3
  // -------------------------------------------------------------------------
  if (!ROLE_CATEGORIES.includes(body.role_category as RoleCategory)) {
    return {
      valid: false,
      status: 400,
      error: `role_category must be one of: ${ROLE_CATEGORIES.join(", ")}.`,
    };
  }

  if (!YEARS_EXPERIENCE_VALUES.includes(body.years_experience as typeof YEARS_EXPERIENCE_VALUES[number])) {
    return {
      valid: false,
      status: 400,
      error: `years_experience must be one of: ${YEARS_EXPERIENCE_VALUES.join(", ")}.`,
    };
  }

  // what_you_want_next is stored as free-form text (comma-separated selections from the UI)
  // No strict enum validation — the UI enforces the allowed values
  if (!isNonEmptyString(body.what_you_want_next)) {
    return { valid: false, status: 400, error: "what_you_want_next must be a non-empty string." };
  }

  if (!WORK_PREFERENCE_VALUES.includes(body.work_preference as typeof WORK_PREFERENCE_VALUES[number])) {
    return {
      valid: false,
      status: 400,
      error: `work_preference must be one of: ${WORK_PREFERENCE_VALUES.join(", ")}.`,
    };
  }

  // -------------------------------------------------------------------------
  // 4. skills — array of 1–5 strings — Requirement 2.1
  // -------------------------------------------------------------------------
  if (!Array.isArray(body.skills)) {
    return { valid: false, status: 400, error: "skills must be an array." };
  }

  if (body.skills.length < 1 || body.skills.length > 5) {
    return { valid: false, status: 400, error: "skills must contain between 1 and 5 items." };
  }

  for (const skill of body.skills) {
    if (typeof skill !== "string" || skill.trim().length === 0) {
      return { valid: false, status: 400, error: "Each skill must be a non-empty string." };
    }
  }

  // -------------------------------------------------------------------------
  // 5. category_fields — must be an object; keys must be in the allowed list
  //    for the selected role_category — Requirement 2.4
  // -------------------------------------------------------------------------
  if (
    !body.category_fields ||
    typeof body.category_fields !== "object" ||
    Array.isArray(body.category_fields)
  ) {
    return { valid: false, status: 400, error: "category_fields must be a JSON object." };
  }

  const allowedKeys = CATEGORY_FIELDS[body.role_category as RoleCategory];
  const categoryFieldKeys = Object.keys(body.category_fields as Record<string, unknown>);

  for (const key of categoryFieldKeys) {
    if (!allowedKeys.includes(key)) {
      return {
        valid: false,
        status: 400,
        error: `category_fields contains invalid key "${key}" for role_category "${body.role_category}". Allowed keys: ${allowedKeys.join(", ")}.`,
      };
    }
  }

  // -------------------------------------------------------------------------
  // 6. Optional URL fields — if provided, must be valid https:// URLs
  // -------------------------------------------------------------------------
  for (const urlField of ["portfolio_url", "github_url", "linkedin_url"] as const) {
    const value = body[urlField];
    if (value !== undefined && value !== null && value !== "") {
      if (typeof value !== "string" || !isValidHttpsUrl(value)) {
        return {
          valid: false,
          status: 400,
          error: `${urlField} must be a valid URL starting with https://.`,
        };
      }
    }
  }

  // -------------------------------------------------------------------------
  // 7. extracted_projects — optional array of max 3 items
  //    Each item: { description: string (max 200 chars), scale: string | null }
  // -------------------------------------------------------------------------
  if (body.extracted_projects !== undefined && body.extracted_projects !== null) {
    if (!Array.isArray(body.extracted_projects)) {
      return { valid: false, status: 400, error: "extracted_projects must be an array." };
    }
    if (body.extracted_projects.length > 3) {
      return { valid: false, status: 400, error: "extracted_projects can have at most 3 items." };
    }
    for (let i = 0; i < body.extracted_projects.length; i++) {
      const proj = body.extracted_projects[i] as Record<string, unknown>;
      if (!proj || typeof proj !== "object" || Array.isArray(proj)) {
        return { valid: false, status: 400, error: `extracted_projects[${i}] must be an object with { description, scale }.` };
      }
      if (typeof proj.description !== "string" || proj.description.trim().length === 0) {
        return { valid: false, status: 400, error: `extracted_projects[${i}].description must be a non-empty string.` };
      }
      if (proj.description.length > 200) {
        return { valid: false, status: 400, error: `extracted_projects[${i}].description must be 200 characters or fewer.` };
      }
      if (proj.scale !== null && proj.scale !== undefined && typeof proj.scale !== "string") {
        return { valid: false, status: 400, error: `extracted_projects[${i}].scale must be a string or null.` };
      }
      if (typeof proj.scale === "string" && proj.scale.length > 50) {
        return { valid: false, status: 400, error: `extracted_projects[${i}].scale must be 50 characters or fewer.` };
      }
    }
  }

  // -------------------------------------------------------------------------
  // 8. secondary_skills — optional array of max 8 non-empty strings
  //    Validated against canonical skills table in index.ts (same as primary).
  //    Must not overlap with primary skills (checked in index.ts).
  // -------------------------------------------------------------------------
  if (body.secondary_skills !== undefined && body.secondary_skills !== null) {
    if (!Array.isArray(body.secondary_skills)) {
      return { valid: false, status: 400, error: "secondary_skills must be an array." };
    }
    if (body.secondary_skills.length > 8) {
      return { valid: false, status: 400, error: "secondary_skills can have at most 8 items." };
    }
    for (const skill of body.secondary_skills) {
      if (typeof skill !== "string" || skill.trim().length === 0) {
        return { valid: false, status: 400, error: "Each secondary skill must be a non-empty string." };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Scoring fields — optional but validated if present
  // -------------------------------------------------------------------------
  if (body.extracted_experience_timeline !== undefined && body.extracted_experience_timeline !== null) {
    if (!Array.isArray(body.extracted_experience_timeline)) {
      return { valid: false, status: 400, error: "extracted_experience_timeline must be an array." };
    }
    for (const entry of body.extracted_experience_timeline) {
      if (!entry || typeof entry !== "object") {
        return { valid: false, status: 400, error: "Each experience entry must be an object with domain and years." };
      }
      if (typeof (entry as Record<string, unknown>).domain !== "string") {
        return { valid: false, status: 400, error: "experience_timeline entry must have a string domain." };
      }
      if (typeof (entry as Record<string, unknown>).years !== "number") {
        return { valid: false, status: 400, error: "experience_timeline entry must have a numeric years." };
      }
    }
  }

  if (body.domain_experience !== undefined && body.domain_experience !== null) {
    if (!Array.isArray(body.domain_experience)) {
      return { valid: false, status: 400, error: "domain_experience must be an array." };
    }
    if (body.domain_experience.length > 5) {
      return { valid: false, status: 400, error: "domain_experience can have at most 5 items." };
    }
    const seenDomains = new Set<string>();
    for (let i = 0; i < body.domain_experience.length; i++) {
      const entry = body.domain_experience[i] as Record<string, unknown>;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return { valid: false, status: 400, error: `domain_experience[${i}] must be an object with { domain, years }.` };
      }
      if (!isDomainValue(entry.domain)) {
        return { valid: false, status: 400, error: `domain_experience[${i}].domain must be one of: ${DOMAIN_VALUES.join(", ")}.` };
      }
      if (seenDomains.has(entry.domain)) {
        return { valid: false, status: 400, error: `domain_experience contains duplicate domain: ${entry.domain}.` };
      }
      seenDomains.add(entry.domain);
      if (typeof entry.years !== "number" || !Number.isFinite(entry.years) || entry.years < 0 || entry.years > 50) {
        return { valid: false, status: 400, error: `domain_experience[${i}].years must be a number between 0 and 50.` };
      }
    }
  }

  if (body.scale_experience !== undefined && body.scale_experience !== null && body.scale_experience !== "") {
    if (!isScaleValue(body.scale_experience)) {
      return { valid: false, status: 400, error: `scale_experience must be one of: ${SCALE_VALUES.join(", ")}.` };
    }
  }

  if (body.leadership_level !== undefined && body.leadership_level !== null) {
    if (!isLeadershipLevel(body.leadership_level)) {
      return { valid: false, status: 400, error: `leadership_level must be one of: ${LEADERSHIP_LEVELS.join(", ")}.` };
    }
  }

  if (body.trajectory_level !== undefined && body.trajectory_level !== null) {
    if (!isTrajectoryLevel(body.trajectory_level)) {
      return { valid: false, status: 400, error: `trajectory_level must be one of: ${TRAJECTORY_LEVELS.join(", ")}.` };
    }
  }

  // -------------------------------------------------------------------------
  // All checks passed
  // -------------------------------------------------------------------------
  return {
    valid: true,
    body: body as unknown as ProfileUpsertBody,
  };
}

// ---------------------------------------------------------------------------
// Profile completeness check
// ---------------------------------------------------------------------------

/**
 * Returns true when all required profile fields are present and non-empty.
 * Used to set profile_complete = true on the candidates row.
 *
 * Requirements: 2.8
 */
export function isProfileComplete(body: ProfileUpsertBody): boolean {
  return (
    isNonEmptyString(body.first_name) &&
    isNonEmptyString(body.role_category) &&
    isNonEmptyString(body.years_experience) &&
    Array.isArray(body.skills) &&
    body.skills.length >= 1 &&
    isNonEmptyString(body.what_you_want_next) &&
    isNonEmptyString(body.work_preference) &&
    isNonEmptyString(body.city) &&
    isNonEmptyString(body.country) &&
    isNonEmptyString(body.location_flexibility)
  );
}
