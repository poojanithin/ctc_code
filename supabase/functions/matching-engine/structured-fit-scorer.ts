/**
 * structured-fit-scorer.ts — Deterministic rules-based dimension scoring
 *
 * Replaces the previous Claude-based scoring with pure functions that
 * score candidates against role rubrics using structured candidate data.
 *
 * No Claude. No AI. No non-determinism. Same inputs → same outputs, always.
 *
 * Requirements: 36.6, 36.7, 36.10, 36.14
 */

import { skillConceptKey, textContainsConcept } from "./skill-evidence.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DimensionScores {
  domain_relevance: number;  // 0-100
  skills_depth: number;      // 0-100
  seniority_signals: number; // 0-100
  scale_match: number;       // 0-100
  trajectory: number;        // 0-100
  leadership: number;        // 0-100 (stored for audit, not in weight sum yet)
  reasoning: ScoreReasoning;
}

export interface DimensionWeights {
  domain_relevance: number;
  skills_depth: number;
  seniority_signals: number;
  scale_match: number;
  trajectory: number;
}

export interface CandidateData {
  skills: string[];
  secondary_skills: string[];
  years_experience: string;
  scale_experience: string | null;
  extracted_experience_timeline: Array<{ domain: string; years: number }>;
  domain_experience: Array<{ domain: string; years: number }>;
  leadership_level: string;
  trajectory_level: string;
}

export interface RoleData {
  required_skills: string[];
  nice_to_have_skills: string[];
  experience_needed: string;
  domain_requirements: Array<{ domain: string; priority: "primary" | "secondary"; required: boolean }>;
  scale_requirement: string;
  leadership_requirement: string;
  trajectory_requirement: string;
}

export interface ScoreReasoning {
  domain: Record<string, unknown>;
  skills: Record<string, unknown>;
  seniority: Record<string, unknown>;
  scale: Record<string, unknown>;
  leadership: Record<string, unknown>;
  trajectory: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Rubric definitions
// ---------------------------------------------------------------------------

const SCALE_ORDER = ["early", "growth", "series_b", "enterprise"];
const LEADERSHIP_ORDER = ["individual", "tech_lead", "manager", "senior_leader"];
const TRAJECTORY_COMPATIBILITY: Record<string, Record<string, number>> = {
  ic_only: {
    ic_only: 100,
    ic_lead: 70,
    ic_lead_head: 40,
    founder_operator: 30,
  },
  ic_lead: {
    ic_only: 100,
    ic_lead: 100,
    ic_lead_head: 70,
    founder_operator: 50,
  },
  ic_lead_head: {
    ic_only: 100,
    ic_lead: 100,
    ic_lead_head: 100,
    founder_operator: 70,
  },
  founder_operator: {
    ic_only: 70,
    ic_lead: 80,
    ic_lead_head: 80,
    founder_operator: 100,
  },
};

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

function scoreSeniority(candidateBand: string, requiredBand: string): number {
  const order = ["0-2", "3-5", "6-10", "10+"];
  const candidateIdx = order.indexOf(candidateBand);
  const requiredIdx = order.indexOf(requiredBand);
  if (candidateIdx === -1 || requiredIdx === -1) return 50;
  if (candidateIdx >= requiredIdx) return 100;
  const gap = requiredIdx - candidateIdx;
  if (gap === 1) return 70;
  if (gap === 2) return 40;
  return 15;
}

function scoreSkillCoverage(candidate_skills: string[], required_skills: string[]): { score: number; matched: string[]; requiredCount: number } {
  if (!required_skills?.length) return { score: 100, matched: [], requiredCount: 0 };
  const candidateConcepts = new Set(candidate_skills.map(skillConceptKey).filter(Boolean));
  const matched = required_skills.filter(rs =>
    candidateConcepts.has(skillConceptKey(rs))
  );
  return {
    score: Math.round((matched.length / required_skills.length) * 100),
    matched,
    requiredCount: required_skills.length,
  };
}

function domainYearsScore(years: number): number {
  if (years <= 0) return 0;
  if (years < 1) return 35;
  if (years < 3) return 60;
  if (years < 5) return 80;
  return 100;
}

function scoreDomainRelevance(
  candidateDomains: Array<{ domain: string; years: number }>,
  roleDomains: Array<{ domain: string; priority: "primary" | "secondary"; required: boolean }>
): { score: number; reasoning: Record<string, unknown> } {
  if (!roleDomains.length) {
    return { score: 50, reasoning: { reason: "No role domain requirements set; neutral score." } };
  }

  const normalise = (value: string) => value.toLowerCase().trim();
  const candidateMap = new Map(candidateDomains.map((entry) => [normalise(entry.domain), Math.max(Number(entry.years) || 0, 0)]));
  const primary = roleDomains.filter((entry) => entry.priority === "primary");
  const secondary = roleDomains.filter((entry) => entry.priority !== "primary");

  const scoreGroup = (domains: typeof roleDomains): { score: number; matched: Array<{ domain: string; years: number; score: number }> } => {
    if (!domains.length) return { score: 100, matched: [] };
    const matched = domains.map((entry) => {
      const years = candidateMap.get(normalise(entry.domain)) ?? 0;
      return { domain: entry.domain, years, score: domainYearsScore(years) };
    });
    const score = Math.round(matched.reduce((sum, entry) => sum + entry.score, 0) / domains.length);
    return { score, matched };
  };

  const primaryResult = scoreGroup(primary);
  const secondaryResult = scoreGroup(secondary);
  const score = primary.length && secondary.length
    ? Math.round(primaryResult.score * 0.7 + secondaryResult.score * 0.3)
    : primary.length
      ? primaryResult.score
      : secondaryResult.score;

  return {
    score,
    reasoning: {
      primary: primaryResult.matched,
      secondary: secondaryResult.matched,
      role_domains: roleDomains,
    },
  };
}

function scoreSkillsDepth(
  candidate_skills: string[],
  candidate_secondary_skills: string[],
  required_skills: string[],
  nice_to_have_skills: string[],
  experience_timeline: Array<{ domain: string; years: number }>
): { score: number; reasoning: Record<string, unknown> } {
  const allCandidateSkills = [...candidate_skills, ...candidate_secondary_skills];
  const requiredCoverage = scoreSkillCoverage(allCandidateSkills, required_skills);
  const niceCoverage = scoreSkillCoverage(allCandidateSkills, nice_to_have_skills);
  const niceToHaveBonus = nice_to_have_skills.length > 0
    ? Math.round(niceCoverage.score * 0.1)
    : 0;
  const totalYearsInDomain = experience_timeline
    .filter(e => required_skills.some(s =>
      skillConceptKey(e.domain) === skillConceptKey(s) || textContainsConcept(e.domain, skillConceptKey(s))
    ))
    .reduce((sum, e) => sum + e.years, 0);
  const evidenceBonus = Math.min(totalYearsInDomain * 2, 10);
  return {
    score: Math.min(requiredCoverage.score + evidenceBonus + niceToHaveBonus, 100),
    reasoning: {
      required_matched: requiredCoverage.matched,
      required_count: requiredCoverage.requiredCount,
      required_coverage_score: requiredCoverage.score,
      nice_to_have_matched: niceCoverage.matched,
      nice_to_have_count: niceCoverage.requiredCount,
      nice_to_have_bonus: niceToHaveBonus,
      timeline_evidence_years: totalYearsInDomain,
      evidence_bonus: evidenceBonus,
    },
  };
}

function scoreScale(candidateScale: string | null, roleScale: string): number {
  const candidateIdx = SCALE_ORDER.indexOf(candidateScale || "");
  const roleIdx = SCALE_ORDER.indexOf(roleScale);
  if (candidateIdx === -1 || roleIdx === -1) return 50;
  if (candidateIdx >= roleIdx) return 100;
  const gap = roleIdx - candidateIdx;
  if (gap === 1) return 70;
  if (gap === 2) return 40;
  return 15;
}

function scoreLeadership(candidateLevel: string, roleLevel: string): number {
  const candidateIdx = LEADERSHIP_ORDER.indexOf(candidateLevel);
  const roleIdx = LEADERSHIP_ORDER.indexOf(roleLevel);
  if (candidateIdx === -1 || roleIdx === -1) return 50;
  if (candidateIdx >= roleIdx) return 100;
  const gap = roleIdx - candidateIdx;
  if (gap === 1) return 70;
  if (gap === 2) return 40;
  return 15;
}

function scoreTrajectory(candidateLevel: string, roleLevel: string): number {
  const candidate = candidateLevel === "founder" ? "founder_operator" : candidateLevel;
  const role = roleLevel === "founder" ? "founder_operator" : roleLevel;
  return TRAJECTORY_COMPATIBILITY[candidate]?.[role] ?? 50;
}

// ---------------------------------------------------------------------------
// Main scoring functions
// ---------------------------------------------------------------------------

export function scoreCandidate(candidate: CandidateData, role: RoleData): DimensionScores {
  const seniorityRequirement = role.experience_needed || '3-5';
  const leadershipRequirement = role.leadership_requirement || 'individual';
  const scaleRequirement = role.scale_requirement || 'growth';
  const trajectoryRequirement = role.trajectory_requirement || 'ic_lead';
  const candidateScale = candidate.scale_experience;
  const seniorityFit = scoreSeniority(candidate.years_experience, seniorityRequirement);
  const leadershipFit = scoreLeadership(candidate.leadership_level || 'individual', leadershipRequirement);
  const senioritySignals = leadershipRequirement !== 'individual'
    ? Math.round((seniorityFit * 0.6) + (leadershipFit * 0.4))
    : seniorityFit;
  const domain = scoreDomainRelevance(candidate.domain_experience || [], role.domain_requirements || []);
  const skills = scoreSkillsDepth(
    candidate.skills || [],
    candidate.secondary_skills || [],
    role.required_skills || [],
    role.nice_to_have_skills || [],
    candidate.extracted_experience_timeline || []
  );
  const scaleScore = scoreScale(candidateScale, scaleRequirement);
  const trajectoryScore = scoreTrajectory(candidate.trajectory_level || 'ic_only', trajectoryRequirement);

  return {
    domain_relevance: domain.score,
    skills_depth: skills.score,
    seniority_signals: senioritySignals,
    scale_match: scaleScore,
    trajectory: trajectoryScore,
    leadership: leadershipFit,
    reasoning: {
      domain: domain.reasoning,
      skills: skills.reasoning,
      seniority: {
        candidate_years_experience: candidate.years_experience,
        role_seniority_requirement: seniorityRequirement,
        score: seniorityFit,
      },
      scale: {
        candidate_scale: candidateScale,
        role_scale_requirement: scaleRequirement,
        score: scaleScore,
      },
      leadership: {
        candidate_leadership_level: candidate.leadership_level,
        role_leadership_requirement: leadershipRequirement,
        score: leadershipFit,
      },
      trajectory: {
        candidate_trajectory_level: candidate.trajectory_level,
        role_trajectory_requirement: trajectoryRequirement,
        score: trajectoryScore,
      },
    },
  };
}

/**
 * Replaces computeWeightedCvRelevance.
 * Accepts 0-100 dimension scores, weights summing to 100.
 * Returns final match % as 0-100 integer.
 */
export function computeMatchPct(scores: DimensionScores, weights: DimensionWeights): number {
  const weighted =
    (scores.domain_relevance  * weights.domain_relevance)  +
    (scores.skills_depth      * weights.skills_depth)      +
    (scores.seniority_signals * weights.seniority_signals) +
    (scores.scale_match       * weights.scale_match)       +
    (scores.trajectory        * weights.trajectory);
  // weights sum to 100, scores are 0-100
  // weighted sum range: 0-10000
  return Math.round(weighted / 100);
}

// ---------------------------------------------------------------------------
// Legacy exports for backward compatibility during transition
// ---------------------------------------------------------------------------

/** Weight configuration stored on the role (legacy format). */
export interface WeightConfig {
  weight_domain_relevance: number;
  weight_scale_match: number;
  weight_skills_depth: number;
  weight_seniority_signals: number;
  weight_trajectory: number;
}

export const DEFAULT_WEIGHTS: WeightConfig = {
  weight_domain_relevance: 25,
  weight_scale_match: 20,
  weight_skills_depth: 25,
  weight_seniority_signals: 20,
  weight_trajectory: 10,
};
