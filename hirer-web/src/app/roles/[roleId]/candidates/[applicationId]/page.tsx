'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Detail = {
  roleTitle: string;
  label: string;
  score: number | null;
  rank: number | null;
  skills: string[];
  secondarySkills: string[];
  yearsExperience: string | null;
  workPreference: string | null;
  mcqScore: number | null;
  mcqBreakdown: Array<{ question?: string; selected?: string; correct?: boolean; explanation?: string }> | null;
  voiceSummary: string | null;
  voiceTranscript: string | null;
  categories: Array<{ label: string; value: number | null }>;
};

function toPercent(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
}

function candidateLabel(rank: number | null): string {
  if (!rank || rank < 1 || rank > 26) return 'Candidate';
  return `Candidate ${String.fromCharCode(64 + rank)}`;
}

export default function CandidateAssessmentPage({ params }: { params: { roleId: string; applicationId: string } }) {
  const { roleId, applicationId } = params;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!UUID_REGEX.test(roleId) || !UUID_REGEX.test(applicationId)) {
      setError('Invalid assessment link.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const { data: application, error: appError } = await supabase
        .from('applications')
        .select('id,candidate_id,role_id')
        .eq('id', applicationId)
        .eq('role_id', roleId)
        .single();

      if (appError || !application) {
        setError('Could not load this assessment.');
        return;
      }

      const [{ data: role }, { data: queue }, { data: candidate }, { data: assessment }] = await Promise.all([
        supabase.from('roles').select('title').eq('id', roleId).single(),
        supabase
          .from('review_queue')
          .select('rank,structured_fit_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory,mcq_score')
          .eq('role_id', roleId)
          .eq('candidate_id', application.candidate_id)
          .maybeSingle(),
        supabase
          .from('candidates')
          .select('skills,secondary_skills,years_experience,work_preference')
          .eq('id', application.candidate_id)
          .single(),
        supabase
          .from('assessments')
          .select('voice_summary,raw_transcript,mcq_breakdown,mcq_score')
          .eq('role_id', roleId)
          .eq('candidate_id', application.candidate_id)
          .maybeSingle(),
      ]);

      setDetail({
        roleTitle: (role as { title?: string } | null)?.title ?? 'Role',
        label: candidateLabel((queue as { rank?: number | null } | null)?.rank ?? null),
        rank: (queue as { rank?: number | null } | null)?.rank ?? null,
        score: toPercent((queue as { structured_fit_score?: number | string | null } | null)?.structured_fit_score),
        skills: ((candidate as { skills?: string[] } | null)?.skills ?? []) as string[],
        secondarySkills: ((candidate as { secondary_skills?: string[] } | null)?.secondary_skills ?? []) as string[],
        yearsExperience: (candidate as { years_experience?: string | null } | null)?.years_experience ?? null,
        workPreference: (candidate as { work_preference?: string | null } | null)?.work_preference ?? null,
        mcqScore: toPercent((queue as { mcq_score?: number | string | null } | null)?.mcq_score ?? (assessment as { mcq_score?: number | string | null } | null)?.mcq_score),
        mcqBreakdown: ((assessment as { mcq_breakdown?: Detail['mcqBreakdown'] } | null)?.mcq_breakdown ?? null),
        voiceSummary: (assessment as { voice_summary?: string | null } | null)?.voice_summary ?? null,
        voiceTranscript: (assessment as { raw_transcript?: string | null } | null)?.raw_transcript ?? null,
        categories: [
          { label: 'Technical depth', value: (queue as { score_skills_depth?: number | null } | null)?.score_skills_depth ?? null },
          { label: 'Domain relevance', value: (queue as { score_domain_relevance?: number | null } | null)?.score_domain_relevance ?? null },
          { label: 'Seniority signals', value: (queue as { score_seniority_signals?: number | null } | null)?.score_seniority_signals ?? null },
          { label: 'Trajectory', value: (queue as { score_trajectory?: number | null } | null)?.score_trajectory ?? null },
          { label: 'Scale match', value: (queue as { score_scale_match?: number | null } | null)?.score_scale_match ?? null },
        ],
      });
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [applicationId, roleId]);

  useEffect(() => { void loadDetail(); }, [loadDetail]);

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-gray-50 p-6">
        <p className="text-sm text-gray-500">Loading assessment...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <a href={`/roles/${roleId}/compare`} className="text-sm font-medium text-gray-500 no-underline hover:text-gray-900">Back to comparison</a>

        {error && <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        {detail && (
          <article className="mt-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-col gap-4 border-b border-gray-100 pb-5 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="m-0 text-sm font-semibold text-teal-700">{detail.roleTitle}</p>
                <h1 className="m-0 mt-1 font-syne text-3xl font-extrabold text-gray-900">{detail.label}</h1>
                <p className="m-0 mt-1 text-sm text-gray-500">Blind assessment detail. Identifying information is not shown.</p>
              </div>
              <div className="rounded-2xl bg-gray-900 px-5 py-4 text-center text-white">
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-300">Match score</p>
                <p className="m-0 mt-1 text-3xl font-extrabold">{detail.score ?? '—'}%</p>
              </div>
            </div>

            <section className="mt-6 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg bg-gray-50 p-4">
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-400">Rank</p>
                <p className="m-0 mt-1 text-lg font-bold text-gray-900">{detail.rank ? `#${detail.rank}` : '—'}</p>
              </div>
              <div className="rounded-lg bg-gray-50 p-4">
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-400">MCQ</p>
                <p className="m-0 mt-1 text-lg font-bold text-gray-900">{detail.mcqScore ?? '—'}%</p>
              </div>
              <div className="rounded-lg bg-gray-50 p-4">
                <p className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-400">Experience</p>
                <p className="m-0 mt-1 text-lg font-bold text-gray-900">{detail.yearsExperience ?? '—'}</p>
              </div>
            </section>

            <section className="mt-6">
              <h2 className="m-0 mb-3 font-syne text-xl font-extrabold text-gray-900">Skills</h2>
              <div className="flex flex-wrap gap-2">
                {[...detail.skills, ...detail.secondarySkills].slice(0, 16).map((skill) => (
                  <span key={skill} className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-700">{skill}</span>
                ))}
              </div>
            </section>

            <section className="mt-6">
              <h2 className="m-0 mb-3 font-syne text-xl font-extrabold text-gray-900">Score breakdown</h2>
              <div className="space-y-3">
                {detail.categories.map((category) => (
                  <div key={category.label}>
                    <div className="mb-1 flex justify-between text-sm text-gray-600">
                      <span>{category.label}</span>
                      <span>{category.value ?? '—'}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                      <div className="h-full rounded-full bg-gray-900" style={{ width: `${Math.min(100, Math.max(0, (category.value ?? 0) * 20))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {(detail.voiceSummary || detail.voiceTranscript) && (
              <section className="mt-6">
                <h2 className="m-0 mb-3 font-syne text-xl font-extrabold text-gray-900">Voice response</h2>
                {detail.voiceSummary && <p className="rounded-lg bg-gray-50 p-4 text-sm leading-relaxed text-gray-700">{detail.voiceSummary}</p>}
                {detail.voiceTranscript && (
                  <details className="rounded-lg border border-gray-200 bg-white p-4">
                    <summary className="cursor-pointer text-sm font-semibold text-gray-900">Read transcript</summary>
                    <p className="mt-3 max-h-72 overflow-y-auto text-sm leading-relaxed text-gray-600">{detail.voiceTranscript}</p>
                  </details>
                )}
              </section>
            )}

            {detail.mcqBreakdown && detail.mcqBreakdown.length > 0 && (
              <section className="mt-6">
                <h2 className="m-0 mb-3 font-syne text-xl font-extrabold text-gray-900">MCQ evidence</h2>
                <div className="space-y-3">
                  {detail.mcqBreakdown.slice(0, 10).map((item, index) => (
                    <div key={`${item.question ?? 'question'}-${index}`} className="rounded-lg border border-gray-200 p-4">
                      <p className="m-0 text-sm font-semibold text-gray-900">Question {index + 1}</p>
                      {item.question && <p className="m-0 mt-1 text-sm text-gray-700">{item.question}</p>}
                      <p className="m-0 mt-2 text-xs font-semibold text-gray-500">{item.correct ? 'Correct' : 'Needs review'}</p>
                      {item.explanation && <p className="m-0 mt-2 text-sm text-gray-600">{item.explanation}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </article>
        )}
      </div>
    </main>
  );
}
