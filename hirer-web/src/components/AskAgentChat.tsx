'use client';

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

type AskAgentMode = 'workspace_qa' | 'candidate_qa' | 'pool_search';

export type MatchedCandidate = {
  id: string;
  label: string;
  similarity_score: number;
};

export type ChatTurn = {
  id: string;
  question: string;
  answer: string | null;
  sources: string[];
  matchedCandidates: MatchedCandidate[];
  error?: string;
};

type AskAgentChatProps = {
  mode: AskAgentMode;
  candidateId?: string;
  roleId?: string;
  hirerId: string;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  contextControls?: ReactNode;
  className?: string;
  maxHistoryHeight?: number;
  bordered?: boolean;
  hideSuggestionsAfterFirstTurn?: boolean;
  turns?: ChatTurn[];
  onTurnsChange?: (updater: (prev: ChatTurn[]) => ChatTurn[]) => void;
};

const supabase = createClient();

const sourceLabels: Record<string, string> = {
  skills_profile: 'Skills profile',
  candidate_profile: 'Candidate profile',
  project_profile: 'Project profile',
  experience_timeline: 'Experience timeline',
  voice_summary: 'Voice summary',
  voice_transcript: 'Voice transcript',
  mcq: 'MCQ',
  review_queue_evidence: 'Queue evidence',
  role_requirements: 'Role requirements',
  role_context: 'Role context',
  pool_retrieval: 'Pool retrieval',
  workspace_summary: 'Workspace summary',
  roles: 'Roles',
  review_queue: 'Review queue',
  matches: 'Matches',
  not_in_assessment: 'Not in assessment',
};

function sourceLabel(source: string): string {
  return sourceLabels[source] ?? source.replace(/_/g, ' ');
}

function makeTurnId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function AskAgentChat({
  mode,
  candidateId,
  roleId,
  hirerId,
  onClose,
  title,
  subtitle,
  contextControls,
  className = '',
  maxHistoryHeight = 360,
  bordered = true,
  hideSuggestionsAfterFirstTurn = false,
  turns: controlledTurns,
  onTurnsChange,
}: AskAgentChatProps) {
  const [internalTurns, setInternalTurns] = useState<ChatTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedReference, setSelectedReference] = useState<string | null>(null);
  const historyEndRef = useRef<HTMLDivElement | null>(null);
  const turns = controlledTurns ?? internalTurns;

  function updateTurns(updater: (prev: ChatTurn[]) => ChatTurn[]) {
    if (onTurnsChange) {
      onTurnsChange(updater);
      return;
    }
    setInternalTurns(updater);
  }

  const suggestions = useMemo(() => (
    mode === 'workspace_qa'
      ? [
          'How many open roles?',
          'What needs review?',
          'Which roles expire soon?',
        ]
      : mode === 'candidate_qa'
        ? [
            'Does this candidate mention [X]?',
            'What signals are documented?',
            'What should I verify in the interview?',
          ]
        : [
            'Which candidates show skills overlap?',
            'Anyone with Azure experience?',
            'Who mentioned [topic] in their assessment?',
          ]
  ), [mode]);

  const showSuggestions = !hideSuggestionsAfterFirstTurn || turns.length === 0;

  useEffect(() => {
    historyEndRef.current?.scrollIntoView({ block: 'end' });
  }, [turns, loading]);

  useEffect(() => {
    setSelectedReference(null);
  }, [mode, candidateId, roleId]);

  async function submit(nextQuestion?: string) {
    const trimmed = (nextQuestion ?? question).trim();
    if (!trimmed || loading) return;
    if (mode === 'candidate_qa' && (!candidateId || !roleId)) return;
    if (mode === 'pool_search' && !roleId) return;

    const turnId = makeTurnId();
    updateTurns((prev) => [
      ...prev,
      {
        id: turnId,
        question: trimmed,
        answer: null,
        sources: [],
        matchedCandidates: [],
      },
    ]);
    setQuestion('');
    setLoading(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please sign in again.');

      const payload = mode === 'workspace_qa'
        ? {
            mode,
            hirer_id: hirerId,
            ...(roleId ? { role_id: roleId } : {}),
            question: trimmed,
          }
        : mode === 'candidate_qa'
          ? {
              mode,
              hirer_id: hirerId,
              candidate_id: candidateId,
              role_id: roleId,
              question: trimmed,
            }
          : {
              mode,
              hirer_id: hirerId,
              role_id: roleId,
              question: trimmed,
            };

      const res = await fetch(edgeFunctionUrl('ask-agent'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof body.error === 'string' ? body.error : 'Ask agent failed.');
      }

      updateTurns((prev) => prev.map((turn) => (
        turn.id === turnId
          ? {
              ...turn,
              answer: typeof body.answer === 'string' ? body.answer : (
                mode === 'workspace_qa'
                  ? 'This is not covered in the available workspace data.'
                  : 'This is not covered in the assessment. Worth asking in the interview.'
              ),
              sources: Array.isArray(body.sources) ? body.sources.filter((item: unknown): item is string => typeof item === 'string') : [],
              matchedCandidates: Array.isArray(body.matched_candidates)
                ? body.matched_candidates.filter((item: unknown): item is MatchedCandidate => {
                    if (!item || typeof item !== 'object') return false;
                    const candidate = item as Partial<MatchedCandidate>;
                    return typeof candidate.id === 'string' && typeof candidate.label === 'string';
                  })
                : [],
            }
          : turn
      )));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ask agent failed.';
      updateTurns((prev) => prev.map((turn) => (
        turn.id === turnId
          ? { ...turn, answer: null, sources: [], matchedCandidates: [], error: message }
          : turn
      )));
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  return (
    <section
      className={`flex flex-col rounded-[var(--radius-md)] bg-white ${className}`}
      style={{ border: bordered ? '0.5px solid var(--border)' : 'none' }}
      aria-label={mode === 'workspace_qa' ? 'Ask about your workspace' : mode === 'candidate_qa' ? 'Ask about this candidate' : 'Ask agent about previous candidates'}
    >
      <div className="flex flex-shrink-0 items-center justify-between gap-3 px-4 py-3" style={{ borderBottom: '0.5px solid var(--border)' }}>
        <div className="min-w-0">
          <h3 className="font-syne text-sm font-extrabold text-gray-900 m-0">
            {title ?? (mode === 'workspace_qa' ? 'Ask CutTheCrapp' : mode === 'candidate_qa' ? 'Ask about this candidate' : 'Ask agent who overlaps')}
          </h3>
          <p className="text-[11px] text-gray-400 m-0 mt-0.5 truncate">
            {subtitle ?? (mode === 'workspace_qa' ? 'Workspace' : mode === 'candidate_qa' ? 'Candidate assessment' : 'Previous candidate pool')}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="h-7 w-7 rounded-full border-none bg-gray-50 text-gray-400 cursor-pointer hover:text-gray-700"
            aria-label="Close ask agent"
          >
            ×
          </button>
        )}
      </div>
      {contextControls && (
        <div className="flex-shrink-0 px-4 py-2" style={{ borderBottom: '0.5px solid var(--border)' }}>
          {contextControls}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3" style={{ maxHeight: maxHistoryHeight }}>
        {turns.map((turn) => (
          <div key={turn.id} className="space-y-2">
            <div className="flex justify-end">
              <div className="max-w-[82%] rounded-[var(--radius-md)] px-3 py-2 text-sm text-white" style={{ background: 'var(--teal)' }}>
                {turn.question}
              </div>
            </div>

            <div className="flex justify-start">
              <div className="max-w-[86%] rounded-[var(--radius-md)] bg-gray-50 px-3 py-2" style={{ border: '0.5px solid var(--border)' }}>
                {turn.error ? (
                  <p className="text-sm text-red-600 m-0">{turn.error}</p>
                ) : turn.answer ? (
                  <>
                    <p className="text-sm text-gray-700 leading-relaxed m-0 whitespace-pre-wrap">{turn.answer}</p>
                    {turn.sources.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {turn.sources.map((source) => (
                          <span
                            key={source}
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)', border: '0.5px solid rgba(15,155,142,0.25)' }}
                          >
                            {sourceLabel(source)}
                          </span>
                        ))}
                      </div>
                    )}
                    {mode === 'pool_search' && turn.matchedCandidates.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {turn.matchedCandidates.map((candidate) => (
                          <button
                            key={candidate.id}
                            type="button"
                            onClick={() => setSelectedReference(candidate.id)}
                            className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold cursor-pointer"
                            style={{ color: 'var(--teal)', border: '0.5px solid rgba(15,155,142,0.35)' }}
                          >
                            {candidate.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <span className="h-2 w-2 rounded-full animate-pulse" style={{ background: 'var(--teal)' }} />
                    {mode === 'workspace_qa' ? 'Retrieving workspace data' : 'Retrieving assessment data'}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
        <div ref={historyEndRef} />
      </div>

      {selectedReference && (
        <div className="mx-4 mb-3 rounded-[var(--radius-md)] bg-gray-50 px-3 py-2 text-[11px] text-gray-500" style={{ border: '0.5px solid var(--border)' }}>
          Internal reference: <span className="font-mono">{selectedReference}</span>
        </div>
      )}

      <div className="flex-shrink-0 px-4 pb-3">
        {showSuggestions && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => setQuestion(suggestion)}
                className="rounded-full bg-gray-50 px-3 py-1.5 text-[11px] text-gray-600 cursor-pointer hover:bg-white"
                style={{ border: '0.5px solid var(--border)' }}
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={mode === 'workspace_qa' ? 'Ask about your workspace' : mode === 'candidate_qa' ? 'Ask about the assessment' : 'Ask about past candidates'}
            className="min-w-0 flex-1 rounded-[var(--radius-md)] bg-white px-3 py-2 text-sm text-gray-900 outline-none"
            style={{ border: '0.5px solid var(--border)' }}
            disabled={loading}
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold text-white border-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: 'var(--teal)' }}
          >
            {loading ? 'Wait' : 'Ask'}
          </button>
        </form>
      </div>
    </section>
  );
}
