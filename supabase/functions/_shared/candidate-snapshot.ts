export const CANDIDATE_APPLICATION_SNAPSHOT_VERSION = 1;

export const CANDIDATE_APPLICATION_SNAPSHOT_SELECT = [
  "id",
  "role_category",
  "skills",
  "pending_skills",
  "secondary_skills",
  "pending_secondary_skills",
  "work_preference",
  "city",
  "country",
  "region",
  "location_flexibility",
  "requires_visa_sponsorship",
  "years_experience",
  "profile_complete",
  "last_active_at",
  "selectivity_score",
  "extracted_projects",
  "extracted_experience_timeline",
  "domain_experience",
  "scale_experience",
  "leadership_level",
  "trajectory_level",
  "embedding",
  "embedding_status",
  "embedding_source_hash",
  "embedding_model_version",
].join(",");

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function buildCandidateApplicationSnapshot(candidate: Record<string, unknown>): Record<string, unknown> {
  return {
    role_category: candidate.role_category,
    skills: stringList(candidate.skills),
    pending_skills: stringList(candidate.pending_skills),
    secondary_skills: stringList(candidate.secondary_skills),
    pending_secondary_skills: stringList(candidate.pending_secondary_skills),
    work_preference: candidate.work_preference,
    city: candidate.city,
    country: candidate.country,
    region: candidate.region,
    location_flexibility: candidate.location_flexibility,
    requires_visa_sponsorship: Boolean(candidate.requires_visa_sponsorship),
    years_experience: candidate.years_experience,
    profile_complete: Boolean(candidate.profile_complete),
    last_active_at: candidate.last_active_at,
    selectivity_score: candidate.selectivity_score ?? null,
    extracted_projects: candidate.extracted_projects ?? [],
    extracted_experience_timeline: candidate.extracted_experience_timeline ?? [],
    domain_experience: candidate.domain_experience ?? [],
    scale_experience: candidate.scale_experience ?? null,
    leadership_level: candidate.leadership_level ?? "individual",
    trajectory_level: candidate.trajectory_level ?? "ic_only",
    embedding_status: candidate.embedding_status ?? null,
    embedding_source_hash: candidate.embedding_source_hash ?? null,
    embedding_model_version: candidate.embedding_model_version ?? null,
  };
}
