'use client';
/**
 * Active Roles Dashboard — list roles with stats, Repost and Archive actions.
 *
 * If the authenticated user has no hirers row yet (e.g. first Google OAuth login),
 * renders an inline onboarding form to collect company details before showing
 * the dashboard. This avoids redirect loops and keeps the flow in one place.
 *
 * Requirements: 20.1, 20.2, 20.3
 */
import { useState, useEffect, useCallback, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

interface Role {
  id: string;
  title: string;
  posted_at: string;
  expires_at: string;
  is_active: boolean;
  _reviewed_count?: number;
  _match_count?: number;
  // Matching weight configuration — Requirement 36
  weight_domain_relevance?: number;
  weight_scale_match?: number;
  weight_skills_depth?: number;
  weight_seniority_signals?: number;
  weight_trajectory?: number;
  matching_formula_confirmed?: boolean;
  matching_formula_confirmed_at?: string | null;
}

const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];
const INDUSTRIES = [
  'Technology', 'Finance', 'Healthcare', 'Retail',
  'Media', 'Education', 'Legal', 'Other',
];

// ---------------------------------------------------------------------------
// Inline onboarding — shown when hirer row doesn't exist yet
// ---------------------------------------------------------------------------
function OnboardingForm({ onComplete }: { onComplete: () => void }) {
  const [companyName, setCompanyName] = useState('');
  const [companySize, setCompanySize] = useState('');
  const [industry, setIndustry] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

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

      // Use edge function — service role bypasses RLS correctly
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
        // Already exists — just proceed
      }
      onComplete();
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
            {loading ? 'Saving…' : 'Continue to dashboard'}
          </button>
        </form>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
export default function DashboardPage() {
  const [hirerId, setHirerId] = useState<string | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const supabase = createClient();

  const fetchRoles = useCallback(async (hId: string) => {
    const { data: rolesData, error: rolesErr } = await supabase
      .from('roles')
      .select('id,title,posted_at,expires_at,is_active,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory,matching_formula_confirmed,matching_formula_confirmed_at')
      .eq('hirer_id', hId)
      .order('posted_at', { ascending: false });

    if (rolesErr) { setError('Failed to load roles.'); return; }

    const enriched = await Promise.all((rolesData ?? []).map(async (role) => {
      const [{ count: reviewed }, { count: matched }] = await Promise.all([
        supabase.from('review_queue').select('id', { count: 'exact', head: true }).eq('role_id', role.id).eq('hirer_reviewed', true),
        supabase.from('matches').select('id', { count: 'exact', head: true }).eq('role_id', role.id),
      ]);
      return { ...role, _reviewed_count: reviewed ?? 0, _match_count: matched ?? 0 };
    }));

    setRoles(enriched as Role[]);
  }, [supabase]);

  const init = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      const { data: hirerData } = await supabase
        .from('hirers')
        .select('id')
        .eq('auth_user_id', session.user.id)
        .single();

      if (!hirerData) {
        // No hirer row — show onboarding inline
        setNeedsOnboarding(true);
        setLoading(false);
        return;
      }

      setHirerId(hirerData.id);
      await fetchRoles(hirerData.id);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [supabase, fetchRoles]);

  useEffect(() => { init(); }, [init]);

  // After onboarding completes, re-initialise
  const handleOnboardingComplete = useCallback(() => {
    setNeedsOnboarding(false);
    init();
  }, [init]);

  if (loading) return <div style={s.center}><p>Loading…</p></div>;
  if (needsOnboarding) return <OnboardingForm onComplete={handleOnboardingComplete} />;
  if (error) return <div style={s.center}><p style={{ color: '#dc2626' }} role="alert">{error}</p><button onClick={init}>Retry</button></div>;

  const handleRepost = async (roleId: string) => {
    setActionLoading(roleId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // Fetch original role data to copy to new role — Requirement 31.11
      const { data: originalRole } = await supabase
        .from('roles')
        .select('title,category,week_one,required_skills,nice_to_have_skills,experience_needed,work_preference,city,salary_min,salary_max,team_size,private_job_context,repost_count,country,who_can_apply,visa_sponsorship_available,relocation_support_available,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory')
        .eq('id', roleId)
        .single();

      if (!originalRole) { alert('Failed to fetch role data.'); return; }

      // Fetch original MCQ question IDs
      const { data: mcqLinks } = await supabase
        .from('role_questions').select('question_id').eq('role_id', roleId);
      const mcqQuestionIds = (mcqLinks ?? []).map((r: { question_id: string }) => r.question_id);

      // Fetch original voice question ID
      const { data: voiceLink } = await supabase
        .from('role_voice_questions').select('voice_question_id').eq('role_id', roleId).maybeSingle();
      const voiceQuestionId = voiceLink?.voice_question_id ?? null;

      // Post new role via edge function — creates fresh queue, copies questions
      const res = await fetch(edgeFunctionUrl('role-post'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          title: originalRole.title,
          category: originalRole.category,
          week_one: originalRole.week_one,
          required_skills: originalRole.required_skills,
          nice_to_have_skills: originalRole.nice_to_have_skills,
          experience_needed: originalRole.experience_needed,
          work_preference: originalRole.work_preference,
          city: originalRole.city,
          country: (originalRole as { country?: string }).country ?? 'United Kingdom',
          who_can_apply: (originalRole as { who_can_apply?: string }).who_can_apply ?? 'anyone',
          visa_sponsorship_available: (originalRole as { visa_sponsorship_available?: boolean }).visa_sponsorship_available ?? false,
          relocation_support_available: (originalRole as { relocation_support_available?: boolean }).relocation_support_available ?? false,
          salary_min: originalRole.salary_min,
          salary_max: originalRole.salary_max,
          team_size: originalRole.team_size,
          private_job_context: originalRole.private_job_context,
          mcq_question_ids: mcqQuestionIds,
          voice_question_id: voiceQuestionId,
          reposted_from: roleId,
          repost_count: originalRole.repost_count ?? 0,
          // Copy weight configuration from original role — Requirement 36.5 AC7
          weight_domain_relevance: (originalRole as { weight_domain_relevance?: number }).weight_domain_relevance ?? 25,
          weight_scale_match: (originalRole as { weight_scale_match?: number }).weight_scale_match ?? 20,
          weight_skills_depth: (originalRole as { weight_skills_depth?: number }).weight_skills_depth ?? 25,
          weight_seniority_signals: (originalRole as { weight_seniority_signals?: number }).weight_seniority_signals ?? 20,
          weight_trajectory: (originalRole as { weight_trajectory?: number }).weight_trajectory ?? 10,
        }),
      });

      if (!res.ok) {
        const data = await res.json() as { error?: string };
        alert(data.error ?? 'Failed to repost role.');
        return;
      }

      // Archive the original role
      await supabase.from('roles').update({ is_active: false }).eq('id', roleId);

      if (hirerId) await fetchRoles(hirerId);
    } finally { setActionLoading(null); }
  };

  const handleArchive = async (roleId: string) => {
    if (!confirm('Archive this role? It will be removed from candidate swipe stacks.')) return;
    setActionLoading(roleId);
    try {
      await supabase.from('roles').update({ is_active: false }).eq('id', roleId);
      await supabase.from('review_queue').delete().eq('role_id', roleId);
      if (hirerId) await fetchRoles(hirerId);
    } finally { setActionLoading(null); }
  };

  return (
    <main style={s.page}>
      <div style={s.header}>
        <h1 style={s.heading}>Active roles</h1>
        <a href="/roles/new" style={s.newRoleBtn}>+ Post a role</a>
      </div>

      {roles.length === 0 ? (
        <div style={s.empty}>
          <p style={s.emptyText}>No roles yet.</p>
          <a href="/roles/new" style={s.newRoleBtn}>Post your first role</a>
        </div>
      ) : (
        <div style={s.table}>
          <div style={s.tableHeader}>
            <span style={s.colWide}>Role</span>
            <span style={s.colSm}>Posted</span>
            <span style={s.colSm}>Expires</span>
            <span style={s.colSm}>Reviewed</span>
            <span style={s.colSm}>Matches</span>
            <span style={s.colSm}>Actions</span>
          </div>
          {roles.map((role) => {
            const isExpired = new Date(role.expires_at) < new Date();
            const busy = actionLoading === role.id;
            return (
              <div key={role.id} style={{ ...s.tableRow, opacity: role.is_active ? 1 : 0.6 }}>
                <span style={s.colWide}>
                  <a href={`/roles/${role.id}/review`} style={{ color: '#111827', textDecoration: 'none', fontWeight: 600 }}>
                    {role.title}
                  </a>
                  {!role.is_active && <span style={s.badge}>Archived</span>}
                  {isExpired && role.is_active && <span style={{ ...s.badge, backgroundColor: '#fef3c7', color: '#92400e' }}>Expired</span>}
                  {role.matching_formula_confirmed && (
                    <span style={{ ...s.badge, backgroundColor: '#dcfce7', color: '#16a34a' }} title={`Confirmed on ${role.matching_formula_confirmed_at ? new Date(role.matching_formula_confirmed_at).toLocaleDateString('en-GB') : ''}`}>
                      Formula confirmed
                    </span>
                  )}
                </span>
                <span style={s.colSm}>{new Date(role.posted_at).toLocaleDateString('en-GB')}</span>
                <span style={s.colSm}>{new Date(role.expires_at).toLocaleDateString('en-GB')}</span>
                <span style={s.colSm}>{role._reviewed_count}</span>
                <span style={s.colSm}>{role._match_count}</span>
                <span style={{ ...s.colSm, display: 'flex', gap: '8px' }}>
                  <button style={s.actionBtn} onClick={() => handleRepost(role.id)} disabled={busy} aria-label={`Repost ${role.title}`}>
                    {busy ? '…' : 'Repost'}
                  </button>
                  {role.is_active && (
                    <button style={{ ...s.actionBtn, ...s.archiveBtn }} onClick={() => handleArchive(role.id)} disabled={busy} aria-label={`Archive ${role.title}`}>
                      Archive
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const s: Record<string, React.CSSProperties> = {
  page: { maxWidth: '960px', margin: '0 auto', padding: '48px 24px' },
  center: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '16px' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' },
  heading: { fontSize: '28px', fontWeight: 700, color: '#111827', margin: 0 },
  subheading: { fontSize: '14px', color: '#6b7280', marginBottom: '28px' },
  newRoleBtn: { backgroundColor: '#111827', color: '#fff', padding: '10px 20px', borderRadius: '8px', textDecoration: 'none', fontSize: '14px', fontWeight: 600 },
  empty: { textAlign: 'center', padding: '80px 0' },
  emptyText: { fontSize: '18px', color: '#6b7280', marginBottom: '16px' },
  table: { border: '1px solid #e5e7eb', borderRadius: '12px', overflow: 'hidden' },
  tableHeader: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 1.5fr', padding: '12px 20px', backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb', fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  tableRow: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 1.5fr', padding: '16px 20px', borderBottom: '1px solid #f3f4f6', alignItems: 'center', fontSize: '14px', color: '#111827' },
  colWide: { display: 'flex', alignItems: 'center', gap: '8px' },
  colSm: { fontSize: '14px', color: '#374151' },
  badge: { fontSize: '11px', fontWeight: 600, backgroundColor: '#f3f4f6', color: '#6b7280', padding: '2px 8px', borderRadius: '20px' },
  actionBtn: { border: '1px solid #d1d5db', borderRadius: '6px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer', backgroundColor: '#fff', fontWeight: 500 },
  archiveBtn: { borderColor: '#fecaca', color: '#dc2626' },
  // Onboarding form styles
  card: { backgroundColor: '#fff', borderRadius: '16px', padding: '40px', width: '100%', maxWidth: '440px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)' },
  label: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' },
  input: { border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px', color: '#111827', outline: 'none' },
  error: { color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' },
  primaryBtn: { width: '100%', backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '14px', fontSize: '16px', fontWeight: 600, cursor: 'pointer' },
};
