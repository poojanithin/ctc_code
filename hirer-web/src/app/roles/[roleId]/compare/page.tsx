'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Role = {
  id: string;
  title: string;
  required_skills: string[] | null;
  nice_to_have_skills: string[] | null;
};

type ScoreReasoning = {
  skills?: {
    evidence_matches?: Array<{ requirement?: string; matched?: boolean }>;
  };
};

type CandidateComparison = {
  queueId: string;
  candidateId: string;
  applicationId: string;
  rank: number;
  label: string;
  overallScore: number | null;
  mcqScore: number | null;
  requirementMatched: number;
  requirementTotal: number;
  skills: string[];
  yearsExperience: string | null;
  workPreference: string | null;
  voiceSummary: string | null;
  voiceTranscript: string | null;
  status: string;
  categoryScores: Array<{ label: string; value: number | null }>;
};

function labelForIndex(index: number): string {
  return `Candidate ${String.fromCharCode(65 + index)}`;
}

function toPercent(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
}

function scoreColor(score: number | null): string {
  if (score === null) return '#9CA3AF';
  if (score >= 90) return '#30D158';
  if (score >= 75) return '#0A84FF';
  if (score >= 60) return '#FFD60A';
  return '#9CA3AF';
}

function scoreTrack(score: number | null): string {
  const value = score ?? 0;
  const color = scoreColor(score);
  return `conic-gradient(${color} ${value * 3.6}deg, #E5E7EB ${value * 3.6}deg)`;
}

function countRequirements(role: Role | null, candidateSkills: string[], fallback: number): { matched: number; total: number } {
  const required = role?.required_skills ?? [];
  const total = required.length;
  if (!total) return { matched: fallback, total: Math.max(fallback, 1) };
  const lowerSkills = new Set(candidateSkills.map((skill) => skill.toLowerCase()));
  const matched = required.filter((skill) => lowerSkills.has(skill.toLowerCase())).length;
  return { matched, total };
}

function scoreWidth(value: number | null): string {
  if (value === null) return '0%';
  const normalized = value <= 5 ? value * 20 : value <= 10 ? value * 10 : value;
  return `${Math.max(0, Math.min(100, normalized))}%`;
}

function CandidateCard({
  candidate,
  topCard,
  onRequestInterview,
  onPass,
  roleId,
}: {
  candidate: CandidateComparison;
  topCard?: boolean;
  onRequestInterview: (candidate: CandidateComparison) => void;
  onPass: (candidate: CandidateComparison) => void;
  roleId: string;
}) {
  const touchStart = useRef<number | null>(null);
  const disabled = candidate.status === 'interview_requested' || candidate.status === 'passed';

  return (
    <article
      className={`rounded-2xl border bg-white p-5 shadow-sm transition-all ${candidate.status === 'passed' ? 'opacity-55' : ''}`}
      style={{ borderColor: topCard ? 'var(--teal)' : '#E5E7EB' }}
      onTouchStart={(event) => { touchStart.current = event.touches[0]?.clientX ?? null; }}
      onTouchEnd={(event) => {
        const start = touchStart.current;
        const end = event.changedTouches[0]?.clientX ?? null;
        touchStart.current = null;
        if (start === null || end === null || disabled) return;
        const delta = end - start;
        if (delta > 80) onRequestInterview(candidate);
        if (delta < -80) onPass(candidate);
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-gray-900 px-2.5 py-1 text-xs font-semibold text-white">#{candidate.rank}</span>
            <h2 className="m-0 font-syne text-xl font-extrabold text-gray-900">{candidate.label}</h2>
          </div>
          <p className="m-0 mt-1 text-sm text-gray-500">
            {candidate.requirementMatched}/{candidate.requirementTotal} requirements matched
          </p>
        </div>
        <div
          className="grid h-20 w-20 place-items-center rounded-full p-1"
          style={{ background: scoreTrack(candidate.overallScore) }}
          aria-label={`Overall score ${candidate.overallScore ?? 'not available'}`}
        >
          <div className="grid h-full w-full place-items-center rounded-full bg-white">
            <span className="text-lg font-extrabold text-gray-900">{candidate.overallScore ?? '—'}%</span>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {candidate.skills.slice(0, 8).map((skill) => (
          <span key={skill} className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700">
            {skill}
          </span>
        ))}
      </div>

      <div className="mt-5">
        <div className="mb-1 flex justify-between text-xs font-semibold text-gray-500">
          <span>Requirement overlap</span>
          <span>{candidate.requirementMatched}/{candidate.requirementTotal}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-gray-100">
          <div
            className="h-full rounded-full bg-teal-500 transition-[width] duration-700"
            style={{ width: `${Math.round((candidate.requirementMatched / Math.max(candidate.requirementTotal, 1)) * 100)}%` }}
          />
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {candidate.categoryScores.map((score) => (
          <div key={score.label}>
            <div className="mb-1 flex justify-between text-xs font-medium text-gray-500">
              <span>{score.label}</span>
              <span>{score.value ?? '—'}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full rounded-full bg-gray-900 transition-[width] duration-700" style={{ width: scoreWidth(score.value) }} />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-gray-50 p-3">
          <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-400">MCQ</p>
          <p className="m-0 mt-1 font-bold text-gray-900">{candidate.mcqScore ?? '—'}%</p>
        </div>
        <div className="rounded-lg bg-gray-50 p-3">
          <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-400">Experience</p>
          <p className="m-0 mt-1 font-bold text-gray-900">{candidate.yearsExperience ?? '—'}</p>
        </div>
      </div>

      {(candidate.voiceSummary || candidate.voiceTranscript) && (
        <details className="mt-5 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">Voice response evidence</summary>
          {candidate.voiceSummary && <p className="mb-2 mt-3 text-sm leading-relaxed text-gray-700">{candidate.voiceSummary}</p>}
          {candidate.voiceTranscript && <p className="m-0 max-h-40 overflow-y-auto text-xs leading-relaxed text-gray-500">{candidate.voiceTranscript}</p>}
        </details>
      )}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          className="min-h-11 flex-1 rounded-lg border-none bg-teal-600 px-4 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => onRequestInterview(candidate)}
          disabled={disabled}
        >
          {candidate.status === 'interview_requested' ? 'Interview requested' : 'Request interview'}
        </button>
        <a
          className="min-h-11 flex-1 rounded-lg border border-gray-200 px-4 py-3 text-center text-sm font-semibold text-gray-700 no-underline"
          href={candidate.applicationId ? `/roles/${roleId}/candidates/${candidate.applicationId}` : `/roles/${roleId}/review`}
          title="Open the full blind assessment."
        >
          See full assessment
        </a>
        <button
          type="button"
          className="min-h-11 flex-1 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-500 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => onPass(candidate)}
          disabled={disabled}
        >
          {candidate.status === 'passed' ? 'Passed' : 'Pass'}
        </button>
      </div>
    </article>
  );
}

export default function RoleComparePage({ params }: { params: { roleId: string } }) {
  const { roleId } = params;
  const [role, setRole] = useState<Role | null>(null);
  const [candidates, setCandidates] = useState<CandidateComparison[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingInterview, setPendingInterview] = useState<CandidateComparison | null>(null);
  const [acting, setActing] = useState(false);

  const topThree = useMemo(() => candidates.slice(0, 3), [candidates]);
  const remaining = useMemo(() => candidates.slice(3), [candidates]);

  const loadComparison = useCallback(async () => {
    if (!UUID_REGEX.test(roleId)) {
      setError('Invalid role.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const { data: roleData, error: roleError } = await supabase
        .from('roles')
        .select('id,title,required_skills,nice_to_have_skills')
        .eq('id', roleId)
        .single();

      if (roleError || !roleData) {
        setError('Could not load this role.');
        return;
      }

      const loadedRole = roleData as Role;
      setRole(loadedRole);

      await fetch(`/api/roles/${roleId}/compare-viewed`, { method: 'POST' }).catch(() => null);

      const { data: queueData, error: queueError } = await supabase
        .from('review_queue')
        .select('id,candidate_id,rank,skills_overlap_count,mcq_score,structured_fit_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory,score_reasoning,hirer_reviewed')
        .eq('role_id', roleId)
        .order('rank', { ascending: true })
        .limit(50);

      if (queueError) {
        setError('Could not load the comparison queue.');
        return;
      }

      const enriched = await Promise.all((queueData ?? []).map(async (entry, index) => {
        const [{ data: candidate }, { data: assessment }, { data: application }] = await Promise.all([
          supabase.from('candidates').select('skills,years_experience,work_preference').eq('id', entry.candidate_id).single(),
          supabase.from('assessments').select('voice_summary,raw_transcript').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).maybeSingle(),
          supabase.from('applications').select('id,status').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).maybeSingle(),
        ]);

        const skills = ((candidate as { skills?: string[] } | null)?.skills ?? []) as string[];
        const reasoning = (entry as { score_reasoning?: ScoreReasoning | null }).score_reasoning ?? null;
        const evidenceMatches = reasoning?.skills?.evidence_matches?.filter((match) => match.matched).length;
        const requirementCount = reasoning?.skills?.evidence_matches?.length;
        const overlap = countRequirements(loadedRole, skills, entry.skills_overlap_count ?? 0);

        return {
          queueId: entry.id,
          candidateId: entry.candidate_id,
          applicationId: (application as { id?: string } | null)?.id ?? '',
          rank: (entry.rank ?? index + 1) as number,
          label: labelForIndex(index),
          overallScore: toPercent((entry as { structured_fit_score?: number | string | null }).structured_fit_score),
          mcqScore: toPercent(entry.mcq_score),
          requirementMatched: evidenceMatches ?? overlap.matched,
          requirementTotal: requirementCount ?? overlap.total,
          skills,
          yearsExperience: (candidate as { years_experience?: string | null } | null)?.years_experience ?? null,
          workPreference: (candidate as { work_preference?: string | null } | null)?.work_preference ?? null,
          voiceSummary: (assessment as { voice_summary?: string | null } | null)?.voice_summary ?? null,
          voiceTranscript: (assessment as { raw_transcript?: string | null } | null)?.raw_transcript ?? null,
          status: (application as { status?: string | null } | null)?.status ?? ((entry as { hirer_reviewed?: boolean }).hirer_reviewed ? 'passed' : 'pending'),
          categoryScores: [
            { label: 'Technical depth', value: (entry as { score_skills_depth?: number | null }).score_skills_depth ?? null },
            { label: 'Domain relevance', value: (entry as { score_domain_relevance?: number | null }).score_domain_relevance ?? null },
            { label: 'Seniority signals', value: (entry as { score_seniority_signals?: number | null }).score_seniority_signals ?? null },
            { label: 'Trajectory', value: (entry as { score_trajectory?: number | null }).score_trajectory ?? null },
            { label: 'Scale match', value: (entry as { score_scale_match?: number | null }).score_scale_match ?? null },
          ],
        } as CandidateComparison;
      }));

      setCandidates(enriched);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [roleId]);

  useEffect(() => { void loadComparison(); }, [loadComparison]);

  const runAction = useCallback(async (candidate: CandidateComparison, action: 'interview_requested' | 'passed') => {
    if (!candidate.applicationId || acting) return;
    setActing(true);
    setError(null);
    try {
      const res = await fetch(`/api/roles/${roleId}/candidate-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ application_id: candidate.applicationId, action }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not update this candidate.');
        return;
      }
      setCandidates((prev) => prev.map((item) => item.applicationId === candidate.applicationId ? { ...item, status: action } : item));
    } catch {
      setError('Could not update this candidate. Please try again.');
    } finally {
      setActing(false);
      setPendingInterview(null);
    }
  }, [acting, roleId]);

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-gray-50 p-6">
        <p className="text-sm text-gray-500">Loading comparison...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <a href="/dashboard" className="text-sm font-medium text-gray-500 no-underline hover:text-gray-900">Back to dashboard</a>
            <h1 className="m-0 mt-2 font-syne text-3xl font-extrabold text-gray-900">{role?.title ?? 'Role'} comparison</h1>
            <p className="m-0 mt-1 text-sm text-gray-500">Blind review view. Candidate names and identifying details are not shown.</p>
          </div>
          {candidates.length > 0 && (
            <span className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 ring-1 ring-gray-200">
              {candidates.length} candidates in queue
            </span>
          )}
        </div>

        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        {candidates.length === 0 ? (
          <section className="grid min-h-[50vh] place-items-center rounded-2xl border border-gray-200 bg-white p-8 text-center">
            <div>
              <h2 className="m-0 font-syne text-2xl font-extrabold text-gray-900">Assessments in progress.</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-gray-500">
                We will WhatsApp you when your shortlist is ready.
              </p>
            </div>
          </section>
        ) : (
          <>
            <section className="grid snap-x grid-flow-col auto-cols-[88%] gap-4 overflow-x-auto pb-4 sm:auto-cols-[70%] lg:grid-flow-row lg:grid-cols-3 lg:overflow-visible">
              {topThree.map((candidate, index) => (
                <div key={candidate.queueId} className="snap-center">
                  <CandidateCard
                    candidate={candidate}
                    topCard={index === 0}
                    roleId={roleId}
                    onRequestInterview={setPendingInterview}
                    onPass={(item) => void runAction(item, 'passed')}
                  />
                </div>
              ))}
            </section>

            {remaining.length > 0 && (
              <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-4">
                <h2 className="m-0 mb-3 font-syne text-xl font-extrabold text-gray-900">Remaining candidates</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-gray-100 text-xs uppercase tracking-wide text-gray-400">
                        <th className="py-3">Rank</th>
                        <th className="py-3">Candidate</th>
                        <th className="py-3">Score</th>
                        <th className="py-3">MCQ</th>
                        <th className="py-3">Requirements</th>
                        <th className="py-3">Skills</th>
                        <th className="py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {remaining.map((candidate) => (
                        <tr key={candidate.queueId} className="border-b border-gray-50">
                          <td className="py-3 font-semibold text-gray-900">#{candidate.rank}</td>
                          <td className="py-3 text-gray-700">{candidate.label}</td>
                          <td className="py-3 font-semibold text-gray-900">{candidate.overallScore ?? '—'}%</td>
                          <td className="py-3 text-gray-700">{candidate.mcqScore ?? '—'}%</td>
                          <td className="py-3 text-gray-700">{candidate.requirementMatched}/{candidate.requirementTotal}</td>
                          <td className="py-3 text-gray-500">{candidate.skills.slice(0, 4).join(', ')}</td>
                          <td className="py-3 text-gray-500">{candidate.status.replaceAll('_', ' ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {pendingInterview && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="m-0 font-syne text-xl font-extrabold text-gray-900">Send interview request?</h2>
            <p className="mt-2 text-sm leading-relaxed text-gray-600">
              Mark {pendingInterview.label} for interview for this role.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                className="min-h-11 flex-1 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-600"
                onClick={() => setPendingInterview(null)}
                disabled={acting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="min-h-11 flex-1 rounded-lg border-none bg-teal-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
                onClick={() => void runAction(pendingInterview, 'interview_requested')}
                disabled={acting}
              >
                {acting ? 'Sending...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
