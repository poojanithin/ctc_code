export type WorkPreference = 'Remote' | 'Hybrid' | 'On-site' | null;
export type LocationFlexibility = 'city_only' | 'same_country' | 'same_region' | 'anywhere' | null;

export interface FeedCandidate {
  role_category: string | null;
  skills: string[];
  secondary_skills?: string[];
  pending_skills?: string[];
  pending_secondary_skills?: string[];
  raw_skills_text?: string | null;
  raw_secondary_skills_text?: string | null;
  cv_text?: string | null;
  work_preference: WorkPreference;
  city: string | null;
  country: string | null;
  region: string | null;
  location_flexibility: LocationFlexibility;
  requires_visa_sponsorship: boolean | null;
  years_experience: string | null;
}

export interface FeedRole {
  category: string;
  required_skills: string[];
  pending_required_skills?: string[];
  nice_to_have_skills?: string[];
  pending_nice_to_have_skills?: string[];
  work_preference: WorkPreference;
  city: string | null;
  country: string | null;
  region: string | null;
  who_can_apply: 'local_only' | 'same_country' | 'same_region' | 'anyone' | null;
  visa_sponsorship_available: boolean;
  experience_needed: string | null;
  is_active: boolean;
  expired: boolean;
}

export function normalizeSkill(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[._/]+/g, ' ')
    .replace(/[^a-z0-9+#-]+/g, ' ')
    .trim();
}

export function experienceBandIndex(value: string | null | undefined): number | null {
  switch (value) {
    case '0-2': return 0;
    case '3-5': return 1;
    case '6-10': return 2;
    case '10+': return 3;
    default: return null;
  }
}

export function skillOverlap(candidate: FeedCandidate, role: FeedRole): number {
  const candidateSkills = [
    ...(candidate.skills ?? []),
    ...(candidate.secondary_skills ?? []),
    ...(candidate.pending_skills ?? []),
    ...(candidate.pending_secondary_skills ?? []),
  ].map(normalizeSkill);

  const candidateSkillSet = new Set(candidateSkills);
  const candidateText = normalizeSkill([
    candidate.raw_skills_text,
    candidate.raw_secondary_skills_text,
    candidate.cv_text,
  ].filter(Boolean).join(' '));

  const roleSkills = [
    ...(role.required_skills ?? []),
    ...(role.pending_required_skills ?? []),
    ...(role.nice_to_have_skills ?? []),
    ...(role.pending_nice_to_have_skills ?? []),
  ].map(normalizeSkill).filter(Boolean);

  return new Set(roleSkills.filter((skill) =>
    candidateSkillSet.has(skill) || (candidateText.length > 0 && candidateText.includes(skill))
  )).size;
}

export function requiredSkillThreshold(role: FeedRole): number {
  return Math.min(2, Math.max(1, [
    ...(role.required_skills ?? []),
    ...(role.pending_required_skills ?? []),
  ].length));
}

export function passesCandidateRoleFeedHardGates(
  candidate: FeedCandidate,
  role: FeedRole,
  alreadyApplied: boolean,
): boolean {
  if (!role.is_active || role.expired || alreadyApplied) return false;

  if (!candidate.role_category || role.category.toLowerCase() !== candidate.role_category.toLowerCase()) {
    return false;
  }

  const roleWork = role.work_preference?.toLowerCase();
  const candidateWork = candidate.work_preference?.toLowerCase();
  if (candidateWork && roleWork && roleWork !== 'remote') {
    const flexible = ['same_country', 'same_region', 'anywhere'].includes(candidate.location_flexibility ?? '');
    if (roleWork === 'hybrid' && !['hybrid', 'on-site', 'onsite'].includes(candidateWork)) return false;
    if (['on-site', 'onsite'].includes(roleWork) && !['on-site', 'onsite'].includes(candidateWork) && !flexible) return false;
  }

  if (!role.visa_sponsorship_available && candidate.requires_visa_sponsorship === true) return false;

  switch (role.who_can_apply) {
    case 'same_region':
      if (
        candidate.region?.toLowerCase() !== role.region?.toLowerCase() &&
        !['same_region', 'anywhere'].includes(candidate.location_flexibility ?? '')
      ) return false;
      break;
    case 'same_country':
      if (
        candidate.country?.toLowerCase() !== role.country?.toLowerCase() &&
        !['same_country', 'same_region', 'anywhere'].includes(candidate.location_flexibility ?? '')
      ) return false;
      break;
    case 'local_only':
      if (candidate.city?.toLowerCase() !== role.city?.toLowerCase()) return false;
      break;
    default:
      break;
  }

  const candidateBand = experienceBandIndex(candidate.years_experience);
  const roleBand = experienceBandIndex(role.experience_needed);
  if (candidateBand !== null && roleBand !== null && candidateBand < roleBand - 1) return false;

  return skillOverlap(candidate, role) >= requiredSkillThreshold(role);
}
