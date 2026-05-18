/**
 * role-post — validation logic
 *
 * Requirements: 10.1, 10.2, 10.3, 10.4, 10.5
 */

import {
  EXPERIENCE_RANGES,
  NICE_TO_HAVE_SKILLS_MAX,
  REQUIRED_SKILLS_MAX,
  REQUIRED_SKILLS_MIN,
  ROLE_CATEGORIES,
  WEEK_ONE_MAX_CHARS,
  WORK_PREFERENCE_VALUES,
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
import { isRankingPreset, type RankingPreset } from "../_shared/ranking-presets.ts";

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
  country: string;
  who_can_apply: string;
  visa_sponsorship_available: boolean;
  relocation_support_available: boolean;
  currency?: string;
  salary_min: number;
  salary_max: number;
  team_size: string;
  voice_question?: string;
  private_job_context?: string;
  ranking_preset?: RankingPreset;
  reposted_from?: string;
  repost_count?: number;
  gate_confirmed?: boolean;
  gate_override?: boolean;
  // Matching weight configuration — Requirement 36
  weight_domain_relevance?: number;
  weight_scale_match?: number;
  weight_skills_depth?: number;
  weight_seniority_signals?: number;
  weight_trajectory?: number;
  matching_formula_confirmed?: boolean;
  similarity_threshold?: number;
  domain_requirements?: Array<{ domain: string; priority: "primary" | "secondary"; required: boolean }>;
  scale_requirement?: string;
  leadership_requirement?: string;
  trajectory_requirement?: string;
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

  // -------------------------------------------------------------------------
  // title — non-empty string
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.title)) {
    return { valid: false, status: 400, error: "title must be a non-empty string." };
  }

  // -------------------------------------------------------------------------
  // category — must be one of ROLE_CATEGORIES
  // -------------------------------------------------------------------------
  if (!ROLE_CATEGORIES.includes(body.category as (typeof ROLE_CATEGORIES)[number])) {
    return {
      valid: false,
      status: 400,
      error: `category must be one of: ${ROLE_CATEGORIES.join(", ")}.`,
    };
  }

  if (body.ranking_preset !== undefined && body.ranking_preset !== null && !isRankingPreset(body.ranking_preset)) {
    return { valid: false, status: 400, error: "ranking_preset must be one of: default, technical." };
  }

  // -------------------------------------------------------------------------
  // week_one — non-empty string, max 280 chars — Requirement 10.1
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // required_skills — array of 1–8 non-empty strings — Requirement 10.1
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // nice_to_have_skills — optional; if provided, array of 0–8 non-empty strings
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // experience_needed — must be one of EXPERIENCE_RANGES
  // -------------------------------------------------------------------------
  if (!EXPERIENCE_RANGES.includes(body.experience_needed as (typeof EXPERIENCE_RANGES)[number])) {
    return {
      valid: false,
      status: 400,
      error: `experience_needed must be one of: ${EXPERIENCE_RANGES.join(", ")}.`,
    };
  }

  // -------------------------------------------------------------------------
  // work_preference — must be one of WORK_PREFERENCE_VALUES
  // -------------------------------------------------------------------------
  if (!WORK_PREFERENCE_VALUES.includes(body.work_preference as (typeof WORK_PREFERENCE_VALUES)[number])) {
    return {
      valid: false,
      status: 400,
      error: `work_preference must be one of: ${WORK_PREFERENCE_VALUES.join(", ")}.`,
    };
  }

  // -------------------------------------------------------------------------
  // city — non-empty string
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.city)) {
    return { valid: false, status: 400, error: "city must be a non-empty string." };
  }

  // -------------------------------------------------------------------------
  // country — required — Requirement 32.3
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.country)) {
    return { valid: false, status: 400, error: "country must be a non-empty string." };
  }

  // -------------------------------------------------------------------------
  // who_can_apply — required enum — Requirement 32.3
  // -------------------------------------------------------------------------
  const WHO_CAN_APPLY_VALUES = ["local_only", "same_country", "same_region", "anyone"] as const;
  if (!WHO_CAN_APPLY_VALUES.includes(body.who_can_apply as typeof WHO_CAN_APPLY_VALUES[number])) {
    return {
      valid: false,
      status: 400,
      error: `who_can_apply must be one of: ${WHO_CAN_APPLY_VALUES.join(", ")}.`,
    };
  }

  // -------------------------------------------------------------------------
  // visa_sponsorship_available — required boolean — Requirement 32.3
  // -------------------------------------------------------------------------
  if (typeof body.visa_sponsorship_available !== "boolean") {
    return { valid: false, status: 400, error: "visa_sponsorship_available must be a boolean." };
  }

  // -------------------------------------------------------------------------
  // relocation_support_available — required boolean — Requirement 32.3
  // -------------------------------------------------------------------------
  if (typeof body.relocation_support_available !== "boolean") {
    return { valid: false, status: 400, error: "relocation_support_available must be a boolean." };
  }

  // -------------------------------------------------------------------------
  // currency — optional; if provided, must be one of the allowed values
  // -------------------------------------------------------------------------
  const CURRENCY_VALUES = ["AED", "USD", "GBP", "EUR", "PKR", "SAR", "QAR", "INR", "Other"] as const;
  if (body.currency !== undefined && body.currency !== null) {
    if (!CURRENCY_VALUES.includes(body.currency as typeof CURRENCY_VALUES[number])) {
      return {
        valid: false,
        status: 400,
        error: `currency must be one of: ${CURRENCY_VALUES.join(", ")}.`,
      };
    }
  }

  // -------------------------------------------------------------------------
  // salary_min — positive integer — Requirement 10.2
  // -------------------------------------------------------------------------
  if (!isPositiveInteger(body.salary_min)) {
    return { valid: false, status: 400, error: "salary_min must be a positive integer." };
  }

  // -------------------------------------------------------------------------
  // salary_max — positive integer, must be >= salary_min — Requirement 10.2
  // -------------------------------------------------------------------------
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

  // -------------------------------------------------------------------------
  // team_size — non-empty string
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.team_size)) {
    return { valid: false, status: 400, error: "team_size must be a non-empty string." };
  }

  // -------------------------------------------------------------------------
  // voice_question — required; must be non-empty string, max 150 chars
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.voice_question)) {
    return { valid: false, status: 400, error: "voice_question is required." };
  }
  if ((body.voice_question as string).trim().length > 150) {
    return { valid: false, status: 400, error: "voice_question must not exceed 150 characters." };
  }

  // -------------------------------------------------------------------------
  // private_job_context — MANDATORY; 500-1000 chars — Requirement 27.1
  // Used to generate jd_embedding for vector matching in candidate swipe stack.
  // -------------------------------------------------------------------------
  if (!isNonEmptyString(body.private_job_context)) {
    return { valid: false, status: 400, error: "private_job_context is required (500-1000 characters). This is used for AI matching." };
  }
  const trimmedContext = (body.private_job_context as string).trim();
  if (trimmedContext.length < 500) {
    return {
      valid: false,
      status: 400,
      error: "private_job_context must be at least 500 characters.",
    };
  }
  if (trimmedContext.length > 1000) {
    return {
      valid: false,
      status: 400,
      error: "private_job_context must not exceed 1000 characters.",
    };
  }

  if (body.domain_requirements !== undefined && body.domain_requirements !== null) {
    if (!Array.isArray(body.domain_requirements)) {
      return { valid: false, status: 400, error: "domain_requirements must be an array." };
    }
    if (body.domain_requirements.length > 5) {
      return { valid: false, status: 400, error: "domain_requirements can have at most 5 items." };
    }
    const seenDomains = new Set<string>();
    for (let i = 0; i < body.domain_requirements.length; i++) {
      const entry = body.domain_requirements[i] as Record<string, unknown>;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return { valid: false, status: 400, error: `domain_requirements[${i}] must be an object with { domain, priority, required }.` };
      }
      if (!isDomainValue(entry.domain)) {
        return { valid: false, status: 400, error: `domain_requirements[${i}].domain must be one of: ${DOMAIN_VALUES.join(", ")}.` };
      }
      if (seenDomains.has(entry.domain)) {
        return { valid: false, status: 400, error: `domain_requirements contains duplicate domain: ${entry.domain}.` };
      }
      seenDomains.add(entry.domain);
      if (entry.priority !== "primary" && entry.priority !== "secondary") {
        return { valid: false, status: 400, error: `domain_requirements[${i}].priority must be primary or secondary.` };
      }
      if (typeof entry.required !== "boolean") {
        return { valid: false, status: 400, error: `domain_requirements[${i}].required must be a boolean.` };
      }
    }
  }

  if (body.scale_requirement !== undefined && body.scale_requirement !== null) {
    if (!isScaleValue(body.scale_requirement)) {
      return { valid: false, status: 400, error: `scale_requirement must be one of: ${SCALE_VALUES.join(", ")}.` };
    }
  }

  if (body.leadership_requirement !== undefined && body.leadership_requirement !== null) {
    if (!isLeadershipLevel(body.leadership_requirement)) {
      return { valid: false, status: 400, error: `leadership_requirement must be one of: ${LEADERSHIP_LEVELS.join(", ")}.` };
    }
  }

  if (body.trajectory_requirement !== undefined && body.trajectory_requirement !== null) {
    if (!isTrajectoryLevel(body.trajectory_requirement)) {
      return { valid: false, status: 400, error: `trajectory_requirement must be one of: ${TRAJECTORY_LEVELS.join(", ")}.` };
    }
  }

  // -------------------------------------------------------------------------
  // Matching weight configuration — optional — Requirement 36
  // If any weight field is present, all five must be present, each must be
  // an integer in [0, 100], and they must sum to exactly 100.
  // -------------------------------------------------------------------------
  const WEIGHT_FIELDS = [
    "weight_domain_relevance",
    "weight_scale_match",
    "weight_skills_depth",
    "weight_seniority_signals",
    "weight_trajectory",
  ] as const;

  const hasAnyWeight = WEIGHT_FIELDS.some(
    (f) => body[f] !== undefined && body[f] !== null
  );

  if (hasAnyWeight) {
    // All five must be present
    const missingWeights = WEIGHT_FIELDS.filter(
      (f) => body[f] === undefined || body[f] === null
    );
    if (missingWeights.length > 0) {
      return {
        valid: false,
        status: 400,
        error: `When providing weight configuration, all five weight fields are required. Missing: ${missingWeights.join(", ")}.`,
      };
    }

    // Each must be an integer in [0, 100]
    for (const field of WEIGHT_FIELDS) {
      const val = body[field];
      if (typeof val !== "number" || !Number.isInteger(val) || val < 0 || val > 100) {
        return {
          valid: false,
          status: 400,
          error: `${field} must be an integer between 0 and 100.`,
        };
      }
    }

    // Must sum to exactly 100
    const weightSum = WEIGHT_FIELDS.reduce((sum, f) => sum + (body[f] as number), 0);
    if (weightSum !== 100) {
      return {
        valid: false,
        status: 400,
        error: `Matching weights must sum to exactly 100. Current sum: ${weightSum}.`,
      };
    }
  }

  // matching_formula_confirmed — optional boolean
  if (body.matching_formula_confirmed !== undefined && body.matching_formula_confirmed !== null) {
    if (typeof body.matching_formula_confirmed !== "boolean") {
      return { valid: false, status: 400, error: "matching_formula_confirmed must be a boolean." };
    }
  }

  // -------------------------------------------------------------------------
  // gate_confirmed — optional boolean (Ghost Job Prevention repost gate)
  // -------------------------------------------------------------------------
  if (body.gate_confirmed !== undefined && body.gate_confirmed !== null) {
    if (typeof body.gate_confirmed !== "boolean") {
      return { valid: false, status: 400, error: "gate_confirmed must be a boolean." };
    }
  }

  // -------------------------------------------------------------------------
  // gate_override — optional boolean (Ghost Job Prevention repost override)
  // -------------------------------------------------------------------------
  if (body.gate_override !== undefined && body.gate_override !== null) {
    if (typeof body.gate_override !== "boolean") {
      return { valid: false, status: 400, error: "gate_override must be a boolean." };
    }
  }

  // -------------------------------------------------------------------------
  // similarity_threshold — optional; if provided, must be a number between 0.0 and 1.0
  // -------------------------------------------------------------------------
  if (body.similarity_threshold !== undefined && body.similarity_threshold !== null) {
    if (typeof body.similarity_threshold !== "number" || !Number.isFinite(body.similarity_threshold)) {
      return { valid: false, status: 400, error: "similarity_threshold must be a number." };
    }
    if (body.similarity_threshold < 0.0 || body.similarity_threshold > 1.0) {
      return { valid: false, status: 400, error: "similarity_threshold must be between 0.0 and 1.0." };
    }
  }

  // -------------------------------------------------------------------------
  // All checks passed
  // -------------------------------------------------------------------------
  return {
    valid: true,
    body: body as unknown as RolePostBody,
  };
}
