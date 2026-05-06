'use client';
/**
 * CandidateComparisonTable
 *
 * Read-only comparison table for reviewers of a match share link.
 * One column per candidate. Row groups: Scores, MCQ, Skills, Voice, Verdict.
 *
 * - Sort dropdown reorders columns left to right.
 * - Sorted column header gets a teal underline.
 * - Voice transcript expands inline below its column only.
 * - Verdict actions (✓ ✗ 💬) save in real time via onVerdictChange.
 * - Candidates whose match.outreach_status != 'not_contacted' show a
 *   "decision made" state with disabled actions.
 *
 * Privacy: never receives candidate names, audio, or demographics.
 */
import { useMemo, useState } from 'react';

export interface SharedCandidate {
  match_id: string;
  candidate_number: number;
  match_pct: number | null;
  scores: {
    domain: number | null;
    scale: number | null;
    skills: number | null;
    seniority: number | null;
    trajectory: number | null;
  };
  mcq_score: number | null;
  skills: string[];
  years_experience: string | null;
  voice_summary: string | null;
  voice_transcript: string | null;
  outreach_status: 'not_contacted' | 'outreach_sent' | 'replied';
}

export interface Verdict {
  verdict: 'recommend' | 'pass' | null;
  note: string | null;
}

type SortKey = 'match' | 'domain' | 'skills' | 'seniority' | 'scale' | 'mcq';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'match', label: 'Match %' },
  { key: 'domain', label: 'Domain fit' },
  { key: 'skills', label: 'Skills depth' },
  { key: 'seniority', label: 'Seniority' },
  { key: 'scale', label: 'Scale' },
  { key: 'mcq', label: 'MCQ score' },
];

function scoreFor(c: SharedCandidate, key: SortKey): number {
  switch (key) {
    case 'match': return c.match_pct ?? 0;
    case 'domain': return c.scores.domain ?? 0;
    case 'skills': return c.scores.skills ?? 0;
    case 'seniority': return c.scores.seniority ?? 0;
    case 'scale': return c.scores.scale ?? 0;
    case 'mcq': return c.mcq_score ?? 0;
  }
}

interface Props {
  candidates: SharedCandidate[];
  verdicts: Record<string, Verdict>;
  onVerdictChange: (matchId: string, next: Verdict) => void | Promise<void>;
}

export default function CandidateComparisonTable({ candidates, verdicts, onVerdictChange }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>('match');
  const [expandedVoice, setExpandedVoice] = useState<string | null>(null);
  const [expandedNote, setExpandedNote] = useState<string | null>(null);

  const ordered = useMemo(
    () => [...candidates].sort((a, b) => scoreFor(b, sortKey) - scoreFor(a, sortKey)),
    [candidates, sortKey],
  );

  const tealUnderline = { borderBottom: '2px solid var(--teal)' };

  const rowLabel = (
    label: string,
    opts?: { key?: SortKey },
  ) => (
    <div
      className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold py-2 sticky left-0 bg-white z-10 pr-4"
      style={opts?.key === sortKey ? { color: 'var(--teal)' } : undefined}
    >
      {label}
    </div>
  );

  return (
    <div className="w-full">
      {/* Sort control */}
      <div className="flex items-center gap-3 mb-4">
        <label className="text-xs text-gray-500">Sort by:</label>
        <select
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          className="rounded-[var(--radius-md)] px-3 py-1.5 text-xs font-medium bg-white cursor-pointer"
          style={{ border: '0.5px solid var(--border)' }}
        >
          {SORT_OPTIONS.map(o => (
            <option key={o.key} value={o.key}>{o.label}</option>
          ))}
        </select>
      </div>

      {/* Horizontal scroll container */}
      <div className="overflow-x-auto">
        <div className="min-w-full">
          {/* Column headers */}
          <div className="flex">
            <div className="w-[140px] flex-shrink-0" />
            {ordered.map(c => (
              <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                <div
                  className="text-sm font-semibold pb-1"
                  style={sortKey === 'match' ? tealUnderline : undefined}
                >
                  Candidate #{c.candidate_number}
                  {c.match_pct != null && (
                    <span className="ml-2 font-bold" style={{ color: 'var(--teal)' }}>
                      {c.match_pct}%
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* SCORES section */}
          <div className="flex border-t" style={{ borderColor: 'var(--border)' }}>
            <div className="w-[140px] flex-shrink-0">{rowLabel('Scores')}</div>
            <div className="flex-1" />
          </div>

          {([
            { label: 'Match %', key: 'match' as SortKey, get: (c: SharedCandidate) => c.match_pct },
            { label: 'Domain fit', key: 'domain' as SortKey, get: (c: SharedCandidate) => c.scores.domain },
            { label: 'Skills depth', key: 'skills' as SortKey, get: (c: SharedCandidate) => c.scores.skills },
            { label: 'Seniority', key: 'seniority' as SortKey, get: (c: SharedCandidate) => c.scores.seniority },
            { label: 'Scale match', key: 'scale' as SortKey, get: (c: SharedCandidate) => c.scores.scale },
            { label: 'Trajectory', key: undefined, get: (c: SharedCandidate) => c.scores.trajectory },
          ] as const).map((row) => (
            <div key={row.label} className="flex">
              <div className="w-[140px] flex-shrink-0">
                <div
                  className="text-xs py-1.5 sticky left-0 bg-white pr-4"
                  style={row.key === sortKey ? { color: 'var(--teal)', fontWeight: 600 } : { color: '#4b5563' }}
                >
                  {row.label}
                </div>
              </div>
              {ordered.map(c => {
                const v = row.get(c);
                return (
                  <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-1.5">
                    <span className="text-sm font-medium">{v != null ? v : '—'}</span>
                  </div>
                );
              })}
            </div>
          ))}

          {/* MCQ */}
          <div className="flex border-t mt-2 pt-2" style={{ borderColor: 'var(--border)' }}>
            <div className="w-[140px] flex-shrink-0">
              <div
                className="text-[10px] uppercase tracking-wider font-semibold py-2 sticky left-0 bg-white pr-4"
                style={sortKey === 'mcq' ? { color: 'var(--teal)' } : { color: '#9ca3af' }}
              >
                MCQ
              </div>
            </div>
            {ordered.map(c => (
              <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                <span className="text-sm font-semibold">{c.mcq_score != null ? `${c.mcq_score}%` : '—'}</span>
              </div>
            ))}
          </div>

          {/* Skills */}
          <div className="flex border-t mt-2 pt-2" style={{ borderColor: 'var(--border)' }}>
            <div className="w-[140px] flex-shrink-0">{rowLabel('Skills')}</div>
            {ordered.map(c => (
              <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  {c.skills.slice(0, 6).map(s => (
                    <span key={s} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)' }}>
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Voice */}
          <div className="flex border-t mt-2 pt-2" style={{ borderColor: 'var(--border)' }}>
            <div className="w-[140px] flex-shrink-0">{rowLabel('Voice')}</div>
            {ordered.map(c => {
              const expanded = expandedVoice === c.match_id;
              const hasTranscript = !!c.voice_transcript;
              return (
                <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                  {c.voice_summary && (
                    <p className="text-xs text-gray-600 m-0 mb-1">{c.voice_summary}</p>
                  )}
                  {hasTranscript ? (
                    <button
                      onClick={() => setExpandedVoice(expanded ? null : c.match_id)}
                      className="bg-transparent border-none cursor-pointer p-0 text-xs underline"
                      style={{ color: 'var(--teal)' }}
                    >
                      {expanded ? 'Collapse ↑' : 'Read ↓'}
                    </button>
                  ) : (
                    <span className="text-xs text-gray-400">No transcript</span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Voice expansion — shown below the row, under the expanded column */}
          {expandedVoice && (
            <div className="flex">
              <div className="w-[140px] flex-shrink-0" />
              {ordered.map(c => (
                <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                  {c.match_id === expandedVoice && c.voice_transcript && (
                    <div className="rounded-[var(--radius-md)] p-3 text-xs text-gray-700 whitespace-pre-wrap leading-relaxed" style={{ background: '#f9fafb', border: '0.5px solid var(--border)' }}>
                      {c.voice_transcript}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Verdict */}
          <div className="flex border-t mt-2 pt-2" style={{ borderColor: 'var(--border)' }}>
            <div className="w-[140px] flex-shrink-0">{rowLabel('Your verdict')}</div>
            {ordered.map(c => {
              const v = verdicts[c.match_id] ?? { verdict: null, note: null };
              const locked = c.outreach_status !== 'not_contacted';
              const noteOpen = expandedNote === c.match_id;

              if (locked) {
                return (
                  <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                    <span className="text-xs text-gray-500 italic">Outreach sent — decision made</span>
                  </div>
                );
              }

              const setVerdict = (next: 'recommend' | 'pass' | null) => {
                onVerdictChange(c.match_id, { verdict: next, note: v.note });
              };

              return (
                <div key={c.match_id} className="w-[200px] flex-shrink-0 px-3 py-2">
                  <div className="flex gap-1.5">
                    <button
                      aria-label="Recommend"
                      onClick={() => setVerdict(v.verdict === 'recommend' ? null : 'recommend')}
                      className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-sm cursor-pointer"
                      style={{
                        background: v.verdict === 'recommend' ? 'var(--teal)' : 'white',
                        color: v.verdict === 'recommend' ? 'white' : 'var(--teal)',
                        border: `0.5px solid var(--teal)`,
                      }}
                    >
                      ✓
                    </button>
                    <button
                      aria-label="Pass"
                      onClick={() => setVerdict(v.verdict === 'pass' ? null : 'pass')}
                      className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-sm cursor-pointer"
                      style={{
                        background: v.verdict === 'pass' ? '#EF4444' : 'white',
                        color: v.verdict === 'pass' ? 'white' : '#EF4444',
                        border: `0.5px solid #EF4444`,
                      }}
                    >
                      ✗
                    </button>
                    <button
                      aria-label="Add note"
                      onClick={() => setExpandedNote(noteOpen ? null : c.match_id)}
                      className="rounded-[var(--radius-md)] px-2.5 py-1.5 text-sm cursor-pointer bg-white"
                      style={{ border: '0.5px solid var(--border)', color: v.note ? 'var(--teal)' : '#6b7280' }}
                    >
                      💬
                    </button>
                  </div>

                  {noteOpen && (
                    <div className="mt-2">
                      <textarea
                        defaultValue={v.note ?? ''}
                        rows={3}
                        maxLength={1000}
                        placeholder="Short comment…"
                        onBlur={(e) => {
                          const nextNote = e.currentTarget.value.trim() || null;
                          onVerdictChange(c.match_id, { verdict: v.verdict, note: nextNote });
                        }}
                        className="w-full rounded-[var(--radius-md)] px-2 py-1.5 text-xs resize-y"
                        style={{ border: '0.5px solid var(--border)' }}
                      />
                      <p className="text-[10px] text-gray-400 m-0 mt-1">Saves automatically.</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
