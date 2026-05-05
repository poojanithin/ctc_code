'use client';
/**
 * Onboarding page — collects company details after signup.
 *
 * Shown when a user has authenticated but doesn't yet have a hirers row.
 * On submit, calls the auth-signup edge function with type 'oauth_complete'
 * to create the hirers record, then redirects to /dashboard.
 */
import { useState, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !companySize || !industry) {
      setError('All fields are required.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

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
        }),
      });

      if (!res.ok) {
        const data = await res.json() as { error?: string };
        if (!data.error?.toLowerCase().includes('already exists')) {
          setError(data.error ?? 'Failed to save company details.');
          return;
        }
      }

      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main style={s.page}>
      <div style={s.card}>
        <h1 style={s.heading}>Welcome to CutTheCrap</h1>
        <p style={s.subheading}>Tell us about your company to get started.</p>
        <form onSubmit={handleSubmit} noValidate>
          {error && <p style={s.error} role="alert">{error}</p>}
          <label style={s.label}>Company name *
            <input style={s.input} value={companyName} onChange={(e) => setCompanyName(e.target.value)} required aria-label="Company name" />
          </label>
          <label style={s.label}>Company size *
            <select style={s.input} value={companySize} onChange={(e) => setCompanySize(e.target.value)} required aria-label="Company size">
              <option value="">Select size</option>
              {COMPANY_SIZES.map((sz) => <option key={sz} value={sz}>{sz}</option>)}
            </select>
          </label>
          <label style={s.label}>Industry *
            <select style={s.input} value={industry} onChange={(e) => setIndustry(e.target.value)} required aria-label="Industry">
              <option value="">Select industry</option>
              {INDUSTRIES.map((ind) => <option key={ind} value={ind}>{ind}</option>)}
            </select>
          </label>
          <button type="submit" style={{ ...s.primaryBtn, ...(loading ? { opacity: 0.6 } : {}) }} disabled={loading} aria-busy={loading}>
            {loading ? 'Saving...' : 'Continue to dashboard'}
          </button>
        </form>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const s: Record<string, React.CSSProperties> = {
  page: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f9fafb', padding: '24px' },
  card: { backgroundColor: '#fff', borderRadius: '16px', padding: '40px', width: '100%', maxWidth: '440px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)' },
  heading: { fontSize: '28px', fontWeight: 700, color: '#111827', textAlign: 'center', margin: '0 0 4px' },
  subheading: { fontSize: '14px', color: '#6b7280', textAlign: 'center', marginBottom: '28px' },
  label: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' },
  input: { border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px', color: '#111827', outline: 'none', width: '100%', boxSizing: 'border-box' },
  error: { color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' },
  primaryBtn: { width: '100%', backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '14px', fontSize: '16px', fontWeight: 600, cursor: 'pointer', marginTop: '8px' },
};
