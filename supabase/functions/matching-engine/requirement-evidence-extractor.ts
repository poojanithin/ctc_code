import type {
  AssessmentEligibilityData,
  CandidateEligibilityData,
  RoleEligibilityData,
} from "./eligibility.ts";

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

interface ClaudeFact {
  requirement?: unknown;
  source?: unknown;
  evidence_text?: unknown;
  strength?: unknown;
  reason?: unknown;
}

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const EVIDENCE_MODEL = Deno.env.get("REQUIREMENT_EVIDENCE_MODEL") ?? "claude-haiku-4-5";
const EVIDENCE_TIMEOUT_MS = Number(Deno.env.get("REQUIREMENT_EVIDENCE_TIMEOUT_MS") ?? "8000");

function clip(value: string | null | undefined, maxLength: number): string | null {
  const cleaned = (value ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return null;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3).trim()}...` : cleaned;
}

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
  return strength;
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

function validateFacts(parsed: unknown, requirements: string[]): RequirementEvidenceFact[] {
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
    const source = cleanSource(raw.source, rawStrength);
    const strength = capStrengthForSource(source, rawStrength);
    factsByRequirement.set(requirement, {
      requirement,
      source,
      evidence_text: strength === "none" ? null : clip(typeof raw.evidence_text === "string" ? raw.evidence_text : null, 220),
      strength,
      reason: clip(typeof raw.reason === "string" ? raw.reason : null, 180) ?? "Evidence extracted from supplied candidate data.",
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
    "- weak: vague mention, voice-only mention, or adjacent evidence",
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
      facts: validateFacts(parsed, requirements),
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
