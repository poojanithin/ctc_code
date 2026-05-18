/**
 * eligibility.ts — Matching Engine eligibility check logic
 *
 * Determines whether a candidate is eligible to appear in a role's
 * review_queue. ALL criteria must be true simultaneously.
 *
 * Eligibility criteria (Requirements 13.1, 5.2, 32):
 *   1. skill evidence sufficient
 *   2. visa sponsorship compatible — hard filter per Requirement 32
 *   3. assessment gate passed
 *
 * No demographic inputs are used. Requirement 13.3.
 */

import {
  computeSkillEvidence,
  normaliseSkillKey,
  scoreProductionEvidence,
  scoreRequirementEvidence,
  skillEvidencePasses,
  type SkillEvidenceMatch,
} from "./skill-evidence.ts";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const EXPERIENCE_BANDS = ["0-2", "3-5", "6-10", "10+"] as const;
export type ExperienceBand = (typeof EXPERIENCE_BANDS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CandidateEligibilityData {
  id: string;
  role_category: string;
  skills: string[];
  pending_skills?: string[];
  secondary_skills?: string[];
  pending_secondary_skills?: string[];
  work_preference: string;
  city: string;
  country: string;
  region: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  years_experience: string;
  profile_complete: boolean;
  last_active_at: string;
  selectivity_score: number | null;
  embedding_status?: string;
  extracted_projects?: Array<{ description?: string | null; scale?: string | null }>;
  extracted_experience_timeline?: Array<{ domain?: string | null; years?: number | null }>;
}

export interface RoleEligibilityData {
  id: string;
  category: string;
  ranking_preset?: string | null;
  required_skills: string[];
  pending_required_skills?: string[];
  nice_to_have_skills?: string[];
  pending_nice_to_have_skills?: string[];
  work_preference: string;
  city: string;
  country: string;
  region: string;
  who_can_apply: string;
  visa_sponsorship_available: boolean;
  relocation_support_available: boolean;
  experience_needed: string;
  private_job_context?: string | null;
  week_one?: string;
  jd_embedding_status?: string;
}

export interface AssessmentEligibilityData {
  is_complete: boolean;
  is_valid: boolean;
  mcq_score: number | null;
  voice_score: number | null;
  raw_transcript?: string | null;
  voice_summary?: string | null;
}

export interface EligibilityResult {
  eligible: boolean;
  candidate_id: string;
  role_id: string;
  skills_overlap_count: number;
  skill_evidence: {
    required_concepts: string[];
    required_skills_count: number;
    evidence_count: number;
    non_voice_evidence_count: number;
    structured_count: number;
    production_evidence_count: number;
    requirement_evidence_score: number;
    production_evidence_score: number;
    matches: SkillEvidenceMatch[];
  };
  relocation_required: boolean; // candidate city differs from role city
  criteria: {
    category_match: boolean;
    skills_overlap_sufficient: boolean;
    work_preference_compatible: boolean;
    location_compatible: boolean;
    visa_compatible: boolean;
    experience_within_band: boolean;
    assessment_gate_passed: boolean;
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function skillsIntersection(
  candidateSkills: string[],
  requiredSkills: string[]
): string[] {
  const requiredLower = new Set(requiredSkills.map(normaliseSkillKey));
  const seen = new Set<string>();
  const matches: string[] = [];

  for (const skill of candidateSkills) {
    const key = normaliseSkillKey(skill);
    if (requiredLower.has(key) && !seen.has(key)) {
      seen.add(key);
      matches.push(skill);
    }
  }

  return matches;
}

export function experienceBandIndex(band: string): number {
  return EXPERIENCE_BANDS.indexOf(band as ExperienceBand);
}

export function experienceWithinOneBand(
  candidateBand: string,
  roleBand: string
): boolean {
  const candidateIdx = experienceBandIndex(candidateBand);
  const roleIdx = experienceBandIndex(roleBand);
  if (candidateIdx === -1 || roleIdx === -1) return false;
  if (candidateIdx >= roleIdx) return true;
  return roleIdx - candidateIdx <= 1;
}

/**
 * Location eligibility check — Requirement 32.3
 *
 * Remote roles bypass all location filters.
 * For non-remote roles:
 *   local_only    → candidate.city must match role.city
 *   same_country  → candidate.country matches OR candidate is flexible enough
 *   same_region   → candidate.region matches OR candidate is flexible enough
 *   anyone        → no filter
 */
export function checkLocationCompatible(
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData
): boolean {
  // Remote roles bypass all location filters
  if (role.work_preference === "Remote") return true;

  const whoCanApply = role.who_can_apply ?? "anyone";

  switch (whoCanApply) {
    case "local_only":
      return candidate.city.toLowerCase() === role.city.toLowerCase();

    case "same_country":
      return (
        candidate.country.toLowerCase() === role.country.toLowerCase() ||
        ["same_country", "same_region", "anywhere"].includes(candidate.location_flexibility)
      );

    case "same_region":
      return (
        candidate.region.toLowerCase() === role.region.toLowerCase() ||
        ["same_region", "anywhere"].includes(candidate.location_flexibility)
      );

    case "anyone":
      return true;

    default:
      return true;
  }
}

/**
 * Visa sponsorship hard filter — Requirement 32.4
 * If candidate needs visa and role doesn't offer it, exclude entirely.
 */
export function checkVisaCompatible(
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData
): boolean {
  if (candidate.requires_visa_sponsorship && !role.visa_sponsorship_available) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Core eligibility check
// ---------------------------------------------------------------------------

export function checkEligibility(
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData,
  assessment: AssessmentEligibilityData | null
): EligibilityResult {
  // Informational signal: category match.
  // Category can be noisy after CV parsing, so skill evidence is the hard gate.
  const categoryMatch =
    candidate.role_category.toLowerCase() === role.category.toLowerCase();

  // Hard gate: normalized skill evidence from structured skills, CV timeline /
  // projects, and voice transcript. Secondary and pending secondary skills count.
  const roleSkillSet = [
    ...(role.required_skills ?? []),
    ...(role.pending_required_skills ?? []),
  ];
  const skillEvidence = computeSkillEvidence({
    role_required_skills: roleSkillSet,
    candidate_primary_skills: candidate.skills ?? [],
    candidate_pending_skills: candidate.pending_skills ?? [],
    candidate_secondary_skills: candidate.secondary_skills ?? [],
    candidate_pending_secondary_skills: candidate.pending_secondary_skills ?? [],
    extracted_experience_timeline: candidate.extracted_experience_timeline ?? [],
    extracted_projects: candidate.extracted_projects ?? [],
    raw_transcript: assessment?.raw_transcript ?? null,
    voice_summary: assessment?.voice_summary ?? null,
  });
  const skillsOverlapSufficient = skillEvidencePasses(skillEvidence, assessment?.mcq_score);
  const requirementEvidenceScore = scoreRequirementEvidence(skillEvidence);
  const productionEvidenceScore = scoreProductionEvidence(skillEvidence);

  // Informational signal: work preference compatibility.
  // Logistics preferences should influence rank/review discussion, not silently
  // remove assessed candidates from the hirer's review queue.
  const workPreferenceCompatible =
    role.work_preference === "Remote" ||
    candidate.work_preference === role.work_preference;

  // Criterion 4: location compatible — Requirement 32.3
  const locationCompatible = checkLocationCompatible(candidate, role);

  // Criterion 5: visa hard filter — Requirement 32.4
  const visaCompatible = checkVisaCompatible(candidate, role);

  // Informational signal: seniority proximity. Structured fit/ranking handles it.
  const experienceWithinBand = experienceWithinOneBand(
    candidate.years_experience,
    role.experience_needed
  );

  // Criterion 7: assessment gate passed
  const assessmentGatePassed =
    assessment !== null &&
    assessment.is_complete === true &&
    assessment.is_valid === true;

  const eligible =
    skillsOverlapSufficient &&
    visaCompatible &&
    assessmentGatePassed;

  // Relocation required = cities differ and role is not remote
  const relocationRequired =
    role.work_preference !== "Remote" &&
    candidate.city.toLowerCase() !== role.city.toLowerCase();

  return {
    eligible,
    candidate_id: candidate.id,
    role_id: role.id,
    skills_overlap_count: skillEvidence.evidence_count,
    skill_evidence: {
      required_concepts: skillEvidence.required_concepts,
      required_skills_count: skillEvidence.required_skills_count,
      evidence_count: skillEvidence.evidence_count,
      non_voice_evidence_count: skillEvidence.non_voice_evidence_count,
      structured_count: skillEvidence.structured_count,
      production_evidence_count: skillEvidence.production_evidence_count,
      requirement_evidence_score: requirementEvidenceScore,
      production_evidence_score: productionEvidenceScore,
      matches: skillEvidence.matches,
    },
    relocation_required: relocationRequired,
    criteria: {
      category_match: categoryMatch,
      skills_overlap_sufficient: skillsOverlapSufficient,
      work_preference_compatible: workPreferenceCompatible,
      location_compatible: locationCompatible,
      visa_compatible: visaCompatible,
      experience_within_band: experienceWithinBand,
      assessment_gate_passed: assessmentGatePassed,
    },
  };
}
