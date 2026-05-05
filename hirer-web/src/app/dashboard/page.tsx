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
import { useState, useEffect, useCallback } from 'react';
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
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label="Repost gate question">
      <div className="bg-white rounded-2xl p-8 max-w-md w-[90%] shadow-xl">
        {step === 'gate' && (
          <>
            <h2 className="text-xl font-bold text-gray-900 mt-0 mb-3">Before reposting</h2>
            <p className="text-sm text-gray-700 leading-relaxed mb-5">Have you reviewed the candidates from the previous run of <strong>{roleTitle}</strong>?</p>
            {ghostJobSuspected && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 mt-3 mb-2" role="alert">
                <p className="m-0 text-[13px]">This role was flagged as potentially inactive. Please review candidates before reposting.</p>
                <label className="flex items-center gap-2 mt-2 text-[13px] cursor-pointer">
                  <input type="checkbox" checked={ghostCheckbox} onChange={(e) => setGhostCheckbox(e.target.checked)} />
                  I confirm this role is actively open and I commit to reviewing candidates within 48 hours of matching.
                </label>
              </div>
            )}
            <div className="flex flex-col gap-2.5">
              <button className="bg-gray-900 text-white border-none rounded-lg py-3 px-5 text-sm font-semibold cursor-pointer" onClick={handleYes} disabled={ghostJobSuspected && !ghostCheckbox}>Yes, I have reviewed</button>
              <button className="bg-white text-gray-700 border border-gray-300 rounded-lg py-3 px-5 text-sm font-medium cursor-pointer" onClick={handleNo}>No, not yet</button>
            </div>
          </>
        )}

        {step === 'secondary' && (
          <>
            <h2 className="text-xl font-bold text-gray-900 mt-0 mb-3">No decisions recorded</h2>
            <p className="text-sm text-gray-700 leading-relaxed mb-5">We noticed you have not made any decisions on candidates from the previous run. Would you like to review them first?</p>
            <div className="flex flex-col gap-2.5">
              <a href={`/roles/${roleId}/review`} className="bg-gray-900 text-white border-none rounded-lg py-3 px-5 text-sm font-semibold cursor-pointer no-underline text-center">Review candidates now</a>
              <button className="bg-white text-gray-700 border border-gray-300 rounded-lg py-3 px-5 text-sm font-medium cursor-pointer" onClick={() => onConfirm(true, true)}>
                I confirm I have reviewed and none were suitable
              </button>
            </div>
          </>
        )}

        {step === 'no_review' && (
          <>
            <h2 className="text-xl font-bold text-gray-900 mt-0 mb-3">Review candidates first</h2>
            <p className="text-sm text-gray-700 leading-relaxed mb-5">
              You have {unreviewedCount !== null ? unreviewedCount : 'some'} unreviewed candidate{unreviewedCount !== 1 ? 's' : ''} waiting.
              Please review them before reposting.
            </p>
            <div className="flex flex-col gap-2.5">
              <a href={`/roles/${roleId}/review`} className="bg-gray-900 text-white border-none rounded-lg py-3 px-5 text-sm font-semibold cursor-pointer no-underline text-center">Go to review page</a>
              <button className="bg-white text-gray-700 border border-gray-300 rounded-lg py-3 px-5 text-sm font-medium cursor-pointer" onClick={onCancel}>Cancel repost</button>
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
        // No hirers row — redirect to onboarding to collect company details
        window.location.href = '/onboarding';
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

  if (loading) return <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4"><p>Loading...</p></div>;
  if (error) return <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4"><p className="text-red-600" role="alert">{error}</p><button onClick={init}>Retry</button></div>;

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
    <main className="max-w-5xl mx-auto px-6 py-12">
      <div className="flex justify-between items-center mb-8">
        <h1 className="text-2xl font-bold text-gray-900 m-0">Active roles</h1>
        <div className="flex gap-3 items-center">
          <a href="/roles/new" className="bg-gray-900 text-white px-5 py-2.5 rounded-lg no-underline text-sm font-semibold">+ Post a role</a>
          <button
            className="border border-gray-300 rounded-md px-3 py-1.5 text-[13px] cursor-pointer bg-white font-medium text-gray-500"
            onClick={async () => { await supabase.auth.signOut(); window.location.href = '/auth'; }}
          >
            Log out
          </button>
        </div>
      </div>

      {/* Platform-level nudge when review rate < 20% */}
      {avgReviewRate < 0.2 && activeRoles.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mb-6 text-sm text-amber-800" role="status">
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
        <div className="text-center py-20">
          <p className="text-lg text-gray-500 mb-4">No roles yet.</p>
          <a href="/roles/new" className="bg-gray-900 text-white px-5 py-2.5 rounded-lg no-underline text-sm font-semibold">Post your first role</a>
        </div>
      ) : (
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <div className="grid grid-cols-[2fr_1.5fr_1fr_1fr_1.5fr] px-5 py-3 bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-500 uppercase tracking-wide">
            <span>Role</span>
            <span>Status</span>
            <span>Reviewed</span>
            <span>Matches</span>
            <span>Actions</span>
          </div>
          {roles.map((role) => {
            const isExpired = new Date(role.expires_at) < new Date();
            const busy = actionLoading === role.id;
            const cooldownActive = role.repost_cooldown_until && new Date(role.repost_cooldown_until) > new Date();
            const repostLimitReached = (role.repost_count ?? 0) >= MAX_REPOSTS;
            const reviewRatePct = role.review_rate != null ? Math.round(role.review_rate * 100) : null;

            return (
              <div key={role.id} className={`grid grid-cols-[2fr_1.5fr_1fr_1fr_1.5fr] px-5 py-4 border-b border-gray-100 items-center text-sm text-gray-900 ${!role.is_active ? 'opacity-60' : ''}`}>
                <span className="flex items-center gap-2 flex-wrap">
                  <a href={`/roles/${role.id}/review`} className="text-gray-900 no-underline font-semibold">
                    {role.title}
                  </a>
                  {!role.is_active && <span className="text-[11px] font-semibold bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full whitespace-nowrap">Archived</span>}
                  {role.ghost_job_suspected && (
                    <span className="text-[11px] font-semibold bg-red-50 text-red-600 px-2 py-0.5 rounded-full whitespace-nowrap" title="This role was flagged as potentially inactive">Ghost flagged</span>
                  )}
                  {role.matching_formula_confirmed && (
                    <span className="text-[11px] font-semibold bg-green-100 text-green-600 px-2 py-0.5 rounded-full whitespace-nowrap" title={`Confirmed on ${role.matching_formula_confirmed_at ? new Date(role.matching_formula_confirmed_at).toLocaleDateString('en-GB') : ''}`}>
                      Formula confirmed
                    </span>
                  )}
                  {(role.repost_count ?? 0) > 0 && (
                    <span className="text-[11px] font-semibold bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full whitespace-nowrap">Repost {role.repost_count}</span>
                  )}
                </span>
                <span className="text-sm text-gray-700">
                  <span className="text-[13px]">{computeExpiryCountdown(role.expires_at)}</span>
                  {reviewRatePct !== null && (
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ml-1 ${reviewRatePct >= 50 ? 'bg-green-100 text-green-600' : reviewRatePct >= 20 ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-600'}`}>
                      {reviewRatePct}% reviewed
                    </span>
                  )}
                  {cooldownActive && (
                    <div className="text-[11px] text-gray-500 mt-0.5">
                      {computeCooldownCountdown(role.repost_cooldown_until!)}
                    </div>
                  )}
                </span>
                <span className="text-sm text-gray-700">{role._reviewed_count}</span>
                <span className="text-sm text-gray-700">{role._match_count}</span>
                <span className="text-sm text-gray-700 flex gap-2 flex-wrap">
                  {repostLimitReached ? (
                    <a href={`/roles/new`} className="border border-blue-300 rounded-md px-3 py-1.5 text-[13px] cursor-pointer bg-blue-50 font-medium text-blue-600 no-underline text-center">
                      Create fresh role
                    </a>
                  ) : (
                    <button
                      className={`border border-gray-300 rounded-md px-3 py-1.5 text-[13px] cursor-pointer bg-white font-medium ${cooldownActive ? 'opacity-50 cursor-not-allowed' : ''}`}
                      onClick={() => handleRepost(role.id)}
                      disabled={busy || !!cooldownActive}
                      aria-label={`Repost ${role.title}`}
                    >
                      {busy ? '...' : 'Repost'}
                    </button>
                  )}
                  {role.is_active && (
                    <button className="border border-red-200 rounded-md px-3 py-1.5 text-[13px] cursor-pointer bg-white font-medium text-red-600" onClick={() => handleArchive(role.id)} disabled={busy} aria-label={`Archive ${role.title}`}>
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
