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
import { normalizeWhatsappNumber } from '@/lib/phone';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';

type Tab = 'signup' | 'login';
type AccountType = 'hirer' | 'candidate';

// Module-level Supabase client — created once, stable across renders.
// Fixes infinite re-render loop caused by new instance in dependency arrays.
const supabase = createClient();

function readAccountType(value: string | null): AccountType {
  return value === 'candidate' ? 'candidate' : 'hirer';
}

function destinationFor(type: AccountType): string {
  return type === 'candidate' ? '/candidate' : '/dashboard';
}

function destinationForAccount(type: AccountType | 'admin'): string {
  if (type === 'admin') return '/admin/accounts';
  return destinationFor(type);
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return fallback;
}

export default function AuthPage() {
  const [tab, setTab] = useState<Tab>('signup');
  const [accountType, setAccountType] = useState<AccountType>('hirer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [magicLinkLoading, setMagicLinkLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showResendButton, setShowResendButton] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);

  // Check URL params and hash for errors (e.g. OTP expired from confirmation link)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const selectedType = readAccountType(params.get('type'));
      setAccountType(selectedType);
      analytics.capture(
        selectedType === 'candidate' ? ANALYTICS_EVENTS.candidateWebOpened : ANALYTICS_EVENTS.hirerWebOpened,
        { app_area: selectedType, source_page: 'auth' }
      );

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

      if (params.get('deactivated') === 'true') {
        setTab('login');
        setError('This account is deactivated. Contact CutTheCrapp support if you think this is a mistake.');
        void supabase.auth.signOut();
        window.history.replaceState({}, '', window.location.pathname);
        return;
      }

      if (params.get('magic_error') === 'expired') {
        setTab('login');
        setError('Link expired. Get a new login link below.');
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

      void (async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;

        const { data: profile } = await supabase
          .from('profiles')
          .select('account_type,deactivated_at')
          .eq('auth_user_id', session.user.id)
          .maybeSingle();

        if (profile?.deactivated_at) {
          await supabase.auth.signOut();
          setError('This account is deactivated. Contact CutTheCrapp support if you think this is a mistake.');
          return;
        }

        const existingType = profile?.account_type as AccountType | 'admin' | undefined;
        if (existingType === 'candidate') {
          window.location.href = '/candidate';
          return;
        }
        if (existingType === 'admin') {
          window.location.href = '/admin/accounts';
          return;
        }
        if (existingType === 'hirer') {
          window.location.href = '/dashboard';
          return;
        }

        if (params.get('oauth') === 'complete') {
          const { error: insertError } = await supabase.from('profiles').insert({
            auth_user_id: session.user.id,
            account_type: selectedType,
          });
          if (insertError) {
            setError(insertError.message);
            return;
          }
          window.location.href = destinationFor(selectedType);
        }
      })();
    }
  }, []); // empty — runs once on mount only

  const ensureAccountProfile = useCallback(async (userId: string): Promise<AccountType | 'admin'> => {
    const { data: existingProfile, error: profileError } = await supabase
      .from('profiles')
      .select('account_type')
      .eq('auth_user_id', userId)
      .maybeSingle();

    if (profileError) throw profileError;

    const existingType = existingProfile?.account_type as AccountType | 'admin' | undefined;
    if (existingType) {
      if (existingType === accountType || existingType === 'admin') return existingType;
      await supabase.auth.signOut();
      throw new Error(`This email is registered as a ${existingType}. Use a different email for ${accountType} access.`);
    }

    const [{ data: existingCandidate }, { data: existingHirer }] = await Promise.all([
      supabase.from('candidates').select('id').eq('auth_user_id', userId).maybeSingle(),
      supabase.from('hirers').select('id').eq('auth_user_id', userId).maybeSingle(),
    ]);

    if (accountType === 'candidate' && existingHirer) {
      await supabase.auth.signOut();
      throw new Error('This email already has a hirer account. Use a different email for candidate access.');
    }
    if (accountType === 'hirer' && existingCandidate) {
      await supabase.auth.signOut();
      throw new Error('This email already has a candidate account. Use a different email for hirer access.');
    }

    const { error: insertError } = await supabase.from('profiles').insert({
      auth_user_id: userId,
      account_type: accountType,
    });

    if (insertError) throw insertError;
    return accountType;
  }, [accountType]);

  const handleSignup = useCallback(async () => {
    // Client-side validation
    if (!email.trim() || !password) { setError('Email and password are required.'); return; }
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    const normalizedWhatsapp = whatsappNumber.trim() ? normalizeWhatsappNumber(whatsappNumber) : null;
    if (accountType === 'hirer' && whatsappNumber.trim() && !normalizedWhatsapp) {
      setError('Enter WhatsApp number with country code, for example +971XXXXXXXXX.');
      return;
    }

    // Invite token required for hirer signup
    if (!inviteToken) {
      // No invite — open signup, account will be pending admin approval
    }

    setLoading(true);
    setError(null);
    setSuccess(null);
    analytics.capture(
      accountType === 'candidate' ? ANALYTICS_EVENTS.candidateSignupStarted : ANALYTICS_EVENTS.hirerSignupStarted,
      { app_area: accountType, source_page: 'auth' }
    );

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
          data: {
            auto_approved: autoApproved,
            ...(normalizedWhatsapp ? { whatsapp_number: normalizedWhatsapp } : {}),
          },
          emailRedirectTo: `${window.location.origin}/auth/callback?account_type=${accountType}`,
        },
      });

      if (signUpErr) {
        if (
          signUpErr.message.toLowerCase().includes('already registered') ||
          signUpErr.message.toLowerCase().includes('already exists') ||
          signUpErr.message.toLowerCase().includes('user already')
        ) {
          setError('This email is already registered. Log in with the correct account type, or use a different email.');
          setShowResendButton(false);
        } else {
          setError(signUpErr.message);
        }
        return;
      }

      // Detect duplicate signup: Supabase returns user with empty identities array
      // when the email already exists (to prevent email enumeration)
      if (signUpData.user && signUpData.user.identities && signUpData.user.identities.length === 0) {
        setError('This email is already registered. Log in with the correct account type, or use a different email.');
        setShowResendButton(false);
        return;
      }

      if (!signUpData.session) {
        if (signUpData.user?.id) {
          analytics.identifyUser(signUpData.user.id, { user_type: accountType, app_area: accountType });
          analytics.capture(
            accountType === 'candidate' ? ANALYTICS_EVENTS.candidateSignupCompleted : ANALYTICS_EVENTS.hirerSignupCompleted,
            { user_id: signUpData.user.id, app_area: accountType, source_page: 'auth' }
          );
        }
        // Email confirmation required for new user
        if (autoApproved) {
          setSuccess('Check your inbox for a confirmation link. Once confirmed, come back and log in.');
        } else {
          setSuccess('Account created! Check your inbox to confirm your email. Your account will be reviewed and activated within 24 hours.');
        }
        setTab('login');
        return;
      }

      if (!signUpData.user?.id) throw new Error('Could not load your account.');
      const resolvedType = await ensureAccountProfile(signUpData.user.id);
      analytics.identifyUser(signUpData.user.id, {
        user_type: resolvedType === 'admin' ? 'admin' : resolvedType,
        app_area: resolvedType,
      });
      analytics.capture(
        resolvedType === 'candidate' ? ANALYTICS_EVENTS.candidateSignupCompleted : ANALYTICS_EVENTS.hirerSignupCompleted,
        { user_id: signUpData.user.id, app_area: resolvedType, source_page: 'auth' }
      );

      // Session available immediately — redirect to dashboard (onboarding will handle company details)
      window.location.href = destinationForAccount(resolvedType);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not create this account. Please check the details and try again.'));
    } finally {
      setLoading(false);
    }
  }, [accountType, email, ensureAccountProfile, inviteToken, password, whatsappNumber]);

  const handleLogin = useCallback(async () => {
    if (!email.trim() || !password) { setError('Email and password are required.'); return; }

    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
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

      if (!signInData.user) throw new Error('Could not load your account.');
      const resolvedType = await ensureAccountProfile(signInData.user.id);
      analytics.identifyUser(signInData.user.id, {
        user_type: resolvedType === 'admin' ? 'admin' : resolvedType,
        app_area: resolvedType,
      });
      analytics.capture(
        resolvedType === 'candidate' ? ANALYTICS_EVENTS.candidateLoginCompleted : ANALYTICS_EVENTS.hirerLoginCompleted,
        { user_id: signInData.user.id, app_area: resolvedType, source_page: 'auth' }
      );

      // Full page reload so middleware picks up the new session cookies
      window.location.href = destinationForAccount(resolvedType);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not log in. Please check your connection and try again.'));
    } finally {
      setLoading(false);
    }
  }, [accountType, email, ensureAccountProfile, password]);

  const handleMagicLinkRequest = useCallback(async () => {
    if (accountType !== 'hirer') return;
    if (!email.trim() && !whatsappNumber.trim()) {
      setError('Enter your email or WhatsApp number to get a login link.');
      return;
    }

    const normalizedWhatsapp = whatsappNumber.trim() ? normalizeWhatsappNumber(whatsappNumber) : null;
    if (whatsappNumber.trim() && !normalizedWhatsapp) {
      setError('Enter WhatsApp number with country code, for example +971XXXXXXXXX.');
      return;
    }

    setMagicLinkLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await fetch('/api/auth/magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase() || undefined,
          whatsapp_number: normalizedWhatsapp ?? undefined,
          redirectPath: '/dashboard',
        }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not send a login link.');
        return;
      }
      setSuccess('If this matches an approved hirer account, a one-time login link has been sent.');
    } catch {
      setError('Could not send a login link. Please try again.');
    } finally {
      setMagicLinkLoading(false);
    }
  }, [accountType, email, whatsappNumber]);

  const handleGoogleOAuth = useCallback(async () => {
    setError(null);
    analytics.capture(
      accountType === 'candidate' ? ANALYTICS_EVENTS.candidateSignupStarted : ANALYTICS_EVENTS.hirerSignupStarted,
      { app_area: accountType, source_page: 'auth', tab }
    );
    const { error: oauthErr } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?account_type=${accountType}` },
    });
    if (oauthErr) setError(oauthErr.message);
  }, [accountType, tab]);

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
        <p className="text-sm text-gray-500 text-center mb-2 font-figtree">
          {accountType === 'hirer' ? 'Hirer access' : 'Candidate access'}
        </p>

        <p className="text-center text-xs text-gray-400 m-0 mb-6 font-figtree">
          {accountType === 'hirer' ? 'Looking for candidate access? ' : 'Hiring? '}
          <a
            href={`/auth?type=${accountType === 'hirer' ? 'candidate' : 'hirer'}&tab=${tab}`}
            className="font-semibold no-underline hover:underline"
            style={{ color: 'var(--teal)' }}
          >
            {accountType === 'hirer' ? 'Continue as candidate' : 'Continue as hirer'}
          </a>
        </p>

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

          {accountType === 'hirer' && (
            <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900 font-figtree">
              WhatsApp number {tab === 'signup' ? '(optional)' : ''}
              <input
                className="border rounded-[var(--radius-md)] px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border font-figtree"
                style={{ borderColor: 'var(--border)' }}
                type="tel"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                autoComplete="tel"
                placeholder="+971XXXXXXXXX"
                aria-label="WhatsApp number"
              />
              <span className="text-xs text-gray-400">
                We send shortlist links here. No spam, only candidate updates.
              </span>
            </label>
          )}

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
              ? accountType === 'hirer' ? 'Create hirer account' : 'Create candidate account'
              : accountType === 'hirer' ? 'Log in as hirer' : 'Log in as candidate'}
          </button>

          {tab === 'login' && accountType === 'hirer' && (
            <button
              type="button"
              className="w-full rounded-[var(--radius-md)] py-3 text-sm font-semibold cursor-pointer bg-white flex items-center justify-center mb-4 font-figtree disabled:opacity-60"
              style={{ border: '0.5px solid var(--teal)', color: 'var(--teal)' }}
              onClick={handleMagicLinkRequest}
              disabled={magicLinkLoading}
            >
              {magicLinkLoading ? 'Sending link...' : 'Send me a one-time login link'}
            </button>
          )}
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
