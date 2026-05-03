/**
 * cv-relevance-scorer.ts — Structured five-criterion CV relevance scoring
 *
 * Calls Claude (claude-sonnet-4-20250514, temperature 0, top_k 1) with a
 * five-criterion rubric. Returns discrete integer scores per criterion.
 * The weighted CV relevance score is computed in application code using
 * the role's configured weights.
 *
 * Requirements: 36.6, 36.7, 36.10, 36.14
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Raw criterion scores returned by Claude. */
export interface CriterionScores {
  domain_relevance: number;  // 0, 1, or 2
  scale_match: number;       // 0, 1, or 2
  skills_depth: number;      // 0, 1, or 2
  seniority_signals: number; // 0, 1, or 2
  trajectory: number;        // 0 or 1
}

/** Weight configuration stored on the role. */
export interface WeightConfig {
  weight_domain_relevance: number;
  weight_scale_match: number;
  weight_skills_depth: number;
  weight_seniority_signals: number;
  weight_trajectory: number;
}

/** Result from the CV relevance scoring pipeline. */
export interface CvRelevanceResult {
  cv_relevance_score: number;
  criterion_scores: CriterionScores | null;
  used_fallback: boolean;
  fallback_reason?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum retries for Claude response validation failures. */
const MAX_RETRIES = 3;

/** Default weights when role has no custom configuration. */
export const DEFAULT_WEIGHTS: WeightConfig = {
  weight_domain_relevance: 25,
  weight_scale_match: 20,
  weight_skills_depth: 25,
  weight_seniority_signals: 20,
  weight_trajectory: 10,
};

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validate that a parsed object conforms to the CriterionScores schema.
 * Returns the typed object on success, or null on failure.
 *
 * Each criterion must be an exact integer within its allowed range:
 * - domain_relevance, scale_match, skills_depth, seniority_signals: 0, 1, or 2
 * - trajectory: 0 or 1
 */
export function validateCriterionScores(raw: unknown): CriterionScores | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const obj = raw as Record<string, unknown>;

  // Validate 0-2 fields
  for (const field of ["domain_relevance", "scale_match", "skills_depth", "seniority_signals"] as const) {
    const val = obj[field];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 0 || val > 2) {
      return null;
    }
  }

  // Validate trajectory: 0 or 1
  const trajectory = obj.trajectory;
  if (typeof trajectory !== "number" || !Number.isInteger(trajectory) || trajectory < 0 || trajectory > 1) {
    return null;
  }

  return {
    domain_relevance: obj.domain_relevance as number,
    scale_match: obj.scale_match as number,
    skills_depth: obj.skills_depth as number,
    seniority_signals: obj.seniority_signals as number,
    trajectory: obj.trajectory as number,
  };
}

// ---------------------------------------------------------------------------
// Weighted score computation (pure function)
// ---------------------------------------------------------------------------

/**
 * Compute the normalised weighted CV relevance score from criterion scores
 * and role weights.
 *
 * Formula:
 *   weighted_total = sum(score_i * weight_i) / 100
 *   max_possible = sum(max_score_i * weight_i) / 100
 *   cv_relevance_score = weighted_total / max_possible
 *
 * Always returns a value in [0.00, 1.00], rounded to 2 decimal places.
 * Returns 0.5 if max_possible is 0 (defensive, impossible with sum-to-100).
 */
export function computeWeightedCvRelevance(
  scores: CriterionScores,
  weights: WeightConfig
): number {
  const weightedTotal = (
    scores.domain_relevance * weights.weight_domain_relevance +
    scores.scale_match * weights.weight_scale_match +
    scores.skills_depth * weights.weight_skills_depth +
    scores.seniority_signals * weights.weight_seniority_signals +
    scores.trajectory * weights.weight_trajectory
  ) / 100;

  const maxPossible = (
    2 * weights.weight_domain_relevance +
    2 * weights.weight_scale_match +
    2 * weights.weight_skills_depth +
    2 * weights.weight_seniority_signals +
    1 * weights.weight_trajectory
  ) / 100;

  if (maxPossible === 0) return 0.5; // defensive — impossible given sum-to-100

  const raw = weightedTotal / maxPossible;
  return Math.round(raw * 100) / 100; // 2 decimal places
}

// ---------------------------------------------------------------------------
// Claude API call
// ---------------------------------------------------------------------------

/**
 * Build the Claude prompt for five-criterion CV relevance scoring.
 */
function buildScoringPrompt(
  privateJobContext: string,
  requiredSkills: string[],
  weekOne: string,
  extractedProjects: unknown,
  extractedScale: string | null,
  extractedExperienceTimeline: unknown
): string {
  return `You are a hiring signal evaluator. Compare this candidate's experience against this role's requirements.

Role requirements: ${privateJobContext}
Required skills: ${requiredSkills.join(", ")}
Week one: ${weekOne}

Candidate experience:
Projects: ${JSON.stringify(extractedProjects ?? [])}
Largest scale: ${extractedScale ?? "not provided"}
Experience timeline: ${JSON.stringify(extractedExperienceTimeline ?? [])}

Score the candidate on exactly these five criteria. Return a JSON object with integer scores only:

{
  "domain_relevance": 0,
  "scale_match": 0,
  "skills_depth": 0,
  "seniority_signals": 0,
  "trajectory": 0
}

Scoring rules:
- domain_relevance (0, 1, or 2): 0 = no relevant domain experience, 1 = some relevant domain experience, 2 = strong domain match
- scale_match (0, 1, or 2): 0 = no evidence of relevant scale, 1 = some scale experience, 2 = strong scale match
- skills_depth (0, 1, or 2): 0 = no evidence of required skills, 1 = some skill evidence, 2 = deep skill evidence in actual work
- seniority_signals (0, 1, or 2): 0 = no ownership/leadership signals, 1 = some signals, 2 = clear ownership and decision-making
- trajectory (0 or 1): 0 = career not moving toward this role, 1 = career trajectory aligns

Return JSON only. No preamble. Score on experience evidence only. Do not infer gender, accent, nationality, age, or background.`;
}

/**
 * Call Claude API with deterministic settings and return raw response text.
 * Model: claude-sonnet-4-20250514, temperature: 0, top_p: 1, top_k: 1, max_tokens: 1000
 *
 * Requirement 36.14: All Claude scoring calls use temperature 0 for determinism.
 */
async function callClaudeForScoring(
  prompt: string,
  apiKey: string
): Promise<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      temperature: 0,
      top_p: 1,
      top_k: 1,
      max_tokens: 1000,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "(no body)");
    throw new Error(`Claude API error ${response.status}: ${errorText}`);
  }

  const data = await response.json() as {
    content: Array<{ type: string; text: string }>;
  };

  const textBlock = data.content?.find((b) => b.type === "text");
  if (!textBlock) {
    throw new Error("Claude API returned no text block in content.");
  }

  return textBlock.text;
}

// ---------------------------------------------------------------------------
// Main scoring function
// ---------------------------------------------------------------------------

/**
 * Score a candidate's CV relevance against a role using the five-criterion
 * rubric with Claude.
 *
 * Handles:
 * - Fallback to 0.5 when no CV data or no private_job_context
 * - Up to 3 retries on validation failure
 * - Default to 0.5 after exhausted retries
 *
 * Requirements: 36.6, 36.7, 36.10
 */
export async function scoreCvRelevanceWithCriteria(params: {
  privateJobContext: string | null | undefined;
  requiredSkills: string[];
  weekOne: string;
  extractedProjects: unknown;
  extractedScale: string | null;
  extractedExperienceTimeline: unknown;
  weights: WeightConfig;
  anthropicApiKey: string;
}): Promise<CvRelevanceResult> {
  const {
    privateJobContext,
    requiredSkills,
    weekOne,
    extractedProjects,
    extractedScale,
    extractedExperienceTimeline,
    weights,
    anthropicApiKey,
  } = params;

  // Fallback: no private job context — Requirement 36.10
  if (!privateJobContext || privateJobContext.trim().length === 0) {
    return {
      cv_relevance_score: 0.5,
      criterion_scores: null,
      used_fallback: true,
      fallback_reason: "no_private_job_context",
    };
  }

  // Fallback: no CV data — Requirement 36.10
  const hasCvData = extractedProjects || extractedScale || extractedExperienceTimeline;
  if (!hasCvData) {
    return {
      cv_relevance_score: 0.5,
      criterion_scores: null,
      used_fallback: true,
      fallback_reason: "no_cv_data",
    };
  }

  // Fallback: no API key
  if (!anthropicApiKey) {
    console.warn("ANTHROPIC_API_KEY not set — cv_relevance_score defaulting to 0.5");
    return {
      cv_relevance_score: 0.5,
      criterion_scores: null,
      used_fallback: true,
      fallback_reason: "no_api_key",
    };
  }

  const prompt = buildScoringPrompt(
    privateJobContext,
    requiredSkills,
    weekOne,
    extractedProjects,
    extractedScale,
    extractedExperienceTimeline
  );

  // Retry up to MAX_RETRIES times on validation failure
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const rawText = await callClaudeForScoring(prompt, anthropicApiKey);

      // Extract JSON from response
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        lastError = `Attempt ${attempt}: Claude response contained no JSON object.`;
        console.warn(lastError);
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch (e) {
        lastError = `Attempt ${attempt}: Failed to parse Claude JSON: ${e}`;
        console.warn(lastError);
        continue;
      }

      const validated = validateCriterionScores(parsed);
      if (!validated) {
        lastError = `Attempt ${attempt}: Claude response failed criterion score validation.`;
        console.warn(lastError, "Got:", JSON.stringify(parsed).slice(0, 200));
        continue;
      }

      // Compute weighted score
      const cvRelevanceScore = computeWeightedCvRelevance(validated, weights);

      return {
        cv_relevance_score: cvRelevanceScore,
        criterion_scores: validated,
        used_fallback: false,
      };
    } catch (err) {
      lastError = `Attempt ${attempt}: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(lastError);
      continue;
    }
  }

  // All retries exhausted — default to 0.5
  console.error(`CV relevance scoring failed after ${MAX_RETRIES} attempts. Last error: ${lastError}`);
  return {
    cv_relevance_score: 0.5,
    criterion_scores: null,
    used_fallback: true,
    fallback_reason: `validation_failed_after_${MAX_RETRIES}_retries`,
  };
}
