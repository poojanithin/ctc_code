'use client';
import { useEffect, useCallback } from 'react';

interface MatchMomentProps {
  candidateNumber: number;
  candidateName?: string;
  roleTitle: string;
  onDismiss: () => void;
}

export function MatchMoment({ candidateNumber, candidateName, roleTitle, onDismiss }: MatchMomentProps) {
  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Auto-dismiss after 4000ms
  useEffect(() => {
    const timer = setTimeout(onDismiss, 4000);
    return () => clearTimeout(timer);
  }, [onDismiss]);

  // Escape key dismisses
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') onDismiss();
  }, [onDismiss]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center"
      style={{
        background: 'rgba(0, 0, 0, 0.5)',
        animation: 'matchFadeIn 150ms ease-out forwards',
      }}
      onClick={onDismiss}
      role="dialog"
      aria-label="Match notification"
    >
      <div
        className="bg-white rounded-[var(--radius-lg)] p-8 text-center max-w-sm mx-4"
        style={{
          animation: prefersReducedMotion
            ? 'matchFadeIn 150ms ease-out forwards'
            : 'matchCardIn 400ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards',
        }}
      >
        {/* Checkmark SVG with draw animation */}
        <div className="w-16 h-16 mx-auto mb-4 rounded-full flex items-center justify-center" style={{ background: 'var(--teal-light)' }}>
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
            <path
              d="M8 16L14 22L24 10"
              stroke="var(--teal)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                strokeDasharray: 30,
                strokeDashoffset: prefersReducedMotion ? 0 : 30,
                animation: prefersReducedMotion ? 'none' : 'checkDraw 400ms 200ms ease-out forwards',
              }}
            />
          </svg>
        </div>

        <h2 className="font-syne text-xl font-extrabold m-0 mb-2" style={{ color: 'var(--teal-dark)' }}>
          It&apos;s a match.
        </h2>
        <p className="text-sm text-gray-600 m-0 mb-1">
          {candidateName || `Candidate #${candidateNumber}`} · {roleTitle}
        </p>
        <p className="text-xs text-gray-400 m-0">
          They appear at the top of your matches panel. Reach out when ready.
        </p>
      </div>

      <style>{`
        @keyframes matchFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes matchCardIn {
          from { opacity: 0; transform: scale(0.85); }
          50% { transform: scale(1.03); }
          to { opacity: 1; transform: scale(1); }
        }
        @keyframes checkDraw {
          to { stroke-dashoffset: 0; }
        }
        @media (prefers-reduced-motion: reduce) {
          .match-moment-overlay {
            animation: matchFadeIn 150ms ease-out forwards !important;
          }
        }
      `}</style>
    </div>
  );
}
