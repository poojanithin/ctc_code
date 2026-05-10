'use client';
/**
 * MatchDetailSlideOver
 *
 * Right-edge slide-over showing full candidate details for a confirmed match.
 * Fetches candidate profile, assessment, and dimension scores on open.
 * Shows the same content as the focus card plus match-specific actions.
 */
import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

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

interface CandidateDetail {
  skills: string[];
  secondary_skills: string[];
  years_experience: string;
  work_preference: string;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  voice_summary: string | null;
  raw_transcript: string | null;
  mcq_score: number | null;
  score_domain_relevance: number | null;
  score_scale_match: number | null;
  score_skills_depth: number | null;
  score_seniority_signals: number | null;
  score_trajectory: number | null;
}

interface Props {
  open: boolean;
  match: MatchRecord | null;
  onClose: () => void;
  onReachOut: (match: MatchRecord) => void;
  onDismiss: (match: MatchRecord) => void;
}

export default function MatchDetailSlideOver({ open, match, onClose, onReachOut, onDismiss }: Props) {
  const [detail, setDetail] = useState<CandidateDetail | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchDetail = useCallback(async (m: MatchRecord) => {
    setLoading(true);
    setDetail(null);
    try {
      // Get candidate_id from the match
      const { data: matchRow } = await supabase
        .from('matches')
        .select('candidate_id, role_id')
        .eq('id', m.id)
        .single();

      if (!matchRow) { setLoading(false); return; }

      const [{ data: candidate }, { data: assessment }, { data: queueEntry }] = await Promise.all([
        supabase.from('candidates').select('skills, secondary_skills, years_experience, work_preference, extracted_projects').eq('id', matchRow.candidate_id).single(),
        supabase.from('assessments').select('voice_summary, raw_transcript, mcq_score').eq('candidate_id', matchRow.candidate_id).eq('role_id', matchRow.role_id).single(),
        supabase.from('review_queue').select('score_domain_relevance, score_scale_match, score_skills_depth, score_seniority_signals, score_trajectory').eq('candidate_id', matchRow.candidate_id).eq('role_id', matchRow.role_id).maybeSingle(),
      ]);

      setDetail({
        skills: (candidate?.skills ?? []) as string[],
        secondary_skills: ((candidate as Record<string, unknown>)?.secondary_skills ?? []) as string[],
        years_experience: candidate?.years_experience ?? '',
        work_preference: candidate?.work_preference ?? '',
        extracted_projects: (candidate?.extracted_projects ?? []) as Array<{ description: string; scale: string | null }>,
        voice_summary: assessment?.voice_summary ?? null,
        raw_transcript: (assessment as { raw_transcript?: string } | null)?.raw_transcript ?? null,
        mcq_score: assessment?.mcq_score ?? null,
        score_domain_relevance: queueEntry?.score_domain_relevance ?? null,
        score_scale_match: queueEntry?.score_scale_match ?? null,
        score_skills_depth: queueEntry?.score_skills_depth ?? null,
        score_seniority_signals: queueEntry?.score_seniority_signals ?? null,
        score_trajectory: queueEntry?.score_trajectory ?? null,
      });
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && match && !match.id.startsWith('optimistic-')) {
      fetchDetail(match);
    }
  }, [open, match, fetchDetail]);

  if (!open || !match) return null;

  const dims = detail ? [
    { label: 'Domain', score: detail.score_domain_relevance },
    { label: 'Skills', score: detail.score_skills_depth },
    { label: 'Scale', score: detail.score_scale_match },
    { label: 'Seniority', score: detail.score_seniority_signals },
    { label: 'Trajectory', score: detail.score_trajectory },
  ] : [];

  return (
    <>
      <div onClick={onClose} className="fixed inset-0 bg-black/20 z-40" aria-hidden="true" />
      <aside
        role="dialog"
        aria-label="Match details"
        className="fixed top-0 right-0 h-full w-full max-w-[480px] bg-white z-50 overflow-y-auto shadow-lg flex flex-col"
      >
        <header className="flex items-center justify-between px-6 py-4 sticky top-0 bg-white z-10" style={{ borderBottom: '0.5px solid var(--border)' }}>
          <div>
            <h2 className="font-syne text-base font-extrabold m-0">
              {match.candidate_first_name}{match.candidate_last_initial ? ` ${match.candidate_last_initial}.` : ''}
            </h2>
            <p className="text-xs text-gray-500 m-0 mt-0.5">
              {match.role_title}
              {match.match_pct != null && (
                <span className="ml-2 font-semibold" style={{ color: 'var(--teal)' }}>{match.match_pct}% match</span>
              )}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="bg-transparent border-none cursor-pointer text-xl text-gray-400 hover:text-gray-700">×</button>
        </header>

        <div className="flex-1 px-6 py-5 flex flex-col gap-5">
          {loading ? (
            <div className="flex flex-col gap-3">
              <div className="skeleton-pulse h-20 w-full" />
              <div className="skeleton-pulse h-16 w-full" />
              <div className="skeleton-pulse h-24 w-full" />
            </div>
          ) : detail ? (
            <>
              {/* Dimension scores */}
              {dims.some(d => d.score != null) && (
                <section>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-3">Dimension Scores</p>
                  <div className="flex flex-col gap-2">
                    {dims.map(d => (
                      <div key={d.label} className="flex items-center gap-3">
                        <span className="text-xs text-gray-600 w-20">{d.label}</span>
                        <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: d.score != null ? `${(d.score / 3) * 100}%` : '0%',
                              background: 'var(--teal)',
                              transition: 'width 0.3s ease',
                            }}
                          />
                        </div>
                        <span className="text-[11px] font-semibold text-gray-700 w-8 text-right">
                          {d.score != null ? `${d.score}/3` : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* MCQ Score */}
              {detail.mcq_score != null && (
                <section>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">MCQ Score</p>
                  <p className="text-sm font-semibold m-0">{detail.mcq_score}%</p>
                </section>
              )}

              {/* Skills */}
              {detail.skills.length > 0 && (
                <section>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.skills.map(s => (
                      <span key={s} className="rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)' }}>{s}</span>
                    ))}
                  </div>
                  {detail.secondary_skills.length > 0 && (
                    <div className="mt-2.5">
                      <p className="text-[9px] uppercase tracking-wider text-gray-300 font-semibold m-0 mb-1">Additional skills</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detail.secondary_skills.slice(0, 10).map(s => (
                          <span key={s} className="rounded-full px-2 py-0.5 text-[10px] text-gray-400">{s}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Projects */}
              {detail.extracted_projects.length > 0 && (
                <section>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Projects</p>
                  {detail.extracted_projects.slice(0, 3).map((p, i) => (
                    <div key={i} className="flex items-start gap-2 mb-2 last:mb-0">
                      <span className="text-gray-300 text-[13px] leading-[1.5] select-none">•</span>
                      <p className="text-xs text-gray-700 m-0 leading-relaxed">
                        {p.description.length > 100 ? p.description.slice(0, 100) + '…' : p.description}
                        {p.scale && <span className="ml-1 font-semibold" style={{ color: 'var(--teal)' }}>({p.scale})</span>}
                      </p>
                    </div>
                  ))}
                </section>
              )}

              {/* Voice transcript */}
              {detail.raw_transcript && (
                <section>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Voice Response</p>
                  <p className="text-xs text-gray-700 m-0 leading-relaxed" style={{ display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {detail.raw_transcript}
                  </p>
                </section>
              )}

              {/* Experience & preference */}
              <section className="flex gap-4 text-[11px] text-gray-400">
                {detail.years_experience && <span>{detail.years_experience} yrs exp</span>}
                {detail.work_preference && <span>{detail.work_preference}</span>}
              </section>

              {/* Match info */}
              <section className="rounded-[var(--radius-md)] p-3" style={{ background: '#f9fafb', border: '0.5px solid var(--border)' }}>
                <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Match Info</p>
                <div className="flex flex-col gap-1 text-xs text-gray-600">
                  <span>Matched {new Date(match.matched_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  <span>Status: {match.outreach_status === 'not_contacted' ? 'Not contacted' : match.outreach_status === 'outreach_sent' ? 'Outreach sent' : 'Replied'}</span>
                  {match.outreach_sent_at && <span>Outreach sent {new Date(match.outreach_sent_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}
                  {match.replied_at && <span>Replied {new Date(match.replied_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}
                </div>
              </section>
            </>
          ) : (
            <p className="text-sm text-gray-500 m-0">Could not load candidate details.</p>
          )}
        </div>

        {/* Action footer */}
        <footer className="sticky bottom-0 bg-white px-6 py-4 flex gap-2" style={{ borderTop: '0.5px solid var(--border)' }}>
          {match.outreach_status === 'not_contacted' && (
            <>
              <button
                onClick={() => onReachOut(match)}
                className="flex-1 rounded-[var(--radius-md)] px-4 py-2.5 text-sm font-semibold text-white cursor-pointer border-none"
                style={{ background: 'var(--teal)' }}
              >
                Reach out
              </button>
              <button
                onClick={() => onDismiss(match)}
                className="rounded-[var(--radius-md)] px-4 py-2.5 text-sm font-medium cursor-pointer bg-white text-gray-500"
                style={{ border: '0.5px solid var(--border)' }}
              >
                Not interested
              </button>
            </>
          )}
          {match.outreach_status === 'outreach_sent' && (
            <p className="text-xs text-gray-500 m-0 w-full text-center">Outreach sent. Waiting for reply.</p>
          )}
          {match.outreach_status === 'replied' && (
            <div className="w-full rounded-[var(--radius-md)] p-3" style={{ background: 'var(--teal-light)', border: '0.5px solid var(--teal)' }}>
              <p className="text-xs font-medium m-0" style={{ color: 'var(--teal-dark)' }}>You're connected. Share your contact details directly.</p>
            </div>
          )}
        </footer>
      </aside>
    </>
  );
}
