/**
 * cv-relevance-scorer.ts — Deterministic rules-based dimension scoring
 *
 * Replaces the previous Claude-based scoring with pure functions that
 * score candidates against role rubrics using structured candidate data.
 *
 * No Claude. No AI. No non-determinism. Same inputs → same outputs, always.
 *
 * Requirements: 36.6, 36.7, 36.10, 36.14
 */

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
}

export interface DimensionWeights {
  domain_relevance: number;
  skills_depth: number;
  seniority_signals: number;
  scale_match: number;
  trajectory: number;
}

export interface ScoringRubric {
  seniority: string;
  leadership: string;
  trajectory: string;
  scale: string;
}

export interface CandidateData {
  skills: string[];
  years_experience: string;
  extracted_scale: string | null;
  extracted_experience_timeline: Array<{ domain: string; years: number }>;
  leadership_signals: {
    team_size_managed: number;
    hired_team: boolean;
    cross_functional: boolean;
    budget_ownership: boolean;
    mentoring: boolean;
    stakeholder_management: boolean;
  };
}

export interface RoleData {
  required_skills: string[];
  scoring_rubric: ScoringRubric;
}

// ---------------------------------------------------------------------------
// Rubric definitions
// ---------------------------------------------------------------------------

const SENIORITY_RUBRIC: Record<string, { ideal: string[]; good: string[]; weak: string[] }> = {
  junior:    { ideal: ["0-2"],        good: ["3-5"],         weak: ["6-10","10+"] },
  mid:       { ideal: ["3-5"],        good: ["0-2","6-10"],  weak: ["10+"]        },
  senior:    { ideal: ["6-10"],       good: ["3-5","10+"],   weak: ["0-2"]        },
  principal: { ideal: ["10+"],        good: ["6-10"],        weak: ["0-2","3-5"]  },
};

const SCALE_RUBRIC: Record<string, { ideal: string[]; good: string[]; weak: string[] }> = {
  early:      { ideal: ["early"],      good: ["growth"],              weak: ["series_b","enterprise"] },
  growth:     { ideal: ["growth"],     good: ["early","series_b"],    weak: ["enterprise"]            },
  series_b:   { ideal: ["series_b"],   good: ["growth","enterprise"], weak: ["early"]                 },
  enterprise: { ideal: ["enterprise"], good: ["series_b"],            weak: ["early","growth"]        },
};

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

function scoreFromRubric(actual: string, rubric: { ideal: string[]; good: string[]; weak: string[] }): number {
  if (rubric.ideal.includes(actual)) return 90;
  if (rubric.good.includes(actual))  return 65;
  return 30;
}

// extracted_scale is a curated summary from CV onboarding extraction
// e.g. "Series B fintech, ~200 employees" — not raw CV text
// regex matches are safe against this controlled input
function normaliseScale(extracted_scale: string): string {
  const s = (extracted_scale || "").toLowerCase();
  if (s.includes("enterprise") || /[1-9]\d{3,}/.test(s)) return "enterprise";
  if (s.includes("series b") || s.includes("series c") || /[1-9]\d{2}/.test(s)) return "series_b";
  if (s.includes("series a") || s.includes("growth") || s.includes("startup") || /\d{2}/.test(s)) return "growth";
  return "early";
}

function scoreDomainFit(candidate_skills: string[], required_skills: string[]): number {
  if (!required_skills?.length) return 50;
  const normalise = (s: string) => s.toLowerCase().trim();
  const matches = candidate_skills.filter(cs =>
    required_skills.some(rs => normalise(rs) === normalise(cs))
  ).length;
  return Math.round((matches / required_skills.length) * 100);
}

function scoreSkillsDepth(
  candidate_skills: string[],
  required_skills: string[],
  experience_timeline: Array<{ domain: string; years: number }>
): number {
  const overlap = scoreDomainFit(candidate_skills, required_skills);
  // bonus for years spent in matching domains
  const totalYearsInDomain = experience_timeline
    .filter(e => required_skills.some(s =>
      e.domain.toLowerCase().includes(s.toLowerCase())
    ))
    .reduce((sum, e) => sum + e.years, 0);
  const depthBonus = Math.min(totalYearsInDomain * 3, 20); // max 20pt bonus
  return Math.min(overlap + depthBonus, 100);
}

// v1 proxy: uses domain count as trajectory signal
// known limitation: lateral moves count same as upward progression
// upgrade path: extract explicit promotion signals at onboarding
function scoreTrajectory(
  experience_timeline: Array<{ domain: string; years: number }>,
  tier: string
): number {
  const jobs = experience_timeline?.length || 0;
  switch(tier) {
    case "ic_only":      return jobs <= 1 ? 90 : jobs === 2 ? 55 : 30;
    case "ic_lead":      return jobs >= 2 ? 90 : 50;
    case "ic_lead_head": return jobs >= 3 ? 90 : jobs === 2 ? 60 : 30;
    case "founder":      return 55; // insufficient signal, neutral
    default:             return 50;
  }
}

function scoreLeadership(
  signals: CandidateData['leadership_signals'],
  tier: string
): number {
  type LeadershipSignalKey =
    | 'hired_team'
    | 'cross_functional'
    | 'budget_ownership'
    | 'mentoring'
    | 'stakeholder_management';

  const requirements: Record<string, { minTeamSize: number; signals: LeadershipSignalKey[] }> = {
    individual: {
      minTeamSize: 0,
      signals: [],
    },
    tech_lead: {
      minTeamSize: 1,
      signals: ['cross_functional', 'mentoring'],
    },
    manager: {
      minTeamSize: 4,
      signals: ['hired_team', 'cross_functional', 'mentoring', 'stakeholder_management'],
    },
    senior_leader: {
      minTeamSize: 8,
      signals: ['hired_team', 'cross_functional', 'budget_ownership', 'stakeholder_management'],
    },
  };

  const requirement = requirements[tier] ?? requirements.individual;
  const checks: number[] = [];

  if (requirement.minTeamSize > 0) {
    const managed = Math.max(Number(signals.team_size_managed) || 0, 0);
    checks.push(Math.min(managed / requirement.minTeamSize, 1));
  }

  for (const key of requirement.signals) {
    checks.push(signals[key] ? 1 : 0);
  }

  if (checks.length === 0) return 100;
  return Math.round((checks.reduce((sum, value) => sum + value, 0) / checks.length) * 100);
}

// ---------------------------------------------------------------------------
// Main scoring functions
// ---------------------------------------------------------------------------

export function scoreCandidate(candidate: CandidateData, role: RoleData): DimensionScores {
  const rubric = role.scoring_rubric || { seniority: 'mid', leadership: 'individual', trajectory: 'ic_lead', scale: 'growth' };
  const seniorityFit = scoreFromRubric(
    candidate.years_experience,
    SENIORITY_RUBRIC[rubric.seniority] || SENIORITY_RUBRIC.mid
  );
  const leadershipFit = scoreLeadership(
    candidate.leadership_signals || {
      team_size_managed: 0, hired_team: false, cross_functional: false,
      budget_ownership: false, mentoring: false, stakeholder_management: false,
    },
    rubric.leadership || 'individual'
  );
  const senioritySignals = rubric.leadership && rubric.leadership !== 'individual'
    ? Math.round((seniorityFit * 0.6) + (leadershipFit * 0.4))
    : seniorityFit;

  return {
    domain_relevance: scoreDomainFit(candidate.skills || [], role.required_skills || []),
    skills_depth: scoreSkillsDepth(
      candidate.skills || [],
      role.required_skills || [],
      candidate.extracted_experience_timeline || []
    ),
    seniority_signals: senioritySignals,
    scale_match: scoreFromRubric(
      normaliseScale(candidate.extracted_scale || ''),
      SCALE_RUBRIC[rubric.scale] || SCALE_RUBRIC.growth
    ),
    trajectory: scoreTrajectory(
      candidate.extracted_experience_timeline || [],
      rubric.trajectory || 'ic_lead'
    ),
    leadership: leadershipFit,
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
