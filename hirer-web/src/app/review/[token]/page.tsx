'use client';
/**
 * Public reviewer page — /review/[token]
 *
 * Fetches the shared payload for a token. No login. No auth header.
 * Renders header (company, role, hirer note, expiry) + comparison table.
 * Handles 404 (not found) and 410 (expired) distinctly.
 *
 * Verdicts save in real time via POST /match-share-verdicts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { edgeFunctionUrl } from '@/lib/supabase';
import CandidateComparisonTable, {
  type SharedCandidate,
  type Verdict,
} from '@/components/CandidateComparisonTable';

interface SharePayload {
  token: string;
  reviewer_email: string | null;
  role_title: string | null;
  company_name: string | null;
  note: string | null;
  expires_at: string;
  candidates: SharedCandidate[];
  own_verdicts: Array<{ match_id: string; verdict: 'recommend' | 'pass' | null; note: string | null }>;
}

type Status = 'loading' | 'ok' | 'not_found' | 'expired' | 'error';

function isValidEmail(s: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

export default function ReviewPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [status, setStatus] = useState<Status>('loading');
  const [data, setData] = useState<SharePayload | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});

  // For copy-link tokens (reviewer_email null), prompt reviewer for email
  const [emailPrompt, setEmailPrompt] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [reviewerEmail, setReviewerEmail] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const load = async () => {
      try {
        const res = await fetch(`${edgeFunctionUrl('match-share-links')}/${token}`, {
          method: 'GET',
          headers: {
            // Anon apikey required to pass Supabase gateway
            apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
          },
        });
        if (res.status === 404) { setStatus('not_found'); return; }
        if (res.status === 410) { setStatus('expired'); return; }
        if (!res.ok) { setStatus('error'); return; }
        const body = await res.json() as SharePayload;
        setData(body);

        const seeded: Record<string, Verdict> = {};
        for (const v of body.own_verdicts ?? []) {
          seeded[v.match_id] = { verdict: v.verdict, note: v.note };
        }
        setVerdicts(seeded);

        if (body.reviewer_email) {
          setReviewerEmail(body.reviewer_email);
        } else {
          // Copy-link case — try localStorage, else prompt
          const stored = typeof window !== 'undefined' ? localStorage.getItem(`ctc-review-email:${token}`) : null;
          if (stored && isValidEmail(stored)) {
            setReviewerEmail(stored);
          } else {
            setEmailPrompt(true);
          }
        }

        setStatus('ok');
      } catch {
        setStatus('error');
      }
    };
    load();
  }, [token]);

  const saveVerdict = useCallback(async (matchId: string, next: Verdict) => {
    if (!token || !reviewerEmail) {
      if (!reviewerEmail) setEmailPrompt(true);
      return;
    }
    // Optimistic update
    setVerdicts(prev => ({ ...prev, [matchId]: next }));

    try {
      const res = await fetch(edgeFunctionUrl('match-share-verdicts'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
        },
        body: JSON.stringify({
          token,
          match_id: matchId,
          verdict: next.verdict,
          note: next.note,
          reviewer_email: reviewerEmail,
        }),
      });
      if (!res.ok) {
        // Leave optimistic value — minimal UI signal for now
        console.warn('Verdict save failed', await res.text());
      }
    } catch (e) {
      console.warn('Verdict save error', e);
    }
  }, [token, reviewerEmail]);

  const expiresLabel = useMemo(() => {
    if (!data) return '';
    return new Date(data.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }, [data]);

  if (status === 'loading') {
    return <Shell><p className="text-sm text-gray-500">Loading…</p></Shell>;
  }

  if (status === 'not_found') {
    return (
      <Shell>
        <h1 className="font-syne text-xl font-extrabold m-0 mb-2">Link not found.</h1>
        <p className="text-sm text-gray-600 m-0">This review link does not exist or has been removed.</p>
      </Shell>
    );
  }

  if (status === 'expired') {
    return (
      <Shell>
        <h1 className="font-syne text-xl font-extrabold m-0 mb-2">This review link has expired.</h1>
        <p className="text-sm text-gray-600 m-0">If you still need access, ask the hirer to share a new link.</p>
      </Shell>
    );
  }

  if (status === 'error' || !data) {
    return (
      <Shell>
        <p className="text-sm text-gray-600 m-0">Something went wrong loading this page. Try reloading.</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <header className="mb-6">
        <h1 className="font-syne text-xl font-extrabold m-0 mb-1">
          Candidate review — {data.role_title ?? 'role'}
        </h1>
        <p className="text-sm text-gray-600 m-0 mb-3">
          {data.company_name ?? 'A hirer'} has asked for your input on {data.candidates.length} candidate{data.candidates.length === 1 ? '' : 's'} before reaching out.
        </p>
        {data.note && (
          <blockquote className="m-0 mb-3 pl-3 text-sm italic text-gray-700" style={{ borderLeft: '3px solid var(--teal)' }}>
            &ldquo;{data.note}&rdquo;
          </blockquote>
        )}
        <p className="text-xs text-gray-500 m-0">This link expires {expiresLabel}.</p>
      </header>

      {emailPrompt && !reviewerEmail && (
        <div className="rounded-[var(--radius-md)] p-4 mb-5" style={{ background: 'var(--teal-light)', border: '0.5px solid var(--teal)' }}>
          <p className="text-sm font-semibold m-0 mb-2" style={{ color: 'var(--teal-dark)' }}>Who are you?</p>
          <p className="text-xs m-0 mb-3 text-gray-700">Enter your email so your verdicts are attributed to you. Only the hirer sees this.</p>
          <div className="flex gap-2">
            <input
              type="email"
              placeholder="you@company.com"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="flex-1 rounded-[var(--radius-md)] px-3 py-2 text-sm"
              style={{ border: '0.5px solid var(--border)' }}
            />
            <button
              onClick={() => {
                const e = emailInput.trim().toLowerCase();
                if (!isValidEmail(e)) return;
                try { localStorage.setItem(`ctc-review-email:${token}`, e); } catch { /* noop */ }
                setReviewerEmail(e);
                setEmailPrompt(false);
              }}
              className="rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold text-white cursor-pointer border-none"
              style={{ background: 'var(--teal)' }}
            >
              Continue
            </button>
          </div>
        </div>
      )}

      <CandidateComparisonTable
        candidates={data.candidates}
        verdicts={verdicts}
        onVerdictChange={saveVerdict}
      />

      <footer className="mt-10 pt-6 text-xs text-gray-400" style={{ borderTop: '0.5px solid var(--border)' }}>
        Candidate names are hidden until the hirer decides to reach out. Voice is shown as transcript only.
      </footer>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white font-figtree">
      <header className="h-[52px] bg-white flex items-center px-6 sticky top-0 z-40" style={{ borderBottom: '0.5px solid var(--border)' }}>
        <h1 className="font-syne text-base font-extrabold m-0">
          Cut<span style={{ color: 'var(--teal)' }}>The</span>Crap
        </h1>
      </header>
      <main className="max-w-6xl mx-auto px-6 py-8">{children}</main>
    </div>
  );
}
