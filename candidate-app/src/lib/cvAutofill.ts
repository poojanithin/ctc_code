const MAX_PRIMARY_SKILLS = 5;
const MAX_SECONDARY_SKILLS = 8;
const MAX_IMPACT_EXAMPLES = 3;
const MAX_EXPERIENCE_TIMELINE = 5;

const ROLE_CATEGORIES = new Set([
  'Engineering',
  'Design',
  'Product',
  'Marketing',
  'Operations',
  'Finance',
  'Other',
]);

const YEARS_EXPERIENCE = new Set(['0-2', '3-5', '6-10', '10+']);
const WORK_PREFERENCES = new Set(['Remote', 'Hybrid', 'On-site']);

export interface CvLeadershipEvidence {
  team_size_managed?: number | null;
  hired_team?: boolean | null;
  cross_functional?: boolean | null;
  budget_ownership?: boolean | null;
  mentoring?: boolean | null;
  stakeholder_management?: boolean | null;
}

export interface CvImpactProject {
  description: string;
  scale: string | null;
}

export interface CvExperienceEntry {
  domain: string;
  years: number;
}

export interface CvExtractedPayload {
  first_name?: unknown;
  last_name?: unknown;
  contact_email?: unknown;
  role_category?: unknown;
  years_experience?: unknown;
  skills?: unknown;
  tech_stack?: unknown;
  work_preference?: unknown;
  city?: unknown;
  projects?: unknown;
  experience_timeline?: unknown;
  largest_scale?: unknown;
  leadership_evidence?: unknown;
  portfolio_url?: unknown;
  github_url?: unknown;
  linkedin_url?: unknown;
}

export interface CvAutofillFields {
  first_name: string | null;
  last_name: string | null;
  contact_email: string | null;
  role_category: string | null;
  years_experience: string | null;
  skills: string[];
  secondary_skills: string[];
  work_preference: string | null;
  city: string | null;
  projects: CvImpactProject[];
  experience_timeline: CvExperienceEntry[];
  largest_scale: string | null;
  scale_experience: string | null;
  leadership_level: string | null;
  portfolio_url: string | null;
  github_url: string | null;
  linkedin_url: string | null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function oneOf(value: unknown, allowed: Set<string>): string | null {
  const text = stringOrNull(value);
  return text && allowed.has(text) ? text : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

function mergeUniqueStrings(
  lists: Array<string[] | null | undefined>,
  max: number,
  excluded: string[] = []
): string[] {
  const seen = new Set(excluded.map((value) => value.trim().toLowerCase()).filter(Boolean));
  const merged: string[] = [];

  for (const list of lists) {
    for (const raw of list ?? []) {
      const value = raw.trim().replace(/\s+/g, ' ');
      const key = value.toLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);
      merged.push(value);
      if (merged.length >= max) return merged;
    }
  }

  return merged;
}

function projectsArray(value: unknown): CvImpactProject[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const project = item as Record<string, unknown>;
      const description = stringOrNull(project.description);
      if (!description) return null;
      return {
        description,
        scale: stringOrNull(project.scale),
      };
    })
    .filter((item): item is CvImpactProject => item !== null)
    .slice(0, MAX_IMPACT_EXAMPLES);
}

function timelineArray(value: unknown): CvExperienceEntry[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      const domain = stringOrNull(entry.domain);
      const years = typeof entry.years === 'number'
        ? entry.years
        : Number.parseFloat(String(entry.years ?? ''));
      if (!domain || !Number.isFinite(years) || years <= 0) return null;
      return { domain, years: Math.max(0, years) };
    })
    .filter((item): item is CvExperienceEntry => item !== null)
    .slice(0, MAX_EXPERIENCE_TIMELINE);
}

function normaliseScaleExperience(value: string | null): string | null {
  const text = (value ?? '').toLowerCase();
  if (!text) return null;
  if (text.includes('enterprise') || /[1-9]\d{3,}/.test(text)) return 'enterprise';
  if (text.includes('series b') || text.includes('series c') || /[1-9]\d{2}/.test(text)) return 'series_b';
  if (text.includes('series a') || text.includes('growth') || text.includes('startup') || /\d{2}/.test(text)) return 'growth';
  return 'early';
}

function leadershipEvidence(value: unknown): CvLeadershipEvidence | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as CvLeadershipEvidence;
}

function inferLeadershipLevel(signals: CvLeadershipEvidence | null): string | null {
  if (!signals) return null;
  const teamSize = Math.max(Number(signals.team_size_managed ?? 0) || 0, 0);
  if (teamSize >= 8 && (signals.hired_team || signals.budget_ownership || signals.stakeholder_management)) return 'senior_leader';
  if (teamSize >= 4 && (signals.hired_team || signals.stakeholder_management || signals.mentoring)) return 'manager';
  if (teamSize >= 1 || signals.cross_functional || signals.mentoring) return 'tech_lead';
  return 'individual';
}

export function buildCvAutofillFields(extracted: CvExtractedPayload): CvAutofillFields {
  const skills = stringArray(extracted.skills);
  const techStack = stringArray(extracted.tech_stack);
  const primarySkills = mergeUniqueStrings([skills, techStack], MAX_PRIMARY_SKILLS);
  const secondarySkills = mergeUniqueStrings([techStack], MAX_SECONDARY_SKILLS, primarySkills);
  const largestScale = stringOrNull(extracted.largest_scale);
  const leadership = leadershipEvidence(extracted.leadership_evidence);

  return {
    first_name: stringOrNull(extracted.first_name),
    last_name: stringOrNull(extracted.last_name),
    contact_email: stringOrNull(extracted.contact_email),
    role_category: oneOf(extracted.role_category, ROLE_CATEGORIES),
    years_experience: oneOf(extracted.years_experience, YEARS_EXPERIENCE),
    skills: primarySkills,
    secondary_skills: secondarySkills,
    work_preference: oneOf(extracted.work_preference, WORK_PREFERENCES),
    city: stringOrNull(extracted.city),
    projects: projectsArray(extracted.projects),
    experience_timeline: timelineArray(extracted.experience_timeline),
    largest_scale: largestScale,
    scale_experience: normaliseScaleExperience(largestScale),
    leadership_level: inferLeadershipLevel(leadership),
    portfolio_url: stringOrNull(extracted.portfolio_url),
    github_url: stringOrNull(extracted.github_url),
    linkedin_url: stringOrNull(extracted.linkedin_url),
  };
}
