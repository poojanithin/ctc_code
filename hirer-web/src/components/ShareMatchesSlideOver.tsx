'use client';
/**
 * ShareMatchesSlideOver
 *
 * Right-edge slide-over for the hirer matches panel. Lets HR pick a subset
 * of confirmed matches, add reviewer email(s), an optional note, pick an
 * expiry window, then copy a link or email the share.
 *
 * Calls POST /match-share-links. On success shows the per-recipient URLs
 * and a copy-link URL (if enabled).
 */
import { useEffect, useMemo, useState } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

const supabase = createClient();

export interface ShareableMatch {
  id: string;           // match id
  label: string;        // e.g. "Candidate #4"
  role_title: string;
  match_pct: number | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  roleId: string | null;
  matches: ShareableMatch[];
}

type Expiry = 3 | 7 | 14;

interface CreatedShare {
  recipients: Array<{ email: string; url: string }>;
  copy_link_url: string | null;
  expires_at: string;
}

function isValidEmail(s: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

export default function ShareMatchesSlideOver({ open, onClose, roleId, matches }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(matches.map(m => m.id)));
  const [emails, setEmails] = useState<string[]>([]);
  const [emailInput, setEmailInput] = useState('');
  const [note, setNote] = useState('');
  const [expiry, setExpiry] = useState<Expiry>(7);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedShare | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Reset when opening fresh or the match list changes
  useEffect(() => {
    if (open) {
      setSelected(new Set(matches.map(m => m.id)));
      setEmails([]);
      setEmailInput('');
      setNote('');
      setExpiry(7);
      setError(null);
      setCreated(null);
    }
  }, [open, matches]);

  const selectedCount = selected.size;

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(matches.map(m => m.id)));
  const deselectAll = () => setSelected(new Set());

  const addEmail = () => {
    const e = emailInput.trim().toLowerCase();
    if (!e) return;
    if (!isValidEmail(e)) {
      setError('That email does not look right.');
      return;
    }
    if (emails.includes(e)) {
      setEmailInput('');
      return;
    }
    setEmails(prev => [...prev, e]);
    setEmailInput('');
    setError(null);
  };

  const removeEmail = (e: string) => setEmails(prev => prev.filter(x => x !== e));

  const submit = async (mode: 'copy' | 'email'): Promise<void> => {
    setError(null);
    if (selectedCount < 1) { setError('Select at least one candidate.'); return; }
    if (!roleId) { setError('No role context.'); return; }
    if (mode === 'email' && emails.length === 0) {
      setError('Add at least one email address.');
      return;
    }
    if (note.length > 300) { setError('Note must be 300 characters or fewer.'); return; }

    setSubmitting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Session expired. Please sign in again.'); return; }

      const res = await fetch(edgeFunctionUrl('match-share-links'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          role_id: roleId,
          match_ids: Array.from(selected),
          shared_with_emails: mode === 'email' ? emails : [],
          include_copy_link: mode === 'copy',
          note: note.trim() || null,
          expiry_days: expiry,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof body.error === 'string' ? body.error : 'Failed to create share link.');
        return;
      }

      setCreated(body as CreatedShare);

      if (mode === 'copy' && body.copy_link_url) {
        try {
          await navigator.clipboard.writeText(body.copy_link_url);
          setToast(`Link copied — expires in ${expiry} days`);
        } catch {
          setToast('Link created — copy it from the list below.');
        }
      } else if (mode === 'email') {
        const when = new Date(body.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        setToast(`Shared with ${emails.length} ${emails.length === 1 ? 'person' : 'people'} — expires ${when}`);
      }
      setTimeout(() => setToast(null), 4000);
    } catch (e) {
      setError('Network error. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const sortedMatches = useMemo(
    () => [...matches].sort((a, b) => (b.match_pct ?? 0) - (a.match_pct ?? 0)),
    [matches],
  );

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
        aria-label="Share matches for review"
        className="fixed top-0 right-0 h-full w-full max-w-[480px] bg-white z-50 overflow-y-auto shadow-lg flex flex-col"
      >
        <header className="flex items-center justify-between px-6 py-4 sticky top-0 bg-white" style={{ borderBottom: '0.5px solid var(--border)' }}>
          <h2 className="font-syne text-base font-extrabold m-0">Share matches for review</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="bg-transparent border-none cursor-pointer text-xl text-gray-400 hover:text-gray-700"
          >
            ×
          </button>
        </header>

        <div className="flex-1 px-6 py-5 flex flex-col gap-6">
          {created ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-gray-700 m-0">Share created. Expires {new Date(created.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.</p>

              {created.copy_link_url && (
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-1">Copy link</p>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={created.copy_link_url}
                      className="flex-1 rounded-[var(--radius-md)] px-3 py-2 text-xs font-mono"
                      style={{ border: '0.5px solid var(--border)' }}
                    />
                    <button
                      className="rounded-[var(--radius-md)] px-3 py-2 text-xs font-semibold text-white cursor-pointer border-none"
                      style={{ background: 'var(--teal)' }}
                      onClick={async () => {
                        if (!created.copy_link_url) return;
                        try { await navigator.clipboard.writeText(created.copy_link_url); setToast('Copied.'); setTimeout(() => setToast(null), 2000); } catch { /* noop */ }
                      }}
                    >
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {created.recipients.length > 0 && (
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Sent to</p>
                  <ul className="list-none p-0 m-0 flex flex-col gap-1">
                    {created.recipients.map(r => (
                      <li key={r.email} className="text-xs">
                        <span className="font-medium">{r.email}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                onClick={onClose}
                className="mt-4 rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium cursor-pointer bg-white"
                style={{ border: '0.5px solid var(--border)' }}
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Select candidates */}
              <section>
                <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Select candidates</p>
                <div className="flex flex-col gap-1.5 mb-2">
                  {sortedMatches.map(m => (
                    <label key={m.id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        onChange={() => toggle(m.id)}
                        className="cursor-pointer"
                      />
                      <span className="text-sm font-medium">{m.label}</span>
                      {m.match_pct != null && (
                        <span className="text-xs font-semibold" style={{ color: 'var(--teal)' }}>{m.match_pct}%</span>
                      )}
                      <span className="text-xs text-gray-400 ml-auto truncate max-w-[160px]">{m.role_title}</span>
                    </label>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button onClick={selectAll} className="text-[11px] bg-transparent border-none cursor-pointer p-0 underline" style={{ color: 'var(--teal)' }}>Select all</button>
                  <button onClick={deselectAll} className="text-[11px] bg-transparent border-none cursor-pointer p-0 underline text-gray-500">Deselect all</button>
                </div>
              </section>

              {/* Recipients */}
              <section>
                <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Share with</p>
                <div className="flex gap-2 mb-2">
                  <input
                    type="email"
                    placeholder="Email address..."
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addEmail(); } }}
                    className="flex-1 rounded-[var(--radius-md)] px-3 py-2 text-sm"
                    style={{ border: '0.5px solid var(--border)' }}
                  />
                  <button
                    onClick={addEmail}
                    className="rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium cursor-pointer bg-white"
                    style={{ border: '0.5px solid var(--border)' }}
                  >
                    Add
                  </button>
                </div>
                {emails.length > 0 && (
                  <ul className="list-none p-0 m-0 flex flex-wrap gap-1.5">
                    {emails.map(e => (
                      <li key={e} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs" style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)' }}>
                        {e}
                        <button onClick={() => removeEmail(e)} aria-label={`Remove ${e}`} className="bg-transparent border-none cursor-pointer p-0 text-sm leading-none">×</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Note */}
              <section>
                <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Note to reviewer (optional)</p>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={300}
                  rows={3}
                  placeholder="Please review before Friday…"
                  className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm resize-y"
                  style={{ border: '0.5px solid var(--border)' }}
                />
                <p className="text-[10px] text-gray-400 m-0 mt-1 text-right">{note.length}/300</p>
              </section>

              {/* Expiry */}
              <section>
                <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold m-0 mb-2">Link expires in</p>
                <div className="flex gap-2">
                  {([3, 7, 14] as Expiry[]).map(d => (
                    <button
                      key={d}
                      onClick={() => setExpiry(d)}
                      className="rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer"
                      style={{
                        background: expiry === d ? 'var(--teal)' : 'white',
                        color: expiry === d ? 'white' : '#1a1a1a',
                        border: expiry === d ? 'none' : '0.5px solid var(--border)',
                      }}
                    >
                      {d} days
                    </button>
                  ))}
                </div>
              </section>

              {error && (
                <p className="text-xs m-0" style={{ color: '#EF4444' }}>{error}</p>
              )}
            </>
          )}
        </div>

        {!created && (
          <footer className="sticky bottom-0 bg-white px-6 py-4 flex gap-2" style={{ borderTop: '0.5px solid var(--border)' }}>
            <button
              disabled={submitting || selectedCount < 1}
              onClick={() => submit('copy')}
              className="flex-1 rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium cursor-pointer bg-white disabled:opacity-50"
              style={{ border: '0.5px solid var(--border)' }}
            >
              Copy link
            </button>
            <button
              disabled={submitting || selectedCount < 1 || emails.length === 0}
              onClick={() => submit('email')}
              className="flex-1 rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold text-white cursor-pointer border-none disabled:opacity-50"
              style={{ background: 'var(--teal)' }}
            >
              {submitting ? 'Sending…' : 'Send email'}
            </button>
          </footer>
        )}

        {toast && (
          <div className="fixed bottom-6 right-6 rounded-[var(--radius-md)] px-4 py-2 text-xs font-medium text-white z-50" style={{ background: '#1f2937' }}>
            {toast}
          </div>
        )}
      </aside>
    </>
  );
}
