/**
 * Node.js-compatible mirror of supabase/functions/matching-engine/eligibility.ts.
 * Keep this helper aligned with the pure matching logic so Jest can test the
 * production behavior without loading Deno edge-function imports.
 */

export const EXPERIENCE_BANDS = ["0-2", "3-5", "6-10", "10+"] as const;
export type ExperienceBand = (typeof EXPERIENCE_BANDS)[number];

export interface CandidateEligibilityData {
  id: string;
  role_category: string;
  skills: string[];
  pending_skills?: string[];
  secondary_skills?: string[];
  pending_secondary_skills?: string[];
  work_preference: string;
  city: string;
  country?: string;
  region?: string;
  location_flexibility?: string;
  requires_visa_sponsorship?: boolean;
  years_experience: string;
  profile_complete: boolean;
  last_active_at: string;
  selectivity_score: number | null;
  extracted_projects?: Array<{ description?: string | null; scale?: string | null }>;
  extracted_experience_timeline?: Array<{ domain?: string | null; years?: number | null }>;
}

export interface RoleEligibilityData {
  id: string;
  category: string;
  required_skills: string[];
  pending_required_skills?: string[];
  work_preference: string;
  city: string;
  country?: string;
  region?: string;
  who_can_apply?: string;
  visa_sponsorship_available?: boolean;
  relocation_support_available?: boolean;
  experience_needed: string;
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
    matches: Array<{ concept: string; source: string; raw: string; confidence: number; structured: boolean }>;
  };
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

const CONCEPT_ALIASES: Record<string, string[]> = {
  python: ["python", "fastapi", "fast api"],
  langchain: ["langchain", "lang chain"],
  langgraph: ["langgraph", "lang graph"],
  "rag systems": ["rag", "rag systems", "rag design", "retrieval augmented generation", "vector database", "vector databases", "vector search", "embeddings"],
  azure: ["azure", "azure openai", "azure ai search", "azure ml"],
  docker: ["docker", "kubernetes", "k8s", "container", "containerization"],
  "llm deployment": ["llm deployment", "llm serving", "model serving", "vllm", "ollama", "hugging face", "huggingface", "gpu deployment", "quantization"],
  "agentic workflows": ["agentic", "agentic workflows", "multi-agent architecture", "multi agent architecture", "multi-agent", "tool calling", "agent orchestration"],
};

const PRODUCTION_CONCEPTS = new Set(["agentic workflows", "rag systems", "llm deployment", "langchain", "langgraph", "azure", "docker"]);
const PRODUCTION_EVIDENCE_SOURCES = new Set(["experience_timeline", "extracted_project"]);
const SOURCE_CONFIDENCE: Record<string, number> = {
  primary_skill: 1.0,
  pending_primary_skill: 0.9,
  secondary_skill: 0.75,
  pending_secondary_skill: 0.7,
  experience_timeline: 0.65,
  extracted_project: 0.6,
  voice_summary: 0.3,
  voice_transcript: 0.2,
};

function normalise(value: string): string {
  return value.trim().replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[._/]+/g, " ").replace(/[^a-z0-9+#-]+/g, " ").replace(/\s+/g, " ").trim();
}

function includesPhrase(text: string, phrase: string): boolean {
  const haystack = ` ${normalise(text)} `;
  const needle = ` ${normalise(phrase)} `;
  return needle.trim().length > 0 && haystack.includes(needle);
}

function aliases(concept: string): string[] {
  return [concept, ...(CONCEPT_ALIASES[concept] ?? [])];
}

function conceptFor(value: string): string {
  const normalized = normalise(value);
  for (const concept of Object.keys(CONCEPT_ALIASES).sort((a, b) => b.length - a.length)) {
    if (aliases(concept).some((alias) => normalise(alias) === normalized || includesPhrase(normalized, alias))) {
      return concept;
    }
  }
  return normalized;
}

function textContainsConcept(text: string, concept: string): boolean {
  return aliases(concept).some((alias) => includesPhrase(text, alias));
}

export function skillsIntersection(candidateSkills: string[], requiredSkills: string[]): string[] {
  const required = new Set(requiredSkills.map(conceptFor));
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const skill of candidateSkills) {
    const concept = conceptFor(skill);
    if (required.has(concept) && !seen.has(concept)) {
      seen.add(concept);
      matches.push(skill);
    }
  }
  return matches;
}

export function experienceBandIndex(band: string): number {
  return EXPERIENCE_BANDS.indexOf(band as ExperienceBand);
}

export function experienceWithinOneBand(candidateBand: string, roleBand: string): boolean {
  const candidateIdx = experienceBandIndex(candidateBand);
  const roleIdx = experienceBandIndex(roleBand);
  if (candidateIdx === -1 || roleIdx === -1) return false;
  if (candidateIdx >= roleIdx) return true;
  return roleIdx - candidateIdx <= 1;
}

function locationCompatible(candidate: CandidateEligibilityData, role: RoleEligibilityData): boolean {
  if (role.work_preference === "Remote") return true;
  const who = role.who_can_apply ?? "anyone";
  if (who === "local_only") return candidate.city.toLowerCase() === role.city.toLowerCase();
  if (who === "same_country") return candidate.country?.toLowerCase() === role.country?.toLowerCase() || ["same_country", "same_region", "anywhere"].includes(candidate.location_flexibility ?? "");
  if (who === "same_region") return candidate.region?.toLowerCase() === role.region?.toLowerCase() || ["same_region", "anywhere"].includes(candidate.location_flexibility ?? "");
  return true;
}

function evidenceReport(candidate: CandidateEligibilityData, role: RoleEligibilityData, assessment: AssessmentEligibilityData | null) {
  const roleConcepts = [...(role.required_skills ?? []), ...(role.pending_required_skills ?? [])].map(conceptFor);
  const uniqueRoleConcepts = [...new Set(roleConcepts)];
  const byConcept = new Map<string, { concept: string; source: string; raw: string; structured: boolean; confidence: number }>();
  const add = (concept: string, source: string, raw: string, structured: boolean) => {
    if (!uniqueRoleConcepts.includes(concept)) return;
    const next = { concept, source, raw, structured, confidence: SOURCE_CONFIDENCE[source] ?? 0.5 };
    const current = byConcept.get(concept);
    if (current && current.confidence >= next.confidence) return;
    byConcept.set(concept, next);
  };

  for (const skill of candidate.skills ?? []) add(conceptFor(skill), "primary_skill", skill, true);
  for (const skill of candidate.pending_skills ?? []) add(conceptFor(skill), "pending_primary_skill", skill, true);
  for (const skill of candidate.secondary_skills ?? []) add(conceptFor(skill), "secondary_skill", skill, true);
  for (const skill of candidate.pending_secondary_skills ?? []) add(conceptFor(skill), "pending_secondary_skill", skill, true);

  for (const entry of candidate.extracted_experience_timeline ?? []) {
    if (entry.domain) add(conceptFor(entry.domain), "experience_timeline", entry.domain, false);
  }
  for (const concept of uniqueRoleConcepts) {
    for (const project of candidate.extracted_projects ?? []) {
      const text = [project.description, project.scale].filter(Boolean).join(" ");
      if (textContainsConcept(text, concept)) add(concept, "extracted_project", text, false);
    }
    if (assessment?.voice_summary && textContainsConcept(assessment.voice_summary, concept)) add(concept, "voice_summary", assessment.voice_summary, false);
    if (assessment?.raw_transcript && textContainsConcept(assessment.raw_transcript, concept)) add(concept, "voice_transcript", assessment.raw_transcript, false);
  }

  const matches = [...byConcept.values()];
  const required_count = uniqueRoleConcepts.length;
  const nonVoiceEvidenceCount = matches.filter((match) => !["voice_summary", "voice_transcript"].includes(match.source)).length;
  const confidenceSum = uniqueRoleConcepts.reduce((sum, concept) => sum + (byConcept.get(concept)?.confidence ?? 0), 0);
  const productionConcepts = new Set(matches
    .filter((match) => PRODUCTION_CONCEPTS.has(match.concept) && PRODUCTION_EVIDENCE_SOURCES.has(match.source))
    .map((match) => match.concept));
  const productionThreshold = Math.min(3, Math.max(required_count, 1));
  return {
    required_concepts: uniqueRoleConcepts,
    matches,
    evidence_count: matches.length,
    non_voice_evidence_count: nonVoiceEvidenceCount,
    structured_count: matches.filter((match) => match.structured).length,
    production_evidence_count: productionConcepts.size,
    required_count,
    requirement_evidence_score: required_count === 0 ? 1 : confidenceSum / required_count,
    production_evidence_score: required_count === 0 ? 1 : Math.min(productionConcepts.size / productionThreshold, 1),
  };
}

export function checkEligibility(
  candidate: CandidateEligibilityData,
  role: RoleEligibilityData,
  assessment: AssessmentEligibilityData | null
): EligibilityResult {
  const categoryMatch = candidate.role_category.toLowerCase() === role.category.toLowerCase();
  const evidence = evidenceReport(candidate, role, assessment);
  const threshold = Math.min(3, Math.max(evidence.required_count, 1));
  const skillsOverlapSufficient =
    evidence.required_count === 0 ||
    evidence.structured_count >= threshold ||
    (evidence.structured_count >= 2 && evidence.non_voice_evidence_count >= threshold && evidence.production_evidence_count >= 1) ||
    ((assessment?.mcq_score ?? 0) >= 80 && evidence.structured_count >= 2 && evidence.non_voice_evidence_count >= threshold);

  const workPreferenceCompatible = role.work_preference === "Remote" || candidate.work_preference === role.work_preference;
  const visaCompatible = !(candidate.requires_visa_sponsorship && role.visa_sponsorship_available === false);
  const assessmentGatePassed = assessment !== null && assessment.is_complete === true && assessment.is_valid === true;
  const experienceWithinBand = experienceWithinOneBand(candidate.years_experience, role.experience_needed);

  return {
    eligible: skillsOverlapSufficient && visaCompatible && assessmentGatePassed,
    candidate_id: candidate.id,
    role_id: role.id,
    skills_overlap_count: evidence.evidence_count,
    skill_evidence: {
      required_concepts: evidence.required_concepts,
      required_skills_count: evidence.required_count,
      evidence_count: evidence.evidence_count,
      non_voice_evidence_count: evidence.non_voice_evidence_count,
      structured_count: evidence.structured_count,
      production_evidence_count: evidence.production_evidence_count,
      requirement_evidence_score: evidence.requirement_evidence_score,
      production_evidence_score: evidence.production_evidence_score,
      matches: evidence.matches,
    },
    criteria: {
      category_match: categoryMatch,
      skills_overlap_sufficient: skillsOverlapSufficient,
      work_preference_compatible: workPreferenceCompatible,
      location_compatible: locationCompatible(candidate, role),
      visa_compatible: visaCompatible,
      experience_within_band: experienceWithinBand,
      assessment_gate_passed: assessmentGatePassed,
    },
  };
}
