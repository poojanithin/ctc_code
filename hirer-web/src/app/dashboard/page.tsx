'use client';
/**
 * Active Roles Dashboard — list roles with stats, Repost and Archive actions.
 *
 * If the authenticated user has no hirers row yet (e.g. first Google OAuth login),
 * renders an inline onboarding form to collect company details before showing
 * the dashboard. This avoids redirect loops and keeps the flow in one place.
 *
 * Requirements: 20.1, 20.2, 20.3, 38 (Ghost Job Prevention)
 */
import { useState, useEffect, useCallback, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

const supabase = createClient();

interface Role {
  id: string;
  title: string;
  posted_at: string;
  expires_at: string;
  is_active: boolean;
  _reviewed_count?: number;
  _match_count?: number;
  // Matching weight configuration
  weight_domain_relevance?: number;
  weight_scale_match?: number;
  weight_skills_depth?: number;
  weight_seniority_signals?: number;
  weight_trajectory?: number;
  matching_formula_confirmed?: boolean;
  matching_formula_confirmed_at?: string | null;
  // Ghost Job Prevention fields
  review_rate?: number | null;
  repost_count?: number;
  ghost_job_suspected?: boolean;
  repost_cooldown_until?: string | null;
}

const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];
const INDUSTRIES = [
  'Technology', 'Finance', 'Healthcare', 'Retail',
  'Media', 'Education', 'Legal', 'Other',
];

const MAX_REPOSTS = 3;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function computeExpiryCountdown(expiresAt: string): string {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) {
    const sinceDiffMs = Date.now() - new Date(expiresAt).getTime();
    const days = Math.floor(sinceDiffMs / (24 * 60 * 60 * 1000));
    const hours = Math.floor((sinceDiffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    if (days > 0) return `Expired ${days} day${days !== 1 ? 's' : ''} ago`;
    return `Expired ${hours} hour${hours !== 1 ? 's' : ''} ago`;
  }
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days > 0) return `Expires in ${days}d ${hours}h`;
  return `Expires in ${hours}h`;
}

function computeCooldownCountdown(cooldownUntil: string): string {
  const diffMs = new Date(cooldownUntil).getTime() - Date.now();
  if (diffMs <= 0) return '';
  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  return `Repost available in ${hours} hour${hours !== 1 ? 's' : ''}`;
}

// ---------------------------------------------------------------------------
// Inline onboarding
// ---------------------------------------------------------------------------
function OnboardingForm({ onComplete }: { onComplete: () => void }) {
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
            {loading ? 'Saving...' : 'Continue to dashboard'}
          </button>
        </form>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// RepostGateModal
// ---------------------------------------------------------------------------
interface RepostGateModalProps {
  roleId: string;
  roleTitle: string;
  ghostJobSuspected: boolean;
  onConfirm: (gateConfirmed: boolean, gateOverride: boolean) => void;
  onCancel: () => void;
}

function RepostGateModal({ roleId, roleTitle, ghostJobSuspected, onConfirm, onCancel }: RepostGateModalProps) {
  const [step, setStep] = useState<'gate' | 'secondary' | 'no_review'>('gate');
  const [unreviewedCount, setUnreviewedCount] = useState<number | null>(null);
  const [ghostCheckbox, setGhostCheckbox] = useState(false);

  useEffect(() => {
    // Fetch unreviewed count for context
    (async () => {
      const { count } = await supabase
        .from('review_queue')
        .select('id', { count: 'exact', head: true })
        .eq('role_id', roleId)
        .eq('hirer_reviewed', false);
      setUnreviewedCount(count ?? 0);
    })();
  }, [roleId]);

  const handleYes = async () => {
    // Check for zero decisions on previous role
    const { count: decisionCount } = await supabase
      .from('applications')
      .select('id', { count: 'exact', head: true })
      .eq('role_id', roleId)
      .not('hirer_yes', 'is', null);

    if ((decisionCount ?? 0) === 0) {
      setStep('secondary');
    } else {
      onConfirm(true, false);
    }
  };

  const handleNo = () => {
    setStep('no_review');
  };

  return (
    <div style={s.modalOverlay} role="dialog" aria-modal="true" aria-label="Repost gate question">
      <div style={s.modalContent}>
        {step === 'gate' && (
          <>
            <h2 style={s.modalTitle}>Before reposting</h2>
            <p style={s.modalText}>Have you reviewed the candidates from the previous run of <strong>{roleTitle}</strong>?</p>
            {ghostJobSuspected && (
              <div style={s.ghostWarning} role="alert">
                <p style={{ margin: 0, fontSize: '13px' }}>This role was flagged as potentially inactive. Please review candidates before reposting.</p>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', fontSize: '13px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={ghostCheckbox} onChange={(e) => setGhostCheckbox(e.target.checked)} />
                  I confirm this role is actively open and I commit to reviewing candidates within 48 hours of matching.
                </label>
              </div>
            )}
            <div style={s.modalActions}>
              <button style={s.modalBtnPrimary} onClick={handleYes} disabled={ghostJobSuspected && !ghostCheckbox}>Yes, I have reviewed</button>
              <button style={s.modalBtnSecondary} onClick={handleNo}>No, not yet</button>
            </div>
          </>
        )}

        {step === 'secondary' && (
          <>
            <h2 style={s.modalTitle}>No decisions recorded</h2>
            <p style={s.modalText}>We noticed you have not made any decisions on candidates from the previous run. Would you like to review them first?</p>
            <div style={s.modalActions}>
              <a href={`/roles/${roleId}/review`} style={{ ...s.modalBtnPrimary, textDecoration: 'none', textAlign: 'center' }}>Review candidates now</a>
              <button style={s.modalBtnSecondary} onClick={() => onConfirm(true, true)}>
                I confirm I have reviewed and none were suitable
              </button>
            </div>
          </>
        )}

        {step === 'no_review' && (
          <>
            <h2 style={s.modalTitle}>Review candidates first</h2>
            <p style={s.modalText}>
              You have {unreviewedCount !== null ? unreviewedCount : 'some'} unreviewed candidate{unreviewedCount !== 1 ? 's' : ''} waiting.
              Please review them before reposting.
            </p>
            <div style={s.modalActions}>
              <a href={`/roles/${roleId}/review`} style={{ ...s.modalBtnPrimary, textDecoration: 'none', textAlign: 'center' }}>Go to review page</a>
              <button style={s.modalBtnSecondary} onClick={onCancel}>Cancel repost</button>
            </div>
          </>
        )}
      </div>
    </div>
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
  const [gateModal, setGateModal] = useState<{ roleId: string; roleTitle: string; ghostJobSuspected: boolean } | null>(null);

  const fetchRoles = useCallback(async (hId: string) => {
    const { data: rolesData, error: rolesErr } = await supabase
      .from('roles')
      .select('id,title,posted_at,expires_at,is_active,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory,matching_formula_confirmed,matching_formula_confirmed_at,review_rate,repost_count,ghost_job_suspected,repost_cooldown_until')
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
  }, []);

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
        // Check user_metadata for company info stored during signup
        const meta = session.user.user_metadata;
        if (meta?.company_name && meta?.company_size && meta?.industry) {
          // Auto-create hirers row from metadata
          try {
            const res = await fetch(edgeFunctionUrl('auth-signup'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
              },
              body: JSON.stringify({
                type: 'oauth_complete',
                user_id: session.user.id,
                company_name: meta.company_name,
                company_size: meta.company_size,
                industry: meta.industry,
              }),
            });
            if (res.ok) {
              // Re-fetch hirer ID after creation
              const { data: newHirerData } = await supabase
                .from('hirers')
                .select('id')
                .eq('auth_user_id', session.user.id)
                .single();
              if (newHirerData) {
                setHirerId(newHirerData.id);
                await supabase.from('hirers').update({ last_login_at: new Date().toISOString() }).eq('id', newHirerData.id);
                await fetchRoles(newHirerData.id);
                setLoading(false);
                return;
              }
            }
          } catch { /* fall through to onboarding */ }
        }
        setNeedsOnboarding(true);
        setLoading(false);
        return;
      }

      setHirerId(hirerData.id);

      // Track last login — Ghost Job Prevention
      await supabase
        .from('hirers')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', hirerData.id);

      await fetchRoles(hirerData.id);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [fetchRoles]);

  useEffect(() => { init(); }, [init]);

  const handleOnboardingComplete = useCallback(() => {
    setNeedsOnboarding(false);
    init();
  }, [init]);

  if (loading) return <div style={s.center}><p>Loading...</p></div>;
  if (needsOnboarding) return <OnboardingForm onComplete={handleOnboardingComplete} />;
  if (error) return <div style={s.center}><p style={{ color: '#dc2626' }} role="alert">{error}</p><button onClick={init}>Retry</button></div>;

  // Calculate average review rate for nudge banner
  const activeRoles = roles.filter((r) => r.is_active);
  const avgReviewRate = activeRoles.length > 0
    ? activeRoles.reduce((sum, r) => sum + (r.review_rate ?? 1), 0) / activeRoles.length
    : 1;

  const executeRepost = async (roleId: string, gateConfirmed: boolean, gateOverride: boolean) => {
    setGateModal(null);
    setActionLoading(roleId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const { data: originalRole } = await supabase
        .from('roles')
        .select('title,category,week_one,required_skills,nice_to_have_skills,experience_needed,work_preference,city,salary_min,salary_max,team_size,private_job_context,repost_count,country,who_can_apply,visa_sponsorship_available,relocation_support_available,weight_domain_relevance,weight_scale_match,weight_skills_depth,weight_seniority_signals,weight_trajectory')
        .eq('id', roleId)
        .single();

      if (!originalRole) { alert('Failed to fetch role data.'); return; }

      const { data: mcqLinks } = await supabase
        .from('role_questions').select('question_id').eq('role_id', roleId);
      const mcqQuestionIds = (mcqLinks ?? []).map((r: { question_id: string }) => r.question_id);

      const { data: voiceLink } = await supabase
        .from('role_voice_questions').select('voice_question_id').eq('role_id', roleId).maybeSingle();
      const voiceQuestionId = voiceLink?.voice_question_id ?? null;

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
          country: (originalRole as Record<string, unknown>).country ?? 'United Kingdom',
          who_can_apply: (originalRole as Record<string, unknown>).who_can_apply ?? 'anyone',
          visa_sponsorship_available: (originalRole as Record<string, unknown>).visa_sponsorship_available ?? false,
          relocation_support_available: (originalRole as Record<string, unknown>).relocation_support_available ?? false,
          salary_min: originalRole.salary_min,
          salary_max: originalRole.salary_max,
          team_size: originalRole.team_size,
          private_job_context: originalRole.private_job_context,
          mcq_question_ids: mcqQuestionIds,
          voice_question_id: voiceQuestionId,
          reposted_from: roleId,
          repost_count: originalRole.repost_count ?? 0,
          gate_confirmed: gateConfirmed,
          gate_override: gateOverride,
          weight_domain_relevance: (originalRole as Record<string, unknown>).weight_domain_relevance ?? 25,
          weight_scale_match: (originalRole as Record<string, unknown>).weight_scale_match ?? 20,
          weight_skills_depth: (originalRole as Record<string, unknown>).weight_skills_depth ?? 25,
          weight_seniority_signals: (originalRole as Record<string, unknown>).weight_seniority_signals ?? 20,
          weight_trajectory: (originalRole as Record<string, unknown>).weight_trajectory ?? 10,
        }),
      });

      if (!res.ok) {
        const data = await res.json() as { error?: string };
        alert(data.error ?? 'Failed to repost role.');
        return;
      }

      if (hirerId) await fetchRoles(hirerId);
    } finally { setActionLoading(null); }
  };

  const handleRepost = (roleId: string) => {
    const role = roles.find((r) => r.id === roleId);
    if (!role) return;

    // Check cooldown
    if (role.repost_cooldown_until && new Date(role.repost_cooldown_until) > new Date()) {
      alert(computeCooldownCountdown(role.repost_cooldown_until));
      return;
    }

    // Check repost limit
    if ((role.repost_count ?? 0) >= MAX_REPOSTS) {
      alert('This role has been reposted 3 times. Please create a new role.');
      return;
    }

    // Show gate modal
    setGateModal({
      roleId: role.id,
      roleTitle: role.title,
      ghostJobSuspected: role.ghost_job_suspected ?? false,
    });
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
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <a href="/roles/new" style={s.newRoleBtn}>+ Post a role</a>
          <button
            style={{ ...s.actionBtn, fontSize: '13px', color: '#6b7280' }}
            onClick={async () => { await supabase.auth.signOut(); window.location.href = '/auth'; }}
          >
            Log out
          </button>
        </div>
      </div>

      {/* Platform-level nudge when review rate < 20% */}
      {avgReviewRate < 0.2 && activeRoles.length > 0 && (
        <div style={s.nudgeBanner} role="status">
          You have unreviewed candidates waiting. Reviewing helps you find the right match faster.
        </div>
      )}

      {/* Repost Gate Modal */}
      {gateModal && (
        <RepostGateModal
          roleId={gateModal.roleId}
          roleTitle={gateModal.roleTitle}
          ghostJobSuspected={gateModal.ghostJobSuspected}
          onConfirm={(gc, go) => executeRepost(gateModal.roleId, gc, go)}
          onCancel={() => setGateModal(null)}
        />
      )}

      {roles.length === 0 ? (
        <div style={s.empty}>
          <p style={s.emptyText}>No roles yet.</p>
          <a href="/roles/new" style={s.newRoleBtn}>Post your first role</a>
        </div>
      ) : (
        <div style={s.table}>
          <div style={s.tableHeader}>
            <span style={s.colWide}>Role</span>
            <span style={s.colSm}>Status</span>
            <span style={s.colSm}>Reviewed</span>
            <span style={s.colSm}>Matches</span>
            <span style={s.colSm}>Actions</span>
          </div>
          {roles.map((role) => {
            const isExpired = new Date(role.expires_at) < new Date();
            const busy = actionLoading === role.id;
            const cooldownActive = role.repost_cooldown_until && new Date(role.repost_cooldown_until) > new Date();
            const repostLimitReached = (role.repost_count ?? 0) >= MAX_REPOSTS;
            const reviewRatePct = role.review_rate != null ? Math.round(role.review_rate * 100) : null;

            return (
              <div key={role.id} style={{ ...s.tableRow, opacity: role.is_active ? 1 : 0.6 }}>
                <span style={s.colWide}>
                  <a href={`/roles/${role.id}/review`} style={{ color: '#111827', textDecoration: 'none', fontWeight: 600 }}>
                    {role.title}
                  </a>
                  {!role.is_active && <span style={s.badge}>Archived</span>}
                  {role.ghost_job_suspected && (
                    <span style={{ ...s.badge, backgroundColor: '#fef2f2', color: '#dc2626' }} title="This role was flagged as potentially inactive">Ghost flagged</span>
                  )}
                  {role.matching_formula_confirmed && (
                    <span style={{ ...s.badge, backgroundColor: '#dcfce7', color: '#16a34a' }} title={`Confirmed on ${role.matching_formula_confirmed_at ? new Date(role.matching_formula_confirmed_at).toLocaleDateString('en-GB') : ''}`}>
                      Formula confirmed
                    </span>
                  )}
                  {(role.repost_count ?? 0) > 0 && (
                    <span style={{ ...s.badge, backgroundColor: '#eff6ff', color: '#2563eb' }}>Repost {role.repost_count}</span>
                  )}
                </span>
                <span style={s.colSm}>
                  <span style={{ fontSize: '13px' }}>{computeExpiryCountdown(role.expires_at)}</span>
                  {reviewRatePct !== null && (
                    <span style={{
                      ...s.badge,
                      marginLeft: '4px',
                      backgroundColor: reviewRatePct >= 50 ? '#dcfce7' : reviewRatePct >= 20 ? '#fef3c7' : '#fef2f2',
                      color: reviewRatePct >= 50 ? '#16a34a' : reviewRatePct >= 20 ? '#92400e' : '#dc2626',
                    }}>
                      {reviewRatePct}% reviewed
                    </span>
                  )}
                  {cooldownActive && (
                    <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>
                      {computeCooldownCountdown(role.repost_cooldown_until!)}
                    </div>
                  )}
                </span>
                <span style={s.colSm}>{role._reviewed_count}</span>
                <span style={s.colSm}>{role._match_count}</span>
                <span style={{ ...s.colSm, display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {repostLimitReached ? (
                    <a href={`/roles/new`} style={{ ...s.actionBtn, textDecoration: 'none', textAlign: 'center', backgroundColor: '#eff6ff', borderColor: '#93c5fd', color: '#2563eb' }}>
                      Create fresh role
                    </a>
                  ) : (
                    <button
                      style={{ ...s.actionBtn, ...(cooldownActive ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}
                      onClick={() => handleRepost(role.id)}
                      disabled={busy || !!cooldownActive}
                      aria-label={`Repost ${role.title}`}
                    >
                      {busy ? '...' : 'Repost'}
                    </button>
                  )}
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
  tableHeader: { display: 'grid', gridTemplateColumns: '2fr 1.5fr 1fr 1fr 1.5fr', padding: '12px 20px', backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb', fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  tableRow: { display: 'grid', gridTemplateColumns: '2fr 1.5fr 1fr 1fr 1.5fr', padding: '16px 20px', borderBottom: '1px solid #f3f4f6', alignItems: 'center', fontSize: '14px', color: '#111827' },
  colWide: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' as const },
  colSm: { fontSize: '14px', color: '#374151' },
  badge: { fontSize: '11px', fontWeight: 600, backgroundColor: '#f3f4f6', color: '#6b7280', padding: '2px 8px', borderRadius: '20px', whiteSpace: 'nowrap' as const },
  actionBtn: { border: '1px solid #d1d5db', borderRadius: '6px', padding: '6px 12px', fontSize: '13px', cursor: 'pointer', backgroundColor: '#fff', fontWeight: 500 },
  archiveBtn: { borderColor: '#fecaca', color: '#dc2626' },
  nudgeBanner: { backgroundColor: '#fef3c7', border: '1px solid #fde68a', borderRadius: '8px', padding: '12px 16px', marginBottom: '24px', fontSize: '14px', color: '#92400e' },
  ghostWarning: { backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px', marginTop: '12px', marginBottom: '8px' },
  // Modal styles
  modalOverlay: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  modalContent: { backgroundColor: '#fff', borderRadius: '16px', padding: '32px', maxWidth: '480px', width: '90%', boxShadow: '0 8px 32px rgba(0,0,0,0.12)' },
  modalTitle: { fontSize: '20px', fontWeight: 700, color: '#111827', marginTop: 0, marginBottom: '12px' },
  modalText: { fontSize: '14px', color: '#374151', lineHeight: '1.6', marginBottom: '20px' },
  modalActions: { display: 'flex', flexDirection: 'column', gap: '10px' },
  modalBtnPrimary: { backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 20px', fontSize: '14px', fontWeight: 600, cursor: 'pointer' },
  modalBtnSecondary: { backgroundColor: '#fff', color: '#374151', border: '1px solid #d1d5db', borderRadius: '8px', padding: '12px 20px', fontSize: '14px', fontWeight: 500, cursor: 'pointer' },
  // Onboarding form styles
  card: { backgroundColor: '#fff', borderRadius: '16px', padding: '40px', width: '100%', maxWidth: '440px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)' },
  label: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' },
  input: { border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px', color: '#111827', outline: 'none' },
  error: { color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' },
  primaryBtn: { width: '100%', backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '14px', fontSize: '16px', fontWeight: 600, cursor: 'pointer' },
};
