export type SkillEvidenceSource =
  | "primary_skill"
  | "pending_primary_skill"
  | "secondary_skill"
  | "pending_secondary_skill"
  | "experience_timeline"
  | "extracted_project"
  | "voice_transcript"
  | "voice_summary";

export interface SkillEvidenceMatch {
  concept: string;
  role_skill: string;
  source: SkillEvidenceSource;
  raw: string;
  confidence: number;
  structured: boolean;
}

export interface SkillEvidenceReport {
  required_concepts: string[];
  required_skills_count: number;
  evidence_count: number;
  non_voice_evidence_count: number;
  structured_count: number;
  production_evidence_count: number;
  matches: SkillEvidenceMatch[];
}

export interface SkillEvidenceInput {
  role_required_skills: string[];
  candidate_primary_skills?: string[];
  candidate_pending_skills?: string[];
  candidate_secondary_skills?: string[];
  candidate_pending_secondary_skills?: string[];
  extracted_experience_timeline?: Array<{ domain?: string | null; years?: number | null }>;
  extracted_projects?: Array<{ description?: string | null; scale?: string | null }>;
  raw_transcript?: string | null;
  voice_summary?: string | null;
}

type CandidateSkillSource = {
  source: SkillEvidenceSource;
  values: string[];
  confidence: number;
  structured: boolean;
};

const CONCEPT_ALIASES: Record<string, string[]> = {
  "python": ["python", "fastapi", "fast api"],
  "langchain": ["langchain", "lang chain"],
  "langgraph": ["langgraph", "lang graph"],
  "llamaindex": ["llamaindex", "llama index"],
  "rag systems": [
    "rag",
    "rag systems",
    "rag system",
    "rag design",
    "retrieval augmented generation",
    "retrieval-augmented generation",
    "retrieval pipeline",
    "retrieval pipelines",
    "hybrid retrieval",
    "reranking",
    "re ranking",
    "vector search",
    "vector database",
    "vector databases",
    "embeddings",
  ],
  "azure": ["azure", "azure openai", "azure ai search", "azure cognitive search", "azure ml"],
  "docker": ["docker", "container", "containers", "containerization", "kubernetes", "k8s"],
  "llm deployment": [
    "llm deployment",
    "llm deployments",
    "llm serving",
    "model serving",
    "serving llm",
    "serving llms",
    "vllm",
    "ollama",
    "hugging face",
    "huggingface",
    "gpu deployment",
    "gpu serving",
    "quantization",
    "model deployment",
    "inference server",
  ],
  "agentic workflows": [
    "agentic workflow",
    "agentic workflows",
    "agentic",
    "multi agent",
    "multi-agent",
    "multi agent architecture",
    "multi-agent architecture",
    "agent orchestration",
    "tool calling",
    "tool use",
    "multi step workflow",
    "multi-step workflow",
    "workflow orchestration",
  ],
  "open source llm fine-tuning": [
    "open source llm",
    "open-source llm",
    "fine tuning",
    "fine-tuning",
    "finetuning",
    "lora",
    "qlora",
  ],
  "langsmith": ["langsmith", "lang smith"],
  "deepeval": ["deepeval", "deep eval"],
  "ragas": ["ragas"],
  "document intelligence": [
    "document intelligence",
    "document parsing",
    "document extraction",
    "ocr",
    "layout extraction",
  ],
  "financial services": [
    "financial services",
    "finance",
    "fintech",
    "banking",
    "wealth management",
    "portfolio",
    "kyc",
  ],
};

const PRODUCTION_EVIDENCE_CONCEPTS = new Set([
  "agentic workflows",
  "rag systems",
  "llm deployment",
  "langchain",
  "langgraph",
  "azure",
  "docker",
]);

const SOURCE_CONFIDENCE: Record<SkillEvidenceSource, number> = {
  primary_skill: 1.0,
  pending_primary_skill: 0.9,
  secondary_skill: 0.75,
  pending_secondary_skill: 0.7,
  experience_timeline: 0.65,
  extracted_project: 0.6,
  // Voice is role/question-dependent and transcription can be noisy. Treat raw
  // keyword presence as weak supporting evidence, never as strong proof of depth.
  voice_summary: 0.3,
  voice_transcript: 0.2,
};

const PRODUCTION_EVIDENCE_SOURCES = new Set<SkillEvidenceSource>([
  "experience_timeline",
  "extracted_project",
]);

function clipEvidence(value: string): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}

function aliasesForConcept(concept: string): string[] {
  return [concept, ...(CONCEPT_ALIASES[concept] ?? [])];
}

export function normaliseSkillKey(value: string): string {
  return value
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[._/]+/g, " ")
    .replace(/[^\p{L}\p{N}+#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function phraseIncluded(haystack: string, needle: string): boolean {
  const normalizedHaystack = ` ${normaliseSkillKey(haystack)} `;
  const normalizedNeedle = ` ${normaliseSkillKey(needle)} `;
  return normalizedNeedle.trim().length > 0 && normalizedHaystack.includes(normalizedNeedle);
}

export function skillConceptKey(value: string): string {
  const normalized = normaliseSkillKey(value);
  if (!normalized) return "";

  const concepts = Object.keys(CONCEPT_ALIASES).sort((a, b) => b.length - a.length);
  for (const concept of concepts) {
    const aliases = aliasesForConcept(concept).sort((a, b) => b.length - a.length);
    if (aliases.some((alias) => normaliseSkillKey(alias) === normalized || phraseIncluded(normalized, alias))) {
      return concept;
    }
  }

  return normalized;
}

export function textContainsConcept(text: string, concept: string): boolean {
  if (!text.trim()) return false;
  return aliasesForConcept(concept).some((alias) => phraseIncluded(text, alias));
}

function uniqueConcepts(skills: string[]): Array<{ concept: string; roleSkill: string }> {
  const seen = new Set<string>();
  const output: Array<{ concept: string; roleSkill: string }> = [];
  for (const skill of skills) {
    const concept = skillConceptKey(skill);
    if (!concept || seen.has(concept)) continue;
    seen.add(concept);
    output.push({ concept, roleSkill: skill });
  }
  return output;
}

function preferEvidence(current: SkillEvidenceMatch | undefined, next: SkillEvidenceMatch): SkillEvidenceMatch {
  if (!current) return next;
  if (next.confidence > current.confidence) return next;
  if (next.confidence === current.confidence && next.raw.length > current.raw.length) return next;
  return current;
}

export function computeSkillEvidence(input: SkillEvidenceInput): SkillEvidenceReport {
  const roleConcepts = uniqueConcepts(input.role_required_skills ?? []);
  const byConcept = new Map<string, SkillEvidenceMatch>();

  const skillSources: CandidateSkillSource[] = [
    {
      source: "primary_skill",
      values: input.candidate_primary_skills ?? [],
      confidence: SOURCE_CONFIDENCE.primary_skill,
      structured: true,
    },
    {
      source: "pending_primary_skill",
      values: input.candidate_pending_skills ?? [],
      confidence: SOURCE_CONFIDENCE.pending_primary_skill,
      structured: true,
    },
    {
      source: "secondary_skill",
      values: input.candidate_secondary_skills ?? [],
      confidence: SOURCE_CONFIDENCE.secondary_skill,
      structured: true,
    },
    {
      source: "pending_secondary_skill",
      values: input.candidate_pending_secondary_skills ?? [],
      confidence: SOURCE_CONFIDENCE.pending_secondary_skill,
      structured: true,
    },
  ];

  for (const { concept, roleSkill } of roleConcepts) {
    for (const skillSource of skillSources) {
      for (const rawSkill of skillSource.values) {
        if (skillConceptKey(rawSkill) !== concept) continue;
        const next: SkillEvidenceMatch = {
          concept,
          role_skill: roleSkill,
          source: skillSource.source,
          raw: clipEvidence(rawSkill),
          confidence: skillSource.confidence,
          structured: skillSource.structured,
        };
        byConcept.set(concept, preferEvidence(byConcept.get(concept), next));
      }
    }

    for (const entry of input.extracted_experience_timeline ?? []) {
      const raw = [entry.domain, entry.years != null ? `${entry.years}y` : null].filter(Boolean).join(" ");
      if (!entry.domain || skillConceptKey(entry.domain) !== concept) continue;
      const next: SkillEvidenceMatch = {
        concept,
        role_skill: roleSkill,
        source: "experience_timeline",
        raw: clipEvidence(raw),
        confidence: SOURCE_CONFIDENCE.experience_timeline,
        structured: false,
      };
      byConcept.set(concept, preferEvidence(byConcept.get(concept), next));
    }

    for (const project of input.extracted_projects ?? []) {
      const raw = [project.description, project.scale].filter(Boolean).join(" ");
      if (!textContainsConcept(raw, concept)) continue;
      const next: SkillEvidenceMatch = {
        concept,
        role_skill: roleSkill,
        source: "extracted_project",
        raw: clipEvidence(raw),
        confidence: SOURCE_CONFIDENCE.extracted_project,
        structured: false,
      };
      byConcept.set(concept, preferEvidence(byConcept.get(concept), next));
    }

    if (input.voice_summary && textContainsConcept(input.voice_summary, concept)) {
      const next: SkillEvidenceMatch = {
        concept,
        role_skill: roleSkill,
        source: "voice_summary",
        raw: clipEvidence(input.voice_summary),
        confidence: SOURCE_CONFIDENCE.voice_summary,
        structured: false,
      };
      byConcept.set(concept, preferEvidence(byConcept.get(concept), next));
    }

    if (input.raw_transcript && textContainsConcept(input.raw_transcript, concept)) {
      const next: SkillEvidenceMatch = {
        concept,
        role_skill: roleSkill,
        source: "voice_transcript",
        raw: clipEvidence(input.raw_transcript),
        confidence: SOURCE_CONFIDENCE.voice_transcript,
        structured: false,
      };
      byConcept.set(concept, preferEvidence(byConcept.get(concept), next));
    }
  }

  const matches = Array.from(byConcept.values()).sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a.concept.localeCompare(b.concept);
  });
  const structuredCount = matches.filter((match) => match.structured).length;
  const nonVoiceEvidenceCount = matches.filter((match) =>
    !["voice_summary", "voice_transcript"].includes(match.source)
  ).length;
  const productionEvidenceCount = matches.filter((match) =>
    PRODUCTION_EVIDENCE_CONCEPTS.has(match.concept) &&
    PRODUCTION_EVIDENCE_SOURCES.has(match.source)
  ).length;

  return {
    required_concepts: roleConcepts.map((entry) => entry.concept),
    required_skills_count: roleConcepts.length,
    evidence_count: matches.length,
    non_voice_evidence_count: nonVoiceEvidenceCount,
    structured_count: structuredCount,
    production_evidence_count: productionEvidenceCount,
    matches,
  };
}

export function scoreRequirementEvidence(report: SkillEvidenceReport): number {
  if (report.required_skills_count === 0) return 1;
  const byConcept = new Map(report.matches.map((match) => [match.concept, match]));
  const confidenceSum = report.required_concepts.reduce((sum, concept) => {
    const confidence = byConcept.get(concept)?.confidence ?? 0;
    return sum + Math.min(Math.max(confidence, 0), 1);
  }, 0);
  return Math.min(Math.max(confidenceSum / report.required_skills_count, 0), 1);
}

export function scoreProductionEvidence(report: SkillEvidenceReport): number {
  if (report.required_skills_count === 0) return 1;
  const productionConcepts = new Set(
    report.matches
      .filter((match) =>
        PRODUCTION_EVIDENCE_CONCEPTS.has(match.concept) &&
        PRODUCTION_EVIDENCE_SOURCES.has(match.source)
      )
      .map((match) => match.concept)
  );
  const threshold = Math.min(3, report.required_skills_count);
  return Math.min(productionConcepts.size / Math.max(threshold, 1), 1);
}

export function skillEvidencePasses(report: SkillEvidenceReport, mcqScore: number | null | undefined): boolean {
  if (report.required_skills_count === 0) return true;
  const threshold = Math.min(3, report.required_skills_count);
  if (report.structured_count >= threshold) return true;
  if (report.structured_count >= 2 && report.non_voice_evidence_count >= threshold && report.production_evidence_count >= 1) {
    return true;
  }
  if ((mcqScore ?? 0) >= 80 && report.structured_count >= 2 && report.non_voice_evidence_count >= threshold) {
    return true;
  }
  return false;
}
