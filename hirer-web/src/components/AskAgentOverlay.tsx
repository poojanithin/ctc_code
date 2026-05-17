'use client';

import { useEffect, useMemo, useState } from 'react';
import AskAgentChat from '@/components/AskAgentChat';
import type { ChatTurn } from '@/components/AskAgentChat';

type AskAgentMode = 'workspace_qa' | 'candidate_qa' | 'pool_search';
type AskAgentContext = 'workspace' | 'role' | 'candidate';

type AskAgentOverlayProps = {
  defaultContext?: AskAgentContext;
  candidateId?: string;
  roleId?: string;
  hirerId: string;
  roleTitle?: string;
  candidateLabel?: string;
  pastCandidatesCount?: number;
};

export default function AskAgentOverlay({
  defaultContext = 'workspace',
  candidateId,
  roleId,
  hirerId,
  roleTitle,
  candidateLabel,
  pastCandidatesCount = 0,
}: AskAgentOverlayProps) {
  const [open, setOpen] = useState(false);
  const [activeContext, setActiveContext] = useState<AskAgentContext>(defaultContext);
  const [turnsByContext, setTurnsByContext] = useState<Record<string, ChatTurn[]>>({});

  const availableContexts = useMemo(() => {
    const contexts: AskAgentContext[] = ['workspace'];
    if (roleId) contexts.push('role');
    if (roleId && candidateId) contexts.push('candidate');
    return contexts;
  }, [candidateId, roleId]);

  useEffect(() => {
    const nextContext = availableContexts.includes(defaultContext) ? defaultContext : 'workspace';
    setActiveContext((current) => availableContexts.includes(current) ? current : nextContext);
  }, [availableContexts, defaultContext]);

  const context = useMemo(() => {
    if (activeContext === 'candidate') {
      return {
        mode: 'candidate_qa' as AskAgentMode,
        title: 'Ask about this candidate',
        subtitle: candidateLabel ? `${candidateLabel} assessment` : 'Candidate assessment',
        badge: 'Candidate',
      };
    }

    if (activeContext === 'role') {
      return {
        mode: 'pool_search' as AskAgentMode,
        title: 'Ask about this role',
        subtitle: pastCandidatesCount > 0
          ? `${pastCandidatesCount} previous candidate${pastCandidatesCount === 1 ? '' : 's'} for ${roleTitle ?? 'this role'}`
          : `Selected role${roleTitle ? `: ${roleTitle}` : ''}`,
        badge: 'Role',
      };
    }

    return {
      mode: 'workspace_qa' as AskAgentMode,
      title: 'Ask CutTheCrapp',
      subtitle: roleTitle ? `Workspace · selected role: ${roleTitle}` : 'Workspace',
      badge: 'Workspace',
    };
  }, [activeContext, candidateLabel, pastCandidatesCount, roleTitle]);

  const contextKey = useMemo(() => {
    if (activeContext === 'candidate' && candidateId) {
      return `candidate:${roleId ?? 'none'}:${candidateId}`;
    }
    if (activeContext === 'role' && roleId) {
      return `role:${roleId}`;
    }
    return 'workspace';
  }, [activeContext, candidateId, roleId]);

  function updateContextTurns(updater: (prev: ChatTurn[]) => ChatTurn[]) {
    setTurnsByContext((prev) => ({
      ...prev,
      [contextKey]: updater(prev[contextKey] ?? []),
    }));
  }

  const contextControls = (
    <div className="flex rounded-[var(--radius-md)] bg-gray-50 p-0.5" role="tablist" aria-label="Ask agent context">
      {availableContexts.map((item) => {
        const active = item === activeContext;
        const label = item === 'workspace' ? 'Workspace' : item === 'role' ? 'This role' : 'This candidate';
        return (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setActiveContext(item)}
            className={`flex-1 rounded-[var(--radius-sm)] border-none px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${active ? 'text-white' : 'text-gray-500'}`}
            style={active ? { background: 'var(--teal)' } : { background: 'transparent' }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="fixed bottom-3 right-3 z-50 sm:bottom-5 sm:right-5">
      {open ? (
        <div
          className="w-[calc(100vw-1.5rem)] max-w-[380px] overflow-hidden rounded-[var(--radius-lg)] bg-white shadow-2xl sm:w-[380px]"
          style={{ border: '0.5px solid var(--border)' }}
        >
          <AskAgentChat
            mode={context.mode}
            candidateId={candidateId}
            roleId={roleId}
            hirerId={hirerId}
            onClose={() => setOpen(false)}
            title={context.title}
            subtitle={context.subtitle}
            contextControls={contextControls}
            maxHistoryHeight={260}
            className="rounded-none border-none shadow-none"
            bordered={false}
            hideSuggestionsAfterFirstTurn
            turns={turnsByContext[contextKey] ?? []}
            onTurnsChange={updateContextTurns}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold text-white shadow-lg border-none cursor-pointer"
          style={{ background: 'var(--teal)' }}
          aria-label="Open Ask CutTheCrapp"
        >
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-sm leading-none"
            aria-hidden="true"
          >
            ?
          </span>
          <span>Ask CutTheCrapp</span>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
            {context.badge}
          </span>
        </button>
      )}
    </div>
  );
}
