'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';
import styles from './candidate.module.css';

const supabase = createClient();

const ROLE_CATEGORIES = ['Engineering', 'Design', 'Product', 'Marketing', 'Operations', 'Finance', 'Other'];
const YEARS_EXPERIENCE = ['0-2', '3-5', '6-10', '10+'];
const WORK_PREFERENCES = ['Remote', 'Hybrid', 'On-site'];
const WHAT_YOU_WANT_OPTIONS = [
  'New challenge', 'More seniority', 'Remote work', 'Better pay',
  'Career change', 'Startup', 'Scale-up', 'Enterprise', 'Work-life balance',
  'Technical depth', 'People management', 'International exposure',
];
const LOCATION_FLEXIBILITY = [
  { value: 'city_only', label: 'Only my city' },
  { value: 'same_country', label: 'Same country' },
  { value: 'same_region', label: 'Same region' },
  { value: 'anywhere', label: 'Anywhere' },
];
const MAX_PRIMARY_SKILLS = 5;
const MAX_SECONDARY_SKILLS = 8;
const MAX_IMPACT_EXAMPLES = 3;
const MAX_DOMAIN_EXPERIENCE = 5;
const MAX_EXPERIENCE_TIMELINE = 5;
const CV_UPLOAD_ERROR =
  'Could not upload CV. Please retry, or open this page in Chrome/Safari if this browser blocks uploads.';

const DOMAIN_OPTIONS = [
  { value: 'fintech', label: 'Fintech' },
  { value: 'payments', label: 'Payments' },
  { value: 'banking', label: 'Banking' },
  { value: 'lending', label: 'Lending' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'healthtech', label: 'Healthtech' },
  { value: 'ecommerce', label: 'Ecommerce' },
  { value: 'logistics', label: 'Logistics' },
  { value: 'saas', label: 'SaaS' },
  { value: 'cybersecurity', label: 'Cybersecurity' },
  { value: 'ai_infrastructure', label: 'AI infrastructure' },
  { value: 'developer_tools', label: 'Developer tools' },
  { value: 'telecom', label: 'Telecom' },
  { value: 'government', label: 'Government' },
  { value: 'other', label: 'Other' },
];

const SCALE_OPTIONS = [
  { value: '', label: 'Select scale' },
  { value: 'early', label: 'Early stage' },
  { value: 'growth', label: 'Growth / Series A' },
  { value: 'series_b', label: 'Series B/C' },
  { value: 'enterprise', label: 'Enterprise' },
];

const LEADERSHIP_LEVEL_OPTIONS = [
  { value: 'individual', label: 'Individual contributor' },
  { value: 'tech_lead', label: 'Tech lead / mentoring' },
  { value: 'manager', label: 'Manager' },
  { value: 'senior_leader', label: 'Senior leader' },
];

const TRAJECTORY_LEVEL_OPTIONS = [
  { value: 'ic_only', label: 'IC only' },
  { value: 'ic_lead', label: 'IC to lead' },
  { value: 'ic_lead_head', label: 'IC to lead/head' },
  { value: 'founder_operator', label: 'Founder/operator' },
];

const FALLBACK_SKILLS = [
  'TypeScript', 'JavaScript', 'React', 'React Native', 'Node.js',
  'Python', 'Go', 'Java', 'SQL', 'PostgreSQL',
  'AWS', 'Docker', 'Kubernetes', 'Product Management', 'UI/UX Design',
];

type Stage = 'auth' | 'profile' | 'feed';

interface RoleFeedItem {
  id: string;
  title: string;
  category: string | null;
  work_preference: string | null;
  city: string | null;
  country: string | null;
  salary_min: number | null;
  salary_max: number | null;
  required_skills: string[] | null;
  week_one: string | null;
  experience_needed: string | null;
  visa_sponsorship_available: boolean | null;
  relocation_support_available: boolean | null;
  posted_at: string | null;
  expires_at: string | null;
  match_score: number | null;
}

interface CandidateApplicationRow {
  id: string;
  role_id: string;
  status: string;
  candidate_yes: boolean | null;
  matched: boolean | null;
  applied_at: string | null;
  expires_at: string | null;
}

interface CandidateAssessmentStatusRow {
  role_id: string;
  mcq_completed_at: string | null;
  mcq_invalidated: boolean | null;
  voice_completed_at: string | null;
  voice_job_id: string | null;
  voice_failed: boolean | null;
  is_complete: boolean | null;
  is_valid: boolean | null;
  created_at: string | null;
}

interface ContinueAssessmentItem {
  application_id: string;
  role_id: string;
  title: string;
  category: string | null;
  work_preference: string | null;
  city: string | null;
  country: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  required_skills: string[] | null;
  pending_required_skills: string[] | null;
  experience_needed: string | null;
  applied_at: string | null;
  assessment: CandidateAssessmentStatusRow | null;
}

interface CandidateProfileForm {
  first_name: string;
  last_name: string;
  contact_email: string;
  role_category: string;
  years_experience: string;
  skills: string[];
  secondary_skills: string[];
  what_you_want_next: string[];
  work_preference: string;
  city: string;
  country: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  category_fields: Record<string, string>;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  domain_experience: Array<{ domain: string; years: number }>;
  scale_experience: string;
  leadership_level: string;
  trajectory_level: string;
  portfolio_url: string;
  github_url: string;
  linkedin_url: string;
  experience_timeline: Array<{ domain: string; years: number }>;
}

interface CandidateRow {
  id: string;
  first_name: string | null;
  profile_complete: boolean | null;
  role_category: string | null;
  years_experience: string | null;
  skills: string[] | null;
  pending_skills: string[] | null;
  secondary_skills: string[] | null;
  pending_secondary_skills: string[] | null;
  what_you_want_next: string | null;
  work_preference: string | null;
  city: string | null;
  country: string | null;
  location_flexibility: string | null;
  requires_visa_sponsorship: boolean | null;
  category_fields: Record<string, string> | null;
  extracted_projects: Array<{ description: string; scale: string | null }> | null;
  domain_experience: Array<{ domain: string; years: number }> | null;
  scale_experience: string | null;
  leadership_level: string | null;
  trajectory_level: string | null;
  extracted_experience_timeline: Array<{ domain: string; years: number }> | null;
  portfolio_url: string | null;
  github_url: string | null;
  linkedin_url: string | null;
}

interface CandidateIdentityRow {
  last_name: string | null;
  contact_email: string | null;
}

interface LeadershipSignals {
  team_size_managed?: number | null;
  hired_team?: boolean | null;
  cross_functional?: boolean | null;
  budget_ownership?: boolean | null;
  mentoring?: boolean | null;
  stakeholder_management?: boolean | null;
}

interface CvExtractResponse {
  extracted?: {
    first_name?: string | null;
    last_name?: string | null;
    contact_email?: string | null;
    role_category?: string | null;
    years_experience?: string | null;
    skills: string[];
    tech_stack?: string[];
    work_preference?: string | null;
    city?: string | null;
    projects: Array<{ description: string; scale: string | null }>;
    experience_timeline?: Array<{ domain: string; years: number }>;
    largest_scale?: string | null;
    leadership_evidence?: LeadershipSignals | null;
    portfolio_url?: string | null;
    github_url?: string | null;
    linkedin_url?: string | null;
  };
  error?: string;
}

const initialProfile: CandidateProfileForm = {
  first_name: '',
  last_name: '',
  contact_email: '',
  role_category: 'Engineering',
  years_experience: '3-5',
  skills: [],
  secondary_skills: [],
  what_you_want_next: ['New challenge'],
  work_preference: 'Remote',
  city: '',
  country: 'United Arab Emirates',
  location_flexibility: 'same_country',
  requires_visa_sponsorship: false,
  category_fields: {},
  extracted_projects: [],
  domain_experience: [],
  scale_experience: '',
  leadership_level: 'individual',
  trajectory_level: 'ic_only',
  portfolio_url: '',
  github_url: '',
  linkedin_url: '',
  experience_timeline: [],
};

function uniqueSkills(values: Array<string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of values) {
    for (const raw of list ?? []) {
      const skill = raw.trim();
      const key = skill.toLowerCase();
      if (!skill || seen.has(key)) continue;
      seen.add(key);
      result.push(skill);
    }
  }
  return result;
}

function normaliseScaleExperience(value: string | null | undefined): string {
  const text = (value ?? '').toLowerCase();
  if (!text) return '';
  if (text.includes('enterprise') || /[1-9]\d{3,}/.test(text)) return 'enterprise';
  if (text.includes('series b') || text.includes('series c') || /[1-9]\d{2}/.test(text)) return 'series_b';
  if (text.includes('series a') || text.includes('growth') || text.includes('startup') || /\d{2}/.test(text)) return 'growth';
  return 'early';
}

function syncPrimarySkillExperience(
  skills: string[],
  timeline: Array<{ domain: string; years: number }>
): Array<{ domain: string; years: number }> {
  return skills.slice(0, MAX_PRIMARY_SKILLS).map((skill) => {
    const existing = timeline.find((entry) => entry.domain.toLowerCase() === skill.toLowerCase());
    return { domain: skill, years: Number.isFinite(existing?.years) ? Number(existing?.years) : 0 };
  });
}

function getPrimarySkillYears(timeline: Array<{ domain: string; years: number }>, skill: string): number {
  return timeline.find((entry) => entry.domain.toLowerCase() === skill.toLowerCase())?.years ?? 0;
}

function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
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

function inferLeadershipLevelFromSignals(signals: LeadershipSignals | null | undefined): string | null {
  if (!signals) return null;
  const teamSize = Math.max(Number(signals.team_size_managed ?? 0) || 0, 0);
  if (teamSize >= 8 && (signals.hired_team || signals.budget_ownership || signals.stakeholder_management)) return 'senior_leader';
  if (teamSize >= 4 && (signals.hired_team || signals.stakeholder_management || signals.mentoring)) return 'manager';
  if (teamSize >= 1 || signals.cross_functional || signals.mentoring) return 'tech_lead';
  return 'individual';
}

function getErrorMessage(value: unknown, fallback: string): string {
  if (value && typeof value === 'object') {
    const error = value as { message?: string; error?: string };
    return error.error ?? error.message ?? fallback;
  }
  return fallback;
}

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export default function CandidateEntryPage() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>('auth');
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [profile, setProfile] = useState<CandidateProfileForm>(initialProfile);
  const [profileAlreadyComplete, setProfileAlreadyComplete] = useState(false);
  const [skills, setSkills] = useState<string[]>(FALLBACK_SKILLS);
  const [roles, setRoles] = useState<RoleFeedItem[]>([]);
  const [continueAssessments, setContinueAssessments] = useState<ContinueAssessmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roleActionId, setRoleActionId] = useState<string | null>(null);
  const [cvUploading, setCvUploading] = useState(false);
  const [cvExtractedMessage, setCvExtractedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedNotice, setFeedNotice] = useState<string | null>(null);

  const ensureCandidateProfile = useCallback(async (userId: string) => {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('account_type')
      .eq('auth_user_id', userId)
      .maybeSingle();

    if (profileError) throw profileError;

    const accountType = profile?.account_type as 'candidate' | 'hirer' | 'admin' | undefined;
    if (accountType && accountType !== 'candidate' && accountType !== 'admin') {
      throw new Error('This browser is signed in as a hirer. Sign out before using candidate access.');
    }
    if (accountType) return;

    const { data: existingHirer } = await supabase
      .from('hirers')
      .select('id')
      .eq('auth_user_id', userId)
      .maybeSingle();
    if (existingHirer) {
      throw new Error('This email already has a hirer account. Use a different email for candidate access.');
    }

    const { error: insertError } = await supabase.from('profiles').insert({
      auth_user_id: userId,
      account_type: 'candidate',
    });
    if (insertError) throw insertError;
  }, []);

  useEffect(() => {
    let mounted = true;
    analytics.capture(ANALYTICS_EVENTS.candidateWebOpened, {
      app_area: 'candidate',
      source_page: 'candidate',
    });

    (async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        if (!mounted) return;

        const token = sessionData.session?.access_token ?? null;
        const currentUserId = sessionData.session?.user.id;
        const currentAuthEmail = sessionData.session?.user.email ?? '';
        setSessionToken(token);
        setAuthEmail(currentAuthEmail);
        setProfile((prev) => ({ ...prev, contact_email: currentAuthEmail || prev.contact_email }));
        if (currentUserId) {
          analytics.identifyUser(currentUserId, { user_type: 'candidate', app_area: 'candidate' });
        }

        const { data: skillRows } = await supabase
          .from('skills')
          .select('name')
          .order('name', { ascending: true })
          .limit(160);

        if (!mounted) return;
        const fetchedSkills = ((skillRows ?? []) as Array<{ name: string }>).map((row) => row.name);
        if (fetchedSkills.length > 0) setSkills(fetchedSkills);

        if (token) {
          if (currentUserId) await ensureCandidateProfile(currentUserId);
          const existingCandidate = await loadExistingProfile(currentAuthEmail);
          if (existingCandidate?.profile_complete === true) {
            await loadCandidateFeed(existingCandidate.id);
            if (mounted) setStage('feed');
          } else if (mounted) {
            setStage('profile');
          }
        }
      } catch (err) {
        if (mounted) setError(getErrorMessage(err, 'Could not load candidate access.'));
      }

      if (mounted) setLoading(false);
    })();

    return () => { mounted = false; };
  }, [ensureCandidateProfile]);

  const refreshSessionToken = useCallback(async (): Promise<string | null> => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token ?? null;
    setSessionToken(token);
    return token;
  }, []);

  const requireToken = useCallback(async (): Promise<string> => {
    const token = sessionToken ?? await refreshSessionToken();
    if (!token) throw new Error('Please sign in again.');
    return token;
  }, [refreshSessionToken, sessionToken]);

  const loadExistingProfile = async (currentAuthEmail: string): Promise<CandidateRow | null> => {
    const { data: candidate } = await supabase
      .from('candidates')
      .select('id,first_name,profile_complete,role_category,years_experience,skills,pending_skills,secondary_skills,pending_secondary_skills,what_you_want_next,work_preference,city,country,location_flexibility,requires_visa_sponsorship,category_fields,extracted_projects,domain_experience,scale_experience,leadership_level,trajectory_level,extracted_experience_timeline,portfolio_url,github_url,linkedin_url')
      .maybeSingle();

    const candidateRow = candidate as CandidateRow | null;
    setCandidateId(candidateRow?.id ?? null);
    let identity: CandidateIdentityRow | null = null;

    if (candidateRow?.id) {
      const { data: identityData } = await supabase
        .from('candidate_identity')
        .select('last_name,contact_email')
        .eq('candidate_id', candidateRow.id)
        .maybeSingle();
      identity = identityData as CandidateIdentityRow | null;
    }

    setProfileAlreadyComplete(candidateRow?.profile_complete === true);
    setProfile((prev) => ({
      ...prev,
      first_name: candidateRow?.first_name ?? prev.first_name,
      last_name: identity?.last_name ?? prev.last_name,
      contact_email: currentAuthEmail || identity?.contact_email || prev.contact_email,
      role_category: candidateRow?.role_category ?? prev.role_category,
      years_experience: candidateRow?.years_experience ?? prev.years_experience,
      skills: candidateRow ? uniqueSkills([candidateRow.skills, candidateRow.pending_skills]) : prev.skills,
      secondary_skills: candidateRow ? uniqueSkills([candidateRow.secondary_skills, candidateRow.pending_secondary_skills]) : prev.secondary_skills,
      what_you_want_next: candidateRow?.what_you_want_next
        ? candidateRow.what_you_want_next.split(', ').filter(Boolean)
        : prev.what_you_want_next,
      work_preference: candidateRow?.work_preference ?? prev.work_preference,
      city: candidateRow?.city ?? prev.city,
      country: candidateRow?.country ?? prev.country,
      location_flexibility: candidateRow?.location_flexibility ?? prev.location_flexibility,
      requires_visa_sponsorship: candidateRow?.requires_visa_sponsorship ?? prev.requires_visa_sponsorship,
      category_fields: candidateRow?.category_fields ?? prev.category_fields,
      extracted_projects: Array.isArray(candidateRow?.extracted_projects)
        ? candidateRow.extracted_projects.slice(0, MAX_IMPACT_EXAMPLES)
        : prev.extracted_projects,
      domain_experience: Array.isArray(candidateRow?.domain_experience)
        ? candidateRow.domain_experience.slice(0, MAX_DOMAIN_EXPERIENCE)
        : prev.domain_experience,
      scale_experience: candidateRow?.scale_experience ?? prev.scale_experience,
      leadership_level: candidateRow?.leadership_level ?? prev.leadership_level,
      trajectory_level: candidateRow?.trajectory_level ?? prev.trajectory_level,
      experience_timeline: syncPrimarySkillExperience(
        candidateRow ? uniqueSkills([candidateRow.skills, candidateRow.pending_skills]) : prev.skills,
        Array.isArray(candidateRow?.extracted_experience_timeline)
          ? candidateRow.extracted_experience_timeline.slice(0, MAX_EXPERIENCE_TIMELINE)
          : prev.experience_timeline
      ),
      portfolio_url: candidateRow?.portfolio_url ?? prev.portfolio_url,
      github_url: candidateRow?.github_url ?? prev.github_url,
      linkedin_url: candidateRow?.linkedin_url ?? prev.linkedin_url,
    }));
    return candidateRow;
  };

  const loadRoleFeed = async (nextCandidateId?: string | null) => {
    const id = nextCandidateId ?? candidateId;
    if (!id) return;
    setRolesLoading(true);
    setFeedNotice(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('get_candidate_swipe_roles', {
        p_candidate_id: id,
        p_limit: 30,
      });
      if (rpcError) throw rpcError;
      const nextRoles = (data ?? []) as RoleFeedItem[];
      setRoles(nextRoles);
      if (nextRoles[0]) {
        analytics.capture(ANALYTICS_EVENTS.candidateRoleCardViewed, {
          candidate_id: id,
          role_id: nextRoles[0].id,
          role_level: nextRoles[0].experience_needed ?? null,
          app_area: 'candidate',
          source_page: 'candidate_feed',
        });
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load matching roles.'));
    } finally {
      setRolesLoading(false);
    }
  };

  const loadAssessmentContinuations = async (nextCandidateId?: string | null) => {
    const id = nextCandidateId ?? candidateId;
    if (!id) return;

    try {
      const { data: applications, error: applicationsError } = await supabase
        .from('applications')
        .select('id,role_id,status,candidate_yes,matched,applied_at,expires_at')
        .eq('candidate_id', id)
        .eq('candidate_yes', true)
        .in('status', ['pending', 'matched'])
        .order('applied_at', { ascending: false });

      if (applicationsError) throw applicationsError;

      const applicationRows = (applications ?? []) as CandidateApplicationRow[];
      const roleIds = Array.from(new Set(applicationRows.map((application) => application.role_id).filter(Boolean)));
      if (roleIds.length === 0) {
        setContinueAssessments([]);
        return;
      }

      const [{ data: roleRows, error: rolesError }, { data: assessmentRows, error: assessmentsError }] = await Promise.all([
        supabase
          .from('roles')
          .select('id,title,category,work_preference,city,country,currency,salary_min,salary_max,required_skills,pending_required_skills,experience_needed')
          .in('id', roleIds),
        supabase
          .from('candidate_assessments_view')
          .select('role_id,mcq_completed_at,mcq_invalidated,voice_completed_at,voice_job_id,voice_failed,is_complete,is_valid,created_at')
          .in('role_id', roleIds)
          .order('created_at', { ascending: false }),
      ]);

      if (rolesError) throw rolesError;
      if (assessmentsError) throw assessmentsError;

      const rolesById = new Map(((roleRows ?? []) as Array<Omit<ContinueAssessmentItem, 'application_id' | 'role_id' | 'applied_at' | 'assessment'> & { id: string }>)
        .map((role) => [role.id, role]));
      const assessmentsByRole = new Map<string, CandidateAssessmentStatusRow>();
      for (const assessment of (assessmentRows ?? []) as CandidateAssessmentStatusRow[]) {
        if (!assessmentsByRole.has(assessment.role_id)) {
          assessmentsByRole.set(assessment.role_id, assessment);
        }
      }

      const continuations = applicationRows
        .map((application) => {
          const role = rolesById.get(application.role_id);
          if (!role) return null;
          const assessment = assessmentsByRole.get(application.role_id) ?? null;
          if (assessment?.is_complete === true && assessment?.is_valid === true) return null;

          return {
            application_id: application.id,
            role_id: application.role_id,
            title: role.title,
            category: role.category,
            work_preference: role.work_preference,
            city: role.city,
            country: role.country,
            currency: role.currency,
            salary_min: role.salary_min,
            salary_max: role.salary_max,
            required_skills: role.required_skills,
            pending_required_skills: role.pending_required_skills,
            experience_needed: role.experience_needed,
            applied_at: application.applied_at,
            assessment,
          } satisfies ContinueAssessmentItem;
        })
        .filter((item): item is ContinueAssessmentItem => item !== null);

      setContinueAssessments(continuations);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load unfinished assessments.'));
    }
  };

  const loadCandidateFeed = async (nextCandidateId?: string | null) => {
    const id = nextCandidateId ?? candidateId;
    await Promise.all([
      loadAssessmentContinuations(id),
      loadRoleFeed(id),
    ]);
  };

  const handleSignOut = async () => {
    setError(null);
    setFeedNotice(null);
    setBusy(true);
    try {
      await supabase.auth.signOut();
      analytics.reset();
      setSessionToken(null);
      setAuthEmail('');
      setCandidateId(null);
      setProfile(initialProfile);
      setProfileAlreadyComplete(false);
      setRoles([]);
      setContinueAssessments([]);
      setEmail('');
      setPassword('');
      setStage('auth');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not sign out.'));
    } finally {
      setBusy(false);
    }
  };

  const openProfileEditor = () => {
    setError(null);
    setFeedNotice(null);
    setStage('profile');
  };

  const returnToRoleFeed = async () => {
    setError(null);
    setFeedNotice(null);
    setStage('feed');
    await loadCandidateFeed(candidateId);
  };

  const handleAuth = async () => {
    setError(null);
    setBusy(true);
    try {
      if (authMode === 'signup') {
        analytics.capture(ANALYTICS_EVENTS.candidateSignupStarted, {
          app_area: 'candidate',
          source_page: 'candidate_auth',
        });
      }
      const result = authMode === 'signup'
        ? await supabase.auth.signUp({ email: email.trim(), password })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });

      if (result.error) throw result.error;

      const identities = (result.data.user as { identities?: unknown[] } | null)?.identities;
      if (authMode === 'signup' && Array.isArray(identities) && identities.length === 0) {
        setAuthMode('login');
        throw new Error('An account already exists for this email. Use Log in instead.');
      }

      const token = result.data.session?.access_token;
      if (!token) {
        throw new Error('Check your email to finish sign in, then return to this page.');
      }

      const signedInEmail = result.data.user?.email ?? email.trim();
      const signedInUserId = result.data.user?.id;
      if (signedInUserId) await ensureCandidateProfile(signedInUserId);
      if (signedInUserId) {
        analytics.identifyUser(signedInUserId, { user_type: 'candidate', app_area: 'candidate' });
        analytics.capture(
          authMode === 'signup' ? ANALYTICS_EVENTS.candidateSignupCompleted : ANALYTICS_EVENTS.candidateLoginCompleted,
          { user_id: signedInUserId, app_area: 'candidate', source_page: 'candidate_auth' }
        );
      }
      setSessionToken(token);
      setAuthEmail(signedInEmail);
      setProfile((prev) => ({ ...prev, contact_email: signedInEmail }));
      const existingCandidate = await loadExistingProfile(signedInEmail);
      if (existingCandidate?.profile_complete === true) {
        await loadCandidateFeed(existingCandidate.id);
        setStage('feed');
      } else {
        setStage('profile');
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Could not authenticate. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const addSkill = (key: 'skills' | 'secondary_skills', skill: string, max: number) => {
    setProfile((prev) => {
      const trimmed = skill.trim();
      if (!trimmed || prev[key].some((item) => item.toLowerCase() === trimmed.toLowerCase()) || prev[key].length >= max) return prev;
      const nextSkills = [...prev[key], trimmed];
      if (key === 'skills') {
        return {
          ...prev,
          skills: nextSkills,
          experience_timeline: syncPrimarySkillExperience(nextSkills, prev.experience_timeline),
        };
      }
      return { ...prev, [key]: nextSkills };
    });
  };

  const removeSkill = (key: 'skills' | 'secondary_skills', skill: string) => {
    setProfile((prev) => {
      const nextSkills = prev[key].filter((item) => item !== skill);
      if (key === 'skills') {
        return {
          ...prev,
          skills: nextSkills,
          experience_timeline: syncPrimarySkillExperience(nextSkills, prev.experience_timeline),
        };
      }
      return { ...prev, [key]: nextSkills };
    });
  };

  const toggleNextPreference = (value: string) => {
    setProfile((prev) => {
      const exists = prev.what_you_want_next.includes(value);
      if (exists) return { ...prev, what_you_want_next: prev.what_you_want_next.filter((item) => item !== value) };
      if (prev.what_you_want_next.length >= 5) return prev;
      return { ...prev, what_you_want_next: [...prev.what_you_want_next, value] };
    });
  };

  const handleCategoryChange = (value: string) => {
    setProfile((prev) => ({ ...prev, role_category: value, category_fields: {} }));
  };

  const updateProject = (index: number, patch: Partial<{ description: string; scale: string | null }>) => {
    setProfile((prev) => {
      const projects = [...prev.extracted_projects];
      projects[index] = { ...projects[index], ...patch };
      return { ...prev, extracted_projects: projects };
    });
  };

  const handleCvUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setCvExtractedMessage(null);
    setCvUploading(true);
    analytics.capture(ANALYTICS_EVENTS.candidateCvUploadStarted, {
      candidate_id: candidateId,
      app_area: 'candidate',
      source_page: 'candidate_profile',
    });
    analytics.capture(ANALYTICS_EVENTS.candidateProfileExtractionStarted, {
      candidate_id: candidateId,
      app_area: 'candidate',
      source_page: 'candidate_profile',
    });
    try {
      const token = await requireToken();
      const formData = new FormData();
      formData.append('cv', file);
      formData.append('mode', 'onboarding');

      const res = await fetch('/api/cv-extract', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const body = await parseJson(res) as CvExtractResponse | null;
      if (!res.ok || !body?.extracted) {
        throw new Error(body?.error ?? CV_UPLOAD_ERROR);
      }

      const extracted = body.extracted;
      setProfile((prev) => {
        const cvPrimarySkills = mergeUniqueStrings([extracted.skills, extracted.tech_stack], MAX_PRIMARY_SKILLS);
        const nextSkills = cvPrimarySkills.length > 0 ? cvPrimarySkills : prev.skills;
        const cvSecondarySkills = mergeUniqueStrings([extracted.tech_stack], MAX_SECONDARY_SKILLS, nextSkills);
        const sourceTimeline = extracted.experience_timeline?.length
          ? extracted.experience_timeline.slice(0, MAX_EXPERIENCE_TIMELINE)
          : prev.experience_timeline;
        const inferredLeadership = inferLeadershipLevelFromSignals(extracted.leadership_evidence);
        return {
          ...prev,
          first_name: textOrNull(extracted.first_name) ?? prev.first_name,
          last_name: textOrNull(extracted.last_name) ?? prev.last_name,
          contact_email: (authEmail || textOrNull(extracted.contact_email)) ?? prev.contact_email,
          role_category: textOrNull(extracted.role_category) ?? prev.role_category,
          years_experience: textOrNull(extracted.years_experience) ?? prev.years_experience,
          skills: nextSkills,
          secondary_skills: cvSecondarySkills.length > 0 ? cvSecondarySkills : prev.secondary_skills,
          work_preference: textOrNull(extracted.work_preference) ?? prev.work_preference,
          city: textOrNull(extracted.city) ?? prev.city,
          extracted_projects: extracted.projects.length > 0
            ? extracted.projects.slice(0, MAX_IMPACT_EXAMPLES)
            : prev.extracted_projects,
          scale_experience: extracted.largest_scale
            ? normaliseScaleExperience(extracted.largest_scale)
            : prev.scale_experience,
          leadership_level: inferredLeadership ?? prev.leadership_level,
          experience_timeline: syncPrimarySkillExperience(nextSkills, sourceTimeline),
          portfolio_url: extracted.portfolio_url ?? prev.portfolio_url,
          github_url: extracted.github_url ?? prev.github_url,
          linkedin_url: extracted.linkedin_url ?? prev.linkedin_url,
        };
      });
      setCvExtractedMessage('CV extracted. Review every field before saving; blind matching uses only this saved profile.');
      analytics.capture(ANALYTICS_EVENTS.candidateCvUploadCompleted, {
        candidate_id: candidateId,
        app_area: 'candidate',
        source_page: 'candidate_profile',
        completion_status: 'completed',
      });
      analytics.capture(ANALYTICS_EVENTS.candidateProfileExtractionCompleted, {
        candidate_id: candidateId,
        app_area: 'candidate',
        source_page: 'candidate_profile',
        completion_status: 'completed',
      });
    } catch (err) {
      const message = getErrorMessage(err, CV_UPLOAD_ERROR);
      setError(message.includes('Failed to fetch') ? CV_UPLOAD_ERROR : message);
    } finally {
      setCvUploading(false);
    }
  };

  const updateDomainExperience = (index: number, patch: Partial<{ domain: string; years: number }>) => {
    setProfile((prev) => {
      const domainExperience = [...prev.domain_experience];
      domainExperience[index] = { ...domainExperience[index], ...patch };
      return { ...prev, domain_experience: domainExperience };
    });
  };

  const updatePrimarySkillYears = (skill: string, years: number) => {
    setProfile((prev) => {
      const experienceTimeline = syncPrimarySkillExperience(prev.skills, prev.experience_timeline);
      const index = experienceTimeline.findIndex((entry) => entry.domain.toLowerCase() === skill.toLowerCase());
      if (index >= 0) {
        experienceTimeline[index] = { domain: skill, years };
      }
      return { ...prev, experience_timeline: experienceTimeline };
    });
  };

  const saveProfile = async () => {
    setError(null);
    setBusy(true);
    try {
      const token = await requireToken();
      const duplicateSkill = profile.secondary_skills.find((skill) => profile.skills.includes(skill));
      if (duplicateSkill) throw new Error(`${duplicateSkill} is already selected as a primary skill.`);
      if (profile.skills.length === 0) throw new Error('Select at least one primary skill.');
      if (profile.what_you_want_next.length === 0) throw new Error('Select at least one preference.');

      const payload = {
        first_name: profile.first_name.trim(),
        last_name: profile.last_name.trim(),
        contact_email: authEmail || profile.contact_email.trim(),
        role_category: profile.role_category,
        years_experience: profile.years_experience,
        skills: profile.skills,
        secondary_skills: profile.secondary_skills,
        what_you_want_next: profile.what_you_want_next.join(', '),
        work_preference: profile.work_preference,
        city: profile.city.trim(),
        country: profile.country.trim(),
        location_flexibility: profile.location_flexibility,
        requires_visa_sponsorship: profile.requires_visa_sponsorship,
        category_fields: profile.category_fields,
        extracted_projects: profile.extracted_projects
          .map((project) => ({ description: project.description.trim(), scale: project.scale?.trim() || null }))
          .filter((project) => project.description.length > 0),
        portfolio_url: profile.portfolio_url.trim() || undefined,
        github_url: profile.github_url.trim() || undefined,
        linkedin_url: profile.linkedin_url.trim() || undefined,
        domain_experience: profile.domain_experience
          .filter((entry) => entry.domain && Number.isFinite(entry.years))
          .map((entry) => ({ domain: entry.domain, years: Math.max(0, entry.years) })),
        scale_experience: profile.scale_experience || null,
        leadership_level: profile.leadership_level,
        trajectory_level: profile.trajectory_level,
        extracted_experience_timeline: profile.experience_timeline.filter((entry) => entry.domain.trim() && entry.years > 0),
      };

      const res = await fetch(edgeFunctionUrl('profile-upsert'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not save profile.'));

      setProfileAlreadyComplete(true);
      const savedCandidate = await loadExistingProfile(authEmail || profile.contact_email.trim());
      await loadCandidateFeed(savedCandidate?.id ?? candidateId);
      setStage('feed');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save profile.'));
    } finally {
      setBusy(false);
    }
  };

  const passRole = async (role: RoleFeedItem) => {
    setError(null);
    setFeedNotice(null);
    setRoleActionId(role.id);
    try {
      const token = await requireToken();
      const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role_id: role.id, direction: 'no' }),
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not save that choice.'));
      analytics.capture(ANALYTICS_EVENTS.candidateRoleSwipedNo, {
        candidate_id: candidateId,
        role_id: role.id,
        role_level: role.experience_needed ?? null,
        app_area: 'candidate',
        source_page: 'candidate_feed',
      });
      setRoles((prev) => prev.filter((item) => item.id !== role.id));
      setFeedNotice('Role removed from your feed.');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save that choice.'));
    } finally {
      setRoleActionId(null);
    }
  };

  const skipRole = (role: RoleFeedItem) => {
    setFeedNotice(null);
    setRoles((prev) => {
      if (prev.length <= 1) return prev;
      const index = prev.findIndex((item) => item.id === role.id);
      if (index < 0) return prev;
      const next = [...prev];
      const [skipped] = next.splice(index, 1);
      next.push(skipped);
      return next;
    });
  };

  const applyToRole = async (role: RoleFeedItem) => {
    setError(null);
    setFeedNotice(null);
    setRoleActionId(role.id);
    try {
      const token = await requireToken();
      const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role_id: role.id, direction: 'yes' }),
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not apply to this role.'));
      analytics.capture(ANALYTICS_EVENTS.candidateRoleSwipedYes, {
        candidate_id: candidateId,
        role_id: role.id,
        role_level: role.experience_needed ?? null,
        app_area: 'candidate',
        source_page: 'candidate_feed',
      });
      router.push(`/candidate/apply/${role.id}`);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not apply to this role.'));
      setRoleActionId(null);
    }
  };

  const buttonClass = 'candidate-button candidate-button-primary';
  const inputClass = 'candidate-input';
  const labelClass = 'candidate-label';

  if (loading) {
    return (
      <Shell>
        <p className="candidate-muted">Loading candidate signup...</p>
      </Shell>
    );
  }

  return (
    <Shell signedInEmail={authEmail} onSignOut={handleSignOut} busy={busy}>
      <div className="candidate-header">
        <p className="candidate-eyebrow">Candidate profile</p>
        <h1 className="candidate-title">Create your CutTheCrap candidate profile</h1>
        <p className="candidate-muted">
          Build your profile now. Browse matching roles and continue to the assessment when a role looks suitable.
        </p>
      </div>

      {error && (
        <div className="candidate-alert" role="alert">
          {error}
        </div>
      )}

      <StepNav stage={stage} />

      {stage === 'auth' && (
        <section className="candidate-section">
          <div className="candidate-button-row">
            <button type="button" className={authMode === 'signup' ? 'candidate-button candidate-tab candidate-tab-active' : 'candidate-button candidate-tab'} onClick={() => setAuthMode('signup')}>Sign up</button>
            <button type="button" className={authMode === 'login' ? 'candidate-button candidate-tab candidate-tab-active' : 'candidate-button candidate-tab'} onClick={() => setAuthMode('login')}>Log in</button>
          </div>
          <Field label="Email" value={email} onChange={setEmail} inputClass={inputClass} labelClass={labelClass} type="email" />
          <Field label="Password" value={password} onChange={setPassword} inputClass={inputClass} labelClass={labelClass} type="password" />
          <button type="button" className={buttonClass} disabled={busy || !email || password.length < 8} onClick={handleAuth}>
            {busy ? 'Please wait...' : authMode === 'signup' ? 'Create account' : 'Log in'}
          </button>
          <p className="candidate-auth-helper">
            {authMode === 'signup' ? 'Already have an account? ' : 'New to CutTheCrap? '}
            <button
              type="button"
              className="candidate-link-button"
              onClick={() => setAuthMode(authMode === 'signup' ? 'login' : 'signup')}
            >
              {authMode === 'signup' ? 'Log in here' : 'Create an account'}
            </button>
          </p>
        </section>
      )}

      {stage === 'profile' && (
        <section className="candidate-section">
          {profileAlreadyComplete && (
            <div className="candidate-voice-card">
              <p className="candidate-question-title">Profile loaded</p>
              <p className="candidate-muted">Your existing profile is ready. You can update it below or save to finish.</p>
              <button type="button" className="candidate-button" disabled={rolesLoading} onClick={() => void returnToRoleFeed()}>
                Back to roles
              </button>
            </div>
          )}

          <div className="candidate-voice-card">
            <p className="candidate-question-title">Auto-fill from CV</p>
            <p className="candidate-muted">Optional. Upload a PDF and review the extracted profile before saving. Blind matching uses only the saved profile you confirm here; the raw CV is not shown to hirers.</p>
            <input
              className={inputClass}
              type="file"
              accept="application/pdf,.pdf"
              disabled={cvUploading}
              onChange={(event) => void handleCvUpload(event.target.files?.[0] ?? null)}
            />
            {cvUploading && <p className="candidate-muted">Extracting CV...</p>}
            {cvExtractedMessage && <p className="candidate-success-text">{cvExtractedMessage}</p>}
          </div>

          <div className="candidate-grid candidate-grid-2">
            <Field label="First name" value={profile.first_name} onChange={(value) => setProfile({ ...profile, first_name: value })} inputClass={inputClass} labelClass={labelClass} />
            <Field label="Last name" value={profile.last_name} onChange={(value) => setProfile({ ...profile, last_name: value })} inputClass={inputClass} labelClass={labelClass} />
          </div>
          <Field label="Contact email" value={authEmail || profile.contact_email} onChange={() => undefined} inputClass={inputClass} labelClass={labelClass} type="email" readOnly />
          <div className="candidate-grid candidate-grid-2">
            <Select label="Role category" value={profile.role_category} options={ROLE_CATEGORIES} onChange={handleCategoryChange} inputClass={inputClass} labelClass={labelClass} />
            <Select label="Experience" value={profile.years_experience} options={YEARS_EXPERIENCE} onChange={(value) => setProfile({ ...profile, years_experience: value })} inputClass={inputClass} labelClass={labelClass} />
          </div>

          <SkillSearchSelect
            label="Primary skills"
            selected={profile.skills}
            options={skills}
            excluded={profile.secondary_skills}
            max={MAX_PRIMARY_SKILLS}
            helperNote="Add up to 5 skills you are strongest in."
            onAdd={(skill) => addSkill('skills', skill, MAX_PRIMARY_SKILLS)}
            onRemove={(skill) => removeSkill('skills', skill)}
          />

          {profile.skills.length > 0 && (
            <div className="candidate-form-section candidate-skill-years-section">
              <div className="candidate-section-head">
                <div>
                  <p className="candidate-question-title">Years by primary skill</p>
                  <p className="candidate-muted">Estimate how long you have worked with each primary skill.</p>
                </div>
              </div>
              <div className="candidate-entry-list">
                {profile.skills.map((skill) => {
                  const years = getPrimarySkillYears(profile.experience_timeline, skill);
                  return (
                    <div key={skill} className="candidate-entry-row candidate-skill-years-row">
                      <Field
                        label="Skill"
                        value={skill}
                        onChange={() => undefined}
                        inputClass={inputClass}
                        labelClass={labelClass}
                        readOnly
                      />
                      <Field
                        label="Years"
                        value={years > 0 ? String(years) : ''}
                        onChange={(value) => updatePrimarySkillYears(skill, Number.parseFloat(value) || 0)}
                        inputClass={inputClass}
                        labelClass={labelClass}
                        type="number"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <SkillSearchSelect
            label="Secondary skills"
            selected={profile.secondary_skills}
            options={skills}
            excluded={profile.skills}
            max={MAX_SECONDARY_SKILLS}
            helperNote="Optional. Add other skills you can use comfortably."
            onAdd={(skill) => addSkill('secondary_skills', skill, MAX_SECONDARY_SKILLS)}
            onRemove={(skill) => removeSkill('secondary_skills', skill)}
          />

          <TagSelect
            label="What you want next"
            selected={profile.what_you_want_next}
            options={WHAT_YOU_WANT_OPTIONS}
            max={5}
            onToggle={toggleNextPreference}
          />

          <div className="candidate-grid candidate-grid-2">
            <Select label="Work preference" value={profile.work_preference} options={WORK_PREFERENCES} onChange={(value) => setProfile({ ...profile, work_preference: value })} inputClass={inputClass} labelClass={labelClass} />
            <Select label="Location flexibility" value={profile.location_flexibility} options={LOCATION_FLEXIBILITY.map((item) => item.value)} labels={LOCATION_FLEXIBILITY} onChange={(value) => setProfile({ ...profile, location_flexibility: value })} inputClass={inputClass} labelClass={labelClass} />
          </div>
          <div className="candidate-grid candidate-grid-2">
            <Field label="City" value={profile.city} onChange={(value) => setProfile({ ...profile, city: value })} inputClass={inputClass} labelClass={labelClass} />
            <Field label="Country" value={profile.country} onChange={(value) => setProfile({ ...profile, country: value })} inputClass={inputClass} labelClass={labelClass} />
          </div>
          <label className="candidate-checkbox">
            <input type="checkbox" checked={profile.requires_visa_sponsorship} onChange={(event) => setProfile({ ...profile, requires_visa_sponsorship: event.target.checked })} />
            I require visa sponsorship
          </label>

          <div className="candidate-voice-card">
            <p className="candidate-question-title">Work background</p>
            <p className="candidate-muted">Choose the closest option for each item.</p>
            <div className="candidate-grid candidate-grid-3">
              <Select
                label="Scale"
                value={profile.scale_experience}
                options={SCALE_OPTIONS.map((item) => item.value)}
                labels={SCALE_OPTIONS}
                onChange={(value) => setProfile({ ...profile, scale_experience: value })}
                inputClass={inputClass}
                labelClass={labelClass}
              />
              <Select
                label="Leadership level"
                value={profile.leadership_level}
                options={LEADERSHIP_LEVEL_OPTIONS.map((item) => item.value)}
                labels={LEADERSHIP_LEVEL_OPTIONS}
                onChange={(value) => setProfile({ ...profile, leadership_level: value })}
                inputClass={inputClass}
                labelClass={labelClass}
              />
              <Select
                label="Career trajectory"
                value={profile.trajectory_level}
                options={TRAJECTORY_LEVEL_OPTIONS.map((item) => item.value)}
                labels={TRAJECTORY_LEVEL_OPTIONS}
                onChange={(value) => setProfile({ ...profile, trajectory_level: value })}
                inputClass={inputClass}
                labelClass={labelClass}
              />
            </div>

            <div className="candidate-form-section">
              <div className="candidate-section-head">
                <div>
                  <p className="candidate-question-title">Domain experience</p>
                  <p className="candidate-muted">Industries or product domains where you have hands-on experience.</p>
                </div>
                {profile.domain_experience.length < MAX_DOMAIN_EXPERIENCE && (
                  <button
                    type="button"
                    className="candidate-button candidate-button-compact"
                    onClick={() => setProfile({ ...profile, domain_experience: [...profile.domain_experience, { domain: 'saas', years: 1 }] })}
                  >
                    Add domain
                  </button>
                )}
              </div>
              <div className="candidate-entry-list">
                {profile.domain_experience.map((entry, index) => (
                  <div key={index} className="candidate-entry-row">
                    <Select
                      label={`Domain ${index + 1}`}
                      value={entry.domain}
                      options={DOMAIN_OPTIONS.map((item) => item.value)}
                      labels={DOMAIN_OPTIONS}
                      onChange={(value) => updateDomainExperience(index, { domain: value })}
                      inputClass={inputClass}
                      labelClass={labelClass}
                    />
                    <Field
                      label="Years"
                      value={entry.years > 0 ? String(entry.years) : ''}
                      onChange={(value) => updateDomainExperience(index, { years: Number.parseFloat(value) || 0 })}
                      inputClass={inputClass}
                      labelClass={labelClass}
                      type="number"
                    />
                    <button
                      type="button"
                      className="candidate-button candidate-remove-button"
                      onClick={() => setProfile({ ...profile, domain_experience: profile.domain_experience.filter((_, entryIndex) => entryIndex !== index) })}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>

          </div>

          <div className="candidate-voice-card">
            <p className="candidate-question-title">Project examples</p>
            <p className="candidate-muted">Optional. Add up to 3 concrete examples. Keep company names out.</p>
            {profile.extracted_projects.map((project, index) => (
              <div key={index} className="candidate-impact-card">
                <Field
                  label={`Example ${index + 1}`}
                  value={project.description}
                  onChange={(value) => updateProject(index, { description: value })}
                  inputClass={inputClass}
                  labelClass={labelClass}
                  placeholder="Built a booking workflow that reduced manual review time"
                  maxLength={200}
                />
                <Field
                  label="Scale or impact"
                  value={project.scale ?? ''}
                  onChange={(value) => updateProject(index, { scale: value || null })}
                  inputClass={inputClass}
                  labelClass={labelClass}
                  placeholder="10k monthly users"
                  maxLength={50}
                />
                <button
                  type="button"
                  className="candidate-button"
                  onClick={() => setProfile({ ...profile, extracted_projects: profile.extracted_projects.filter((_, projectIndex) => projectIndex !== index) })}
                >
                  Remove
                </button>
              </div>
            ))}
            {profile.extracted_projects.length < MAX_IMPACT_EXAMPLES && (
              <button
                type="button"
                className="candidate-button"
                onClick={() => setProfile({ ...profile, extracted_projects: [...profile.extracted_projects, { description: '', scale: null }] })}
              >
                Add impact example
              </button>
            )}
          </div>

          <div className="candidate-grid candidate-grid-3">
            <Field label="Portfolio URL" value={profile.portfolio_url} onChange={(value) => setProfile({ ...profile, portfolio_url: value })} inputClass={inputClass} labelClass={labelClass} placeholder="https://..." />
            <Field label="GitHub URL" value={profile.github_url} onChange={(value) => setProfile({ ...profile, github_url: value })} inputClass={inputClass} labelClass={labelClass} placeholder="https://..." />
            <Field label="LinkedIn URL" value={profile.linkedin_url} onChange={(value) => setProfile({ ...profile, linkedin_url: value })} inputClass={inputClass} labelClass={labelClass} placeholder="https://..." />
          </div>

          <button type="button" className={buttonClass} disabled={busy || profile.skills.length === 0} onClick={saveProfile}>
            {busy ? 'Saving...' : 'Save profile'}
          </button>
        </section>
      )}

      {stage === 'feed' && (
        <section className="candidate-section">
          <div className="candidate-feed-head">
            <div>
              <h2 className="candidate-subtitle">Matching roles</h2>
              <p className="candidate-muted">Browse roles that meet your profile and the hirer&apos;s matching threshold.</p>
            </div>
            <div className="candidate-feed-controls">
              <button type="button" className="candidate-button" onClick={openProfileEditor}>
                Edit profile
              </button>
              <button type="button" className="candidate-button" disabled={rolesLoading} onClick={() => void loadCandidateFeed(candidateId)}>
                {rolesLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>

          {feedNotice && <p className="candidate-success-text">{feedNotice}</p>}

          {continueAssessments.length > 0 && (
            <div className="candidate-continue-list" aria-label="Active assessments">
              <div>
                <p className="candidate-question-title">Active assessments</p>
                <p className="candidate-muted">Roles you have applied to stay here until the assessment is submitted.</p>
              </div>
              {continueAssessments.map((item) => (
                <ContinueAssessmentCard
                  key={item.application_id}
                  item={item}
                  onContinue={() => router.push(`/candidate/apply/${item.role_id}`)}
                />
              ))}
            </div>
          )}

          {rolesLoading ? (
            <div className="candidate-role-empty">
              <p className="candidate-muted">Loading matching roles...</p>
            </div>
          ) : roles.length === 0 ? (
            <div className="candidate-role-empty">
              <h3 className="candidate-question-title">No roles match this saved profile yet.</h3>
              <p className="candidate-muted">
                {continueAssessments.length > 0
                  ? 'Your active assessment is shown above. New roles will appear here when they match your profile.'
                  : 'CutTheCrap uses blind matching: roles appear only when your saved skills, experience and preferences clear the hirer matching threshold.'}
              </p>
              <ul className="candidate-info-list">
                <li>Check that your primary and secondary skills include your latest hands-on work.</li>
                <li>Public links are not used for matching unless you add and save the details in your profile.</li>
              </ul>
              <div className="candidate-empty-actions">
                <button type="button" className="candidate-button candidate-button-primary" onClick={openProfileEditor}>
                  Edit profile
                </button>
                <button type="button" className="candidate-button" disabled={rolesLoading} onClick={() => void loadCandidateFeed(candidateId)}>
                  {rolesLoading ? 'Refreshing...' : 'Refresh matches'}
                </button>
              </div>
            </div>
          ) : (
            <RoleFeedCard
              role={roles[0]}
              count={roles.length}
              busy={roleActionId === roles[0].id}
              onApply={() => void applyToRole(roles[0])}
              onSkip={() => skipRole(roles[0])}
              onPass={() => void passRole(roles[0])}
            />
          )}
        </section>
      )}
    </Shell>
  );
}

function assessmentContinuationCopy(assessment: CandidateAssessmentStatusRow | null): { label: string; button: string } {
  if (!assessment) return { label: 'Assessment not started', button: 'Start assessment' };
  if (assessment.mcq_invalidated) return { label: 'Assessment needs restart', button: 'Restart assessment' };
  if (!assessment.mcq_completed_at) return { label: 'MCQ in progress', button: 'Continue assessment' };
  if (!assessment.voice_completed_at && (!assessment.voice_job_id || assessment.voice_failed)) {
    return {
      label: assessment.voice_failed ? 'Voice response needs retry' : 'Voice response pending',
      button: 'Continue voice',
    };
  }
  if (!assessment.voice_completed_at && assessment.voice_job_id) {
    return { label: 'Voice response processing', button: 'View status' };
  }
  return { label: 'Assessment finalising', button: 'View status' };
}

function ContinueAssessmentCard({
  item,
  onContinue,
}: {
  item: ContinueAssessmentItem;
  onContinue: () => void;
}) {
  const state = assessmentContinuationCopy(item.assessment);
  const skills = uniqueSkills([item.required_skills, item.pending_required_skills]).slice(0, 6);
  const appliedLabel = item.applied_at ? formatAppliedDate(item.applied_at) : null;
  const salary = item.salary_min && item.salary_max
    ? `${item.currency ?? ''} ${Number(item.salary_min).toLocaleString()}-${Number(item.salary_max).toLocaleString()}`
    : null;

  return (
    <article className="candidate-continue-card">
      <div className="candidate-feed-card-top">
        <span className="candidate-pill candidate-pill-accent">{state.label}</span>
        {appliedLabel && <span className="candidate-muted-inline">{appliedLabel}</span>}
      </div>
      <div>
        <p className="candidate-eyebrow">{item.category ?? 'Role'}</p>
        <h3 className="candidate-role-title candidate-role-title-compact">{item.title}</h3>
      </div>
      <div className="candidate-meta-row">
        {item.experience_needed && <span className="candidate-pill">{item.experience_needed} experience</span>}
        {item.work_preference && <span className="candidate-pill">{item.work_preference}</span>}
        {(item.city || item.country) && <span className="candidate-pill">{[item.city, item.country].filter(Boolean).join(', ')}</span>}
        {salary && <span className="candidate-pill">{salary}</span>}
      </div>
      {skills.length > 0 && (
        <div className="candidate-tag-grid">
          {skills.map((skill) => <span key={skill} className="candidate-pill">{skill}</span>)}
        </div>
      )}
      <p className="candidate-muted">You already applied to this role. Continue the assessment to submit it for hirer review.</p>
      <div className="candidate-continue-actions">
        <button type="button" className="candidate-button candidate-button-primary" onClick={onContinue}>
          {state.button}
        </button>
      </div>
    </article>
  );
}

function Shell({
  children,
  signedInEmail,
  busy,
  onSignOut,
}: {
  children: React.ReactNode;
  signedInEmail?: string;
  busy?: boolean;
  onSignOut?: () => void;
}) {
  return (
    <main className={`${styles.globals} candidate-web`}>
      <div className="candidate-card">
        <div className="candidate-brand-row">
          <div className="candidate-brand">
            Cut<span>The</span>Crap
          </div>
          {signedInEmail && onSignOut && (
            <button type="button" className="candidate-button candidate-logout" disabled={busy} onClick={onSignOut}>
              Log out
            </button>
          )}
        </div>
        {children}
      </div>
    </main>
  );
}

function StepNav({ stage }: { stage: Stage }) {
  const steps: Array<{ key: Stage; label: string }> = [
    { key: 'auth', label: 'Access' },
    { key: 'profile', label: 'Profile' },
    { key: 'feed', label: 'Roles' },
  ];
  const activeIndex = steps.findIndex((step) => step.key === stage);
  return (
    <div className="candidate-step-list">
      {steps.map((step, index) => (
        <span key={step.key} className={`candidate-step ${index <= activeIndex ? 'candidate-step-active' : ''}`}>
          {step.label}
        </span>
      ))}
    </div>
  );
}

function RoleFeedCard({
  role,
  count,
  busy,
  onApply,
  onSkip,
  onPass,
}: {
  role: RoleFeedItem;
  count: number;
  busy: boolean;
  onApply: () => void;
  onSkip: () => void;
  onPass: () => void;
}) {
  const matchScore = role.match_score ?? 0;
  const matchLabel = matchScore >= 0.7 ? 'Strong match' : matchScore >= 0.4 ? 'Good match' : 'Possible match';
  const salary = role.salary_min && role.salary_max
    ? `AED ${Number(role.salary_min).toLocaleString()} - ${Number(role.salary_max).toLocaleString()}`
    : null;
  const postedLabel = role.posted_at ? formatPostedDate(role.posted_at) : null;

  return (
    <article className="candidate-feed-card">
      <div className="candidate-feed-card-top">
        <span className="candidate-pill candidate-pill-accent">{matchLabel}</span>
        <span className="candidate-muted-inline">1 of {count}</span>
      </div>
      <p className="candidate-eyebrow">{role.category ?? 'Role'}</p>
      <h3 className="candidate-role-title">{role.title}</h3>
      <div className="candidate-meta-row">
        {role.experience_needed && <span className="candidate-pill">{role.experience_needed} experience</span>}
        {role.work_preference && <span className="candidate-pill">{role.work_preference}</span>}
        {(role.city || role.country) && <span className="candidate-pill">{[role.city, role.country].filter(Boolean).join(', ')}</span>}
      </div>
      <div className="candidate-meta-row">
        {role.visa_sponsorship_available && <span className="candidate-pill candidate-pill-accent">Visa sponsorship</span>}
        {role.relocation_support_available && <span className="candidate-pill candidate-pill-accent">Relocation support</span>}
      </div>
      {salary && <p className="candidate-salary">{salary}</p>}
      {role.week_one && (
        <div>
          <p className="candidate-question-title">Week one</p>
          <p className="candidate-muted">{role.week_one}</p>
        </div>
      )}
      {role.required_skills && role.required_skills.length > 0 && (
        <div>
          <p className="candidate-question-title">Key skills</p>
          <div className="candidate-tag-grid">
            {role.required_skills.slice(0, 8).map((skill) => (
              <span key={skill} className="candidate-pill">{skill}</span>
            ))}
          </div>
        </div>
      )}
      {postedLabel && <p className="candidate-muted">{postedLabel}</p>}
      <div className="candidate-feed-actions">
        <button type="button" className="candidate-button" disabled={busy} onClick={onPass}>Pass</button>
        <button type="button" className="candidate-button" disabled={busy || count <= 1} onClick={onSkip}>Skip</button>
        <button type="button" className="candidate-button candidate-button-primary" disabled={busy} onClick={onApply}>
          {busy ? 'Opening...' : 'Apply'}
        </button>
      </div>
    </article>
  );
}

function formatPostedDate(value: string): string {
  const postedAt = new Date(value).getTime();
  if (Number.isNaN(postedAt)) return '';
  const days = Math.floor((Date.now() - postedAt) / (24 * 60 * 60 * 1000));
  if (days <= 0) return 'Posted today';
  return `Posted ${days} day${days === 1 ? '' : 's'} ago`;
}

function formatAppliedDate(value: string): string {
  const appliedAt = new Date(value).getTime();
  if (Number.isNaN(appliedAt)) return '';
  const days = Math.floor((Date.now() - appliedAt) / (24 * 60 * 60 * 1000));
  if (days <= 0) return 'Applied today';
  return `Applied ${days} day${days === 1 ? '' : 's'} ago`;
}

function SkillSearchSelect({
  label,
  selected,
  options,
  excluded,
  max,
  helperNote,
  onAdd,
  onRemove,
}: {
  label: string;
  selected: string[];
  options: string[];
  excluded: string[];
  max: number;
  helperNote: string;
  onAdd: (skill: string) => void;
  onRemove: (skill: string) => void;
}) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const selectedSet = new Set(selected);
  const excludedSet = new Set(excluded);
  const suggestions = normalizedQuery
    ? options
        .filter((skill) => skill.toLowerCase().includes(normalizedQuery))
        .filter((skill) => !selectedSet.has(skill) && !excludedSet.has(skill))
        .slice(0, 8)
    : [];
  const exactSuggestionExists = options.some((skill) => skill.toLowerCase() === normalizedQuery);
  const canAddCustom =
    normalizedQuery.length > 0 &&
    !exactSuggestionExists &&
    !selected.some((skill) => skill.toLowerCase() === normalizedQuery) &&
    !excluded.some((skill) => skill.toLowerCase() === normalizedQuery);

  return (
    <div className="candidate-field-group">
      <label className="candidate-label">{label} <span className="candidate-muted-inline">({selected.length}/{max})</span></label>
      <p className="candidate-muted">{helperNote}</p>
      {selected.length > 0 && (
        <div className="candidate-selected-skill-grid">
          {selected.map((skill) => (
            <button key={skill} type="button" className="candidate-selected-skill" onClick={() => onRemove(skill)}>
              {skill}<span aria-hidden="true">x</span>
            </button>
          ))}
        </div>
      )}
      {selected.length < max && (
        <>
          <input
            className="candidate-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${label.toLowerCase()}`}
          />
          {suggestions.length > 0 && (
            <div className="candidate-suggestion-box">
              {suggestions.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  className="candidate-suggestion"
                  onClick={() => {
                    onAdd(skill);
                    setQuery('');
                  }}
                >
                  {skill}
                </button>
              ))}
            </div>
          )}
          {canAddCustom && (
            <div className="candidate-suggestion-box">
              <button
                type="button"
                className="candidate-suggestion"
                onClick={() => {
                  onAdd(query.trim());
                  setQuery('');
                }}
              >
                Add &quot;{query.trim()}&quot;
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TagSelect({
  label,
  selected,
  options,
  max,
  onToggle,
}: {
  label: string;
  selected: string[];
  options: string[];
  max: number;
  onToggle: (value: string) => void;
}) {
  return (
    <div className="candidate-field-group">
      <label className="candidate-label">{label} <span className="candidate-muted-inline">({selected.length}/{max})</span></label>
      <div className="candidate-tag-grid">
        {options.map((option) => {
          const active = selected.includes(option);
          const disabled = !active && selected.length >= max;
          return (
            <button
              key={option}
              type="button"
              className={`candidate-chip ${active ? 'candidate-chip-active' : ''}`}
              disabled={disabled}
              onClick={() => onToggle(option)}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  inputClass,
  labelClass,
  type = 'text',
  placeholder,
  readOnly = false,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  inputClass: string;
  labelClass: string;
  type?: string;
  placeholder?: string;
  readOnly?: boolean;
  maxLength?: number;
}) {
  return (
    <div>
      <label className={labelClass}>{label}</label>
      <input
        className={inputClass}
        type={type}
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function Select({
  label,
  value,
  options,
  labels,
  onChange,
  inputClass,
  labelClass,
}: {
  label: string;
  value: string;
  options: string[];
  labels?: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  inputClass: string;
  labelClass: string;
}) {
  return (
    <div>
      <label className={labelClass}>{label}</label>
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>{labels?.find((item) => item.value === option)?.label ?? option}</option>
        ))}
      </select>
    </div>
  );
}
