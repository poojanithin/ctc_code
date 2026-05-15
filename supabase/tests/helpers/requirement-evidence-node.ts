export type RequirementEvidenceSource =
  | 'skill_tag'
  | 'cv_project'
  | 'experience_timeline'
  | 'voice'
  | 'none';

export type RequirementEvidenceStrength = 'strong' | 'moderate' | 'weak' | 'none';

export interface RequirementEvidenceFact {
  requirement: string;
  source: RequirementEvidenceSource;
  evidence_text: string | null;
  strength: RequirementEvidenceStrength;
  reason: string;
}

export interface RequirementEvidenceExtraction {
  version: 'requirement_evidence_facts_v1';
  status: 'ok' | 'skipped' | 'failed';
  model: string;
  generated_at: string;
  facts: RequirementEvidenceFact[];
  error_code?: string;
}

export interface RequirementEvidenceShadowScore {
  version: 'requirement_evidence_shadow_score_v1';
  requirement_evidence_score: number;
  production_evidence_score: number;
  facts_count: number;
  requirement_count: number;
  requirement_scores: Array<{
    requirement: string;
    source: RequirementEvidenceSource;
    strength: RequirementEvidenceStrength;
    score: number;
  }>;
  scoring: {
    strength_scores: Record<RequirementEvidenceStrength, number>;
    source_multipliers: Record<RequirementEvidenceSource, number>;
  };
}

const SHADOW_STRENGTH_SCORE: Record<RequirementEvidenceStrength, number> = {
  strong: 1,
  moderate: 0.7,
  weak: 0.3,
  none: 0,
};

const SHADOW_SOURCE_MULTIPLIER: Record<RequirementEvidenceSource, number> = {
  cv_project: 1,
  experience_timeline: 0.95,
  skill_tag: 0.85,
  voice: 0.35,
  none: 0,
};

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

export function scoreRequirementEvidenceFacts(
  extraction: RequirementEvidenceExtraction | null | undefined
): RequirementEvidenceShadowScore | null {
  if (!extraction || extraction.status !== 'ok') return null;

  const facts = extraction.facts ?? [];
  const requirementScores = facts.map((fact) => ({
    requirement: fact.requirement,
    source: fact.source,
    strength: fact.strength,
    score: clampScore(
      (SHADOW_STRENGTH_SCORE[fact.strength] ?? 0) *
        (SHADOW_SOURCE_MULTIPLIER[fact.source] ?? 0)
    ),
  }));

  const requirementCount = requirementScores.length;
  const requirementEvidenceScore = requirementCount === 0
    ? 1
    : clampScore(
      requirementScores.reduce((sum, fact) => sum + fact.score, 0) /
        requirementCount
    );

  const productionEvidenceRaw = requirementScores
    .filter((fact) => fact.source === 'cv_project' || fact.source === 'experience_timeline')
    .reduce((sum, fact) => sum + fact.score, 0);
  const productionThreshold = Math.max(1, Math.min(3, requirementCount));
  const productionEvidenceScore = requirementCount === 0
    ? 1
    : clampScore(productionEvidenceRaw / productionThreshold);

  return {
    version: 'requirement_evidence_shadow_score_v1',
    requirement_evidence_score: requirementEvidenceScore,
    production_evidence_score: productionEvidenceScore,
    facts_count: facts.length,
    requirement_count: requirementCount,
    requirement_scores: requirementScores,
    scoring: {
      strength_scores: SHADOW_STRENGTH_SCORE,
      source_multipliers: SHADOW_SOURCE_MULTIPLIER,
    },
  };
}
