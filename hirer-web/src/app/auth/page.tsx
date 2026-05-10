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

// Module-level Supabase client — created once, stable across renders.
// Fixes infinite re-render loop caused by new instance in dependency arrays.
const supabase = createClient();

export default function AuthPage() {
  const [tab, setTab] = useState<Tab>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showResendButton, setShowResendButton] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);

  // Check URL params and hash for errors (e.g. OTP expired from confirmation link)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);

      // Read invite token from URL
      const invite = params.get('invite');
      if (invite) {
        setInviteToken(invite);
        setTab('signup');
      }

      // Read tab param from URL (e.g. ?tab=login)
      const tabParam = params.get('tab');
      if (tabParam === 'login') {
        setTab('login');
      }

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

    // Invite token required for hirer signup
    if (!inviteToken) {
      // No invite — open signup, account will be pending admin approval
    }

    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      // Step 0: If invite token provided, validate it (auto-approve on success)
      let autoApproved = false;
      if (inviteToken) {
        const validateRes = await fetch(edgeFunctionUrl('validate-invite'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '' },
          body: JSON.stringify({ token: inviteToken, email: email.trim().toLowerCase() }),
        });
        const validateBody = await validateRes.json().catch(() => ({}));
        if (!validateRes.ok || !validateBody.valid) {
          setError(validateBody.error || 'Invalid invite token. You can still sign up — your account will be reviewed.');
          // Don't return — let them sign up without the invite (pending approval)
        } else {
          autoApproved = true;
        }
      }

      // Step 1: Create auth user
      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: {
          data: { role: 'hirer', auto_approved: autoApproved },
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
        if (autoApproved) {
          setSuccess('Check your inbox for a confirmation link. Once confirmed, come back and log in.');
        } else {
          setSuccess('Account created! Check your inbox to confirm your email. Your account will be reviewed and activated within 24 hours.');
        }
        setTab('login');
        return;
      }

      // Session available immediately — redirect to dashboard (onboarding will handle company details)
      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [email, password, inviteToken]);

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
    <main className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg-tertiary)' }}>
      <div className="bg-white rounded-[var(--radius-lg)] p-10 w-full max-w-md" style={{ border: '0.5px solid var(--border)' }}>
        <h1 className="font-syne text-2xl font-extrabold text-gray-900 text-center m-0 mb-1">Cut<span style={{ color: 'var(--teal)' }}>The</span>Crapp</h1>
        <p className="text-sm text-gray-500 text-center mb-7 font-figtree">Hire without the noise.</p>

        {/* Tab switcher */}
        <div className="flex bg-gray-100 rounded-[var(--radius-md)] p-1 mb-6" role="tablist">
          {(['signup', 'login'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={`flex-1 py-2.5 border-none rounded-md cursor-pointer text-[15px] font-medium font-figtree ${tab === t ? 'bg-white text-gray-900 font-semibold' : 'text-gray-500 bg-transparent'}`}
              onClick={() => { setTab(t); setError(null); setSuccess(null); }}
              type="button"
            >
              {t === 'signup' ? 'Sign Up' : 'Log In'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} noValidate>
          {tab === 'signup' && !inviteToken && (
            <div className="rounded-[var(--radius-md)] p-3.5 mb-4 text-sm" style={{ background: '#F0F9FF', border: '0.5px solid #BAE6FD', color: '#0369A1' }}>
              Create your account. We review new signups and activate them within 24 hours.
            </div>
          )}
          {tab === 'signup' && inviteToken && (
            <div className="rounded-[var(--radius-md)] p-3.5 mb-4 text-sm" style={{ background: 'var(--teal-light)', border: '0.5px solid var(--teal)', color: 'var(--teal-dark)' }}>
              ✓ Invite link detected. Your account will be activated immediately.
            </div>
          )}
          {success && (
            <p className="text-green-600 bg-green-50 border border-green-200 rounded-lg px-3.5 py-2.5 mb-4 text-sm leading-relaxed" role="status">
              {success}
            </p>
          )}
          {error && (
            <p className="text-red-600 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 mb-4 text-sm leading-relaxed" role="alert" aria-live="polite">
              {error}
            </p>
          )}
          {showResendButton && (
            <button
              type="button"
              className="w-full rounded-[var(--radius-md)] py-3 text-sm font-medium cursor-pointer bg-white flex items-center justify-center mb-4 font-figtree"
              style={{ border: '0.5px solid var(--teal)', color: 'var(--teal)' }}
              onClick={handleResendConfirmation}
              disabled={loading}
            >
              Resend confirmation email
            </button>
          )}

          <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900 font-figtree">
            Email *
            <input
              className="border rounded-[var(--radius-md)] px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border font-figtree"
              style={{ borderColor: 'var(--border)' }}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              aria-label="Email address"
            />
          </label>

          <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900 font-figtree">
            Password *
            <input
              className="border rounded-[var(--radius-md)] px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border font-figtree"
              style={{ borderColor: 'var(--border)' }}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
              aria-label="Password"
              minLength={8}
            />
          </label>

          <button
            type="submit"
            className={`w-full text-white border-none rounded-[var(--radius-md)] py-3.5 text-base font-semibold cursor-pointer mt-2 mb-4 font-figtree ${loading ? 'opacity-60 cursor-not-allowed' : ''}`}
            style={{ background: 'var(--teal)' }}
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

        <div className="text-center relative border-t pt-4 mb-4" style={{ borderColor: 'var(--border)' }}>
          <span className="bg-white px-3 text-gray-400 text-[13px] absolute -top-2.5 left-1/2 -translate-x-1/2">or</span>
        </div>

        <button
          type="button"
          className="w-full rounded-[var(--radius-md)] py-3 text-[15px] font-medium cursor-pointer bg-white flex items-center justify-center mb-5 font-figtree"
          style={{ border: '0.5px solid var(--border)' }}
          onClick={handleGoogleOAuth}
          aria-label={tab === 'signup' ? 'Sign up with Google' : 'Log in with Google'}
        >
          <span aria-hidden className="font-bold mr-2" style={{ color: 'var(--teal)' }}>G</span>
          {tab === 'signup' ? 'Sign up with Google' : 'Log in with Google'}
        </button>

        <p className="text-center text-sm text-gray-500 m-0 font-figtree">
          {tab === 'signup' ? 'Already have an account? ' : "Don't have an account? "}
          <button
            type="button"
            className="bg-transparent border-none font-semibold cursor-pointer text-sm p-0 hover:underline font-figtree"
            style={{ color: 'var(--teal)' }}
            onClick={() => { setTab(tab === 'signup' ? 'login' : 'signup'); setError(null); setSuccess(null); }}
          >
            {tab === 'signup' ? 'Log In' : 'Sign Up'}
          </button>
        </p>

        <p className="text-center text-xs text-gray-400 m-0 mt-4 font-figtree">
          By using CutTheCrapp, you agree to our{' '}
          <a href="https://cutthecrapp.me/terms" target="_blank" rel="noopener noreferrer" className="underline text-gray-400 hover:text-gray-600">Terms of Service</a>
          {' '}and{' '}
          <a href="https://cutthecrapp.me/privacy" target="_blank" rel="noopener noreferrer" className="underline text-gray-400 hover:text-gray-600">Privacy Policy</a>.
        </p>
      </div>
    </main>
  );
}
