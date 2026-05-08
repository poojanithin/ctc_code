'use client';
/**
 * Public reviewer page — /review/[token]
 *
 * Fetches the shared payload for a token. No login required.
 * OTP email verification required before candidate data is shown.
 *
 * Flow:
 *   1. Load token → get header info (role, company, note)
 *   2. If requires_verification → show email input + OTP form
 *   3. After OTP verified → reload payload with full candidate data
 *   4. Render comparison table + verdict controls
 *
 * Handles 404 (not found) and 410 (expired) distinctly.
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
  candidate_count?: number;
  requires_verification?: boolean;
  candidates: SharedCandidate[];
  own_verdicts: Array<{ match_id: string; verdict: 'recommend' | 'pass' | null; note: string | null }>;
}

type Status = 'loading' | 'verify' | 'ok' | 'not_found' | 'expired' | 'error';
type OtpStep = 'email' | 'code';

export default function ReviewPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [status, setStatus] = useState<Status>('loading');
  const [data, setData] = useState<SharePayload | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});

  // OTP state
  const [otpStep, setOtpStep] = useState<OtpStep>('email');
  const [emailInput, setEmailInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpLoading, setOtpLoading] = useState(false);
  const [reviewerEmail, setReviewerEmail] = useState<string | null>(null);

  // Initial load
  useEffect(() => {
    if (!token) return;
    loadPayload();
  }, [token]);

  const loadPayload = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${edgeFunctionUrl('match-share-links')}/${token}`, {
        method: 'GET',
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '' },
      });
      if (res.status === 404) { setStatus('not_found'); return; }
      if (res.status === 410) { setStatus('expired'); return; }
      if (!res.ok) { setStatus('error'); return; }
      const body = await res.json() as SharePayload;
      setData(body);

      if (body.requires_verification) {
        // Pre-fill email if bound
        if (body.reviewer_email) {
          setEmailInput(body.reviewer_email);
        }
        setStatus('verify');
      } else {
        // Already verified — show data
        const seeded: Record<string, Verdict> = {};
        for (const v of body.own_verdicts ?? []) {
          seeded[v.match_id] = { verdict: v.verdict, note: v.note };
        }
        setVerdicts(seeded);
        setReviewerEmail(body.reviewer_email);
        setStatus('ok');
      }
    } catch {
      setStatus('error');
    }
  };

  // Send OTP
  const sendOtp = async () => {
    if (!token) return;
    const email = emailInput.trim().toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setOtpError('Enter a valid email address.');
      return;
    }
    setOtpError(null);
    setOtpLoading(true);
    try {
      const res = await fetch(edgeFunctionUrl('review-otp'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
        },
        body: JSON.stringify({ action: 'send', token, email }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOtpError(body.error ?? 'Failed to send code. Try again.');
        return;
      }
      setOtpStep('code');
    } catch {
      setOtpError('Network error. Try again.');
    } finally {
      setOtpLoading(false);
    }
  };

  // Verify OTP
  const verifyOtp = async () => {
    if (!token) return;
    const email = emailInput.trim().toLowerCase();
    const code = codeInput.trim();
    if (code.length !== 6) {
      setOtpError('Enter the 6-digit code from your email.');
      return;
    }
    setOtpError(null);
    setOtpLoading(true);
    try {
      const res = await fetch(edgeFunctionUrl('review-otp'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
        },
        body: JSON.stringify({ action: 'verify', token, email, code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOtpError(body.error ?? 'Verification failed. Try again.');
        return;
      }
      // Success — reload the payload (now verified, will return full data)
      setReviewerEmail(email);
      await loadPayload();
    } catch {
      setOtpError('Network error. Try again.');
    } finally {
      setOtpLoading(false);
    }
  };

  const saveVerdict = useCallback(async (matchId: string, next: Verdict) => {
    if (!token || !reviewerEmail) return;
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

  // -------------------------------------------------------------------------
  // Render states
  // -------------------------------------------------------------------------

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

  if (status === 'error' || (!data && status !== 'verify')) {
    return (
      <Shell>
        <p className="text-sm text-gray-600 m-0">Something went wrong loading this page. Try reloading.</p>
      </Shell>
    );
  }

  // -------------------------------------------------------------------------
  // OTP Verification screen
  // -------------------------------------------------------------------------
  if (status === 'verify' && data) {
    return (
      <Shell>
        <header className="mb-8">
          <h1 className="font-syne text-xl font-extrabold m-0 mb-1">
            Candidate review — {data.role_title ?? 'role'}
          </h1>
          <p className="text-sm text-gray-600 m-0 mb-3">
            {data.company_name ?? 'A hirer'} has asked for your input on {data.candidate_count ?? 0} candidate{(data.candidate_count ?? 0) === 1 ? '' : 's'}.
          </p>
          {data.note && (
            <blockquote className="m-0 mb-3 pl-3 text-sm italic text-gray-700" style={{ borderLeft: '3px solid var(--teal)' }}>
              &ldquo;{data.note}&rdquo;
            </blockquote>
          )}
          <p className="text-xs text-gray-500 m-0">This link expires {expiresLabel}.</p>
        </header>

        <div className="max-w-sm">
          <div className="rounded-[var(--radius-md)] p-6" style={{ background: '#f9fafb', border: '0.5px solid var(--border)' }}>
            <div className="flex items-center gap-2 mb-4">
              <div className="w-8 h-8 rounded-full flex items-center justify-center text-sm" style={{ background: 'var(--teal-light)', color: 'var(--teal-dark)' }}>
                🔒
              </div>
              <h2 className="font-syne text-base font-bold m-0">Verify your identity</h2>
            </div>

            {otpStep === 'email' ? (
              <>
                <p className="text-sm text-gray-600 m-0 mb-4">
                  Enter your email to receive a verification code. This ensures only the intended reviewer can access candidate data.
                </p>
                <input
                  type="email"
                  placeholder="you@company.com"
                  value={emailInput}
                  onChange={(e) => { setEmailInput(e.target.value); setOtpError(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sendOtp(); } }}
                  disabled={!!data.reviewer_email}
                  className="w-full rounded-[var(--radius-md)] px-3 py-2.5 text-sm mb-3 disabled:bg-gray-100 disabled:text-gray-600"
                  style={{ border: '0.5px solid var(--border)' }}
                />
                {otpError && <p className="text-xs m-0 mb-3" style={{ color: '#EF4444' }}>{otpError}</p>}
                <button
                  onClick={sendOtp}
                  disabled={otpLoading}
                  className="w-full rounded-[var(--radius-md)] px-4 py-2.5 text-sm font-semibold text-white cursor-pointer border-none disabled:opacity-50"
                  style={{ background: 'var(--teal)' }}
                >
                  {otpLoading ? 'Sending…' : 'Send verification code'}
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-gray-600 m-0 mb-1">
                  We sent a 6-digit code to:
                </p>
                <p className="text-sm font-medium m-0 mb-4">{emailInput}</p>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={codeInput}
                  onChange={(e) => { setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6)); setOtpError(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); verifyOtp(); } }}
                  className="w-full rounded-[var(--radius-md)] px-3 py-2.5 text-center text-lg font-mono tracking-[6px] mb-3"
                  style={{ border: '0.5px solid var(--border)' }}
                  autoFocus
                />
                {otpError && <p className="text-xs m-0 mb-3" style={{ color: '#EF4444' }}>{otpError}</p>}
                <button
                  onClick={verifyOtp}
                  disabled={otpLoading || codeInput.length !== 6}
                  className="w-full rounded-[var(--radius-md)] px-4 py-2.5 text-sm font-semibold text-white cursor-pointer border-none disabled:opacity-50"
                  style={{ background: 'var(--teal)' }}
                >
                  {otpLoading ? 'Verifying…' : 'Verify'}
                </button>
                <button
                  onClick={() => { setOtpStep('email'); setCodeInput(''); setOtpError(null); }}
                  className="w-full mt-2 bg-transparent border-none cursor-pointer text-xs text-gray-500 underline p-0"
                >
                  Didn't receive it? Send again
                </button>
              </>
            )}
          </div>
        </div>
      </Shell>
    );
  }

  // -------------------------------------------------------------------------
  // Verified — show full review UI
  // -------------------------------------------------------------------------
  return (
    <Shell>
      <header className="mb-6">
        <h1 className="font-syne text-xl font-extrabold m-0 mb-1">
          Candidate review — {data!.role_title ?? 'role'}
        </h1>
        <p className="text-sm text-gray-600 m-0 mb-3">
          {data!.company_name ?? 'A hirer'} has asked for your input on {data!.candidates.length} candidate{data!.candidates.length === 1 ? '' : 's'} before reaching out.
        </p>
        {data!.note && (
          <blockquote className="m-0 mb-3 pl-3 text-sm italic text-gray-700" style={{ borderLeft: '3px solid var(--teal)' }}>
            &ldquo;{data!.note}&rdquo;
          </blockquote>
        )}
        <p className="text-xs text-gray-500 m-0">This link expires {expiresLabel}.</p>
      </header>

      <CandidateComparisonTable
        candidates={data!.candidates}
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
          Cut<span style={{ color: 'var(--teal)' }}>The</span>Crapp
        </h1>
      </header>
      <main className="max-w-6xl mx-auto px-6 py-8">{children}</main>
    </div>
  );
}
