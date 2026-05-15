import type {
  AssessmentEligibilityData,
  CandidateEligibilityData,
  RoleEligibilityData,
} from "./eligibility.ts";
import { skillConceptKey } from "./skill-evidence.ts";

export type RequirementEvidenceSource =
  | "skill_tag"
  | "cv_project"
  | "experience_timeline"
  | "voice"
  | "none";

export type RequirementEvidenceStrength = "strong" | "moderate" | "weak" | "none";

export interface RequirementEvidenceFact {
  requirement: string;
  source: RequirementEvidenceSource;
  evidence_text: string | null;
  strength: RequirementEvidenceStrength;
  reason: string;
}

export interface RequirementEvidenceExtraction {
  version: "requirement_evidence_facts_v1";
  status: "ok" | "skipped" | "failed";
  model: string;
  generated_at: string;
  facts: RequirementEvidenceFact[];
  error_code?: string;
}

export interface RequirementEvidenceShadowScore {
  version: "requirement_evidence_shadow_score_v1";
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

interface ClaudeFact {
  requirement?: unknown;
  source?: unknown;
  evidence_text?: unknown;
  strength?: unknown;
  reason?: unknown;
}

type EvidenceValidationContext = {
  skillTags: string[];
  projects: string[];
  timeline: string[];
  voice: string[];
};

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const EVIDENCE_MODEL = Deno.env.get("REQUIREMENT_EVIDENCE_MODEL") ?? "claude-haiku-4-5";
const EVIDENCE_TIMEOUT_MS = Number(Deno.env.get("REQUIREMENT_EVIDENCE_TIMEOUT_MS") ?? "8000");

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

function clip(value: string | null | undefined, maxLength: number): string | null {
  const cleaned = (value ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return null;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3).trim()}...` : cleaned;
}

const VALIDATION_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "using", "candidate",
  "skill", "skills", "project", "system", "systems", "built", "build", "work", "worked",
  "experience", "timeline", "years", "year", "voice", "transcript", "production",
]);

function asArray<T>(value: T[] | unknown): T[] {
  return Array.isArray(value) ? value : [];
}

function normaliseKey(value: string): string {
  return value
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[._/]+/g, " ")
    .replace(/[^\p{L}\p{N}+#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validationTokens(value: string | null | undefined): Set<string> {
  return new Set(
    normaliseKey(value ?? "")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !VALIDATION_STOPWORDS.has(token))
  );
}

function requiredSkillsForRole(role: RoleEligibilityData): string[] {
  const skills = [
    ...(role.required_skills ?? []),
    ...((role as RoleEligibilityData & { pending_required_skills?: string[] }).pending_required_skills ?? []),
  ];
  const seen = new Set<string>();
  return skills.filter((skill) => {
    const key = normaliseKey(skill);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function validationContext(
  candidate: CandidateEligibilityData,
  assessment: AssessmentEligibilityData | null
): EvidenceValidationContext {
  const timeline = asArray(candidate.extracted_experience_timeline)
    .map((entry) => [entry.domain, entry.years != null ? `${entry.years} years` : null].filter(Boolean).join(" "))
    .filter(Boolean);
  return {
    skillTags: [
      ...(candidate.skills ?? []),
      ...(candidate.pending_skills ?? []),
      ...(candidate.secondary_skills ?? []),
      ...(candidate.pending_secondary_skills ?? []),
    ],
    projects: asArray(candidate.extracted_projects)
      .map((project) => [project.description, project.scale].filter(Boolean).join(" "))
      .filter(Boolean),
    timeline,
    voice: [assessment?.voice_summary ?? "", assessment?.raw_transcript ?? ""].filter(Boolean),
  };
}

function tokenOverlapSupported(evidenceText: string | null, sourceTexts: string[]): boolean {
  if (!evidenceText || sourceTexts.length === 0) return false;
  const evidenceTokens = validationTokens(evidenceText);
  if (evidenceTokens.size === 0) return false;

  return sourceTexts.some((sourceText) => {
    const sourceTokens = validationTokens(sourceText);
    if (sourceTokens.size === 0) return false;
    let overlap = 0;
    for (const token of evidenceTokens) {
      if (sourceTokens.has(token)) overlap += 1;
    }
    return overlap >= Math.min(2, evidenceTokens.size);
  });
}

function skillTagSupported(requirement: string, evidenceText: string | null, context: EvidenceValidationContext): boolean {
  return matchingSkillTags(requirement, context).length > 0 ||
    Boolean(evidenceText && context.skillTags.some((skill) => normaliseKey(evidenceText).includes(normaliseKey(skill))));
}

function matchingSkillTags(requirement: string, context: EvidenceValidationContext): string[] {
  const requirementConcept = skillConceptKey(requirement);
  return context.skillTags.filter((skill) => {
    const skillConcept = skillConceptKey(skill);
    if (requirementConcept && skillConcept === requirementConcept) return true;
    return false;
  });
}

function sourceSupported(
  source: RequirementEvidenceSource,
  requirement: string,
  evidenceText: string | null,
  context: EvidenceValidationContext
): boolean {
  if (source === "none") return true;
  if (source === "skill_tag") return skillTagSupported(requirement, evidenceText, context);
  if (source === "cv_project") return tokenOverlapSupported(evidenceText, context.projects);
  if (source === "experience_timeline") return tokenOverlapSupported(evidenceText, context.timeline);
  if (source === "voice") return tokenOverlapSupported(evidenceText, context.voice);
  return false;
}

function inferSupportedSource(
  requirement: string,
  evidenceText: string | null,
  context: EvidenceValidationContext
): RequirementEvidenceSource {
  if (sourceSupported("skill_tag", requirement, evidenceText, context)) return "skill_tag";
  if (sourceSupported("cv_project", requirement, evidenceText, context)) return "cv_project";
  if (sourceSupported("experience_timeline", requirement, evidenceText, context)) return "experience_timeline";
  if (sourceSupported("voice", requirement, evidenceText, context)) return "voice";
  return "none";
}

function cleanSource(value: unknown, strength: RequirementEvidenceStrength): RequirementEvidenceSource {
  if (strength === "none") return "none";
  if (typeof value !== "string") return "none";
  if (["skill_tag", "cv_project", "experience_timeline", "voice", "none"].includes(value)) {
    return value as RequirementEvidenceSource;
  }
  return "none";
}

function cleanStrength(value: unknown): RequirementEvidenceStrength {
  if (typeof value !== "string") return "none";
  if (["strong", "moderate", "weak", "none"].includes(value)) {
    return value as RequirementEvidenceStrength;
  }
  return "none";
}

function capStrengthForSource(
  source: RequirementEvidenceSource,
  strength: RequirementEvidenceStrength
): RequirementEvidenceStrength {
  if (source === "none") return "none";
  if (source === "voice" && (strength === "strong" || strength === "moderate")) {
    return "weak";
  }
  if (source === "skill_tag" && strength === "strong") {
    return "moderate";
  }
  return strength;
}

function cleanEvidenceTextForSource(
  source: RequirementEvidenceSource,
  requirement: string,
  evidenceText: string | null,
  context: EvidenceValidationContext
): string | null {
  if (source === "none") return null;
  if (source === "skill_tag") {
    const tags = matchingSkillTags(requirement, context);
    return tags.length > 0 ? clip(`Skill tag: ${tags.slice(0, 3).join(", ")}`, 220) : evidenceText;
  }
  return evidenceText;
}

function fallbackFact(requirement: string): RequirementEvidenceFact {
  return {
    requirement,
    source: "none",
    evidence_text: null,
    strength: "none",
    reason: "No specific evidence extracted for this requirement.",
  };
}

function validateFacts(
  parsed: unknown,
  requirements: string[],
  context: EvidenceValidationContext
): RequirementEvidenceFact[] {
  const rawFacts = parsed && typeof parsed === "object" && Array.isArray((parsed as { facts?: unknown }).facts)
    ? (parsed as { facts: ClaudeFact[] }).facts
    : [];

  const requirementsByKey = new Map(requirements.map((requirement) => [normaliseKey(requirement), requirement]));
  const factsByRequirement = new Map<string, RequirementEvidenceFact>();

  for (const raw of rawFacts) {
    if (!raw || typeof raw !== "object") continue;
    const requirementValue = typeof raw.requirement === "string" ? raw.requirement : "";
    const requirement = requirementsByKey.get(normaliseKey(requirementValue));
    if (!requirement) continue;

    const rawStrength = cleanStrength(raw.strength);
    const evidenceText = rawStrength === "none"
      ? null
      : clip(typeof raw.evidence_text === "string" ? raw.evidence_text : null, 220);
    const declaredSource = cleanSource(raw.source, rawStrength);
    const source = sourceSupported(declaredSource, requirement, evidenceText, context)
      ? declaredSource
      : inferSupportedSource(requirement, evidenceText, context);
    const strength = capStrengthForSource(source, source === "none" ? "none" : rawStrength);
    const cleanedEvidenceText = cleanEvidenceTextForSource(source, requirement, evidenceText, context);
    factsByRequirement.set(requirement, {
      requirement,
      source,
      evidence_text: strength === "none" ? null : cleanedEvidenceText,
      strength,
      reason: source === "none"
        ? "Extractor evidence could not be validated against supplied candidate data."
        : clip(typeof raw.reason === "string" ? raw.reason : null, 180) ?? "Evidence extracted from supplied candidate data.",
    });
  }

  return requirements.map((requirement) => factsByRequirement.get(requirement) ?? fallbackFact(requirement));
}

function extractionPrompt(
  role: RoleEligibilityData,
  candidate: CandidateEligibilityData,
  assessment: AssessmentEligibilityData | null
): string {
  const requiredSkills = requiredSkillsForRole(role);
  const payload = {
    role: {
      required_skills: requiredSkills,
      nice_to_have_skills: [
        ...((role as RoleEligibilityData & { nice_to_have_skills?: string[] }).nice_to_have_skills ?? []),
        ...((role as RoleEligibilityData & { pending_nice_to_have_skills?: string[] }).pending_nice_to_have_skills ?? []),
      ],
      experience_needed: role.experience_needed ?? null,
      week_one: clip(role.week_one ?? null, 1200),
      private_job_context: clip(role.private_job_context ?? null, 1200),
    },
    candidate: {
      skills: candidate.skills ?? [],
      pending_skills: candidate.pending_skills ?? [],
      secondary_skills: candidate.secondary_skills ?? [],
      pending_secondary_skills: candidate.pending_secondary_skills ?? [],
      years_experience: candidate.years_experience ?? null,
      extracted_experience_timeline: asArray(candidate.extracted_experience_timeline).slice(0, 12),
      extracted_projects: asArray(candidate.extracted_projects)
        .slice(0, 8)
        .map((project) => ({
          description: clip(project.description ?? null, 700),
          scale: clip(project.scale ?? null, 80),
        })),
      voice_summary: clip(assessment?.voice_summary ?? null, 900),
      raw_transcript: clip(assessment?.raw_transcript ?? null, 2500),
    },
  };

  return [
    "You extract evidence facts for candidate-role matching.",
    "Do not rank the candidate. Do not decide eligibility. Do not invent evidence.",
    "Use only the provided candidate data. If evidence is absent, return strength \"none\".",
    "Return exactly one fact for each role.required_skills item, using the exact requirement text.",
    "The source must match where evidence_text came from. Do not label voice evidence as cv_project or skill_tag.",
    "Voice-only evidence must always be strength \"weak\".",
    "Use candidate years_experience and timeline years when deciding strong/moderate/weak, but do not invent years.",
    "",
    "Allowed source values:",
    "- skill_tag: direct primary/secondary/pending skill tags",
    "- cv_project: extracted project description",
    "- experience_timeline: extracted experience timeline",
    "- voice: voice transcript or voice summary",
    "- none: no evidence",
    "",
    "Strength guide:",
    "- strong: concrete project/work/timeline evidence of building, deploying, owning, or operating this requirement",
    "- moderate: direct structured skill tag or clear but shallow CV evidence",
    "- weak: vague mention, voice-only mention, adjacent evidence, or bare secondary skill tag",
    "- none: no requirement-specific evidence",
    "",
    "Return only JSON with this shape:",
    "{\"facts\":[{\"requirement\":\"exact required skill\",\"source\":\"skill_tag|cv_project|experience_timeline|voice|none\",\"evidence_text\":\"short evidence text or null\",\"strength\":\"strong|moderate|weak|none\",\"reason\":\"short reason\"}]}",
    "",
    JSON.stringify(payload),
  ].join("\n");
}

function parseClaudeJson(text: string): unknown {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("claude_no_json");
  return JSON.parse(jsonMatch[0]);
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

export function scoreRequirementEvidenceFacts(
  extraction: RequirementEvidenceExtraction | null | undefined
): RequirementEvidenceShadowScore | null {
  if (!extraction || extraction.status !== "ok") return null;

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
    .filter((fact) => fact.source === "cv_project" || fact.source === "experience_timeline")
    .reduce((sum, fact) => sum + fact.score, 0);
  const productionThreshold = Math.max(1, Math.min(3, requirementCount));
  const productionEvidenceScore = requirementCount === 0
    ? 1
    : clampScore(productionEvidenceRaw / productionThreshold);

  return {
    version: "requirement_evidence_shadow_score_v1",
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

export async function extractRequirementEvidenceFacts(
  role: RoleEligibilityData,
  candidate: CandidateEligibilityData,
  assessment: AssessmentEligibilityData | null
): Promise<RequirementEvidenceExtraction> {
  const requirements = requiredSkillsForRole(role);
  const generatedAt = new Date().toISOString();

  if (requirements.length === 0) {
    return {
      version: "requirement_evidence_facts_v1",
      status: "skipped",
      model: EVIDENCE_MODEL,
      generated_at: generatedAt,
      facts: [],
      error_code: "no_required_skills",
    };
  }

  if (!ANTHROPIC_API_KEY) {
    return {
      version: "requirement_evidence_facts_v1",
      status: "skipped",
      model: EVIDENCE_MODEL,
      generated_at: generatedAt,
      facts: [],
      error_code: "anthropic_key_missing",
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number.isFinite(EVIDENCE_TIMEOUT_MS) ? EVIDENCE_TIMEOUT_MS : 8000);

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: EVIDENCE_MODEL,
        temperature: 0,
        top_k: 1,
        max_tokens: 1800,
        messages: [{ role: "user", content: extractionPrompt(role, candidate, assessment) }],
      }),
    });

    if (!response.ok) {
      console.error("[matching-engine] requirement evidence extraction failed:", response.status);
      return {
        version: "requirement_evidence_facts_v1",
        status: "failed",
        model: EVIDENCE_MODEL,
        generated_at: generatedAt,
        facts: [],
        error_code: `claude_http_${response.status}`,
      };
    }

    const data = await response.json() as { content?: Array<{ type?: string; text?: string }> };
    const textBlock = data.content?.find((block) => block.type === "text" && typeof block.text === "string");
    if (!textBlock?.text) throw new Error("claude_no_text");

    const parsed = parseClaudeJson(textBlock.text);
    return {
      version: "requirement_evidence_facts_v1",
      status: "ok",
      model: EVIDENCE_MODEL,
      generated_at: generatedAt,
      facts: validateFacts(parsed, requirements, validationContext(candidate, assessment)),
    };
  } catch (error) {
    const errorCode = error instanceof DOMException && error.name === "AbortError"
      ? "claude_timeout"
      : error instanceof Error
        ? error.message.slice(0, 80)
        : "unknown_error";
    console.error("[matching-engine] requirement evidence extraction error:", errorCode);
    return {
      version: "requirement_evidence_facts_v1",
      status: "failed",
      model: EVIDENCE_MODEL,
      generated_at: generatedAt,
      facts: [],
      error_code: errorCode,
    };
  } finally {
    clearTimeout(timeout);
  }
}
