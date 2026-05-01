/**
 * eligibility.ts — Matching Engine eligibility check logic
 *
 * Determines whether a candidate is eligible to appear in a role's
 * review_queue. ALL six conditions must be true simultaneously.
 *
 * Eligibility criteria (Requirements 13.1, 5.2):
 *   1. role.category === candidate.role_category
 *   2. intersection(candidate.skills, role.required_skills).length >= 3
 *   3. work preference compatible:
 *        candidate.work_preference === role.work_preference
 *        OR role.work_preference === 'Remote'
 *   4. location compatible:
 *        candidate.city === role.city
 *        OR role.work_preference === 'Remote'
 *   5. experience within 1 band:
 *        EXPERIENCE_BANDS = ['0-2', '3-5', '6-10', '10+']
 *        abs(indexOf(candidate.years_experience) - indexOf(role.experience_needed)) <= 1
 *   6. assessment gate passed:
 *        assessment.is_complete = true AND assessment.is_valid = true
 *
 * No demographic inputs are used. Requirement 13.3.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Ordered experience bands. The index position is used for the "within 1 band"
 * proximity check. Requirement 13.1 (criterion 5).
 */
export const EXPERIENCE_BANDS = ["0-2", "3-5", "6-10", "10+"] as const;
export type ExperienceBand = (typeof EXPERIENCE_BANDS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CandidateEligibilityData {
  id: string;
  role_category: string;
  skills: string[];
  work_preference: string;
  city: string;
  years_experience: string;
  profile_complete: boolean;
  last_active_at: string;
  selectivity_score: number | null;
}

export interface RoleEligibilityData {
  id: string;
  category: string;
  required_skills: string[];
  work_preference: string;
  city: string;
  experience_needed: string;
}

export interface AssessmentEligibilityData {
  is_complete: boolean;
  is_valid: boolean;
  mcq_score: number | null;
  voice_score: number | null;
}

/**
 * Detailed result of an eligibility check, including which criteria passed
 * or failed. Used for audit logging (Requirement 13.4, 16.5).
 */
export interface EligibilityResult {
  eligible: boolean;
  candidate_id: string;
  role_id: string;
  /** Number of overlapping skills (used in ranking if eligible). */
  skills_overlap_count: number;
  criteria: {
    category_match: boolean;
    skills_overlap_sufficient: boolean;
    work_preference_compatible: boolean;
    location_compatible: boolean;
    experience_within_band: boolean;
    assessment_gate_passed: boolean;
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Compute the intersection of two skill arrays (case-insensitive).
 * Returns the matching skills from the candidate's perspective.
 */
export function skillsIntersection(
  candidateSkills: string[],
  requiredSkills: string[]
): string[] {
  const requiredLower = new Set(requiredSkills.map((s) => s.toLowerCase()));
  return candidateSkills.filter((s) => requiredLower.has(s.toLowerCase()));
}

/**
 * Return the index of an experience band in EXPERIENCE_BANDS, or -1 if not found.
 */
export function experienceBandIndex(band: string): number {
  return EXPERIENCE_BANDS.indexOf(band as ExperienceBand);
}

/**
 * Check whether two experience bands are within 1 position of each other.
 * Returns false if either band is unrecognised.
 */
export function experienceWithinOneBand(
  candidateBand: string,
  roleBand: string
): boolean {
  const candidateIdx = experienceBandIndex(candidateBand);
  const roleIdx = experienceBandIndex(roleBand);

  if (candidateIdx === -1 || roleIdx === -1) {
    return false;
  }

  return Math.abs(candidateIdx - roleIdx) <= 1;
}

// ---------------------------------------------------------------------------
// Core eligibility check
// ---------------------------------------------------------------------------

/**
 * Evaluate all six eligibility criteria for a candidate-role pair.
 *
 * This function is pure — it does not perform any database operations.
 * The caller is responsible for fetching the required data and for writing
 * the result to audit_logs.
 *
 * Requirements: 13.1, 13.3, 5.2
 */
export function checkEligibility(
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData,
  assessment: AssessmentEligibilityData | null
): EligibilityResult {
  // Criterion 1: category match
  const categoryMatch =
    candidate.role_category.toLowerCase() === role.category.toLowerCase();

  // Criterion 2: skills overlap >= 3
  const overlappingSkills = skillsIntersection(candidate.skills, role.required_skills);
  const skillsOverlapSufficient = overlappingSkills.length >= 3;

  // Criterion 3: work preference compatible
  // Compatible if candidate preference matches role preference, OR role is Remote
  const workPreferenceCompatible =
    role.work_preference === "Remote" ||
    candidate.work_preference === role.work_preference;

  // Criterion 4: location compatible
  // Compatible if same city, OR role is Remote (location irrelevant for remote)
  const locationCompatible =
    role.work_preference === "Remote" ||
    candidate.city.toLowerCase() === role.city.toLowerCase();

  // Criterion 5: experience within 1 band
  const experienceWithinBand = experienceWithinOneBand(
    candidate.years_experience,
    role.experience_needed
  );

  // Criterion 6: assessment gate passed
  const assessmentGatePassed =
    assessment !== null &&
    assessment.is_complete === true &&
    assessment.is_valid === true;

  const eligible =
    categoryMatch &&
    skillsOverlapSufficient &&
    workPreferenceCompatible &&
    locationCompatible &&
    experienceWithinBand &&
    assessmentGatePassed;

  return {
    eligible,
    candidate_id: candidate.id,
    role_id: role.id,
    skills_overlap_count: overlappingSkills.length,
    criteria: {
      category_match: categoryMatch,
      skills_overlap_sufficient: skillsOverlapSufficient,
      work_preference_compatible: workPreferenceCompatible,
      location_compatible: locationCompatible,
      experience_within_band: experienceWithinBand,
      assessment_gate_passed: assessmentGatePassed,
    },
  };
}
