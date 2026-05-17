'use client';
/**
 * Candidate Review page — single card, keyboard navigation, no identity shown.
 * Requirements: 12.1–12.7
 */
import { useState, useEffect, useCallback } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import AskAgentOverlay from '@/components/AskAgentOverlay';

const supabase = createClient();

interface ReviewCandidate {
  queue_id: string;
  candidate_id: string;
  rank: number | null;
  application_id: string;
  skills_overlap_count: number;
  skills: string[];
  years_experience: string;
  city: string;
  work_preference: string;
  mcq_score: number | null;
  voice_summary: string | null;
  voice_score: number | null;
  profile_completeness: number | null;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  scale_experience: string | null;
  integrity_score: string | null; // Requirement 33.13
  // Structured matching criterion scores — Requirement 36.12
  structured_fit_score: number | null;
  score_domain_relevance: number | null;
  score_scale_match: number | null;
  score_skills_depth: number | null;
  score_seniority_signals: number | null;
  score_trajectory: number | null;
}

function isEarlyCareer(yearsExperience: string | null | undefined): boolean {
  const years = (yearsExperience ?? '').toLowerCase();
  return years.includes('0-2') || years.includes('entry') || years.includes('junior');
}

function getEvidenceLabel(candidate: ReviewCandidate): { label: string; helper: string; color: string; bg: string; border: string } {
  const skills = candidate.skills_overlap_count ?? 0;
  const mcq = candidate.mcq_score ?? 0;
  const earlyCareer = isEarlyCareer(candidate.years_experience);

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

// Top two contributing criteria — Requirement 36.12
const CRITERION_LABELS: Record<string, string> = {
  domain_relevance: 'Domain Relevance',
  scale_match: 'Scale Match',
  skills_depth: 'Skills Depth',
  seniority_signals: 'Seniority Signals',
  trajectory: 'Trajectory',
};

function getTopTwoCriteria(candidate: ReviewCandidate): Array<{ label: string; dots: string }> {
  const scores = [
    { key: 'domain_relevance', score: candidate.score_domain_relevance ?? 0 },
    { key: 'scale_match', score: candidate.score_scale_match ?? 0 },
    { key: 'skills_depth', score: candidate.score_skills_depth ?? 0 },
    { key: 'seniority_signals', score: candidate.score_seniority_signals ?? 0 },
    { key: 'trajectory', score: candidate.score_trajectory ?? 0 },
  ];
  // Sort by score descending
  scores.sort((a, b) => b.score - a.score);
  return scores.slice(0, 2).filter(s => s.score > 0).map(s => ({
    label: CRITERION_LABELS[s.key] ?? s.key,
    // 0 = no dots, 1 = ●●, 2 = ●●● (trajectory max is 1, so 1 = ●●)
    dots: s.key === 'trajectory' ? (s.score >= 1 ? '●●' : '') : (s.score >= 2 ? '●●●' : s.score >= 1 ? '●●' : ''),
  }));
}

interface Props {
  params: { roleId: string };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function CandidateReviewPage({ params }: Props) {
  const { roleId } = params;

  if (!UUID_REGEX.test(roleId)) {
    return <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4"><p>Invalid role ID.</p></div>;
  }

  const [queue, setQueue] = useState<ReviewCandidate[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [reviewedToday, setReviewedToday] = useState(0);
  const [roleSkills, setRoleSkills] = useState<{ required: string[]; niceToHave: string[] }>({ required: [], niceToHave: [] });
  const [hirerId, setHirerId] = useState<string | null>(null);
  const [pastCandidatesCount, setPastCandidatesCount] = useState(0);

  const fetchPastCandidatesCount = useCallback(async (currentRoleId: string, hId: string) => {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const { data: pastRoles } = await supabase
      .from('roles')
      .select('id')
      .eq('hirer_id', hId)
      .neq('id', currentRoleId)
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

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      const { data: hirerData } = await supabase
        .from('hirers')
        .select('id')
        .eq('auth_user_id', session.user.id)
        .single();

      if (hirerData?.id) {
        setHirerId(hirerData.id);
        fetchPastCandidatesCount(roleId, hirerData.id);
      }

      // Fetch role skills alongside the queue — needed for skills breakdown display
      const { data: roleData } = await supabase
        .from('roles')
        .select('required_skills,nice_to_have_skills')
        .eq('id', roleId)
        .single();

      if (roleData) {
        setRoleSkills({
          required: (roleData.required_skills ?? []) as string[],
          niceToHave: (roleData.nice_to_have_skills ?? []) as string[],
        });
      }

      // Fetch review queue for this role (unreviewed candidates)
      const { data: queueData, error: qErr } = await supabase
        .from('review_queue')
        .select('id,candidate_id,rank,skills_overlap_count,mcq_score,voice_score,profile_completeness,structured_fit_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory')
        .eq('role_id', roleId)
        .eq('hirer_reviewed', false)
        .order('rank', { ascending: true })
        .limit(30);

      if (qErr) { setError('Failed to load candidates.'); return; }

      // Enrich with candidate profile data (no identity fields — Req 12.2)
      const enriched = await Promise.all((queueData ?? []).map(async (entry) => {
        const [{ data: candidate }, { data: assessment }, { data: application }] = await Promise.all([
          supabase.from('candidates').select('skills,years_experience,city,work_preference,extracted_projects,scale_experience').eq('id', entry.candidate_id).single(),
          supabase.from('assessments').select('voice_summary,integrity_score').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
          supabase.from('applications').select('id').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
        ]);
        return {
          queue_id: entry.id,
          candidate_id: entry.candidate_id,
          rank: (entry as { rank?: number | null }).rank ?? null,
          application_id: application?.id ?? '',
          skills_overlap_count: entry.skills_overlap_count,
          skills: (candidate?.skills ?? []) as string[],
          years_experience: candidate?.years_experience ?? '',
          city: candidate?.city ?? '',
          work_preference: candidate?.work_preference ?? '',
          mcq_score: entry.mcq_score,
          voice_summary: assessment?.voice_summary ?? null,
          voice_score: entry.voice_score,
          profile_completeness: entry.profile_completeness,
          extracted_projects: (candidate?.extracted_projects ?? []) as Array<{ description: string; scale: string | null }>,
          scale_experience: candidate?.scale_experience ?? null,
          integrity_score: (assessment as { integrity_score?: string | null } | null)?.integrity_score ?? null,
          structured_fit_score: (entry as { structured_fit_score?: number | null }).structured_fit_score ?? null,
          score_domain_relevance: (entry as { score_domain_relevance?: number | null }).score_domain_relevance ?? null,
          score_scale_match: (entry as { score_scale_match?: number | null }).score_scale_match ?? null,
          score_skills_depth: (entry as { score_skills_depth?: number | null }).score_skills_depth ?? null,
          score_seniority_signals: (entry as { score_seniority_signals?: number | null }).score_seniority_signals ?? null,
          score_trajectory: (entry as { score_trajectory?: number | null }).score_trajectory ?? null,
        } as ReviewCandidate;
      }));

      setQueue(enriched);
      setIndex(0);

      // Count reviewed today
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const { count } = await supabase
        .from('review_queue')
        .select('id', { count: 'exact', head: true })
        .eq('role_id', roleId)
        .eq('hirer_reviewed', true)
        .gte('updated_at', today.toISOString());
      setReviewedToday(count ?? 0);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [roleId, fetchPastCandidatesCount]);

  useEffect(() => { fetchQueue(); }, [fetchQueue]);

  // Keyboard navigation — Req 12.3, 12.4
  const decide = useCallback(async (decision: 'yes' | 'no') => {
    const candidate = queue[index];
    if (!candidate || deciding) return;
    setDeciding(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // Mark as reviewed in queue
      await supabase.from('review_queue').update({ hirer_reviewed: true, updated_at: new Date().toISOString() }).eq('id', candidate.queue_id);

      // Record hirer decision
      if (candidate.application_id) {
        await fetch(edgeFunctionUrl('hirer-decision'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ application_id: candidate.application_id, decision }),
        });
      }

      setReviewedToday((n) => n + 1);
      setIndex((i) => i + 1);
    } catch { /* non-fatal */ } finally {
      setDeciding(false);
    }
  }, [queue, index, deciding]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') decide('yes');
      if (e.key === 'ArrowLeft') decide('no');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [decide]);

  if (loading) return <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4"><p>Loading candidates…</p></div>;
  if (error) return <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4"><p className="text-red-600" role="alert">{error}</p><button onClick={fetchQueue}>Retry</button></div>;

  const candidate = queue[index];
  const evidence = candidate ? getEvidenceLabel(candidate) : null;
  const queuePosition = candidate?.rank ?? index + 1;

  return (
    <main className="max-w-xl mx-auto px-6 py-8 min-h-screen">
      {/* Reviewed today counter — Req 12.5 */}
      <div className="flex justify-between items-center mb-6">
        <a href={`/dashboard`} className="text-gray-500 no-underline text-sm">← Dashboard</a>
        <span className="text-sm text-gray-500 font-medium" aria-label={`${reviewedToday} reviewed today`}>
          {reviewedToday} reviewed today
        </span>
      </div>

      {/* Req 12.6 — empty state */}
      {!candidate ? (
        <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
          <p className="text-lg font-semibold text-gray-900 text-center">You've reviewed all candidates for this role.</p>
        </div>
      ) : (
        <>
          {/* Bias-free policy note — Requirement 30 */}
          <div className="bg-green-50 border border-green-200 rounded-lg px-3.5 py-2.5 mb-4" role="note">
            <span className="text-[13px] text-green-700">
              🔒 Raw CVs are never shared. You see structured extracted data only — no company names, no university names, no employment gaps.
            </span>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-7 shadow-md mb-6" role="region" aria-label="Candidate card">
            {/* Queue position and evidence label */}
            <div className="flex justify-between items-center mb-5 pb-4 border-b border-gray-100">
              <span className="text-[13px] font-semibold text-gray-500 uppercase tracking-wide">Queue #{queuePosition}</span>
              <div className="flex flex-col items-end gap-1">
                {evidence && (
                  <span
                    className="font-bold text-sm rounded-lg px-3 py-1"
                    style={{ color: evidence.color, background: evidence.bg, border: `0.5px solid ${evidence.border}` }}
                  >
                    {evidence.label}
                  </span>
                )}
                <span className="text-xs text-gray-400">
                  {(() => {
                    const candidateSkillsLower = candidate.skills.map(s => s.toLowerCase());
                    const reqMatches = roleSkills.required.filter(s => candidateSkillsLower.includes(s.toLowerCase())).length;
                    const niceMatches = roleSkills.niceToHave.filter(s => candidateSkillsLower.includes(s.toLowerCase())).length;
                    const reqPart = `${reqMatches}/${roleSkills.required.length} required`;
                    const nicePart = roleSkills.niceToHave.length > 0 ? ` · ${niceMatches}/${roleSkills.niceToHave.length} preferred` : '';
                    return `${reqPart}${nicePart} · MCQ ${candidate.mcq_score != null ? `${Math.round(candidate.mcq_score)}%` : '—'} · Voice ${candidate.voice_score != null ? `${candidate.voice_score}/10` : '—'}`;
                  })()}
                </span>
              </div>
            </div>

            {/* Top 5 skills — Req 12.1, no name/photo/demographics — Req 12.2 */}
            <div className="mb-5">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Top skills</p>
              <div className="flex flex-wrap gap-1.5">
                {candidate.skills.slice(0, 5).map((s) => (
                  <span key={s} className="bg-blue-50 text-blue-700 rounded-full px-3 py-1 text-[13px] font-medium">{s}</span>
                ))}
              </div>
            </div>

            {/* Background match label and top criteria — Requirement 36.12 */}
            {candidate.structured_fit_score !== null && evidence && (
              <div className="mb-4">
                <span
                  className="inline-block rounded-full px-3 py-1 text-[13px] font-semibold"
                  style={{ color: evidence.color, background: evidence.bg, border: `0.5px solid ${evidence.border}` }}
                >
                  {evidence.helper}
                </span>
                {getTopTwoCriteria(candidate).length > 0 && (
                  <p className="text-xs text-gray-500 mt-1.5">
                    Matched on: {getTopTwoCriteria(candidate).map(c => `${c.label} ${c.dots}`).join(' · ')}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 mb-5">
              <div className="flex flex-col gap-0.5"><span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Experience</span><span className="text-[15px] text-gray-900 font-medium">{candidate.years_experience} yrs</span></div>
              <div className="flex flex-col gap-0.5"><span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">City</span><span className="text-[15px] text-gray-900 font-medium">{candidate.city}</span></div>
              <div className="flex flex-col gap-0.5"><span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Work pref</span><span className="text-[15px] text-gray-900 font-medium">{candidate.work_preference}</span></div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">MCQ score</span>
                <span className="text-[15px] text-gray-900 font-medium">{candidate.mcq_score != null ? `${candidate.mcq_score}%` : '—'}</span>
              </div>
            </div>

            {candidate.voice_summary && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Voice AI summary</p>
                <p className="text-sm text-gray-700 leading-relaxed m-0">{candidate.voice_summary}</p>
              </div>
            )}

            {/* Project highlights — Requirement 23.10, no company names */}
            {candidate.scale_experience && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Largest system built</p>
                <p className="text-sm text-gray-700 leading-relaxed m-0">{candidate.scale_experience}</p>
              </div>
            )}

            {candidate.extracted_projects.length > 0 && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Project highlights</p>
                {candidate.extracted_projects.slice(0, 3).map((p, i) => (
                  <div key={i} className="flex justify-between items-start gap-2 mb-1.5">
                    <span className="text-[13px] text-gray-700 flex-1">{p.description}</span>
                    {p.scale && <span className="text-xs text-blue-600 font-semibold whitespace-nowrap bg-blue-50 rounded-full px-2 py-0.5">{p.scale}</span>}
                  </div>
                ))}
              </div>
            )}

            {/* Integrity score — Requirement 33.13 */}
            {candidate.integrity_score && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Assessment integrity</p>
                <span className={`inline-block rounded-full px-3 py-1 text-[13px] font-semibold ${
                  candidate.integrity_score === 'high_integrity' ? 'bg-green-100 text-green-600'
                    : candidate.integrity_score === 'medium_integrity' ? 'bg-amber-50 text-amber-800'
                    : 'bg-red-50 text-red-600'
                }`}>
                  {candidate.integrity_score === 'high_integrity' ? '✓ High Integrity'
                    : candidate.integrity_score === 'medium_integrity' ? '~ Medium Integrity'
                    : '⚠ Review Recommended'}
                </span>
                <p className="text-[11px] text-gray-400 mt-1.5 mb-0">
                  Integrity is informational only. Never auto-disqualifies. The hirer decides.
                </p>
              </div>
            )}
          </div>

          {/* Action buttons + keyboard hint */}
          <div className="flex justify-center gap-6 mb-3">
            <button
              className="bg-white text-red-600 border border-red-200 hover:bg-red-50 rounded-lg px-9 py-3.5 text-base font-semibold cursor-pointer min-w-[120px]"
              onClick={() => decide('no')}
              disabled={deciding}
              aria-label="Skip candidate (left arrow)"
            >
              ✕ Skip
            </button>
            <button
              className="bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-9 py-3.5 text-base font-semibold cursor-pointer min-w-[120px]"
              onClick={() => decide('yes')}
              disabled={deciding}
              aria-label="Yes to candidate (right arrow)"
            >
              ✓ Yes
            </button>
          </div>
          <p className="text-center text-xs text-gray-400 mb-4">← / → arrow keys to navigate</p>

          <p className="text-center text-[13px] text-gray-500">{index + 1} of {queue.length} candidates</p>
        </>
      )}

      {hirerId && (
        <AskAgentOverlay
          defaultContext={candidate ? 'candidate' : 'workspace'}
          candidateId={candidate?.candidate_id}
          roleId={roleId}
          hirerId={hirerId}
          candidateLabel={candidate ? `Queue #${queuePosition}` : undefined}
          pastCandidatesCount={pastCandidatesCount}
        />
      )}
    </main>
  );
}
