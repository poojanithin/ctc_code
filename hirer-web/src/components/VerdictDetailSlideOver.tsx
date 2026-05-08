'use client';
/**
 * VerdictDetailSlideOver
 *
 * Right-edge slide-over showing full reviewer feedback for a specific match.
 * Triggered from the verdict summary line in the matches panel.
 * Shows each reviewer's verdict, note, and timestamp in a readable layout.
 */

interface VerdictDetail {
  reviewer_email: string;
  verdict: string | null;
  note: string | null;
  updated_at: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  candidateName: string;
  matchPct: number | null;
  verdicts: VerdictDetail[];
  recommend: number;
  pass: number;
  noteOnly: number;
}

export default function VerdictDetailSlideOver({
  open,
  onClose,
  candidateName,
  matchPct,
  verdicts,
  recommend,
  pass,
  noteOnly,
}: Props) {
  if (!open) return null;

  return (
    <>
      {/* Overlay */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/20 z-40"
        aria-hidden="true"
      />
      {/* Slide-over */}
      <aside
        role="dialog"
        aria-label="Review feedback"
        className="fixed top-0 right-0 h-full w-full max-w-[480px] bg-white z-50 overflow-y-auto shadow-lg flex flex-col"
      >
        <header
          className="flex items-center justify-between px-6 py-4 sticky top-0 bg-white z-10"
          style={{ borderBottom: '0.5px solid var(--border)' }}
        >
          <div>
            <h2 className="font-syne text-base font-extrabold m-0">Review feedback</h2>
            <p className="text-xs text-gray-500 m-0 mt-0.5">
              {candidateName}
              {matchPct != null && (
                <span className="ml-1.5 font-semibold" style={{ color: 'var(--teal)' }}>
                  {matchPct}% match
                </span>
              )}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="bg-transparent border-none cursor-pointer text-xl text-gray-400 hover:text-gray-700"
          >
            ×
          </button>
        </header>

        <div className="flex-1 px-6 py-5 flex flex-col gap-5">
          {/* Summary bar */}
          <div
            className="flex items-center gap-3 px-4 py-3 rounded-[var(--radius-md)]"
            style={{ background: '#f9fafb', border: '0.5px solid var(--border)' }}
          >
            {recommend > 0 && (
              <span className="text-xs font-semibold" style={{ color: 'var(--teal)' }}>
                ✓ {recommend} recommend
              </span>
            )}
            {pass > 0 && (
              <span className="text-xs font-semibold" style={{ color: '#EF4444' }}>
                ✗ {pass} pass
              </span>
            )}
            {noteOnly > 0 && (
              <span className="text-xs font-semibold text-gray-500">
                💬 {noteOnly} note{noteOnly > 1 ? 's' : ''} only
              </span>
            )}
            <span className="text-xs text-gray-400 ml-auto">
              {verdicts.length} reviewer{verdicts.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* Individual verdicts */}
          <div className="flex flex-col gap-4">
            {verdicts.map((d, i) => (
              <div
                key={i}
                className="rounded-[var(--radius-md)] p-4"
                style={{ border: '0.5px solid var(--border)' }}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-gray-900">
                    {d.reviewer_email}
                  </span>
                  <span className="text-[10px] text-gray-400">
                    {formatRelativeTime(d.updated_at)}
                  </span>
                </div>
                <div className="flex items-center gap-2 mb-2">
                  {d.verdict === 'recommend' && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
                      style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)' }}
                    >
                      ✓ Recommended
                    </span>
                  )}
                  {d.verdict === 'pass' && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold bg-red-50 text-red-600">
                      ✗ Pass
                    </span>
                  )}
                  {!d.verdict && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-gray-100 text-gray-500">
                      No verdict
                    </span>
                  )}
                </div>
                {d.note && (
                  <p className="text-sm text-gray-700 m-0 leading-relaxed whitespace-pre-wrap">
                    &ldquo;{d.note}&rdquo;
                  </p>
                )}
                {!d.note && !d.verdict && (
                  <p className="text-xs text-gray-400 italic m-0">No feedback provided yet.</p>
                )}
              </div>
            ))}
          </div>

          {verdicts.length === 0 && (
            <p className="text-sm text-gray-500 m-0">No reviews submitted yet.</p>
          )}
        </div>

        <footer
          className="sticky bottom-0 bg-white px-6 py-4"
          style={{ borderTop: '0.5px solid var(--border)' }}
        >
          <button
            onClick={onClose}
            className="w-full rounded-[var(--radius-md)] px-4 py-2.5 text-sm font-medium cursor-pointer bg-white"
            style={{ border: '0.5px solid var(--border)' }}
          >
            Close
          </button>
        </footer>
      </aside>
    </>
  );
}

function formatRelativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
