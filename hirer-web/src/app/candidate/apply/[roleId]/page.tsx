'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';
import styles from '../../candidate.module.css';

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
const MCQ_QUESTION_COUNT = 9;
const VOICE_QUESTION_SECONDS = 120;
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

type Stage = 'auth' | 'profile' | 'role' | 'mcq' | 'voice' | 'done';
type McqAnswerMap = Record<string, 'A' | 'B' | 'C' | 'D'>;

interface RolePreview {
  id: string;
  title: string;
  category: string;
  week_one: string;
  work_preference: string;
  city: string;
  country: string;
  currency: string | null;
  salary_min: number | null;
  salary_max: number | null;
  required_skills: string[];
  pending_required_skills?: string[];
  voice_question: string | null;
}

interface McqQuestion {
  id: string;
  attempt_question_id?: string;
  display_order?: number;
  scenario_title?: string | null;
  scenario_context?: string | null;
  transition_text?: string | null;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
}

interface CandidateAssessmentStatus {
  id: string;
  voice_completed_at: string | null;
  voice_job_id: string | null;
  voice_failed: boolean | null;
  created_at: string;
}

interface ExistingApplication {
  id: string;
  status: string;
  candidate_yes: boolean | null;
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

function getErrorMessage(value: unknown, fallback: string): string {
  if (value && typeof value === 'object') {
    const error = value as { message?: string; error?: string };
    return error.error ?? error.message ?? fallback;
  }
  return fallback;
}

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

function normaliseScaleExperience(value: string | null | undefined): string {
  const text = (value ?? '').toLowerCase();
  if (!text) return '';
  if (text.includes('enterprise') || /[1-9]\d{3,}/.test(text)) return 'enterprise';
  if (text.includes('series b') || text.includes('series c') || /[1-9]\d{2}/.test(text)) return 'series_b';
  if (text.includes('series a') || text.includes('growth') || text.includes('startup') || /\d{2}/.test(text)) return 'growth';
  return 'early';
}

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export default function CandidateApplyPage() {
  const router = useRouter();
  const params = useParams<{ roleId: string }>();
  const searchParams = useSearchParams();
  const roleId = params.roleId;
  const sourcingLeadToken = searchParams.get('lead');

  const [stage, setStage] = useState<Stage>('auth');
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [profile, setProfile] = useState<CandidateProfileForm>(initialProfile);
  const [skills, setSkills] = useState<string[]>([]);
  const [role, setRole] = useState<RolePreview | null>(null);
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<McqQuestion[]>([]);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<McqAnswerMap>({});
  const [mcqStartedAt, setMcqStartedAt] = useState<number | null>(null);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [voiceFailed, setVoiceFailed] = useState(false);
  const [cvUploading, setCvUploading] = useState(false);
  const [cvExtractedMessage, setCvExtractedMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);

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

  const loadRole = useCallback(async () => {
    const { data, error: roleError } = await supabase
      .from('roles')
      .select('id,title,category,week_one,work_preference,city,country,currency,salary_min,salary_max,required_skills,pending_required_skills,voice_question')
      .eq('id', roleId)
      .single();

    if (roleError || !data) {
      throw new Error('Could not load this role. Confirm the link is correct and the role is still active.');
    }
    const roleRow = data as RolePreview;
    setRole({
      ...roleRow,
      required_skills: uniqueSkills([roleRow.required_skills, roleRow.pending_required_skills]),
    });
  }, [roleId]);

  useEffect(() => {
    let mounted = true;
    analytics.capture(ANALYTICS_EVENTS.candidateWebOpened, {
      role_id: roleId,
      app_area: 'candidate',
      source_page: 'candidate_apply',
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
        setSkills(FALLBACK_SKILLS);
        if (currentUserId) {
          analytics.identifyUser(currentUserId, { user_type: 'candidate', app_area: 'candidate' });
        }
        if (token) {
          if (currentUserId) await ensureCandidateProfile(currentUserId);
          setProfile((prev) => ({ ...prev, contact_email: currentAuthEmail || prev.contact_email }));
          const existingCandidate = await loadExistingProfile(currentAuthEmail);
          if (existingCandidate?.profile_complete === true) {
            await loadRole();
            setStage('role');
          } else {
            setStage('profile');
          }
        }

        const { data: skillRows } = await supabase
          .from('skills')
          .select('name')
          .order('name', { ascending: true })
          .limit(120);

        if (!mounted) return;
        const fetchedSkills = ((skillRows ?? []) as Array<{ name: string }>).map((row) => row.name);
        if (fetchedSkills.length > 0) setSkills(fetchedSkills);
      } catch (err) {
        if (mounted) setError(getErrorMessage(err, 'Could not load candidate access.'));
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => { mounted = false; };
  }, [ensureCandidateProfile, loadRole]);

  useEffect(() => {
    return () => {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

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

  useEffect(() => {
    if (stage !== 'mcq' || !assessmentId) return;

    const recordTabSwitch = async () => {
      setTabSwitchCount((count) => count + 1);
      try {
        const token = sessionToken ?? await refreshSessionToken();
        if (!token) return;
        await fetch(edgeFunctionUrl('mcq-tab-flag'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ role_id: roleId, assessment_id: assessmentId }),
        });
      } catch {
        // Non-fatal: the assessment can continue even if telemetry logging fails.
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void recordTabSwitch();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [assessmentId, refreshSessionToken, roleId, sessionToken, stage]);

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

  const handleAuth = async () => {
    setError(null);
    setBusy(true);
    try {
      if (authMode === 'signup') {
        analytics.capture(ANALYTICS_EVENTS.candidateSignupStarted, {
          role_id: roleId,
          app_area: 'candidate',
          source_page: 'candidate_apply_auth',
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
        throw new Error('Check your email to finish sign in, then return to this link.');
      }

      const signedInEmail = result.data.user?.email ?? email.trim();
      const signedInUserId = result.data.user?.id;
      if (signedInUserId) await ensureCandidateProfile(signedInUserId);
      if (signedInUserId) {
        analytics.identifyUser(signedInUserId, { user_type: 'candidate', app_area: 'candidate' });
        analytics.capture(
          authMode === 'signup' ? ANALYTICS_EVENTS.candidateSignupCompleted : ANALYTICS_EVENTS.candidateLoginCompleted,
          { user_id: signedInUserId, role_id: roleId, app_area: 'candidate', source_page: 'candidate_apply_auth' }
        );
      }
      setSessionToken(token);
      setAuthEmail(signedInEmail);
      setProfile((prev) => ({ ...prev, contact_email: signedInEmail }));
      const existingCandidate = await loadExistingProfile(signedInEmail);
      if (existingCandidate?.profile_complete === true) {
        await loadRole();
        setStage('role');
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

  const handleCvUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setCvExtractedMessage(null);
    setCvUploading(true);
    analytics.capture(ANALYTICS_EVENTS.candidateCvUploadStarted, {
      candidate_id: candidateId,
      role_id: roleId,
      app_area: 'candidate',
      source_page: 'candidate_apply_profile',
    });
    analytics.capture(ANALYTICS_EVENTS.candidateProfileExtractionStarted, {
      candidate_id: candidateId,
      role_id: roleId,
      app_area: 'candidate',
      source_page: 'candidate_apply_profile',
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
        role_id: roleId,
        app_area: 'candidate',
        source_page: 'candidate_apply_profile',
        completion_status: 'completed',
      });
      analytics.capture(ANALYTICS_EVENTS.candidateProfileExtractionCompleted, {
        candidate_id: candidateId,
        role_id: roleId,
        app_area: 'candidate',
        source_page: 'candidate_apply_profile',
        completion_status: 'completed',
      });
    } catch (err) {
      const message = getErrorMessage(err, CV_UPLOAD_ERROR);
      setError(message.includes('Failed to fetch') ? CV_UPLOAD_ERROR : message);
    } finally {
      setCvUploading(false);
    }
  };

  const saveProfile = async () => {
    setError(null);
    setBusy(true);
    try {
      const token = await requireToken();
      const duplicateSkill = profile.secondary_skills.find((skill) => profile.skills.includes(skill));
      if (duplicateSkill) throw new Error(`${duplicateSkill} is already selected as a primary skill.`);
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

      await loadRole();
      setStage('role');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save profile.'));
    } finally {
      setBusy(false);
    }
  };

  const loadMcq = useCallback(async (): Promise<Stage> => {
    const token = await requireToken();
    const res = await fetch(`${edgeFunctionUrl('mcq-assessment')}?role_id=${roleId}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await parseJson(res) as {
      assessment_id?: string;
      questions?: McqQuestion[];
      error?: string;
    } | null;

    if (res.status === 409) {
      const { data: existingAssessment } = await supabase
        .from('candidate_assessments_view')
        .select('id,voice_completed_at,voice_job_id,voice_failed,created_at')
        .eq('role_id', roleId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const assessment = existingAssessment as CandidateAssessmentStatus | null;
      if (assessment?.id && !assessment.voice_completed_at && (!assessment.voice_job_id || assessment.voice_failed === true)) {
        setAssessmentId(assessment.id);
        setVoiceFailed(assessment.voice_failed === true);
        return 'voice';
      }

      return 'done';
    }
    if (!res.ok || !body?.questions) {
      throw new Error(body?.error ?? 'Could not load assessment questions.');
    }

    setAssessmentId(body.assessment_id ?? null);
    setVoiceFailed(false);
    setQuestions(body.questions);
    setAnswers({});
    setTabSwitchCount(0);
    setMcqStartedAt(Date.now());
    analytics.capture(ANALYTICS_EVENTS.candidateAssessmentStarted, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: body.questions.length,
      app_area: 'candidate',
      source_page: 'candidate_apply',
    });
    analytics.capture(ANALYTICS_EVENTS.assessmentStarted, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: body.questions.length,
      app_area: 'candidate',
      source_page: 'candidate_apply',
    });
    return 'mcq';
  }, [candidateId, requireToken, roleId]);

  const markSourcingApplied = useCallback(async () => {
    if (!sourcingLeadToken) return;

    try {
      await fetch(edgeFunctionUrl('sourcing-track'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'applied', token: sourcingLeadToken, role_id: roleId }),
      });
    } catch (err) {
      console.warn('Could not record sourcing attribution:', err);
    }
  }, [roleId, sourcingLeadToken]);

  useEffect(() => {
    if (stage !== 'role' || !role || !sessionToken) return;

    let cancelled = false;
    (async () => {
      const { data: existingApplication } = await supabase
        .from('applications')
        .select('id,status,candidate_yes')
        .eq('role_id', roleId)
        .maybeSingle();

      const application = existingApplication as ExistingApplication | null;
      if (cancelled || application?.candidate_yes !== true) return;

      await markSourcingApplied();
      const nextStage = await loadMcq();
      if (!cancelled) setStage(nextStage);
    })().catch((err) => {
      if (!cancelled) setError(getErrorMessage(err, 'Could not resume assessment.'));
    });

    return () => { cancelled = true; };
  }, [loadMcq, markSourcingApplied, role, roleId, sessionToken, stage]);

  const applyToRole = async () => {
    setError(null);
    setBusy(true);
    try {
      const token = await requireToken();
      const { data: existingApplication } = await supabase
        .from('applications')
        .select('id,status,candidate_yes')
        .eq('role_id', roleId)
        .maybeSingle();

      const application = existingApplication as ExistingApplication | null;
      if (application?.candidate_yes === true) {
        await markSourcingApplied();
        const nextStage = await loadMcq();
        setStage(nextStage);
        return;
      }

      const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role_id: roleId, direction: 'yes' }),
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not apply to this role.'));
      analytics.capture(ANALYTICS_EVENTS.candidateRoleSwipedYes, {
        candidate_id: candidateId,
        role_id: roleId,
        app_area: 'candidate',
        source_page: 'candidate_apply',
      });
      await markSourcingApplied();
      const nextStage = await loadMcq();
      setStage(nextStage);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not apply to this role.'));
    } finally {
      setBusy(false);
    }
  };

  const submitMcq = async (answersOverride?: McqAnswerMap) => {
    setError(null);
    setBusy(true);
    try {
      const answersToSubmit = answersOverride ?? answers;
      if (!assessmentId) throw new Error('Assessment could not be started.');
      if (questions.some((question) => !answersToSubmit[question.id])) {
        throw new Error('Please answer every question before continuing.');
      }

      const token = await requireToken();
      const completionSeconds = Math.round((Date.now() - (mcqStartedAt ?? Date.now())) / 1000);
      const res = await fetch(edgeFunctionUrl('mcq-assessment'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          assessment_id: assessmentId,
          role_id: roleId,
          answers: answersToSubmit,
          completion_time_seconds: completionSeconds,
          question_times: {},
          screenshot_attempts: 0,
        }),
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not submit answers.'));
      analytics.capture(ANALYTICS_EVENTS.assessmentAnswerSubmitted, {
        candidate_id: candidateId,
        role_id: roleId,
        question_count: questions.length,
        assessment_duration_seconds: completionSeconds,
        completion_status: 'mcq_completed',
        app_area: 'candidate',
        source_page: 'candidate_apply',
      });
      setStage('voice');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not submit answers.'));
    } finally {
      setBusy(false);
    }
  };

  const startRecording = async () => {
    setError(null);
    setAudioBlob(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Browser audio recording is not supported here. Please use Chrome or Safari.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setAudioBlob(blob);
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not start recording.'));
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const submitVoice = async () => {
    setError(null);
    setBusy(true);
    try {
      if (!assessmentId) throw new Error('Assessment ID is missing.');
      if (!audioBlob) throw new Error('Record your answer before submitting.');
      setVoiceFailed(false);
      const token = await requireToken();
      const file = new File([audioBlob], 'voice.webm', { type: audioBlob.type || 'audio/webm' });
      const formData = new FormData();
      formData.append('audio', file);
      formData.append('role_id', roleId);
      formData.append('assessment_id', assessmentId);

      const res = await fetch(edgeFunctionUrl('voice-upload'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const body = await parseJson(res);
      if (!res.ok) throw new Error(getErrorMessage(body, 'Could not upload voice response.'));
      analytics.capture(ANALYTICS_EVENTS.candidateAssessmentCompleted, {
        candidate_id: candidateId,
        role_id: roleId,
        question_count: questions.length,
        completion_status: 'completed',
        app_area: 'candidate',
        source_page: 'candidate_apply',
      });
      analytics.capture(ANALYTICS_EVENTS.assessmentCompleted, {
        candidate_id: candidateId,
        role_id: roleId,
        question_count: questions.length,
        completion_status: 'completed',
        app_area: 'candidate',
        source_page: 'candidate_apply',
      });
      setStage('done');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not upload voice response.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    setBusy(true);
    try {
      stopRecording();
      await supabase.auth.signOut();
      analytics.reset();
      setSessionToken(null);
      setAuthEmail('');
      setEmail('');
      setPassword('');
      setAudioBlob(null);
      setStage('auth');
      router.refresh();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not sign out.'));
    } finally {
      setBusy(false);
    }
  };

  const buttonClass = 'candidate-button candidate-button-primary';
  const inputClass = 'candidate-input';
  const labelClass = 'candidate-label';

  if (loading) {
    return <Shell><p className="text-sm text-gray-500">Loading private beta link...</p></Shell>;
  }

  return (
    <Shell signedInEmail={authEmail} onSignOut={handleSignOut} busy={busy}>
      <div className="candidate-header">
        <p className="candidate-eyebrow">Candidate assessment</p>
        <h1 className="candidate-title">Complete your CutTheCrap assessment</h1>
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
              <Select label="Scale" value={profile.scale_experience} options={SCALE_OPTIONS.map((item) => item.value)} labels={SCALE_OPTIONS} onChange={(value) => setProfile({ ...profile, scale_experience: value })} inputClass={inputClass} labelClass={labelClass} />
              <Select label="Leadership level" value={profile.leadership_level} options={LEADERSHIP_LEVEL_OPTIONS.map((item) => item.value)} labels={LEADERSHIP_LEVEL_OPTIONS} onChange={(value) => setProfile({ ...profile, leadership_level: value })} inputClass={inputClass} labelClass={labelClass} />
              <Select label="Career trajectory" value={profile.trajectory_level} options={TRAJECTORY_LEVEL_OPTIONS.map((item) => item.value)} labels={TRAJECTORY_LEVEL_OPTIONS} onChange={(value) => setProfile({ ...profile, trajectory_level: value })} inputClass={inputClass} labelClass={labelClass} />
            </div>

            <div className="candidate-form-section">
              <div className="candidate-section-head">
                <div>
                  <p className="candidate-question-title">Domain experience</p>
                  <p className="candidate-muted">Industries or product domains where you have hands-on experience.</p>
                </div>
                {profile.domain_experience.length < MAX_DOMAIN_EXPERIENCE && (
                  <button type="button" className="candidate-button candidate-button-compact" onClick={() => setProfile({ ...profile, domain_experience: [...profile.domain_experience, { domain: 'saas', years: 1 }] })}>Add domain</button>
                )}
              </div>
              <div className="candidate-entry-list">
                {profile.domain_experience.map((entry, index) => (
                  <div key={index} className="candidate-entry-row">
                    <Select label={`Domain ${index + 1}`} value={entry.domain} options={DOMAIN_OPTIONS.map((item) => item.value)} labels={DOMAIN_OPTIONS} onChange={(value) => updateDomainExperience(index, { domain: value })} inputClass={inputClass} labelClass={labelClass} />
                    <Field label="Years" value={entry.years > 0 ? String(entry.years) : ''} onChange={(value) => updateDomainExperience(index, { years: Number.parseFloat(value) || 0 })} inputClass={inputClass} labelClass={labelClass} type="number" />
                    <button type="button" className="candidate-button candidate-remove-button" onClick={() => setProfile({ ...profile, domain_experience: profile.domain_experience.filter((_, entryIndex) => entryIndex !== index) })}>Remove</button>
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

      {stage === 'role' && role && (
        <section className="candidate-section">
          <div className="candidate-role-card">
            <p className="candidate-kicker">{role.category}</p>
            <h2 className="candidate-subtitle">{role.title}</h2>
            <p className="candidate-muted">{role.week_one}</p>
            <div className="candidate-meta-row">
              <span className="candidate-pill">{role.work_preference}</span>
              <span className="candidate-pill">{role.city}, {role.country}</span>
              {role.salary_min && role.salary_max && (
                <span className="candidate-pill">{role.currency ?? ''} {role.salary_min}-{role.salary_max}</span>
              )}
            </div>
            <div className="candidate-meta-row">
              {role.required_skills.map((skill) => <span key={skill} className="candidate-pill candidate-pill-accent">{skill}</span>)}
            </div>
          </div>

          <div className="candidate-voice-card" style={{ marginTop: '20px' }}>
            <p className="candidate-question-title">Before you start</p>
            <p className="candidate-muted" style={{ marginTop: '8px', lineHeight: '1.6' }}>
              The assessment has two parts:
            </p>
            <ul style={{ margin: '12px 0', paddingLeft: '20px', fontSize: '14px', color: '#374151', lineHeight: '1.8' }}>
              <li><strong>Multiple choice questions</strong> — {questions.length || MCQ_QUESTION_COUNT} sequential questions, 90 seconds each. Stay focused because later questions may build on earlier ones.</li>
              <li><strong>Voice response</strong> — One question, 90-120 seconds to answer. Recording stops automatically at 120 seconds. One attempt only, no re-recording.</li>
            </ul>
            <p className="candidate-muted" style={{ marginTop: '12px', lineHeight: '1.6' }}>
              <strong>What we monitor:</strong> Tab switches are detected and logged. The hirer can see if you left the page during the assessment. Stay on this tab throughout.
            </p>
            <p className="candidate-muted" style={{ marginTop: '12px', lineHeight: '1.6' }}>
              <strong>Tips:</strong> Close other tabs. Find a quiet spot for the voice part. Answer honestly — there are no trick questions. Your identity stays hidden until both sides say yes.
            </p>
          </div>

          <button type="button" className={buttonClass} disabled={busy} onClick={applyToRole} style={{ marginTop: '16px' }}>
            {busy ? 'Applying...' : 'I understand — start assessment'}
          </button>
        </section>
      )}

      {stage === 'mcq' && (
        <section className="candidate-section">
          <McqFlow
            questions={questions}
            answers={answers}
            setAnswers={setAnswers}
            tabSwitchCount={tabSwitchCount}
            roleId={roleId}
            candidateId={candidateId}
            onComplete={submitMcq}
            busy={busy}
          />
        </section>
      )}

      {stage === 'voice' && (
        <section className="candidate-section">
          <VoiceFlow
            voiceQuestion={role?.voice_question ?? 'Tell us about a relevant project you worked on and the impact it had.'}
            recording={recording}
            audioBlob={audioBlob}
            voiceFailed={voiceFailed}
            busy={busy}
            onStartRecording={startRecording}
            onStopRecording={stopRecording}
            onSubmit={submitVoice}
          />
        </section>
      )}

      {stage === 'done' && (
        <section className="candidate-done">
          <h2 className="candidate-subtitle">Assessment submitted</h2>
          <p className="candidate-muted">
            You will only be revealed if both you and the hirer are interested.
          </p>
        </section>
      )}
    </Shell>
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
    { key: 'auth', label: 'Auth' },
    { key: 'profile', label: 'Profile' },
    { key: 'role', label: 'Role' },
    { key: 'mcq', label: 'MCQ' },
    { key: 'voice', label: 'Voice' },
    { key: 'done', label: 'Done' },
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

// ---------------------------------------------------------------------------
// MCQ Flow — one question at a time with per-question timer (90s)
// ---------------------------------------------------------------------------

const SECONDS_PER_QUESTION = 90;

function McqFlow({
  questions,
  answers,
  setAnswers,
  tabSwitchCount,
  roleId,
  candidateId,
  onComplete,
  busy,
}: {
  questions: McqQuestion[];
  answers: McqAnswerMap;
  setAnswers: React.Dispatch<React.SetStateAction<McqAnswerMap>>;
  tabSwitchCount: number;
  roleId: string;
  candidateId: string | null;
  onComplete: (answersOverride?: McqAnswerMap) => void;
  busy: boolean;
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [timeLeft, setTimeLeft] = useState(SECONDS_PER_QUESTION);

  // Per-question timer
  useEffect(() => {
    if (!questions[currentIndex]) return;
    analytics.capture(ANALYTICS_EVENTS.candidateAssessmentQuestionViewed, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: questions.length,
      step_name: `question_${currentIndex + 1}`,
      app_area: 'candidate',
      source_page: 'candidate_assessment',
    });
    analytics.capture(ANALYTICS_EVENTS.assessmentQuestionServed, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: questions.length,
      step_name: `question_${currentIndex + 1}`,
      app_area: 'candidate',
      source_page: 'candidate_assessment',
    });
    setTimeLeft(SECONDS_PER_QUESTION);
    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          // Auto-advance on timeout
          setTimeout(() => {
            if (currentIndex + 1 < questions.length) {
              setCurrentIndex((i) => i + 1);
            } else {
              onComplete();
            }
          }, 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [candidateId, currentIndex, questions.length, roleId]);

  const handleAnswer = (questionId: string, letter: 'A' | 'B' | 'C' | 'D') => {
    const nextAnswers = { ...answers, [questionId]: letter };
    setAnswers(nextAnswers);
    analytics.capture(ANALYTICS_EVENTS.candidateAssessmentAnswerSubmitted, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: questions.length,
      step_name: `question_${currentIndex + 1}`,
      app_area: 'candidate',
      source_page: 'candidate_assessment',
    });
    analytics.capture(ANALYTICS_EVENTS.assessmentAnswerSubmitted, {
      candidate_id: candidateId,
      role_id: roleId,
      question_count: questions.length,
      step_name: `question_${currentIndex + 1}`,
      app_area: 'candidate',
      source_page: 'candidate_assessment',
    });
    // Auto-advance after selection
    setTimeout(() => {
      if (currentIndex + 1 < questions.length) {
        setCurrentIndex((i) => i + 1);
      } else {
        onComplete(nextAnswers);
      }
    }, 300);
  };

  if (questions.length === 0) return null;
  const question = questions[currentIndex];
  if (!question) return null;

  const timerColor = timeLeft <= 15 ? '#dc2626' : timeLeft <= 30 ? '#f59e0b' : '#111827';

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <span className="candidate-muted">{currentIndex + 1} / {questions.length}</span>
        <span style={{ fontSize: '20px', fontWeight: 700, color: timerColor }}>{timeLeft}s</span>
      </div>

      {/* Timer bar */}
      <div style={{ height: '4px', background: '#f3f4f6', borderRadius: '2px', marginBottom: '24px' }}>
        <div style={{ height: '4px', borderRadius: '2px', backgroundColor: timerColor, width: `${(timeLeft / SECONDS_PER_QUESTION) * 100}%`, transition: 'width 1s linear' }} />
      </div>

      {tabSwitchCount > 0 && (
        <div className="candidate-alert" role="alert">
          Tab switch detected ({tabSwitchCount}). This is logged.
        </div>
      )}

      <div className="candidate-question-card">
        <p className="candidate-question-title">{question.question_text}</p>
        <div className="candidate-grid candidate-grid-2" style={{ marginTop: '16px' }}>
          {(['A', 'B', 'C', 'D'] as const).map((letter) => {
            const option = question[`option_${letter.toLowerCase()}` as keyof McqQuestion] as string;
            return (
              <button
                key={letter}
                type="button"
                onClick={() => handleAnswer(question.id, letter)}
                className={`candidate-option ${answers[question.id] === letter ? 'candidate-option-selected' : ''}`}
                disabled={busy}
              >
                <strong>{letter}.</strong> {option}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Voice Flow — "I'm ready" gate → show question → record → submit (one try)
// ---------------------------------------------------------------------------

function VoiceFlow({
  voiceQuestion,
  recording,
  audioBlob,
  voiceFailed,
  busy,
  onStartRecording,
  onStopRecording,
  onSubmit,
}: {
  voiceQuestion: string;
  recording: boolean;
  audioBlob: Blob | null;
  voiceFailed: boolean;
  busy: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onSubmit: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [voiceTimeLeft, setVoiceTimeLeft] = useState(VOICE_QUESTION_SECONDS);
  const autoStoppedRef = useRef(false);

  useEffect(() => {
    if (!recording) return;
    setVoiceTimeLeft(VOICE_QUESTION_SECONDS);
  }, [recording]);

  useEffect(() => {
    if (!recording) return;

    const interval = window.setInterval(() => {
      setVoiceTimeLeft((previous) => Math.max(previous - 1, 0));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [recording]);

  useEffect(() => {
    if (!recording) {
      autoStoppedRef.current = false;
      return;
    }

    if (voiceTimeLeft === 0 && !autoStoppedRef.current) {
      autoStoppedRef.current = true;
      onStopRecording();
    }
  }, [onStopRecording, recording, voiceTimeLeft]);

  const voiceTimerColor = voiceTimeLeft <= 15 ? '#dc2626' : voiceTimeLeft <= 30 ? '#f59e0b' : '#111827';

  if (!ready) {
    return (
      <div>
        <h2 className="candidate-subtitle">Voice response</h2>
        {voiceFailed && (
          <div className="candidate-alert candidate-alert-warning" role="alert" style={{ marginBottom: '16px' }}>
            Your previous voice recording could not be processed because of a technical issue. This will not count against you. Please record your answer again.
          </div>
        )}
        <div className="candidate-voice-card">
          <p className="candidate-question-title">Next: one voice question</p>
          <p className="candidate-muted" style={{ marginTop: '12px' }}>
            You will be asked one question. Speak naturally for 90-120 seconds.
            Recording stops automatically at 120 seconds. There is only one attempt — no re-recording.
          </p>
          <p className="candidate-muted" style={{ marginTop: '8px' }}>
            The hirer sees the transcript, not your audio. Take a breath, then press the button when you are ready.
          </p>
        </div>
        <button
          type="button"
          className="candidate-button candidate-button-primary"
          onClick={() => setReady(true)}
          style={{ marginTop: '16px' }}
        >
          I&apos;m ready
        </button>
      </div>
    );
  }

  return (
    <div>
      <h2 className="candidate-subtitle">Voice response</h2>
      {(recording || audioBlob) && (
        <div className="candidate-voice-card">
          <p className="candidate-muted" style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '8px' }}>Your question</p>
          <p className="candidate-question-title">{voiceQuestion}</p>
        </div>
      )}

      {recording && (
        <div style={{ marginTop: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span className="candidate-muted">Recording</span>
            <span style={{ fontSize: '20px', fontWeight: 700, color: voiceTimerColor }}>{voiceTimeLeft}s</span>
          </div>
          <div style={{ height: '4px', background: '#f3f4f6', borderRadius: '2px' }}>
            <div style={{ height: '4px', borderRadius: '2px', backgroundColor: voiceTimerColor, width: `${(voiceTimeLeft / VOICE_QUESTION_SECONDS) * 100}%`, transition: 'width 1s linear' }} />
          </div>
        </div>
      )}

      {!audioBlob && !submitted && (
        <div style={{ marginTop: recording ? '16px' : 0 }}>
          {!recording ? (
            <button type="button" className="candidate-button candidate-button-primary" onClick={onStartRecording}>
              Start recording and show question
            </button>
          ) : (
            <button type="button" className="candidate-button candidate-button-danger" onClick={onStopRecording}>
              Stop recording
            </button>
          )}
        </div>
      )}

      {audioBlob && !submitted && (
        <div style={{ marginTop: '16px' }}>
          <p className="candidate-success-text">Recording captured. Submit your response below.</p>
          <button
            type="button"
            className="candidate-button candidate-button-primary"
            disabled={busy}
            onClick={() => { setSubmitted(true); onSubmit(); }}
            style={{ marginTop: '8px' }}
          >
            {busy ? 'Uploading...' : 'Submit voice response'}
          </button>
        </div>
      )}

      {submitted && (
        <p className="candidate-success-text" style={{ marginTop: '16px' }}>Voice response submitted.</p>
      )}
    </div>
  );
}
