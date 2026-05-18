export const RANKING_PRESETS = ["default", "technical"] as const;

export type RankingPreset = (typeof RANKING_PRESETS)[number];

export type RankingWeights = {
  requirement_evidence: number;
  mcq_score: number;
  production_evidence: number;
  seniority_fit: number;
  evidence_similarity: number;
  profile_completeness: number;
  recency: number;
};

export const DEFAULT_RANKING_PRESET: RankingPreset = "default";

export const RANKING_WEIGHT_PRESETS: Record<RankingPreset, RankingWeights> = {
  default: {
    requirement_evidence: 0.55,
    mcq_score: 0.20,
    production_evidence: 0.10,
    seniority_fit: 0.10,
    evidence_similarity: 0.03,
    profile_completeness: 0.01,
    recency: 0.01,
  },
  technical: {
    requirement_evidence: 0.40,
    mcq_score: 0.25,
    production_evidence: 0.25,
    seniority_fit: 0.08,
    evidence_similarity: 0.02,
    profile_completeness: 0,
    recency: 0,
  },
};

const TECHNICAL_ROLE_CATEGORIES = new Set([
  "ai",
  "ai/ml",
  "data",
  "data science",
  "engineering",
  "machine learning",
]);

export function isRankingPreset(value: unknown): value is RankingPreset {
  return typeof value === "string" && RANKING_PRESETS.includes(value as RankingPreset);
}

export function inferRankingPresetForCategory(category: string | null | undefined): RankingPreset {
  const normalized = (category ?? "").trim().toLowerCase();
  return TECHNICAL_ROLE_CATEGORIES.has(normalized) ? "technical" : "default";
}

export function resolveRankingPreset(
  preset: string | null | undefined,
  category?: string | null
): RankingPreset {
  if (isRankingPreset(preset)) return preset;
  return inferRankingPresetForCategory(category);
}

export function getRankingWeights(preset: string | null | undefined): RankingWeights {
  return RANKING_WEIGHT_PRESETS[isRankingPreset(preset) ? preset : DEFAULT_RANKING_PRESET];
}
