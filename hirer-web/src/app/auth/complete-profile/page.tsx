'use client';
/**
 * Complete hirer profile — shown after signup when hirer row doesn't exist yet.
 */
import { useState, FormEvent } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

const COMPANY_SIZES = ['1-10','11-50','51-200','201-500','500+'];
const INDUSTRIES = ['Technology','Finance','Healthcare','Retail','Media','Education','Other'];

export default function CompleteProfilePage() {
  const [company_name, setCompanyName] = useState('');
  const [company_size, setCompanySize] = useState('');
  const [industry, setIndustry] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!company_name || !company_size || !industry) {
      setError('All fields are required.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      const { data: profile } = await supabase
        .from('profiles')
        .select('account_type')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();

      if (profile?.account_type && !['hirer', 'admin'].includes(profile.account_type)) {
        setError('This account is registered for candidate access. Use a hirer account to create a company profile.');
        return;
      }

      const { error: insertErr } = await supabase.from('hirers').insert({
        auth_user_id: session.user.id,
        company_name,
        company_size,
        industry,
        contact_email: session.user.email,
        // Auto-approve if user signed up with a valid invite token
        ...(session.user.user_metadata?.auto_approved ? { approved_at: new Date().toISOString() } : {}),
      });

      if (insertErr) {
        setError(insertErr.message);
        return;
      }

      // Notify admin about new signup (fire-and-forget) — only if not auto-approved
      if (!session.user.user_metadata?.auto_approved) {
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/notification-worker`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({
            event: 'hirer_signup_pending',
            hirer_email: session.user.email,
            company_name,
            company_size,
            industry,
          }),
        }).catch(() => {});
      }

      window.location.href = '/dashboard';
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f9fafb', padding: '24px' }}>
      <div style={{ backgroundColor: '#fff', borderRadius: '16px', padding: '40px', width: '100%', maxWidth: '440px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)' }}>
        <h1 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Complete your profile</h1>
        <p style={{ fontSize: '14px', color: '#6b7280', marginBottom: '28px' }}>Tell us about your company to get started.</p>

        <form onSubmit={handleSubmit}>
          {error && <p style={{ color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' }} role="alert">{error}</p>}

          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' }}>
            Company name *
            <input style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px' }} value={company_name} onChange={(e) => setCompanyName(e.target.value)} required />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' }}>
            Company size *
            <select style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px' }} value={company_size} onChange={(e) => setCompanySize(e.target.value)} required>
              <option value="">Select size</option>
              {COMPANY_SIZES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '24px', fontSize: '14px', fontWeight: 500, color: '#111827' }}>
            Industry *
            <select style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px' }} value={industry} onChange={(e) => setIndustry(e.target.value)} required>
              <option value="">Select industry</option>
              {INDUSTRIES.map((i) => <option key={i}>{i}</option>)}
            </select>
          </label>

          <button type="submit" disabled={loading} style={{ width: '100%', backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '14px', fontSize: '16px', fontWeight: 600, cursor: 'pointer' }}>
            {loading ? 'Saving…' : 'Continue to dashboard'}
          </button>
        </form>
      </div>
    </main>
  );
}
