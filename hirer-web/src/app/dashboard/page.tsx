'use client';
/**
 * CutTheCrap Hirer Dashboard — UI Spec v1.1
 *
 * Three-column layout: Roles | Review Feed | Matches
 * Focus/Scan mode toggle. Candidate detail on click.
 * Pass / Skip / Shortlist actions.
 *
 * Requirements: 12.1-12.7, 14.3, 20.1-20.3, 38
 */
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';
import { computeGhostNudge } from '@/hooks/useGhostNudge';
import { useQueueRealtime } from '@/hooks/useQueueRealtime';
import { MatchMoment } from '@/components/animations/MatchMoment';
import { useShortlistFly, usePassAnimation, useSkipAnimation, useNextCardSlideUp } from '@/components/animations/ShortlistFly';
import ShareMatchesSlideOver, { type ShareableMatch } from '@/components/ShareMatchesSlideOver';
import OutreachComposeModal from '@/components/OutreachComposeModal';
import VerdictDetailSlideOver from '@/components/VerdictDetailSlideOver';
import NotificationBell from '@/components/NotificationBell';
import MatchDetailSlideOver from '@/components/MatchDetailSlideOver';
import AskAgentOverlay from '@/components/AskAgentOverlay';

const supabase = createClient();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface Role {
  id: string;
  title: string;
  posted_at: string;
  expires_at: string;
  is_active: boolean;
  repost_count: number;
  repost_cooldown_until: string | null;
  last_hirer_review_at: string | null;
  ghost_job_suspected: boolean;
  _waiting_count: number;
  _match_count: number;
  _shortlisted_count: number;
  _skipped_count: number;
  _sourcing_campaign: {
    status: string;
    leads_found_count: number;
    outreach_sent_count: number;
    clicked_count: number;
    applied_count: number;
  } | null;
}

type EvidenceMatch = {
  concept?: string;
  role_skill?: string;
  source?: string;
  raw?: string;
  confidence?: number;
  structured?: boolean;
};

type RequirementEvidenceScore = {
  requirement?: string;
  source?: string;
  strength?: 'strong' | 'moderate' | 'weak' | 'none' | string;
  score?: number | null;
};

type ScoreReasoning = {
  skills?: {
    evidence_matches?: EvidenceMatch[];
    requirement_evidence_score?: number;
    production_evidence_score?: number;
    required_matched?: string[];
    required_count?: number;
  };
  ai_requirement_evidence_shadow_score?: {
    requirement_count?: number;
    requirement_scores?: RequirementEvidenceScore[];
  } | null;
};

interface ReviewCandidate {
  queue_id: string;
  candidate_id: string;
  rank: number | null;
  first_name: string | null;
  candidate_yes: boolean;
  application_id: string;
  skills_overlap_count: number;
  skills: string[];
  secondary_skills: string[];
  years_experience: string;
  city: string;
  work_preference: string;
  mcq_score: number | null;
  voice_summary: string | null;
  voice_score: number | null;
  raw_transcript: string | null;
  filler_word_ratio: number | null;
  profile_completeness: number | null;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  scale_experience: string | null;
  integrity_score: string | null;
  structured_fit_score: number | null;
  score_domain_relevance: number | null;
  score_scale_match: number | null;
  score_skills_depth: number | null;
  score_seniority_signals: number | null;
  score_trajectory: number | null;
  score_reasoning: ScoreReasoning | null;
  status: 'unreviewed' | 'skipped' | 'shortlisted' | 'passed';
  mcq_breakdown: Array<{question_text: string; option_a: string; option_b: string; option_c: string; option_d: string; correct_answer: string; candidate_answer: string | null; is_correct: boolean; points_awarded: number; points_possible: number}> | null;
  decision_id: string | null;
  tab_flag_count: number;
  speed_flagged: boolean;
  screenshot_attempts: number;
}

interface MatchRecord {
  id: string;
  matched_at: string;
  candidate_first_name: string;
  candidate_last_initial: string;
  relay_email: string | null;
  role_title: string;
  role_id?: string;
  match_pct?: number | null;
  skills: string[];
  outreach_status: 'not_contacted' | 'outreach_sent' | 'replied';
  outreach_sent_at: string | null;
  replied_at: string | null;
}

interface VerdictSummary {
  recommend: number;
  pass: number;
  note_only: number;
  details: Array<{ reviewer_email: string; verdict: string | null; note: string | null; updated_at: string }>;
}

type ViewMode = 'focus' | 'scan';
type ScanFilter = 'all' | 'skipped' | 'shortlisted';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function isEarlyCareer(yearsExperience: string | null | undefined): boolean {
  const years = (yearsExperience ?? '').toLowerCase();
  return years.includes('0-2') || years.includes('entry') || years.includes('junior');
}

function getEvidenceLabel(c: ReviewCandidate): { label: string; helper: string; color: string; bg: string; border: string } {
  const skills = c.skills_overlap_count ?? 0;
  const mcq = c.mcq_score ?? 0;
  const earlyCareer = isEarlyCareer(c.years_experience);

  if (earlyCareer && skills >= 2) {
    return {
      label: 'Stretch evidence',
      helper: 'Relevant signals, earlier career',
      color: '#92400E',
      bg: '#FFFBEB',
      border: '#FDE68A',
    };
  }

  if ((skills >= 5 && mcq >= 85) || (skills >= 4 && mcq >= 95)) {
    return {
      label: 'Strong evidence',
      helper: 'Strong role signals',
      color: '#047857',
      bg: '#ECFDF5',
      border: '#A7F3D0',
    };
  }

  if (skills >= 3 && mcq >= 75) {
    return {
      label: 'Good evidence',
      helper: 'Worth reviewing',
      color: '#0F766E',
      bg: '#F0FDFA',
      border: '#99F6E4',
    };
  }

  if (skills >= 2 || mcq >= 75) {
    return {
      label: 'Needs review',
      helper: 'Some matching signals',
      color: '#92400E',
      bg: '#FFFBEB',
      border: '#FDE68A',
    };
  }

  return {
    label: 'Manual review',
    helper: 'Limited captured evidence',
    color: '#4B5563',
    bg: '#F9FAFB',
    border: '#E5E7EB',
  };
}

function getQueuePosition(candidate: ReviewCandidate, queue: ReviewCandidate[]): number | string {
  if (candidate.rank != null && candidate.rank > 0) return candidate.rank;
  const index = queue.findIndex((q) => q.queue_id === candidate.queue_id);
  return index >= 0 ? index + 1 : '—';
}

function normaliseEvidenceKey(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[._/]+/g, ' ')
    .replace(/[^a-z0-9+#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPercent(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return `${Math.round(value * 100)}%`;
}

function evidenceSourceLabel(source?: string): string {
  switch (source) {
    case 'primary_skill':
      return 'Primary skill';
    case 'pending_primary_skill':
      return 'Pending primary skill';
    case 'secondary_skill':
      return 'Secondary skill';
    case 'pending_secondary_skill':
      return 'Pending secondary skill';
    case 'extracted_project':
      return 'Project/CV evidence';
    case 'experience_timeline':
      return 'Experience timeline';
    case 'voice_summary':
    case 'voice_transcript':
      return 'Voice mention';
    default:
      return source ? source.replace(/_/g, ' ') : 'Captured evidence';
  }
}

function getEvidenceStatus(match?: EvidenceMatch): { label: string; color: string; bg: string; border: string } {
  if (!match) {
    return { label: 'Missing', color: '#6B7280', bg: '#F9FAFB', border: '#E5E7EB' };
  }

  if (match.source === 'voice_summary' || match.source === 'voice_transcript') {
    return { label: 'Weak', color: '#92400E', bg: '#FFFBEB', border: '#FDE68A' };
  }

  const confidence = match.confidence ?? 0;
  if (confidence >= 0.9 || match.structured) {
    return { label: 'Confirmed', color: '#047857', bg: '#ECFDF5', border: '#A7F3D0' };
  }
  if (confidence >= 0.6) {
    return { label: 'Supported', color: '#0F766E', bg: '#F0FDFA', border: '#99F6E4' };
  }
  return { label: 'Weak', color: '#92400E', bg: '#FFFBEB', border: '#FDE68A' };
}

function findRequirementEvidence(candidate: ReviewCandidate, roleSkill: string): EvidenceMatch | undefined {
  const target = normaliseEvidenceKey(roleSkill);
  const matches = candidate.score_reasoning?.skills?.evidence_matches ?? [];

  return (
    matches.find((match) => normaliseEvidenceKey(match.role_skill) === target) ??
    matches.find((match) => normaliseEvidenceKey(match.concept) === target) ??
    matches.find((match) => normaliseEvidenceKey(match.raw) === target)
  );
}

function getRequirementEvidenceRows(candidate: ReviewCandidate, requiredSkills: string[]) {
  return requiredSkills.map((skill) => {
    const match = findRequirementEvidence(candidate, skill);
    return {
      skill,
      match,
      status: getEvidenceStatus(match),
    };
  });
}

function getRequirementCoverageSummary(candidate: ReviewCandidate, requiredSkills: string[]) {
  const factScores = candidate.score_reasoning?.ai_requirement_evidence_shadow_score?.requirement_scores ?? [];
  const factRequirementCount = candidate.score_reasoning?.ai_requirement_evidence_shadow_score?.requirement_count ?? 0;

  if (factScores.length > 0 || factRequirementCount > 0) {
    const total = Math.max(requiredSkills.length, factScores.length, factRequirementCount);
    const foundScores = factScores.filter((fact) => {
      const score = Number(fact.score ?? 0);
      return fact.source !== 'none' && fact.strength !== 'none' && score > 0;
    });
    const strong = foundScores.filter((fact) => fact.strength === 'strong').length;
    const partial = foundScores.length - strong;
    return {
      total,
      found: foundScores.length,
      strong,
      partial,
      missing: Math.max(0, total - foundScores.length),
    };
  }

  const rows = getRequirementEvidenceRows(candidate, requiredSkills);
  const strong = rows.filter((row) => row.status.label === 'Confirmed').length;
  const partial = rows.filter((row) => row.match && row.status.label !== 'Confirmed').length;
  const found = strong + partial;

  return {
    total: rows.length,
    found,
    strong,
    partial,
    missing: Math.max(0, rows.length - found),
  };
}

function formatCoverageCount(summary: ReturnType<typeof getRequirementCoverageSummary>): string {
  if (summary.total === 0) return '—';
  return `${summary.found}/${summary.total}`;
}

function formatCoverageBreakdown(summary: ReturnType<typeof getRequirementCoverageSummary>): string {
  if (summary.total === 0) return 'No requirements captured';
  return `${summary.strong} strong · ${summary.partial} partial · ${summary.missing} missing`;
}

function truncateEvidenceText(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (text.length <= 120) return text;
  return `${text.slice(0, 117).trim()}...`;
}

function expiryText(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const days = Math.floor(diff / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diff % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  return `${days}d ${hours}h remaining`;
}

function expiryProgress(postedAt: string, expiresAt: string): number {
  const total = new Date(expiresAt).getTime() - new Date(postedAt).getTime();
  const elapsed = Date.now() - new Date(postedAt).getTime();
  return Math.min(Math.max(elapsed / total, 0), 1);
}

function isUnder2Days(expiresAt: string): boolean {
  return (new Date(expiresAt).getTime() - Date.now()) < 2 * 24 * 60 * 60 * 1000;
}

// Voice response section — truncated with ellipsis, full text in detail view
function VoiceResponseSection({ transcript }: { transcript: string }) {
  return (
    <div className="py-4" style={{ borderBottom: '0.5px solid var(--border)' }}>
      <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 m-0 mb-3">Voice Response</p>
      <div style={{ borderLeft: '2px solid rgba(15,155,142,0.2)', paddingLeft: '12px' }}>
        <p
          className="text-[13px] text-gray-600 m-0 italic voice-clamp"
          data-expanded="false"
          style={{ lineHeight: '1.6' }}
        >
          &ldquo;{transcript}&rdquo;
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------
export default function DashboardPage() {
  const [hirerId, setHirerId] = useState<string | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [queue, setQueue] = useState<ReviewCandidate[]>([]);
  const [reviewedCount, setReviewedCount] = useState(0); // tracks how many candidates have been reviewed this session
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingApproval, setPendingApproval] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roleSkills, setRoleSkills] = useState<{ required: string[]; niceToHave: string[] }>({ required: [], niceToHave: [] });
  const [roleDetail, setRoleDetail] = useState<{
    weights: Record<string, number>;
    experience_needed: string | null;
    scale_requirement: string | null;
    leadership_requirement: string | null;
    trajectory_requirement: string | null;
    private_job_context: string | null;
  } | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('focus');
  const [scanFilter, setScanFilter] = useState<ScanFilter>('all');
  const [detailCandidate, setDetailCandidate] = useState<ReviewCandidate | null>(null);
  const [repostConfirmRoleId, setRepostConfirmRoleId] = useState<string | null>(null);
  const [closeConfirmRoleId, setCloseConfirmRoleId] = useState<string | null>(null);
  const [pastCandidatesCount, setPastCandidatesCount] = useState(0);

  // Match-sharing state
  const [shareOpen, setShareOpen] = useState(false);
  const [verdictSummaries, setVerdictSummaries] = useState<Record<string, VerdictSummary>>({});
  const [verdictSlideOverMatch, setVerdictSlideOverMatch] = useState<MatchRecord | null>(null);

  // Missed matches (happened while hirer was offline)
  const [missedMatchCount, setMissedMatchCount] = useState(0);

  // Role search
  const [roleSearch, setRoleSearch] = useState('');

  // Matches search
  const [matchSearch, setMatchSearch] = useState('');

  // Sort toggles
  const [roleSort, setRoleSort] = useState<'newest' | 'expiring'>('newest');
  const [matchSort, setMatchSort] = useState<'newest' | 'status'>('newest');

  // Outreach compose modal
  const [outreachMatch, setOutreachMatch] = useState<MatchRecord | null>(null);

  // Match detail slide-over
  const [matchDetailMatch, setMatchDetailMatch] = useState<MatchRecord | null>(null);

  // Optimistic match celebration (shown immediately from shortlist action)
  const [optimisticMatch, setOptimisticMatch] = useState<{ name: string; roleTitle: string } | null>(null);

  // Animation hooks
  const { cardRef: shortlistCardRef, triggerFly } = useShortlistFly();
  const { cardRef: passCardRef, triggerPass } = usePassAnimation();
  const { cardRef: skipCardRef, triggerSkip } = useSkipAnimation();
  const { nextCardRef, triggerSlideUp } = useNextCardSlideUp();

  // Realtime: refetch queue when new candidates arrive
  useQueueRealtime(selectedRoleId, {
    onNewCandidate: () => { if (selectedRoleId) fetchQueue(selectedRoleId); },
    onQueueChange: () => { if (selectedRoleId) fetchQueue(selectedRoleId); },
  });

  // -------------------------------------------------------------------------
  // Data fetching
  // -------------------------------------------------------------------------
  const fetchRoles = useCallback(async (hId: string) => {
    const { data: rolesData } = await supabase
      .from('roles')
      .select('id,title,posted_at,expires_at,is_active,repost_count,repost_cooldown_until,last_hirer_review_at,ghost_job_suspected')
      .eq('hirer_id', hId)
      .order('is_active', { ascending: false })
      .order('posted_at', { ascending: false });

    const enriched = await Promise.all((rolesData ?? []).map(async (role) => {
      const [{ count: waiting }, { count: matched }, { data: sourcingCampaign }] = await Promise.all([
        supabase.from('review_queue').select('id', { count: 'exact', head: true }).eq('role_id', role.id).eq('hirer_reviewed', false),
        supabase.from('matches').select('id', { count: 'exact', head: true }).eq('role_id', role.id),
        supabase
          .from('sourcing_campaigns')
          .select('status,leads_found_count,outreach_sent_count,clicked_count,applied_count')
          .eq('role_id', role.id)
          .maybeSingle(),
      ]);
      return {
        ...role,
        _waiting_count: waiting ?? 0,
        _match_count: matched ?? 0,
        _shortlisted_count: 0,
        _skipped_count: 0,
        _sourcing_campaign: sourcingCampaign ?? null,
      };
    }));

    setRoles(enriched as Role[]);
    return enriched as Role[];
  }, []);

  const fetchQueue = useCallback(async (roleId: string, currentHirerId?: string | null) => {
    const { data: roleData } = await supabase
      .from('roles')
      .select('required_skills,pending_required_skills,nice_to_have_skills,pending_nice_to_have_skills,experience_needed,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory,scale_requirement,leadership_requirement,trajectory_requirement,private_job_context')
      .eq('id', roleId)
      .single();

    if (roleData) {
      const requiredSkills = [
        ...((roleData.required_skills ?? []) as string[]),
        ...(((roleData as Record<string, unknown>).pending_required_skills ?? []) as string[]),
      ];
      const niceToHaveSkills = [
        ...((roleData.nice_to_have_skills ?? []) as string[]),
        ...(((roleData as Record<string, unknown>).pending_nice_to_have_skills ?? []) as string[]),
      ];
      setRoleSkills({
        required: requiredSkills,
        niceToHave: niceToHaveSkills,
      });
      setRoleDetail({
        weights: {
          domain_relevance: (roleData as Record<string, unknown>).weight_domain_relevance as number ?? 25,
          scale_match: (roleData as Record<string, unknown>).weight_scale_match as number ?? 20,
          skills_depth: (roleData as Record<string, unknown>).weight_skills_depth as number ?? 25,
          seniority_signals: (roleData as Record<string, unknown>).weight_seniority_signals as number ?? 15,
          trajectory: (roleData as Record<string, unknown>).weight_trajectory as number ?? 15,
        },
        experience_needed: (roleData as Record<string, unknown>).experience_needed as string | null ?? null,
        scale_requirement: (roleData as Record<string, unknown>).scale_requirement as string | null ?? null,
        leadership_requirement: (roleData as Record<string, unknown>).leadership_requirement as string | null ?? null,
        trajectory_requirement: (roleData as Record<string, unknown>).trajectory_requirement as string | null ?? null,
        private_job_context: (roleData as Record<string, unknown>).private_job_context as string | null ?? null,
      });
    }

    const { data: queueData } = await supabase
      .from('review_queue')
      .select('id,candidate_id,rank,skills_overlap_count,mcq_score,voice_score,profile_completeness,structured_fit_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory,score_reasoning,hirer_reviewed')
      .eq('role_id', roleId)
      .eq('hirer_reviewed', false)
      .order('rank', { ascending: true })
      .limit(50);

    const enriched = await Promise.all((queueData ?? []).map(async (entry) => {
      const [{ data: candidate }, { data: assessment }, { data: application }] = await Promise.all([
        supabase.from('candidates').select('first_name,skills,secondary_skills,years_experience,city,work_preference,extracted_projects,scale_experience').eq('id', entry.candidate_id).single(),
        supabase.from('assessments').select('voice_summary,integrity_score,raw_transcript,filler_word_ratio,mcq_breakdown,tab_flag_count,speed_flagged,screenshot_attempts').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
        supabase.from('applications').select('id,decision_id,candidate_yes').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
      ]);
      return {
        queue_id: entry.id,
        candidate_id: entry.candidate_id,
        rank: (entry as Record<string, unknown>).rank as number | null ?? null,
        first_name: candidate?.first_name ?? null,
        candidate_yes: (application as { candidate_yes?: boolean } | null)?.candidate_yes ?? false,
        application_id: application?.id ?? '',
        skills_overlap_count: entry.skills_overlap_count,
        skills: (candidate?.skills ?? []) as string[],
        secondary_skills: ((candidate as Record<string, unknown>)?.secondary_skills ?? []) as string[],
        years_experience: candidate?.years_experience ?? '',
        city: candidate?.city ?? '',
        work_preference: candidate?.work_preference ?? '',
        mcq_score: entry.mcq_score,
        voice_summary: assessment?.voice_summary ?? null,
        voice_score: entry.voice_score,
        raw_transcript: (assessment as { raw_transcript?: string | null } | null)?.raw_transcript ?? null,
        filler_word_ratio: (assessment as { filler_word_ratio?: number | null } | null)?.filler_word_ratio ?? null,
        profile_completeness: entry.profile_completeness,
        extracted_projects: (candidate?.extracted_projects ?? []) as Array<{ description: string; scale: string | null }>,
        scale_experience: candidate?.scale_experience ?? null,
        integrity_score: (assessment as { integrity_score?: string | null } | null)?.integrity_score ?? null,
        structured_fit_score: (entry as Record<string, unknown>).structured_fit_score as number | null ?? null,
        score_domain_relevance: (entry as Record<string, unknown>).score_domain_relevance as number | null ?? null,
        score_scale_match: (entry as Record<string, unknown>).score_scale_match as number | null ?? null,
        score_skills_depth: (entry as Record<string, unknown>).score_skills_depth as number | null ?? null,
        score_seniority_signals: (entry as Record<string, unknown>).score_seniority_signals as number | null ?? null,
        score_trajectory: (entry as Record<string, unknown>).score_trajectory as number | null ?? null,
        score_reasoning: (entry as Record<string, unknown>).score_reasoning as ScoreReasoning | null ?? null,
        status: (entry.hirer_reviewed ? 'passed' : 'unreviewed') as ReviewCandidate['status'],
        mcq_breakdown: (assessment as { mcq_breakdown?: ReviewCandidate['mcq_breakdown'] } | null)?.mcq_breakdown ?? null,
        decision_id: (application as { decision_id?: string | null } | null)?.decision_id ?? null,
        tab_flag_count: (assessment as { tab_flag_count?: number } | null)?.tab_flag_count ?? 0,
        speed_flagged: (assessment as { speed_flagged?: boolean } | null)?.speed_flagged ?? false,
        screenshot_attempts: (assessment as { screenshot_attempts?: number } | null)?.screenshot_attempts ?? 0,
      } as ReviewCandidate;
    }));

    setQueue(enriched);
    setReviewedCount(0);
    analytics.capture(ANALYTICS_EVENTS.hirerCandidateListViewed, {
      hirer_id: currentHirerId ?? hirerId,
      role_id: roleId,
      app_area: 'hirer',
      source_page: 'dashboard',
    });
  }, [hirerId]);

  const fetchMatches = useCallback(async (hId: string) => {
    const { data: matchData } = await supabase
      .from('matches')
      .select('id,matched_at,candidate_id,role_id,outreach_status,outreach_sent_at,replied_at')
      .eq('hirer_id', hId)
      .is('anonymised_at', null)
      .order('matched_at', { ascending: false })
      .limit(20);

    const enriched = await Promise.all((matchData ?? []).map(async (m) => {
      const [{ data: candidate }, { data: role }, { data: relay }, { data: queueEntry }] = await Promise.all([
        supabase.from('candidates').select('first_name').eq('id', m.candidate_id).single(),
        supabase.from('roles').select('title').eq('id', m.role_id).single(),
        supabase.from('match_relays').select('relay_address').eq('match_id', m.id).eq('is_active', true).maybeSingle(),
        supabase.from('review_queue').select('structured_fit_score').eq('candidate_id', m.candidate_id).eq('role_id', m.role_id).maybeSingle(),
      ]);
      const firstName = candidate?.first_name ?? 'Candidate';
      return {
        id: m.id,
        matched_at: m.matched_at,
        candidate_first_name: firstName,
        candidate_last_initial: '',
        relay_email: relay?.relay_address ?? null,
        role_title: role?.title ?? '',
        role_id: m.role_id,
        match_pct: queueEntry?.structured_fit_score ? Math.round(queueEntry.structured_fit_score * 100) : null,
        skills: [],
        outreach_status: (m.outreach_status ?? 'not_contacted') as MatchRecord['outreach_status'],
        outreach_sent_at: m.outreach_sent_at ?? null,
        replied_at: m.replied_at ?? null,
      } as MatchRecord;
    }));

    setMatches(enriched);

    // Check for missed matches (happened since last visit)
    const lastVisit = typeof window !== 'undefined' ? localStorage.getItem('ctc_last_visit') : null;
    if (lastVisit) {
      const lastVisitDate = new Date(lastVisit);
      const newMatches = enriched.filter(m => new Date(m.matched_at) > lastVisitDate);
      // Only count matches not already seen via realtime
      const unseenNew = newMatches.filter(m => !localStorage.getItem(`match_seen_${m.id}`));
      if (unseenNew.length > 0) {
        setMissedMatchCount(unseenNew.length);
      }
    }
    // Update last visit timestamp
    if (typeof window !== 'undefined') {
      localStorage.setItem('ctc_last_visit', new Date().toISOString());
    }

    // Fetch verdict summaries in parallel — best-effort; ignore failures
    try {
      const res = await fetch(`${edgeFunctionUrl('match-share-links')}/summary`, {
        headers: { Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token ?? ''}` },
      });
      if (res.ok) {
        const body = await res.json();
        setVerdictSummaries(body.verdicts_by_match ?? {});
      }
    } catch { /* non-fatal */ }
  }, []);

  const fetchPastCandidatesCount = useCallback(async (roleId: string, hId: string) => {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const { data: pastRoles } = await supabase
      .from('roles')
      .select('id')
      .eq('hirer_id', hId)
      .neq('id', roleId)
      .limit(200);

    const roleIds = (pastRoles ?? []).map((role) => role.id);
    if (roleIds.length === 0) {
      setPastCandidatesCount(0);
      return;
    }

    const { data: rows } = await supabase
      .from('review_queue')
      .select('candidate_id')
      .in('role_id', roleIds)
      .gte('created_at', sixMonthsAgo.toISOString())
      .limit(1000);

    setPastCandidatesCount(new Set((rows ?? []).map((row) => row.candidate_id)).size);
  }, []);

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------
  const init = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }
      analytics.identifyUser(session.user.id, { user_type: 'hirer', app_area: 'hirer' });
      analytics.capture(ANALYTICS_EVENTS.hirerWebOpened, {
        user_id: session.user.id,
        app_area: 'hirer',
        source_page: 'dashboard',
      });

      const { data: profile } = await supabase
        .from('profiles')
        .select('account_type')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();

      if (profile?.account_type === 'admin') { window.location.href = '/admin/accounts'; return; }
      if (profile?.account_type === 'candidate') { window.location.href = '/candidate'; return; }

      const { data: hirerData } = await supabase
        .from('hirers')
        .select('id, approved_at')
        .eq('auth_user_id', session.user.id)
        .single();

      if (!hirerData) { window.location.href = '/onboarding'; return; }

      // Check if hirer is approved
      if (!hirerData.approved_at) {
        setPendingApproval(true);
        setLoading(false);
        return;
      }

      setHirerId(hirerData.id);
      // Fire login timestamp update (non-blocking)
      supabase.from('hirers').update({ last_login_at: new Date().toISOString() }).eq('id', hirerData.id).then(() => {});

      // Fetch roles and matches in parallel
      const [fetchedRoles] = await Promise.all([
        fetchRoles(hirerData.id),
        fetchMatches(hirerData.id),
      ]);

      // Then fetch queue for the top role
      if (fetchedRoles.length > 0) {
        const sorted = [...fetchedRoles].sort((a, b) => b._waiting_count - a._waiting_count);
        setSelectedRoleId(sorted[0].id);
        await fetchQueue(sorted[0].id, hirerData.id);
      }
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [fetchRoles, fetchQueue, fetchMatches]);

  useEffect(() => { init(); }, [init]);

  useEffect(() => {
    if (!selectedRoleId || !hirerId) {
      setPastCandidatesCount(0);
      return;
    }
    fetchPastCandidatesCount(selectedRoleId, hirerId);
  }, [selectedRoleId, hirerId, fetchPastCandidatesCount]);

  // -------------------------------------------------------------------------
  // Actions: Pass / Skip / Shortlist
  // -------------------------------------------------------------------------
  const handleAction = useCallback(async (candidateOrNull: ReviewCandidate | null, action: 'pass' | 'skip' | 'shortlist') => {
    // Use provided candidate, or the first unreviewed/skipped in queue (the focus card)
    const focusCand = queue.find(c => c.status === 'unreviewed' || c.status === 'skipped');
    const candidate = candidateOrNull ?? focusCand;
    if (!candidate || deciding) return;
    setDeciding(true);

    // Trigger animations in focus mode before state changes
    const shouldAnimate = viewMode === 'focus' && !candidateOrNull;
    if (shouldAnimate && action === 'shortlist') {
      triggerFly({
        onComplete: () => triggerSlideUp(0),
      });
    } else if (shouldAnimate && action === 'pass') {
      triggerPass({
        onComplete: () => triggerSlideUp(0),
      });
    } else if (shouldAnimate && action === 'skip') {
      triggerSkip({
        onComplete: () => triggerSlideUp(0),
      });
    }

    // Show match celebration IMMEDIATELY (before network calls) if candidate already swiped right
    if (action === 'shortlist' && candidate.candidate_yes) {
      const name = candidate.first_name || `Candidate #${reviewedCount + 1}`;
      setOptimisticMatch({ name, roleTitle: selectedRole?.title || '' });
      // Optimistically add match to panel immediately
      setMatches(prev => [{
        id: `optimistic-${Date.now()}`,
        matched_at: new Date().toISOString(),
        candidate_first_name: name,
        candidate_last_initial: '',
        relay_email: null,
        role_title: selectedRole?.title || '',
        role_id: selectedRoleId || undefined,
        match_pct: candidate.structured_fit_score ? Math.round(candidate.structured_fit_score * 100) : null,
        skills: candidate.skills,
        outreach_status: 'not_contacted',
        outreach_sent_at: null,
        replied_at: null,
      }, ...prev]);
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      if (action === 'skip') {
        // Move to end of queue — stays reviewable but next candidate shows
        setQueue(prev => {
          const without = prev.filter(c => c.queue_id !== candidate.queue_id);
          return [...without, { ...candidate, status: 'skipped' as const }];
        });
      } else {
        // Pass or Shortlist — mark as reviewed on server
        await supabase.from('review_queue').update({ hirer_reviewed: true, updated_at: new Date().toISOString() }).eq('id', candidate.queue_id);

        const decision = action === 'shortlist' ? 'yes' : 'no';
        if (candidate.application_id) {
          await fetch(edgeFunctionUrl('hirer-decision'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ application_id: candidate.application_id, decision }),
          });
        }
        if (action === 'shortlist') {
          analytics.capture(ANALYTICS_EVENTS.hirerCandidateMarkedInterested, {
            hirer_id: hirerId,
            candidate_id: candidate.candidate_id,
            role_id: selectedRoleId,
            app_area: 'hirer',
            source_page: 'dashboard',
          });
          if (candidate.candidate_yes) {
            analytics.capture(ANALYTICS_EVENTS.hirerMutualMatchCreated, {
              hirer_id: hirerId,
              candidate_id: candidate.candidate_id,
              role_id: selectedRoleId,
              app_area: 'hirer',
              source_page: 'dashboard',
            });
          }
        }

        // Update status — candidate leaves the focus deck, stays for scan mode
        setQueue(prev => prev.map(c => c.queue_id === candidate.queue_id ? { ...c, status: action === 'shortlist' ? 'shortlisted' : 'passed' } : c));
        setReviewedCount(prev => prev + 1);

        // Update role counts
        setRoles(prev => prev.map(r => r.id === selectedRoleId ? { ...r, _waiting_count: Math.max(0, r._waiting_count - 1) } : r));
      }
    } catch { /* non-fatal */ } finally {
      setDeciding(false);
      setDetailCandidate(null);
    }
  }, [queue, deciding, selectedRoleId, viewMode, reviewedCount, triggerFly, triggerPass, triggerSlideUp, hirerId]);

  const openCandidateDetail = useCallback((candidate: ReviewCandidate) => {
    analytics.capture(ANALYTICS_EVENTS.hirerCandidateProfileViewed, {
      hirer_id: hirerId,
      candidate_id: candidate.candidate_id,
      role_id: selectedRoleId,
      app_area: 'hirer',
      source_page: 'dashboard',
    });
    setDetailCandidate(candidate);
  }, [hirerId, selectedRoleId]);

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't intercept keyboard when user is typing in an input/textarea/select
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if (detailCandidate) {
        if (detailCandidate.status !== 'unreviewed') return; // No actions on reviewed candidates
        if (e.key === 'ArrowLeft') handleAction(detailCandidate, 'pass');
        if (e.key === 'ArrowRight') handleAction(detailCandidate, 'shortlist');
        return;
      }
      if (viewMode === 'focus') {
        if (e.key === 'ArrowLeft') handleAction(null, 'pass');
        if (e.key === ' ') { e.preventDefault(); if (unreviewedQueue.length > 1) handleAction(null, 'skip'); }
        if (e.key === 'ArrowRight') handleAction(null, 'shortlist');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleAction, viewMode, detailCandidate]);

  const switchRole = async (roleId: string) => {
    setSelectedRoleId(roleId);
    setDetailCandidate(null);
    await fetchQueue(roleId);
  };

  // -------------------------------------------------------------------------
  // Role management actions
  // -------------------------------------------------------------------------
  const handleExportCsv = async (roleId: string, roleTitle: string) => {
    const { data: queueData } = await supabase
      .from('review_queue')
      .select('candidate_id, skills_overlap_count, mcq_score, voice_score, rank_score, hirer_reviewed, structured_fit_score')
      .eq('role_id', roleId).order('rank_score', { ascending: false });
    if (!queueData || queueData.length === 0) { alert('No candidates to export.'); return; }
    const rows: string[][] = [['Candidate ID','Skills Overlap','MCQ Score','Voice Score','Rank Score','Structured Fit','Reviewed','Experience','Work Pref','Skills']];
    for (const entry of queueData) {
      const { data: c } = await supabase.from('candidates').select('years_experience,work_preference,skills').eq('id', entry.candidate_id).single();
      rows.push([entry.candidate_id, String(entry.skills_overlap_count ?? ''), entry.mcq_score != null ? String(Math.round(entry.mcq_score)) : '', entry.voice_score != null ? String(entry.voice_score) : '', entry.rank_score != null ? String(Math.round(entry.rank_score * 100) / 100) : '', entry.structured_fit_score != null ? String(Math.round(entry.structured_fit_score * 100)) + '%' : '', entry.hirer_reviewed ? 'Yes' : 'No', c?.years_experience ?? '', c?.work_preference ?? '', ((c?.skills ?? []) as string[]).join('; ')]);
    }
    const csv = rows.map(r => r.map(cell => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `${roleTitle.replace(/[^a-zA-Z0-9]/g, '_')}_candidates.csv`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
  };

  const handleArchiveRole = async (roleId: string) => {
    if (!confirm('Archive this role? It will be removed from candidate swipe stacks.')) return;
    await supabase.from('roles').update({ is_active: false }).eq('id', roleId);
    await supabase.from('review_queue').delete().eq('role_id', roleId);
    if (hirerId) {
      const updated = await fetchRoles(hirerId);
      if (selectedRoleId === roleId) {
        if (updated.length > 0) { setSelectedRoleId(updated[0].id); await fetchQueue(updated[0].id); }
        else { setSelectedRoleId(null); setQueue([]); }
      }
    }
  };

  const handleRepost = async (roleId: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // Fetch original role data
      const { data: originalRole } = await supabase
        .from('roles')
        .select('title,category,ranking_preset,week_one,required_skills,nice_to_have_skills,experience_needed,work_preference,city,country,who_can_apply,visa_sponsorship_available,relocation_support_available,currency,salary_min,salary_max,team_size,private_job_context,voice_question,repost_count,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory,similarity_threshold,scale_requirement,leadership_requirement,trajectory_requirement,domain_requirements')
        .eq('id', roleId)
        .single();

      if (!originalRole) { alert('Could not fetch role data.'); return; }

      // Build repost payload
      const payload = {
        title: originalRole.title,
        category: originalRole.category,
        ranking_preset: originalRole.ranking_preset,
        week_one: originalRole.week_one,
        required_skills: originalRole.required_skills,
        nice_to_have_skills: originalRole.nice_to_have_skills,
        experience_needed: originalRole.experience_needed,
        work_preference: originalRole.work_preference,
        city: originalRole.city,
        country: originalRole.country,
        who_can_apply: originalRole.who_can_apply,
        visa_sponsorship_available: originalRole.visa_sponsorship_available,
        relocation_support_available: originalRole.relocation_support_available,
        currency: originalRole.currency,
        salary_min: originalRole.salary_min,
        salary_max: originalRole.salary_max,
        team_size: originalRole.team_size,
        private_job_context: originalRole.private_job_context,
        voice_question: originalRole.voice_question,
        reposted_from: roleId,
        repost_count: originalRole.repost_count ?? 0,
        weight_domain_relevance: originalRole.weight_domain_relevance,
        weight_scale_match: originalRole.weight_scale_match,
        weight_skills_depth: originalRole.weight_skills_depth,
        weight_seniority_signals: originalRole.weight_seniority_signals,
        weight_trajectory: originalRole.weight_trajectory,
        similarity_threshold: originalRole.similarity_threshold,
        scale_requirement: originalRole.scale_requirement,
        leadership_requirement: originalRole.leadership_requirement,
        trajectory_requirement: originalRole.trajectory_requirement,
        domain_requirements: originalRole.domain_requirements,
      };

      const res = await fetch(edgeFunctionUrl('role-post'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        alert(err.error ?? 'Repost failed.');
        return;
      }

      // Refresh roles list
      if (hirerId) {
        const updated = await fetchRoles(hirerId);
        if (updated.length > 0) {
          setSelectedRoleId(updated[0].id);
          await fetchQueue(updated[0].id);
        }
      }
    } catch {
      alert('Something went wrong while reposting.');
    }
  };

  const handleDeleteRole = async (roleId: string, roleTitle: string) => {
    if (!confirm(`Permanently delete "${roleTitle}"? This cannot be undone.`)) return;
    await supabase.from('review_queue').delete().eq('role_id', roleId);
    await supabase.from('applications').delete().eq('role_id', roleId);
    await supabase.from('assessments').delete().eq('role_id', roleId);
    await supabase.from('matches').delete().eq('role_id', roleId);
    await supabase.from('roles').delete().eq('id', roleId);
    if (hirerId) {
      const updated = await fetchRoles(hirerId);
      if (selectedRoleId === roleId) {
        if (updated.length > 0) { setSelectedRoleId(updated[0].id); await fetchQueue(updated[0].id); }
        else { setSelectedRoleId(null); setQueue([]); }
      }
    }
  };

  // -------------------------------------------------------------------------
  // Derived state
  // -------------------------------------------------------------------------
  const unreviewedQueue = queue.filter(c => c.status === 'unreviewed' || c.status === 'skipped');
  const skippedQueue = queue.filter(c => c.status === 'skipped');
  const shortlistedQueue = queue.filter(c => c.status === 'shortlisted');
  const focusCandidate = unreviewedQueue[0] ?? null;
  const focusCoverageSummary = focusCandidate ? getRequirementCoverageSummary(focusCandidate, roleSkills.required) : null;
  const selectedRole = roles.find(r => r.id === selectedRoleId);

  const scanCandidates = (() => {
    if (scanFilter === 'skipped') return skippedQueue;
    if (scanFilter === 'shortlisted') return shortlistedQueue;
    return queue.filter(c => c.status !== 'passed');
  })();

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  if (loading) return (
    <div className="h-screen overflow-hidden" style={{ background: 'var(--bg-tertiary)' }}>
      <header className="h-[52px] bg-white flex items-center px-6" style={{ borderBottom: '0.5px solid var(--border)' }}>
        <h1 className="font-syne text-base font-extrabold m-0">Cut<span style={{ color: 'var(--teal)' }}>The</span>Crapp</h1>
      </header>
      <div className="grid grid-cols-[260px_1fr_280px] h-[calc(100vh-52px)]">
        <aside className="p-4 flex flex-col gap-3" style={{ borderRight: '0.5px solid var(--border)' }}>
          <div className="skeleton-pulse h-4 w-24" />
          <div className="skeleton-pulse h-9 w-full" />
          <div className="skeleton-pulse h-16 w-full" />
          <div className="skeleton-pulse h-16 w-full" />
          <div className="skeleton-pulse h-16 w-full" />
        </aside>
        <main className="p-6 flex flex-col items-center justify-center">
          <div className="skeleton-pulse h-[400px] w-full max-w-lg rounded-xl" />
        </main>
        <aside className="p-4 flex flex-col gap-3" style={{ borderLeft: '0.5px solid var(--border)' }}>
          <div className="skeleton-pulse h-4 w-20" />
          <div className="skeleton-pulse h-9 w-full" />
          <div className="skeleton-pulse h-14 w-full" />
          <div className="skeleton-pulse h-14 w-full" />
          <div className="skeleton-pulse h-14 w-full" />
          <div className="skeleton-pulse h-14 w-full" />
        </aside>
      </div>
    </div>
  );
  if (error) return <div className="flex flex-col items-center justify-center min-h-screen gap-4"><p className="text-red-600">{error}</p><button onClick={init} className="rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium" style={{ background: 'var(--teal)', color: 'white' }}>Retry</button></div>;

  if (pendingApproval) return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg-tertiary)' }}>
      <div className="bg-white rounded-[var(--radius-lg)] p-10 max-w-md text-center" style={{ border: '0.5px solid var(--border)' }}>
        <div className="w-14 h-14 rounded-full mx-auto mb-4 flex items-center justify-center" style={{ background: '#F0F9FF' }}>
          <span className="text-2xl">⏳</span>
        </div>
        <h1 className="font-syne text-xl font-extrabold m-0 mb-2">Account under review</h1>
        <p className="text-sm text-gray-600 m-0 mb-4 leading-relaxed">
          Thanks for signing up! We review new accounts to ensure quality for both hirers and candidates. You&apos;ll receive an email once your account is activated — usually within 24 hours.
        </p>
        <p className="text-xs text-gray-400 m-0 mb-6">
          Have an invite link? <a href="/auth" className="underline" style={{ color: 'var(--teal)' }}>Sign up with it</a> for instant access.
        </p>
        <button
          onClick={async () => { await supabase.auth.signOut(); window.location.href = '/auth'; }}
          className="text-xs text-gray-400 bg-transparent border-none cursor-pointer hover:text-gray-600"
        >
          Log out
        </button>
      </div>
    </div>
  );

  // -------------------------------------------------------------------------
  // Candidate Detail View
  // -------------------------------------------------------------------------
  if (detailCandidate) {
    const evidence = getEvidenceLabel(detailCandidate);
    const queuePosition = getQueuePosition(detailCandidate, queue);
    const requirementRows = getRequirementEvidenceRows(detailCandidate, roleSkills.required);
    const coverageSummary = getRequirementCoverageSummary(detailCandidate, roleSkills.required);
    const productionEvidenceScore = detailCandidate.score_reasoning?.skills?.production_evidence_score ?? null;
    return (
      <div className="min-h-screen bg-white">
        <header className="h-[52px] border-b flex items-center justify-between px-6" style={{ borderColor: 'var(--border)' }}>
          <button className="text-sm text-gray-500 bg-transparent border-none cursor-pointer font-figtree" onClick={() => setDetailCandidate(null)}>← Back to review</button>
          <span className="text-xs text-gray-400">{selectedRole?.title}</span>
        </header>
        <div className="max-w-5xl mx-auto px-6 py-8 grid grid-cols-1 md:grid-cols-2 gap-8">
          {/* Left column */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-syne text-lg font-extrabold m-0">Queue #{queuePosition}</h2>
              <span
                className="rounded-full px-3 py-1 text-sm font-bold"
                style={{ color: evidence.color, background: evidence.bg, border: `0.5px solid ${evidence.border}` }}
              >
                {evidence.label}
              </span>
            </div>

            {/* Bias banner */}
            <div className="rounded-[var(--radius-md)] p-3 mb-6 text-xs" style={{ background: 'var(--teal-light)', border: '0.5px solid var(--teal)' }}>
              <span style={{ color: 'var(--teal-dark)' }}>No name, photo, age, nationality or gender was used in this ranking. Queue position is based on your questions, weights, and this candidate&apos;s assessment evidence.</span>
            </div>

            {/* Matching evidence — full transparency */}
            <div className="mb-6">
              <p className="text-[10px] uppercase tracking-wider font-semibold mb-3" style={{ color: 'var(--teal)' }}>Evidence Breakdown</p>
              <p className="text-xs text-gray-500 mb-3 m-0">Queue order is based on direct evidence for this role&apos;s requirements, assessment performance, production/project evidence, and seniority fit.</p>

              <div className="grid grid-cols-3 gap-2 mb-4">
                <div className="rounded-[var(--radius-md)] bg-gray-50 p-3">
                  <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">Evidence coverage</p>
                  <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>{formatCoverageCount(coverageSummary)}</p>
                  <p className="text-[10px] text-gray-400 m-0 mt-1 leading-tight">{formatCoverageBreakdown(coverageSummary)}</p>
                  {detailCandidate.structured_fit_score != null && (
                    <p className="text-[10px] text-gray-400 m-0 mt-1 leading-tight">{formatPercent(detailCandidate.structured_fit_score)} weighted score</p>
                  )}
                </div>
                <div className="rounded-[var(--radius-md)] bg-gray-50 p-3">
                  <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">MCQ</p>
                  <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>{detailCandidate.mcq_score != null ? `${Math.round(detailCandidate.mcq_score)}%` : '—'}</p>
                </div>
                <div className="rounded-[var(--radius-md)] bg-gray-50 p-3">
                  <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">Project/CV evidence</p>
                  <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>{formatPercent(productionEvidenceScore)}</p>
                </div>
              </div>

              <div className="space-y-2">
                {requirementRows.length === 0 && (
                  <div className="rounded-[var(--radius-md)] border p-3 text-xs text-gray-500" style={{ borderColor: 'var(--border)' }}>
                    No role requirements were captured for this role.
                  </div>
                )}
                {requirementRows.map(({ skill, match, status }) => (
                  <div key={skill} className="rounded-[var(--radius-md)] border p-3" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-semibold text-gray-800 m-0">{skill}</p>
                      <span
                        className="rounded-full px-2.5 py-1 text-[10px] font-bold flex-shrink-0"
                        style={{ color: status.color, background: status.bg, border: `0.5px solid ${status.border}` }}
                      >
                        {status.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-400">
                      <span>{match ? evidenceSourceLabel(match.source) : 'No direct evidence captured'}</span>
                    </div>
                    {match?.raw && (
                      <p className="text-[11px] text-gray-500 m-0 mt-2 leading-relaxed">{truncateEvidenceText(match.raw)}</p>
                    )}
                  </div>
                ))}
              </div>

              {roleDetail && (
                <div className="mt-4 p-3 rounded-[var(--radius-md)] bg-gray-50 text-xs text-gray-600 space-y-2">
                  <p className="m-0 font-semibold text-gray-700">Role context:</p>
                  {roleDetail.experience_needed && <p className="m-0">Experience needed: <strong>{roleDetail.experience_needed}</strong></p>}
                  {roleSkills.niceToHave.length > 0 && <p className="m-0">Nice-to-have bonus only: <strong>{roleSkills.niceToHave.join(', ')}</strong></p>}
                  {roleDetail.private_job_context && (
                    <>
                      <p className="m-0 mt-2 font-semibold text-gray-700">Private role context:</p>
                      <p className="m-0 text-gray-500 italic">{roleDetail.private_job_context}</p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Skills */}
            <div className="mb-6">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 mb-2">Skills</p>
              <div className="flex flex-wrap gap-1.5">
                {detailCandidate.skills.map(s => (
                  <span key={s} className="rounded-full px-2.5 py-1 text-[11px] font-medium" style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)', border: '0.5px solid var(--border)' }}>{s}</span>
                ))}
              </div>
              {detailCandidate.secondary_skills.length > 0 && (
                <div className="mt-3">
                  <p className="text-[9px] uppercase tracking-wider text-gray-300 font-semibold m-0 mb-1.5">Additional skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {detailCandidate.secondary_skills.slice(0, 8).map(s => (
                      <span key={s} className="rounded-full px-2 py-0.5 text-[10px] text-gray-400">{s}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="grid grid-cols-2 gap-3 mb-6">
              <div><span className="text-[10px] uppercase text-gray-400 block">Experience</span><span className="text-sm font-medium">{detailCandidate.years_experience} yrs</span></div>
              <div><span className="text-[10px] uppercase text-gray-400 block">Work pref</span><span className="text-sm font-medium">{detailCandidate.work_preference}</span></div>
              <div><span className="text-[10px] uppercase text-gray-400 block">MCQ</span><span className="text-sm font-medium">{detailCandidate.mcq_score != null ? `${Math.round(detailCandidate.mcq_score)}%` : '—'}</span></div>
            </div>
          </div>

          {/* Right column */}
          <div>
            {/* Voice */}
            {detailCandidate.raw_transcript && (
              <div className="mb-6">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 mb-2">VOICE RESPONSE (TRANSCRIPT)</p>
                {detailCandidate.filler_word_ratio != null && (
                  <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold mb-2 text-gray-600 bg-gray-100">Filler ratio: {(detailCandidate.filler_word_ratio * 100).toFixed(1)}%</span>
                )}
                <p className="text-sm text-gray-600 leading-relaxed m-0 whitespace-pre-wrap">{detailCandidate.raw_transcript}</p>
              </div>
            )}

            {/* CV highlights */}
            {detailCandidate.extracted_projects.length > 0 && (
              <div className="mb-6">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 mb-2">Projects</p>
                {detailCandidate.extracted_projects.slice(0, 5).map((p, i) => (
                  <div key={i} className="flex items-start gap-2 mb-2">
                    <span className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: 'var(--teal)' }} />
                    <span className="text-xs text-gray-700">{p.description}{p.scale ? <strong> ({p.scale})</strong> : ''}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Assessment signals — raw values only */}
            <div className="mb-6">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 mb-2">Assessment Signals</p>
              <div className="space-y-1.5 text-xs text-gray-600">
                <div className="flex items-center justify-between">
                  <span>Tab switches during MCQ</span>
                  <span className="font-semibold">{detailCandidate.tab_flag_count}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Speed flagged</span>
                  <span className="font-semibold">{detailCandidate.speed_flagged ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Screenshot attempts</span>
                  <span className="font-semibold">{detailCandidate.screenshot_attempts}</span>
                </div>
              </div>
            </div>

            {/* MCQ Breakdown */}
            {detailCandidate.mcq_breakdown && detailCandidate.mcq_breakdown.length > 0 && (
              <div className="mb-6">
                <p className="text-[10px] uppercase tracking-wider font-semibold mb-3" style={{ color: 'var(--teal)' }}>MCQ RESULTS</p>
                <div className="space-y-4">
                  {detailCandidate.mcq_breakdown.map((q, i) => (
                    <div key={i} className="border rounded-lg p-3" style={{ borderColor: 'var(--border)' }}>
                      <p className="text-xs font-semibold text-gray-900 mb-2">{q.question_text}</p>
                      <div className="space-y-1 mb-2">
                        {(['A', 'B', 'C', 'D'] as const).map(letter => {
                          const optionKey = `option_${letter.toLowerCase()}` as 'option_a' | 'option_b' | 'option_c' | 'option_d';
                          const optionText = q[optionKey];
                          const isCorrectAnswer = q.correct_answer === letter;
                          const isCandidateWrongAnswer = q.candidate_answer === letter && !isCorrectAnswer;
                          let bgColor = 'transparent';
                          if (isCorrectAnswer) bgColor = '#DCFCE7';
                          else if (isCandidateWrongAnswer) bgColor = '#FEE2E2';
                          return (
                            <div key={letter} className="flex items-center gap-2 rounded px-2 py-1 text-[11px]" style={{ background: bgColor }}>
                              <span className="font-semibold text-gray-500 w-4">{letter}.</span>
                              <span className="text-gray-700">{optionText}</span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${q.is_correct ? 'text-white' : 'text-white'}`} style={{ background: q.is_correct ? 'var(--teal)' : '#EF4444' }}>
                          {q.is_correct ? 'Correct' : 'Incorrect'}
                        </span>
                        <span className="text-[10px] text-gray-400">{q.points_awarded} / {q.points_possible} pts</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Audit log footer */}
        {detailCandidate.decision_id && (
          <div className="max-w-5xl mx-auto px-6 pb-24">
            <div className="rounded-[var(--radius-md)] p-3" style={{ background: '#F9FAFB', borderTop: '1px solid var(--border)' }}>
              <span className="text-[10px] uppercase tracking-wider font-semibold block mb-1" style={{ color: 'var(--teal)' }}>AUDIT LOG</span>
              <span className="text-[11px] text-gray-500 font-mono">Decision ID: {detailCandidate.decision_id} · Scored {new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC · 90-day retention</span>
            </div>
          </div>
        )}

        {/* Sticky action bar — only show for unreviewed candidates */}
        {detailCandidate.status === 'unreviewed' && (
          <div className="fixed bottom-0 left-0 right-0 bg-white border-t px-6 py-3 flex justify-center gap-4" style={{ borderColor: 'var(--border)' }}>
            <button className="rounded-[var(--radius-md)] px-6 py-2.5 text-sm font-medium border cursor-pointer bg-white text-gray-600" style={{ borderColor: 'var(--border)' }} onClick={() => handleAction(detailCandidate, 'pass')} disabled={deciding}>← Pass</button>
            <button className="rounded-[var(--radius-md)] px-6 py-2.5 text-sm font-semibold text-white cursor-pointer border-none" style={{ background: 'var(--teal)' }} onClick={() => handleAction(detailCandidate, 'shortlist')} disabled={deciding}>Shortlist →</button>
          </div>
        )}
        {detailCandidate.status === 'shortlisted' && (
          <div className="fixed bottom-0 left-0 right-0 bg-white border-t px-6 py-3 flex justify-center" style={{ borderColor: 'var(--border)' }}>
            <span className="text-sm font-semibold" style={{ color: 'var(--teal)' }}>✓ Shortlisted</span>
          </div>
        )}
        {selectedRoleId && hirerId && (
          <AskAgentOverlay
            defaultContext="candidate"
            candidateId={detailCandidate.candidate_id}
            roleId={selectedRoleId}
            hirerId={hirerId}
            roleTitle={selectedRole?.title}
            candidateLabel={`Queue #${queuePosition}`}
          />
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Main 3-column layout
  // -------------------------------------------------------------------------
  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-tertiary)' }}>
      {/* Match Moment overlay — optimistic celebration with candidate name */}
      {optimisticMatch && (
        <MatchMoment
          candidateNumber={reviewedCount + 1}
          candidateName={optimisticMatch.name}
          roleTitle={optimisticMatch.roleTitle}
          onDismiss={() => {
            setOptimisticMatch(null);
            const panel = document.getElementById('matches-panel');
            if (panel) {
              panel.animate([
                { boxShadow: 'inset 0 0 0 0 rgba(15,155,142,0)', backgroundColor: 'white' },
                { boxShadow: 'inset 0 0 0 3px rgba(15,155,142,0.4)', backgroundColor: 'rgba(225,245,238,0.6)' },
                { boxShadow: 'inset 0 0 0 0 rgba(15,155,142,0)', backgroundColor: 'white' },
              ], { duration: 800, easing: 'ease-out' });
            }
            if (hirerId) fetchMatches(hirerId);
          }}
        />
      )}
      <header className="h-[52px] bg-white flex items-center justify-between px-6 sticky top-0 z-40" style={{ borderBottom: '0.5px solid var(--border)' }}>
        <h1 className="font-syne text-base font-extrabold m-0">Cut<span style={{ color: 'var(--teal)' }}>The</span>Crapp</h1>
        <div className="flex items-center gap-3">
          {hirerId && <NotificationBell hirerId={hirerId} />}
          <button
            onClick={async () => { await supabase.auth.signOut(); window.location.href = '/auth'; }}
            className="text-xs text-gray-400 bg-transparent border-none cursor-pointer hover:text-gray-600"
          >
            Log out
          </button>
        </div>
      </header>

      {/* Welcome screen for new hirers with no roles */}
      {roles.length === 0 ? (
        <div className="flex items-center justify-center" style={{ height: 'calc(100vh - 52px)' }}>
          <div className="max-w-lg text-center px-6">
            <div className="w-16 h-16 rounded-full mx-auto mb-6 flex items-center justify-center" style={{ background: 'var(--teal-light)' }}>
              <span className="text-2xl">👋</span>
            </div>
            <h2 className="font-syne text-2xl font-extrabold m-0 mb-3">Welcome to CutTheCrapp</h2>
            <p className="text-sm text-gray-600 m-0 mb-6 leading-relaxed">
              No noise. No bias. Just structured matching between you and the right candidates.
            </p>
            <div className="text-left rounded-[var(--radius-lg)] p-5 mb-8" style={{ background: 'white', border: '0.5px solid var(--border)' }}>
              <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 m-0 mb-4">How it works</p>
              <div className="space-y-4">
                <div className="flex gap-3">
                  <span className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: 'var(--teal)' }}>1</span>
                  <div>
                    <p className="text-sm font-medium text-gray-900 m-0">Post a role</p>
                    <p className="text-xs text-gray-500 m-0 mt-0.5">Describe the role, set your matching criteria and weights.</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: 'var(--teal)' }}>2</span>
                  <div>
                    <p className="text-sm font-medium text-gray-900 m-0">Review candidates</p>
                    <p className="text-xs text-gray-500 m-0 mt-0.5">Candidates who match appear in your queue. No names, no photos — just skills, scores, and responses.</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: 'var(--teal)' }}>3</span>
                  <div>
                    <p className="text-sm font-medium text-gray-900 m-0">Match and reach out</p>
                    <p className="text-xs text-gray-500 m-0 mt-0.5">When both sides say yes, you get a masked relay email. Reach out your way.</p>
                  </div>
                </div>
              </div>
            </div>
            <Link
              href="/roles/new"
              className="rounded-[var(--radius-md)] px-6 py-3 text-sm font-semibold text-white no-underline inline-block"
              style={{ background: 'var(--teal)' }}
            >
              + Post your first role
            </Link>
            <p className="text-xs text-gray-400 m-0 mt-3">Takes about 5 minutes. Your role goes live immediately.</p>
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-[220px_1fr_220px] h-[calc(100vh-52px)] overflow-hidden" style={{ borderLeft: '0.5px solid var(--border)', borderRight: '0.5px solid var(--border)' }}>
        {/* ----------------------------------------------------------------- */}
        {/* LEFT PANEL — Roles */}
        {/* ----------------------------------------------------------------- */}
        <aside className="bg-white flex flex-col min-h-0" style={{ borderRight: '0.5px solid var(--border)' }}>
          {/* Sticky header + search */}
          <div className="p-4 pb-2 bg-white" style={{ borderBottom: '0.5px solid var(--border)' }}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 m-0">Your Roles</p>
              <button
                onClick={() => setRoleSort(prev => prev === 'newest' ? 'expiring' : 'newest')}
                className="text-[9px] bg-transparent border-none cursor-pointer p-0"
                style={{ color: roleSort === 'newest' ? 'var(--teal)' : '#F59E0B' }}
              >
                {roleSort === 'newest' ? 'Newest ↕' : 'Expiring ↕'}
              </button>
            </div>
            <input
              type="text"
              placeholder="Search roles..."
              value={roleSearch}
              onChange={(e) => setRoleSearch(e.target.value)}
              className="w-full rounded-[var(--radius-md)] px-2.5 py-1.5 text-[11px] outline-none bg-gray-50 mb-2"
              style={{ border: '0.5px solid var(--border)' }}
            />
            <Link href="/roles/new" className="flex items-center gap-2 text-[11px] font-medium no-underline" style={{ color: 'var(--teal)' }}>
              <span className="w-4 h-4 rounded-full flex items-center justify-center text-white text-[10px]" style={{ background: 'var(--teal)' }}>+</span>
              Add another role
            </Link>
          </div>
          {/* Scrollable role list */}
          <div className="flex-1 overflow-y-auto p-4 pt-2 min-h-0">

          {roles.length > 0 && (
            <div className="flex flex-col gap-2">
              {roles
                .filter(role => !roleSearch || role.title.toLowerCase().includes(roleSearch.toLowerCase()))
                .sort((a, b) => {
                  // Active roles always before archived
                  if (a.is_active && !b.is_active) return -1;
                  if (!a.is_active && b.is_active) return 1;
                  if (roleSort === 'expiring') {
                    return new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime();
                  }
                  return new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime();
                })
                .map(role => {
                const isActive = role.id === selectedRoleId;
                const isArchived = !role.is_active;
                const progress = expiryProgress(role.posted_at, role.expires_at);
                const urgent = isUnder2Days(role.expires_at);
                const nudge = computeGhostNudge(role);
                return (
                  <div
                    key={role.id}
                    className={`rounded-[var(--radius-lg)] p-3 cursor-pointer transition-all ${nudge.isNudging && !isArchived ? 'ghost-nudge-pulse' : ''}`}
                    style={{
                      background: isActive ? 'var(--teal-light)' : isArchived ? '#F9FAFB' : 'white',
                      border: isActive ? '0.5px solid var(--teal)' : '0.5px solid var(--border)',
                      opacity: isArchived ? 0.6 : 1,
                    }}
                    onClick={() => switchRole(role.id)}
                  >
                    <p className="text-[13px] font-semibold m-0 leading-tight" style={{ color: isActive ? 'var(--teal-dark)' : isArchived ? '#9CA3AF' : '#1a1a1a' }}>{role.title}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="text-[11px] font-semibold rounded-full px-2 py-0.5" style={{
                        background: role._waiting_count > 15 ? '#FEF3C7' : role._waiting_count > 0 ? 'var(--teal-light)' : '#F3F4F6',
                        color: role._waiting_count > 15 ? 'var(--amber-dark)' : role._waiting_count > 0 ? 'var(--teal)' : '#9CA3AF',
                      }}>
                        {role._waiting_count}
                      </span>
                    </div>
                    {isArchived ? (
                      <p className="text-[10px] text-gray-400 m-0 mt-1.5 italic">Archived</p>
                    ) : (
                      <>
                        <p className="text-[10px] text-gray-400 m-0 mt-1.5">{expiryText(role.expires_at)}</p>
                        {role._sourcing_campaign && (
                          <p className="text-[10px] m-0 mt-1.5" style={{ color: 'var(--teal)' }}>
                            Sourcing {role._sourcing_campaign.outreach_sent_count} sent · {role._sourcing_campaign.clicked_count} clicked · {role._sourcing_campaign.applied_count} applied
                          </p>
                        )}
                        {/* Expiry progress bar */}
                        <div className="h-[2px] rounded-full bg-gray-100 mt-1.5 overflow-hidden">
                          <div className="h-full rounded-full transition-all" style={{ width: `${progress * 100}%`, background: urgent ? 'var(--amber)' : 'var(--teal)' }} />
                        </div>
                      </>
                    )}
                    {/* Role actions */}
                    <div className="flex gap-2 mt-2">
                      {!isArchived && <Link href={`/roles/${role.id}/edit`} className="text-[10px] text-gray-400 hover:text-gray-700 no-underline" onClick={(e) => e.stopPropagation()}>Edit</Link>}
                      {!isArchived && role._waiting_count > 0 && (
                        <button className="text-[10px] text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer p-0" onClick={(e) => { e.stopPropagation(); handleExportCsv(role.id, role.title); }}>Export</button>
                      )}
                      {!isArchived && <button className="text-[10px] text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer p-0" onClick={(e) => { e.stopPropagation(); handleArchiveRole(role.id); }}>Archive</button>}
                      {!isArchived && urgent && role.repost_count < 3 && (
                        <button className="text-[10px] bg-transparent border-none cursor-pointer p-0" style={{ color: 'var(--teal)' }} onClick={(e) => { e.stopPropagation(); handleRepost(role.id); }}>Repost</button>
                      )}
                      {isArchived && role.repost_count < 3 && (
                        <button className="text-[10px] bg-transparent border-none cursor-pointer p-0" style={{ color: 'var(--teal)' }} onClick={(e) => { e.stopPropagation(); handleRepost(role.id); }}>Repost</button>
                      )}
                      <button className="text-[10px] text-gray-400 hover:text-red-500 bg-transparent border-none cursor-pointer p-0" onClick={(e) => { e.stopPropagation(); handleDeleteRole(role.id, role.title); }}>Delete</button>
                    </div>

                    {/* Ghost Nudge UI */}
                    {nudge.isNudging && (
                      <div className="mt-2 pt-2" style={{ borderTop: '0.5px solid var(--border)' }} onClick={(e) => e.stopPropagation()}>
                        <p className="text-[10px] m-0 mb-2" style={{ color: 'var(--amber-dark)' }}>
                          {nudge.candidatesWaiting} candidate{nudge.candidatesWaiting !== 1 ? 's' : ''} waiting · last reviewed {nudge.daysSinceLastReview} day{nudge.daysSinceLastReview !== 1 ? 's' : ''} ago
                        </p>
                        <div className="flex flex-col gap-1.5">
                          <button
                            className="w-full rounded-[var(--radius-md)] px-2 py-1.5 text-[10px] font-semibold text-white border-none cursor-pointer"
                            style={{ background: 'var(--teal)' }}
                            onClick={() => switchRole(role.id)}
                          >
                            {nudge.isExpiringSoon ? 'Review before it expires' : 'Review now'}
                          </button>
                          {nudge.repostState === 'eligible' && (
                            repostConfirmRoleId === role.id ? (
                              <div className="rounded-[var(--radius-md)] p-2 text-[10px] bg-gray-50" style={{ border: '0.5px solid var(--border)' }}>
                                <p className="m-0 mb-1 font-semibold text-gray-700">Repost this role for another 7 days?</p>
                                <p className="m-0 mb-1 text-gray-500">This ends the current 7-day window early.</p>
                                <p className="m-0 mb-1 text-gray-500">You have reposted this role {nudge.repostsUsed} time(s). ({nudge.repostsRemaining} remaining)</p>
                                <p className="m-0 mb-2 text-gray-500">Existing candidates carry over.</p>
                                <div className="flex gap-1.5">
                                  <button className="rounded-[var(--radius-md)] px-2 py-1 text-[10px] font-semibold text-white border-none cursor-pointer" style={{ background: 'var(--teal)' }} onClick={() => { handleRepost(role.id); setRepostConfirmRoleId(null); }}>Yes, repost</button>
                                  <button className="rounded-[var(--radius-md)] px-2 py-1 text-[10px] font-medium bg-white cursor-pointer" style={{ border: '0.5px solid var(--border)', color: '#6B7280' }} onClick={() => setRepostConfirmRoleId(null)}>Cancel</button>
                                </div>
                              </div>
                            ) : (
                              <button
                                className="w-full rounded-[var(--radius-md)] px-2 py-1.5 text-[10px] font-medium bg-white cursor-pointer"
                                style={{ border: '0.5px solid var(--teal)', color: 'var(--teal)' }}
                                onClick={() => setRepostConfirmRoleId(role.id)}
                              >
                                Repost
                              </button>
                            )
                          )}
                          {nudge.repostState === 'cooldown' && (
                            <button
                              className="w-full rounded-[var(--radius-md)] px-2 py-1.5 text-[10px] font-medium bg-gray-50 cursor-not-allowed"
                              style={{ border: '0.5px solid var(--border)', color: '#9CA3AF' }}
                              disabled
                            >
                              Repost in {nudge.cooldownHoursRemaining}h
                            </button>
                          )}
                          {closeConfirmRoleId === role.id ? (
                            <div className="rounded-[var(--radius-md)] p-2 text-[10px] bg-gray-50" style={{ border: '0.5px solid var(--border)' }}>
                              <p className="m-0 mb-1 font-semibold text-gray-700">Close this role? No further candidates will be matched.</p>
                              <p className="m-0 mb-2 text-gray-500">Existing matches are unaffected.</p>
                              <div className="flex gap-1.5">
                                <button className="rounded-[var(--radius-md)] px-2 py-1 text-[10px] font-semibold text-white border-none cursor-pointer" style={{ background: '#EF4444' }} onClick={() => { handleArchiveRole(role.id); setCloseConfirmRoleId(null); }}>Yes, close</button>
                                <button className="rounded-[var(--radius-md)] px-2 py-1 text-[10px] font-medium bg-white cursor-pointer" style={{ border: '0.5px solid var(--border)', color: '#6B7280' }} onClick={() => setCloseConfirmRoleId(null)}>Cancel</button>
                              </div>
                            </div>
                          ) : (
                            <button
                              className="w-full text-[10px] font-medium bg-transparent border-none cursor-pointer p-0 text-gray-400 hover:text-gray-600 text-left"
                              onClick={() => setCloseConfirmRoleId(role.id)}
                            >
                              {nudge.isExpiringSoon ? 'Let it expire' : 'Close role'}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          </div>
        </aside>

        {/* ----------------------------------------------------------------- */}
        {/* CENTER — Review Feed */}
        {/* ----------------------------------------------------------------- */}
        <div className="p-6 overflow-y-auto">
          {/* Toolbar */}
          <div className="flex items-center justify-end mb-4">
            <div className="flex rounded-[var(--radius-md)] overflow-hidden" style={{ border: '0.5px solid var(--border)' }}>
              <button className={`px-3 py-1.5 text-xs font-medium border-none cursor-pointer ${viewMode === 'focus' ? 'text-white' : 'bg-white text-gray-600'}`} style={viewMode === 'focus' ? { background: 'var(--teal)' } : {}} onClick={() => setViewMode('focus')}>Focus</button>
              <button className={`px-3 py-1.5 text-xs font-medium border-none cursor-pointer ${viewMode === 'scan' ? 'text-white' : 'bg-white text-gray-600'}`} style={viewMode === 'scan' ? { background: 'var(--teal)' } : {}} onClick={() => setViewMode('scan')}>Scan</button>
            </div>
          </div>

          {/* No roles state — handled by welcome screen above */}
          {viewMode === 'focus' ? (
            /* ---- FOCUS MODE ---- */
            <>
              {!focusCandidate ? (
                /* Empty / all caught up */
                <div className="text-center py-16 bg-white rounded-[var(--radius-lg)]" style={{ border: '0.5px solid var(--border)' }}>
                  <div className="w-11 h-11 rounded-full mx-auto mb-3 flex items-center justify-center" style={{ background: 'var(--teal-light)' }}>
                    <span style={{ color: 'var(--teal)' }} className="text-xl">✓</span>
                  </div>
                  <p className="font-syne text-base font-bold mb-1">All caught up</p>
                  <p className="text-xs text-gray-500">{selectedRole?.title}</p>
                  <div className="flex justify-center gap-4 mt-4 text-[11px] text-gray-400">
                    <span>{shortlistedQueue.length} shortlisted</span>
                    <span>{skippedQueue.length} skipped</span>
                  </div>
                </div>
              ) : (
                <>
                  {/* Header row */}
                  <div className="flex justify-between items-center mb-3">
                    <span className="font-syne text-[11px] uppercase tracking-wider text-gray-400">Queue #{getQueuePosition(focusCandidate, queue)}</span>
                    <span className="text-xs text-gray-400"><span className="font-semibold" style={{ color: 'var(--teal)' }}>{unreviewedQueue.length}</span> remaining</span>
                  </div>

                  {/* Candidate card */}
                  <div key={focusCandidate.queue_id} ref={(el) => { if (el) { (shortlistCardRef as React.MutableRefObject<HTMLDivElement | null>).current = el; (passCardRef as React.MutableRefObject<HTMLDivElement | null>).current = el; (skipCardRef as React.MutableRefObject<HTMLDivElement | null>).current = el; } }} className="focus-card-enter bg-white rounded-[var(--radius-lg)] overflow-hidden flex flex-col" style={{ border: '0.5px solid var(--border)', maxHeight: 'calc(100vh - 200px)', boxShadow: '0 4px 24px rgba(0,0,0,0.06)' }}>
                    {/* Scrollable content */}
                    <div className="flex-1 overflow-y-auto p-6">
                      {/* Review signals */}
                      <div className="pb-4" style={{ borderBottom: '0.5px solid var(--border)' }}>
                        <div className="flex items-center justify-center mb-2">
                          <span
                            className="rounded-full px-3 py-1 text-[11px] font-bold"
                            style={{
                              color: getEvidenceLabel(focusCandidate).color,
                              background: getEvidenceLabel(focusCandidate).bg,
                              border: `0.5px solid ${getEvidenceLabel(focusCandidate).border}`,
                            }}
                          >
                            {getEvidenceLabel(focusCandidate).label}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="rounded-[var(--radius-md)] bg-gray-50 p-3 text-center">
                            <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">Evidence found</p>
                            <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>
                              {focusCoverageSummary ? formatCoverageCount(focusCoverageSummary) : '—'}
                            </p>
                            <p className="text-[10px] text-gray-400 m-0 mt-1 leading-tight">
                              {focusCoverageSummary ? formatCoverageBreakdown(focusCoverageSummary) : 'No requirements captured'}
                            </p>
                          </div>
                          <div className="rounded-[var(--radius-md)] bg-gray-50 p-3 text-center">
                            <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">MCQ</p>
                            <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>{focusCandidate.mcq_score != null ? `${Math.round(focusCandidate.mcq_score)}%` : '—'}</p>
                          </div>
                          <div className="rounded-[var(--radius-md)] bg-gray-50 p-3 text-center">
                            <p className="text-[9px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">Project/CV</p>
                            <p className="font-syne text-lg font-extrabold m-0" style={{ color: 'var(--teal)' }}>{formatPercent(focusCandidate.score_reasoning?.skills?.production_evidence_score)}</p>
                          </div>
                        </div>
                        <p className="text-[11px] text-gray-400 text-center m-0 mt-3">Ranked on role requirement evidence, assessment results, and production/project signals.</p>
                      </div>

                      {/* Projects section */}
                      {focusCandidate.extracted_projects.length > 0 && (
                        <div className="py-4" style={{ borderBottom: '0.5px solid var(--border)' }}>
                          <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 m-0 mb-3">Projects</p>
                          {focusCandidate.extracted_projects.slice(0, 3).map((p, i) => (
                            <div key={i} className="flex items-start gap-2 mb-2 last:mb-0">
                              <span className="text-gray-300 text-[13px] leading-[1.5] select-none">•</span>
                              <span className="text-[13px] text-gray-600 leading-[1.5]">
                                {p.description.length > 100 ? p.description.slice(0, 100) + '…' : p.description}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Voice response section */}
                      {focusCandidate.raw_transcript && (
                        <VoiceResponseSection transcript={focusCandidate.raw_transcript} />
                      )}

                      {/* Skill tags */}
                      <div className="py-4" style={{ borderBottom: '0.5px solid var(--border)' }}>
                        <div className="flex flex-wrap gap-1.5">
                          {focusCandidate.skills.map(s => (
                            <span key={s} className="rounded-full px-2.5 py-0.5 text-[10px] font-medium bg-gray-50 text-gray-600" style={{ border: '0.5px solid var(--border)' }}>{s}</span>
                          ))}
                        </div>
                        {focusCandidate.secondary_skills.length > 0 && (
                          <div className="mt-2">
                            <p className="text-[9px] uppercase tracking-wider text-gray-300 font-semibold m-0 mb-1">Additional skills</p>
                            <div className="flex flex-wrap gap-1">
                              {focusCandidate.secondary_skills.slice(0, 8).map(s => (
                                <span key={s} className="rounded-full px-2 py-0.5 text-[9px] text-gray-400">{s}</span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Meta — NO city */}
                      <div className="py-4">
                        <div className="flex gap-4 text-[11px] text-gray-400">
                          <span>{focusCandidate.years_experience} yrs exp</span>
                          <span>{focusCandidate.work_preference}</span>
                          {focusCandidate.mcq_score != null && <span>MCQ {Math.round(focusCandidate.mcq_score)}%</span>}
                        </div>
                      </div>
                    </div>

                    {/* Sticky action buttons + view details */}
                    <div className="px-6 py-4 bg-white" style={{ borderTop: '0.5px solid var(--border)' }}>
                      <div className="flex justify-between items-center mb-2">
                        <button
                          className="text-[11px] bg-transparent border-none cursor-pointer p-0"
                          style={{ color: 'var(--teal)' }}
                          onClick={() => openCandidateDetail(focusCandidate)}
                        >
                          View full details →
                        </button>
                      </div>
                      <div className="flex justify-center gap-3">
                        <button className="rounded-[var(--radius-md)] px-5 py-2.5 text-sm font-medium bg-white cursor-pointer" style={{ border: '0.5px solid var(--border)', color: '#6B7280' }} onClick={() => handleAction(null, 'pass')} disabled={deciding}>← Pass</button>
                        <button className="rounded-[var(--radius-md)] px-5 py-2.5 text-sm font-medium bg-white cursor-pointer" style={{ border: '0.5px solid var(--amber)', color: 'var(--amber-dark)' }} onClick={() => handleAction(null, 'skip')} disabled={deciding || unreviewedQueue.length <= 1}>⟳ Skip</button>
                        <button className="rounded-[var(--radius-md)] px-5 py-2.5 text-sm font-semibold text-white cursor-pointer border-none" style={{ background: 'var(--teal)' }} onClick={() => handleAction(null, 'shortlist')} disabled={deciding}>Shortlist →</button>
                      </div>
                      <p className="text-center text-[11px] text-gray-400 mt-2 m-0">← Pass · Space Skip · → Shortlist</p>
                    </div>
                  </div>
                </>
              )}
            </>
          ) : (
            /* ---- SCAN MODE ---- */
            <>
              {/* Filter tabs */}
              <div className="flex items-center gap-3 mb-3">
                {(['all', 'skipped', 'shortlisted'] as ScanFilter[]).map(f => (
                  <button key={f} className={`text-xs font-medium px-3 py-1.5 rounded-full border-none cursor-pointer ${scanFilter === f ? 'text-white' : 'bg-white text-gray-600'}`} style={scanFilter === f ? { background: 'var(--teal)' } : { border: '0.5px solid var(--border)' }} onClick={() => setScanFilter(f)}>
                    {f === 'all' ? `All (${queue.filter(c => c.status !== 'passed').length})` : f === 'skipped' ? `Skipped (${skippedQueue.length})` : `Shortlisted (${shortlistedQueue.length})`}
                  </button>
                ))}
              </div>

              {/* Queue meta */}
              <p className="text-xs text-gray-400 mb-4">
                {unreviewedQueue.length} to review · {shortlistedQueue.length} shortlisted · {skippedQueue.length > 0 && <span style={{ color: 'var(--amber-dark)' }}>{skippedQueue.length} skipped</span>}
                {selectedRole && <span> — review before {expiryText(selectedRole.expires_at)}</span>}
              </p>

              {/* Card grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {scanCandidates.map((c) => {
                  const evidence = getEvidenceLabel(c);
                  const queuePosition = getQueuePosition(c, queue);
                  const isSkipped = c.status === 'skipped';
                  const isShortlisted = c.status === 'shortlisted';
                  return (
                    <div
                      key={c.queue_id}
                      className="rounded-[var(--radius-lg)] p-4 cursor-pointer transition-all"
                      style={{
                        background: isShortlisted ? 'var(--teal-light)' : 'white',
                        border: isShortlisted ? '0.5px solid var(--teal)' : isSkipped ? '0.5px dashed var(--border)' : '0.5px solid var(--border)',
                        opacity: isSkipped ? 0.7 : 1,
                      }}
                      onClick={() => openCandidateDetail(c)}
                    >
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-[11px] text-gray-400">Queue #{queuePosition}</span>
                        <div className="text-right">
                          <span
                            className="inline-block rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{ color: evidence.color, background: evidence.bg, border: `0.5px solid ${evidence.border}` }}
                          >
                            {evidence.label}
                          </span>
                          <span className="block text-[9px] uppercase text-gray-400">{c.skills_overlap_count ?? 0} skill signals</span>
                        </div>
                      </div>
                      {c.raw_transcript && <p className="text-[11px] text-gray-500 m-0 mb-2 line-clamp-2">{c.raw_transcript}</p>}
                      <div className="flex flex-wrap gap-1 mb-3">
                        {c.skills.slice(0, 3).map(s => (
                          <span key={s} className="rounded-full px-2 py-0.5 text-[10px] bg-gray-50 text-gray-600" style={{ border: '0.5px solid var(--border)' }}>{s}</span>
                        ))}
                      </div>
                      {/* Footer */}
                      {isShortlisted ? (
                        <div className="text-[11px] font-semibold flex items-center gap-1" style={{ color: 'var(--teal)' }}>● Shortlisted</div>
                      ) : (
                        <div className="flex gap-1.5">
                          <button className="text-[10px] px-2 py-1 rounded bg-white cursor-pointer" style={{ border: '0.5px solid var(--border)', color: '#6B7280' }} onClick={(e) => { e.stopPropagation(); handleAction(c, 'pass'); }}>Pass</button>
                          {isSkipped ? (
                            <button className="text-[10px] px-2 py-1 rounded cursor-pointer border-none" style={{ background: 'var(--teal-light)', color: 'var(--teal)' }} onClick={(e) => { e.stopPropagation(); setQueue(prev => prev.map(q => q.queue_id === c.queue_id ? { ...q, status: 'unreviewed' } : q)); }}>↩ Unskip</button>
                          ) : (
                            <button className="text-[10px] px-2 py-1 rounded bg-white cursor-pointer" style={{ border: '0.5px solid var(--amber)', color: 'var(--amber-dark)' }} onClick={(e) => { e.stopPropagation(); handleAction(c, 'skip'); }}>Skip</button>
                          )}
                          <button className="text-[10px] px-2 py-1 rounded text-white cursor-pointer border-none" style={{ background: 'var(--teal)' }} onClick={(e) => { e.stopPropagation(); handleAction(c, 'shortlist'); }}>Shortlist</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* RIGHT PANEL — Matches */}
        {/* ----------------------------------------------------------------- */}
        <aside id="matches-panel" className="bg-white flex flex-col min-h-0" style={{ borderLeft: '0.5px solid var(--border)' }}>
          {/* Sticky header */}
          <div className="p-4 pb-2 bg-white" style={{ borderBottom: '0.5px solid var(--border)' }}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 m-0">Matches — {matches.filter(m => !selectedRoleId || m.role_id === selectedRoleId).length}</p>
              <button
                onClick={() => setMatchSort(prev => prev === 'newest' ? 'status' : 'newest')}
                className="text-[9px] bg-transparent border-none cursor-pointer p-0"
                style={{ color: 'var(--teal)' }}
              >
                {matchSort === 'newest' ? 'Newest ↕' : 'Score ↕'}
              </button>
            </div>
            <input
              type="text"
              placeholder="Search matches..."
              value={matchSearch}
              onChange={(e) => setMatchSearch(e.target.value)}
              className="w-full rounded-[var(--radius-md)] px-2.5 py-1.5 text-[11px] outline-none bg-gray-50 mb-2"
              style={{ border: '0.5px solid var(--border)' }}
            />
            {matches.filter(m => !selectedRoleId || m.role_id === selectedRoleId).length > 0 && (
              <button
                onClick={() => setShareOpen(true)}
                className="flex items-center gap-1 text-[11px] font-medium bg-transparent border-none cursor-pointer p-0"
                style={{ color: 'var(--teal)' }}
              >
                Request review
              </button>
            )}
          </div>
          {/* Scrollable matches list */}
          <div className="flex-1 overflow-y-auto p-4 pt-2 min-h-0">

          {/* Missed matches banner */}
          {missedMatchCount > 0 && (
            <div className="rounded-[var(--radius-md)] p-3 mb-3" style={{ background: 'var(--teal-light)', border: '0.5px solid var(--teal)' }}>
              <p className="text-xs font-semibold m-0" style={{ color: 'var(--teal-dark)' }}>
                🎉 {missedMatchCount} new match{missedMatchCount > 1 ? 'es' : ''} since your last visit!
              </p>
              <button
                className="text-[10px] mt-1 bg-transparent border-none cursor-pointer p-0 underline"
                style={{ color: 'var(--teal)' }}
                onClick={() => setMissedMatchCount(0)}
              >
                Dismiss
              </button>
            </div>
          )}

          {matches.filter(m => !selectedRoleId || m.role_id === selectedRoleId).length === 0 ? (
            <p className="text-xs text-gray-400">No matches yet. Keep reviewing.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {matches
                .filter(m => !selectedRoleId || m.role_id === selectedRoleId)
                .filter(m => !matchSearch || m.candidate_first_name.toLowerCase().includes(matchSearch.toLowerCase()) || m.role_title.toLowerCase().includes(matchSearch.toLowerCase()))
                .sort((a, b) => {
                  if (matchSort === 'status') {
                    return (b.match_pct ?? 0) - (a.match_pct ?? 0);
                  }
                  return new Date(b.matched_at).getTime() - new Date(a.matched_at).getTime();
                })
                .map(m => {
                const isToday = new Date(m.matched_at).toDateString() === new Date().toDateString();
                return (
                  <div key={m.id} className="rounded-[var(--radius-lg)] p-3 cursor-pointer hover:bg-gray-50 transition-colors" style={{ border: '0.5px solid var(--border)' }} onClick={() => {
                    setMatchDetailMatch(m);
                  }}>
                    <p className="text-[10px] text-gray-400 m-0 mb-0.5">{m.role_title}</p>
                    <div className="flex items-center gap-1.5">
                      {isToday && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: 'var(--teal)' }} />}
                      <span className="text-[13px] font-semibold">{m.candidate_first_name}{m.candidate_last_initial ? ` ${m.candidate_last_initial}.` : ''}</span>
                      {m.match_pct != null && (
                        <span className="ml-auto text-[11px] font-semibold" style={{ color: 'var(--teal)' }}>{m.match_pct}%</span>
                      )}
                    </div>
                    {(() => {
                      const vs = verdictSummaries[m.id];
                      if (!vs) {
                        return null; // No verdict info — match is ready to act on
                      }
                      return (
                        <div className="mt-1">
                          <button
                            onClick={(e) => { e.stopPropagation(); setVerdictSlideOverMatch(m); }}
                            className="bg-transparent border-none cursor-pointer p-0 text-[10px] font-semibold flex items-center gap-1.5"
                          >
                            {vs.recommend > 0 && <span style={{ color: 'var(--teal)' }}>✓ {vs.recommend} recommend</span>}
                            {vs.pass > 0 && <span style={{ color: '#6b7280' }}>✗ {vs.pass} pass</span>}
                            {vs.note_only > 0 && <span style={{ color: '#6b7280' }}>💬 {vs.note_only} note</span>}
                          </button>
                        </div>
                      );
                    })()}
                    <div className="flex justify-between items-center mt-1.5">
                      <span className="text-[10px] text-gray-400">{new Date(m.matched_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                    </div>
                    {m.outreach_status === 'not_contacted' && m.relay_email && (
                      <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          analytics.capture(ANALYTICS_EVENTS.hirerContactRevealed, {
                            hirer_id: hirerId,
                            role_id: m.role_id ?? null,
                            app_area: 'hirer',
                            source_page: 'dashboard_matches',
                          });
                          setOutreachMatch(m);
                        }}
                        className="block mt-2 w-full text-center rounded-[var(--radius-md)] py-1.5 text-[11px] font-medium cursor-pointer bg-white"
                        style={{ border: '0.5px solid var(--teal)', color: 'var(--teal)' }}
                      >
                        Reach out
                      </button>
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (!confirm('Not interested in this match? The candidate will be notified that the match has closed.')) return;
                          try {
                            const { data: { session } } = await supabase.auth.getSession();
                            if (!session) return;
                            const res = await fetch(edgeFunctionUrl('match-dismiss'), {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
                              body: JSON.stringify({ match_id: m.id }),
                            });
                            if (res.ok) {
                              setMatches(prev => prev.filter(match => match.id !== m.id));
                            } else {
                              const errBody = await res.json().catch(() => ({}));
                              const toast = document.createElement('div');
                              toast.textContent = errBody.error || 'Failed to dismiss match. Try again.';
                              toast.style.cssText = 'position:fixed;top:70px;left:50%;transform:translateX(-50%);background:#EF4444;color:white;padding:8px 16px;border-radius:8px;font-size:12px;font-weight:500;z-index:100;';
                              document.body.appendChild(toast);
                              setTimeout(() => toast.remove(), 3000);
                            }
                          } catch {
                            const toast = document.createElement('div');
                            toast.textContent = 'Network error. Please try again.';
                            toast.style.cssText = 'position:fixed;top:70px;left:50%;transform:translateX(-50%);background:#EF4444;color:white;padding:8px 16px;border-radius:8px;font-size:12px;font-weight:500;z-index:100;';
                            document.body.appendChild(toast);
                            setTimeout(() => toast.remove(), 3000);
                          }
                        }}
                        className="block mt-1 w-full text-center text-[10px] text-gray-400 bg-transparent border-none cursor-pointer p-0 hover:text-gray-600"
                      >
                        Not interested
                      </button>
                      </>
                    )}
                    {m.outreach_status === 'outreach_sent' && (
                      <div className="mt-1.5">
                        <p className="text-[10px] text-gray-400 m-0">Outreach sent {m.outreach_sent_at ? new Date(m.outreach_sent_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</p>
                        <p className="text-[10px] text-gray-400 m-0 mt-0.5 italic">Waiting for reply.</p>
                      </div>
                    )}
                    {m.outreach_status === 'replied' && (
                      <div className="mt-1.5 rounded-[var(--radius-md)] p-2" style={{ background: 'var(--teal-light)' }}>
                        <div className="flex items-center gap-1 mb-1">
                          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-green-500" />
                          <span className="text-[10px] text-green-700 font-semibold">Replied {m.replied_at ? new Date(m.replied_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</span>
                        </div>
                        <p className="text-[10px] m-0" style={{ color: 'var(--teal-dark)' }}>You&apos;re connected. Share your contact details directly to continue outside the platform.</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </aside>
      </div>
      )}

      {hirerId && (
        <AskAgentOverlay
          defaultContext="workspace"
          roleId={selectedRoleId ?? undefined}
          hirerId={hirerId}
          roleTitle={selectedRole?.title}
          pastCandidatesCount={pastCandidatesCount}
        />
      )}

      {/* Share matches slide-over */}
      <ShareMatchesSlideOver
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        roleId={selectedRoleId}
        matches={matches
          .filter(m => !selectedRoleId || m.role_id === selectedRoleId)
          .map<ShareableMatch>((m, i) => ({
            id: m.id,
            label: m.candidate_first_name || `Candidate #${i + 1}`,
            role_title: m.role_title,
            match_pct: m.match_pct ?? null,
          }))}
      />

      {/* Outreach compose modal */}
      <OutreachComposeModal
        open={!!outreachMatch}
        candidateName={outreachMatch?.candidate_first_name ?? ''}
        companyName="your company"
        roleTitle={outreachMatch?.role_title ?? ''}
        onClose={() => setOutreachMatch(null)}
        onSend={async (subject, message) => {
          if (!outreachMatch) return;
          const { data: { session } } = await supabase.auth.getSession();
          if (!session) return;
          const res = await fetch(edgeFunctionUrl('match-outreach'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ match_id: outreachMatch.id, action: 'outreach', subject, message }),
          });
          if (!res.ok) throw new Error('Failed');
          setMatches(prev => prev.map(match => match.id === outreachMatch.id ? { ...match, outreach_status: 'outreach_sent', outreach_sent_at: new Date().toISOString() } : match));
          setOutreachMatch(null);
        }}
      />

      {/* Verdict detail slide-over */}
      <VerdictDetailSlideOver
        open={!!verdictSlideOverMatch}
        onClose={() => setVerdictSlideOverMatch(null)}
        candidateName={verdictSlideOverMatch ? `${verdictSlideOverMatch.candidate_first_name}${verdictSlideOverMatch.candidate_last_initial ? ` ${verdictSlideOverMatch.candidate_last_initial}.` : ''}` : ''}
        matchPct={verdictSlideOverMatch?.match_pct ?? null}
        verdicts={verdictSlideOverMatch ? (verdictSummaries[verdictSlideOverMatch.id]?.details ?? []) : []}
        recommend={verdictSlideOverMatch ? (verdictSummaries[verdictSlideOverMatch.id]?.recommend ?? 0) : 0}
        pass={verdictSlideOverMatch ? (verdictSummaries[verdictSlideOverMatch.id]?.pass ?? 0) : 0}
        noteOnly={verdictSlideOverMatch ? (verdictSummaries[verdictSlideOverMatch.id]?.note_only ?? 0) : 0}
      />

      {/* Match detail slide-over */}
      <MatchDetailSlideOver
        open={!!matchDetailMatch}
        match={matchDetailMatch}
        onClose={() => setMatchDetailMatch(null)}
        onReachOut={(m) => { setMatchDetailMatch(null); setOutreachMatch(m); }}
        onDismiss={async (m) => {
          if (!confirm('Not interested in this match? The candidate will be notified that the match has closed.')) return;
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) return;
            const res = await fetch(edgeFunctionUrl('match-dismiss'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
              body: JSON.stringify({ match_id: m.id }),
            });
            if (res.ok) {
              setMatches(prev => prev.filter(match => match.id !== m.id));
              setMatchDetailMatch(null);
            }
          } catch { /* non-fatal */ }
        }}
      />
    </div>
  );
}
