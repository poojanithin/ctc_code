'use client';
/**
 * Onboarding page — collects company details after signup.
 *
 * Shown when a user has authenticated but doesn't yet have a hirers row.
 * On submit, calls the auth-signup edge function with type 'oauth_complete'
 * to create the hirers record, then redirects to /dashboard.
 */
import { useCallback, useEffect, useState, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import { normalizeWhatsappNumber } from '@/lib/phone';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';

const supabase = createClient();

const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];
const INDUSTRIES = [
  'Technology', 'Finance', 'Healthcare', 'Retail',
  'Media', 'Education', 'Legal', 'Other',
];

export default function OnboardingPage() {
  const [companyName, setCompanyName] = useState('');
  const [companySize, setCompanySize] = useState('');
  const [industry, setIndustry] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [checking, setChecking] = useState(true);
  const [canOnboard, setCanOnboard] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectForHirerState = useCallback(async (userId: string): Promise<boolean> => {
    const { data: hirer } = await supabase
      .from('hirers')
      .select('approved_at')
      .eq('auth_user_id', userId)
      .maybeSingle();

    if (!hirer) return false;
    window.location.href = hirer.approved_at ? '/dashboard' : '/pending';
    return true;
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { window.location.href = '/auth'; return; }
        const metadataWhatsapp = session.user.user_metadata?.whatsapp_number;
        if (typeof metadataWhatsapp === 'string') setWhatsappNumber(metadataWhatsapp);

        const { data: profile } = await supabase
          .from('profiles')
          .select('account_type,deactivated_at')
          .eq('auth_user_id', session.user.id)
          .maybeSingle();

        if (profile?.deactivated_at) { window.location.href = '/auth?deactivated=true'; return; }
        if (profile?.account_type === 'candidate') { window.location.href = '/candidate'; return; }
        if (profile?.account_type === 'admin') { window.location.href = '/admin/accounts'; return; }
        if (profile?.account_type !== 'hirer') { window.location.href = '/auth?type=hirer'; return; }

        const redirected = await redirectForHirerState(session.user.id);
        if (!redirected && mounted) setCanOnboard(true);
      } catch {
        if (mounted) setError('Could not verify your account state. Please refresh and try again.');
      } finally {
        if (mounted) setChecking(false);
      }
    })();

    return () => { mounted = false; };
  }, [redirectForHirerState]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !companySize || !industry) {
      setError('All fields are required.');
      return;
    }
    const normalizedWhatsapp = whatsappNumber.trim() ? normalizeWhatsappNumber(whatsappNumber) : null;
    if (whatsappNumber.trim() && !normalizedWhatsapp) {
      setError('Enter WhatsApp number with country code, for example +971XXXXXXXXX.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }
      analytics.identifyUser(session.user.id, { user_type: 'hirer', app_area: 'hirer' });

      const { data: profile } = await supabase
        .from('profiles')
        .select('account_type')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();

      if (profile?.account_type && !['hirer', 'admin'].includes(profile.account_type)) {
        setError('This account is registered for candidate access. Use a hirer account to create a company profile.');
        return;
      }

      const res = await fetch(edgeFunctionUrl('auth-signup'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          type: 'oauth_complete',
          user_id: session.user.id,
          company_name: companyName.trim(),
          company_size: companySize,
          industry,
          ...(normalizedWhatsapp ? { whatsapp_number: normalizedWhatsapp } : {}),
        }),
      });

      if (!res.ok) {
        const data = await res.json() as { error?: string };
        if (data.error?.toLowerCase().includes('already exists')) {
          const redirected = await redirectForHirerState(session.user.id);
          if (!redirected) setError('A hirer profile already exists, but we could not resolve its status.');
          return;
        }
        setError(data.error ?? 'Failed to save company details.');
        return;
      }
      analytics.capture(ANALYTICS_EVENTS.hirerSignupCompleted, {
        user_id: session.user.id,
        app_area: 'hirer',
        source_page: 'onboarding',
      });

      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  if (checking) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <p className="text-sm text-gray-500">Checking your account...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="bg-white rounded-2xl p-10 w-full max-w-md shadow-lg">
        <h1 className="text-2xl font-bold text-gray-900 text-center m-0 mb-1">Welcome to CutTheCrap</h1>
        <p className="text-sm text-gray-500 text-center mb-7">Tell us about your company to get started.</p>
        {canOnboard && (
          <form onSubmit={handleSubmit} noValidate>
            {error && <p className="text-red-600 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 mb-4 text-sm" role="alert">{error}</p>}
            <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900">Company name *
              <input className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border focus:border-gray-900 focus:ring-1 focus:ring-gray-900" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required aria-label="Company name" />
            </label>
            <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900">Company size *
              <select className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border focus:border-gray-900 focus:ring-1 focus:ring-gray-900" value={companySize} onChange={(e) => setCompanySize(e.target.value)} required aria-label="Company size">
                <option value="">Select size</option>
                {COMPANY_SIZES.map((sz) => <option key={sz} value={sz}>{sz}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900">Industry *
              <select className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border focus:border-gray-900 focus:ring-1 focus:ring-gray-900" value={industry} onChange={(e) => setIndustry(e.target.value)} required aria-label="Industry">
                <option value="">Select industry</option>
                {INDUSTRIES.map((ind) => <option key={ind} value={ind}>{ind}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 mb-4 text-sm font-medium text-gray-900">WhatsApp number
              <input
                className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none w-full box-border focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="+971XXXXXXXXX"
                type="tel"
                autoComplete="tel"
                aria-label="WhatsApp number"
              />
              <span className="text-xs text-gray-400 font-normal">We send your shortlist here. No spam, only candidate updates.</span>
            </label>
            <button type="submit" className={`w-full bg-gray-900 text-white border-none rounded-lg py-3.5 text-base font-semibold cursor-pointer mt-2 ${loading ? 'opacity-60' : ''}`} disabled={loading} aria-busy={loading}>
              {loading ? 'Saving...' : 'Continue to dashboard'}
            </button>
          </form>
        )}
        {!canOnboard && error && <p className="text-red-600 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 mb-4 text-sm" role="alert">{error}</p>}
        {!canOnboard && !error && <p className="text-sm text-gray-500 text-center">Redirecting...</p>}
      </div>
    </main>
  );
}
