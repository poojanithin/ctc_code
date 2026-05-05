'use client';
/**
 * Hirer auth page — email/password signup and login.
 *
 * Signup flow:
 *   1. supabase.auth.signUp() — creates auth user
 *   2. If email confirmation required: show message, wait for confirmation
 *   3. After confirmation: middleware redirects to /dashboard
 *   4. On /dashboard, onboarding form creates hirers row if needed
 *
 * Login flow:
 *   1. supabase.auth.signInWithPassword()
 *   2. window.location.href = '/dashboard' (full page reload so middleware picks up cookies)
 *
 * Route protection is handled by middleware.ts — not by this page.
 *
 * Requirements: 9.1, 9.2, 9.3
 */
import { useState, useCallback, useEffect, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

type Tab = 'signup' | 'login';

const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];
const INDUSTRIES = [
  'Technology', 'Finance', 'Healthcare', 'Retail',
  'Media', 'Education', 'Legal', 'Other',
];

// Module-level Supabase client — created once, stable across renders.
// Fixes infinite re-render loop caused by new instance in dependency arrays.
const supabase = createClient();

export default function AuthPage() {
  const [tab, setTab] = useState<Tab>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [companySize, setCompanySize] = useState('');
  const [industry, setIndustry] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showResendButton, setShowResendButton] = useState(false);

  // Check URL params and hash for errors (e.g. OTP expired from confirmation link)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('confirmed') === 'true') {
        setTab('login');
        setSuccess('Email confirmed. You can now log in.');
        window.history.replaceState({}, '', window.location.pathname);
      }

      // Read error from URL hash (Supabase puts auth errors there)
      const hash = window.location.hash.substring(1);
      if (hash) {
        const hashParams = new URLSearchParams(hash);
        const errorCode = hashParams.get('error_code');
        const errorDesc = hashParams.get('error_description');

        if (errorCode === 'otp_expired') {
          setError('Your confirmation link has expired. Enter your email and resend below.');
          setShowResendButton(true);
          setTab('login');
        } else if (errorCode === 'access_denied') {
          setError(errorDesc?.replace(/\+/g, ' ') || 'Access denied. Please try again.');
          setTab('login');
        } else if (hashParams.get('error')) {
          setError(errorDesc?.replace(/\+/g, ' ') || 'Authentication error. Please try again.');
          setTab('login');
        }

        // Clear the hash to prevent showing the error again on refresh
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, []); // empty — runs once on mount only

  const handleSignup = useCallback(async () => {
    // Client-side validation
    if (!email.trim() || !password) { setError('Email and password are required.'); return; }
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (!companyName.trim()) { setError('Company name is required.'); return; }
    if (!companySize) { setError('Company size is required.'); return; }
    if (!industry) { setError('Industry is required.'); return; }

    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      // Step 1: Create auth user
      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: {
          data: { role: 'hirer', company_name: companyName.trim(), company_size: companySize, industry },
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      if (signUpErr) {
        if (
          signUpErr.message.toLowerCase().includes('already registered') ||
          signUpErr.message.toLowerCase().includes('already exists') ||
          signUpErr.message.toLowerCase().includes('user already')
        ) {
          setError('This email is already registered but not confirmed yet.');
          setShowResendButton(true);
        } else {
          setError(signUpErr.message);
        }
        return;
      }

      // Detect duplicate signup: Supabase returns user with empty identities array
      // when the email already exists (to prevent email enumeration)
      if (signUpData.user && signUpData.user.identities && signUpData.user.identities.length === 0) {
        setError('This email is already registered but not confirmed yet.');
        setShowResendButton(true);
        return;
      }

      if (!signUpData.session) {
        // Email confirmation required for new user
        setSuccess(
          'Check your inbox for a confirmation link. Once confirmed, come back and log in.'
        );
        setTab('login');
        return;
      }

      // Step 2: Create hirer DB record via edge function (uses service role)
      const res = await fetch(edgeFunctionUrl('auth-signup'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signUpData.session.access_token}`,
        },
        body: JSON.stringify({
          type: 'oauth_complete',
          user_id: signUpData.user!.id,
          company_name: companyName.trim(),
          company_size: companySize,
          industry,
        }),
      });

      if (!res.ok) {
        const data = await res.json() as { error?: string };
        if (!data.error?.toLowerCase().includes('already exists')) {
          console.error('Failed to create hirer record:', data.error);
        }
      }

      // Step 3: Redirect to dashboard (full page reload so middleware picks up session cookies)
      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [email, password, companyName, companySize, industry]);

  const handleLogin = useCallback(async () => {
    if (!email.trim() || !password) { setError('Email and password are required.'); return; }

    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (signInErr) {
        if (
          signInErr.message.toLowerCase().includes('invalid') ||
          signInErr.message.toLowerCase().includes('credentials')
        ) {
          setError('Incorrect email or password.');
        } else if (signInErr.message.toLowerCase().includes('confirm')) {
          setError('Your email is not confirmed yet.');
          setShowResendButton(true);
        } else {
          setError(signInErr.message);
        }
        return;
      }

      // Full page reload so middleware picks up the new session cookies
      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [email, password]);

  const handleGoogleOAuth = useCallback(async () => {
    setError(null);
    const { error: oauthErr } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (oauthErr) setError(oauthErr.message);
  }, []);

  const handleResendConfirmation = useCallback(async () => {
    if (!email.trim()) { setError('Enter your email address to resend the confirmation.'); return; }
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (resendErr) {
        setError(`Failed to resend: ${resendErr.message}`);
      } else {
        setSuccess('New confirmation email sent. Please check your inbox and click the link.');
        setShowResendButton(false);
      }
    } catch {
      setError('Failed to resend. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [email]);

  const handleSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (tab === 'signup') handleSignup();
      else handleLogin();
    },
    [tab, handleSignup, handleLogin]
  );

  return (
    <main style={s.page}>
      <div style={s.card}>
        <h1 style={s.appName}>CutTheCrap</h1>
        <p style={s.tagline}>Hire without the noise.</p>

        {/* Tab switcher */}
        <div style={s.tabRow} role="tablist">
          {(['signup', 'login'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              style={{ ...s.tab, ...(tab === t ? s.tabActive : {}) }}
              onClick={() => { setTab(t); setError(null); setSuccess(null); }}
              type="button"
            >
              {t === 'signup' ? 'Sign Up' : 'Log In'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} noValidate>
          {success && (
            <p style={{ ...s.errorBanner, color: '#16a34a', backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }} role="status">
              {success}
            </p>
          )}
          {error && (
            <p style={s.errorBanner} role="alert" aria-live="polite">
              {error}
            </p>
          )}
          {showResendButton && (
            <button
              type="button"
              style={{ ...s.googleBtn, marginBottom: '16px', fontSize: '14px' }}
              onClick={handleResendConfirmation}
              disabled={loading}
            >
              Resend confirmation email
            </button>
          )}

          <label style={s.label}>
            Email *
            <input
              style={s.input}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              aria-label="Email address"
            />
          </label>

          <label style={s.label}>
            Password *
            <input
              style={s.input}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
              aria-label="Password"
              minLength={8}
            />
          </label>

          {/* Company fields — signup only */}
          {tab === 'signup' && (
            <>
              <label style={s.label}>
                Company name *
                <input
                  style={s.input}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  required
                  aria-label="Company name"
                />
              </label>

              <label style={s.label}>
                Company size *
                <select
                  style={s.input}
                  value={companySize}
                  onChange={(e) => setCompanySize(e.target.value)}
                  required
                  aria-label="Company size"
                >
                  <option value="">Select size</option>
                  {COMPANY_SIZES.map((sz) => (
                    <option key={sz} value={sz}>{sz}</option>
                  ))}
                </select>
              </label>

              <label style={s.label}>
                Industry *
                <select
                  style={s.input}
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  required
                  aria-label="Industry"
                >
                  <option value="">Select industry</option>
                  {INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>{ind}</option>
                  ))}
                </select>
              </label>
            </>
          )}

          <button
            type="submit"
            style={{ ...s.primaryBtn, ...(loading ? s.btnDisabled : {}) }}
            disabled={loading}
            aria-busy={loading}
          >
            {loading
              ? 'Loading...'
              : tab === 'signup'
              ? 'Create Account'
              : 'Log In'}
          </button>
        </form>

        <div style={s.divider}><span style={s.dividerText}>or</span></div>

        <button
          type="button"
          style={s.googleBtn}
          onClick={handleGoogleOAuth}
          aria-label={tab === 'signup' ? 'Sign up with Google' : 'Log in with Google'}
        >
          <span aria-hidden style={{ color: '#ea4335', fontWeight: 700, marginRight: 8 }}>G</span>
          {tab === 'signup' ? 'Sign up with Google' : 'Log in with Google'}
        </button>

        <p style={s.switchText}>
          {tab === 'signup' ? 'Already have an account? ' : "Don't have an account? "}
          <button
            type="button"
            style={s.switchLink}
            onClick={() => { setTab(tab === 'signup' ? 'login' : 'signup'); setError(null); setSuccess(null); }}
          >
            {tab === 'signup' ? 'Log In' : 'Sign Up'}
          </button>
        </p>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const s: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh', display: 'flex', alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#f9fafb', padding: '24px',
  },
  card: {
    backgroundColor: '#fff', borderRadius: '16px', padding: '40px',
    width: '100%', maxWidth: '440px',
    boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
  },
  appName: { fontSize: '28px', fontWeight: 700, color: '#111827', textAlign: 'center', margin: '0 0 4px' },
  tagline: { fontSize: '14px', color: '#6b7280', textAlign: 'center', margin: '0 0 28px' },
  tabRow: {
    display: 'flex', backgroundColor: '#f3f4f6',
    borderRadius: '8px', padding: '4px', marginBottom: '24px',
  },
  tab: {
    flex: 1, padding: '10px', border: 'none', borderRadius: '6px',
    cursor: 'pointer', fontSize: '15px', fontWeight: 500,
    color: '#6b7280', background: 'transparent',
  },
  tabActive: {
    backgroundColor: '#fff', color: '#111827', fontWeight: 600,
    boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
  },
  label: {
    display: 'flex', flexDirection: 'column', gap: '6px',
    marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827',
  },
  input: {
    border: '1px solid #d1d5db', borderRadius: '8px',
    padding: '10px 14px', fontSize: '15px', color: '#111827',
    outline: 'none', width: '100%', boxSizing: 'border-box',
  },
  errorBanner: {
    color: '#dc2626', backgroundColor: '#fef2f2',
    border: '1px solid #fecaca', borderRadius: '8px',
    padding: '10px 14px', marginBottom: '16px', fontSize: '14px',
    lineHeight: '1.5',
  },
  primaryBtn: {
    width: '100%', backgroundColor: '#111827', color: '#fff',
    border: 'none', borderRadius: '8px', padding: '14px',
    fontSize: '16px', fontWeight: 600, cursor: 'pointer',
    marginTop: '8px', marginBottom: '16px',
  },
  btnDisabled: { opacity: 0.6, cursor: 'not-allowed' },
  divider: {
    textAlign: 'center', position: 'relative',
    margin: '0 0 16px',
    borderTop: '1px solid #e5e7eb',
    paddingTop: '16px',
  },
  dividerText: {
    backgroundColor: '#fff', padding: '0 12px',
    color: '#9ca3af', fontSize: '13px',
    position: 'absolute', top: '-10px', left: '50%',
    transform: 'translateX(-50%)',
  },
  googleBtn: {
    width: '100%', border: '1px solid #d1d5db', borderRadius: '8px',
    padding: '13px', fontSize: '15px', fontWeight: 500,
    cursor: 'pointer', backgroundColor: '#fff',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    marginBottom: '20px',
  },
  switchText: { textAlign: 'center', fontSize: '14px', color: '#6b7280', margin: 0 },
  switchLink: {
    background: 'none', border: 'none', color: '#2563eb',
    fontWeight: 600, cursor: 'pointer', fontSize: '14px', padding: 0,
  },
};
