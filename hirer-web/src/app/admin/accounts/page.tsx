'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

type AccountStatus = 'active' | 'pending' | 'deactivated';
type AccountType = 'candidate' | 'hirer' | 'admin';

interface AccountRow {
  auth_user_id: string;
  email: string | null;
  account_type: AccountType;
  status: AccountStatus;
  deactivated_at: string | null;
  deactivation_reason: string | null;
  deactivated_by: string | null;
  created_at: string;
  candidate: {
    first_name: string;
    role_category: string;
    city: string;
    is_active: boolean;
    profile_complete: boolean;
  } | null;
  hirer: {
    company_name: string;
    company_size: string;
    industry: string;
    approved_at: string | null;
  } | null;
}

type AdminTab = 'accounts' | 'candidates' | 'skills' | 'questions';

interface SuggestedSkillRow {
  id: string;
  raw_skill: string;
  frequency: number;
  status: 'pending' | 'approved' | 'rejected';
  source: string | null;
  suggested_by: string | null;
  suggested_by_role: string | null;
  canonical_skill: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  created_at: string;
}

interface AssessmentQuestionRow {
  id: string;
  text: string;
  tags: string[];
  source: 'platform' | 'hirer_custom';
  status: 'active' | 'pending_review' | 'approved' | 'rejected';
  usage_count: number | null;
  level: string | null;
  difficulty: string | null;
  source_pack_id: string | null;
  question_order: number | null;
  scoring_dimensions: string[] | null;
  risk_areas: string[] | null;
  role_families: { name: string } | null;
  assessment_scenarios: { title: string } | null;
}

const supabase = createClient();

function statusLabel(account: AccountRow): string {
  if (account.status === 'deactivated') return 'Deactivated';
  if (account.status === 'pending') return 'Pending approval';
  return 'Active';
}

function accountTitle(account: AccountRow): string {
  if (account.hirer?.company_name) return account.hirer.company_name;
  if (account.candidate?.first_name) return account.candidate.first_name;
  return account.email ?? account.auth_user_id;
}

function accountSubtitle(account: AccountRow): string {
  if (account.account_type === 'hirer' && account.hirer) {
    return [account.email, account.hirer.industry, account.hirer.company_size].filter(Boolean).join(' · ');
  }
  if (account.account_type === 'candidate' && account.candidate) {
    return [account.email, account.candidate.role_category, account.candidate.city].filter(Boolean).join(' · ');
  }
  return account.email ?? 'No email found';
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

function defaultCanonicalSkill(rawSkill: string): string {
  const normalized = rawSkill.trim().replace(/\s+/g, ' ');
  const lower = normalized.toLowerCase();
  if (lower === 'lang graph' || lower === 'langgraph') return 'LangGraph';
  if (lower === 'c#') return 'C#';
  return normalized
    .split(' ')
    .map((part) => part ? part[0].toUpperCase() + part.slice(1) : part)
    .join(' ');
}

export default function AdminAccountsPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>('accounts');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [suggestedSkills, setSuggestedSkills] = useState<SuggestedSkillRow[]>([]);
  const [assessmentQuestions, setAssessmentQuestions] = useState<AssessmentQuestionRow[]>([]);
  const [filter, setFilter] = useState('');
  const [candidateFilter, setCandidateFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [questionFilter, setQuestionFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [questionsLoading, setQuestionsLoading] = useState(true);
  const [actionUserId, setActionUserId] = useState<string | null>(null);
  const [actionSkillId, setActionSkillId] = useState<string | null>(null);
  const [actionQuestionId, setActionQuestionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actionInFlightRef = useRef(false);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        window.location.href = '/auth?type=hirer&tab=login';
        return;
      }

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: 'list' }),
      });

      const body = await response.json().catch(() => ({})) as { accounts?: AccountRow[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Could not load accounts.');
      setAccounts(body.accounts ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchSuggestedSkills = useCallback(async () => {
    setSkillsLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        window.location.href = '/auth?type=hirer&tab=login';
        return;
      }

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: 'list_suggested_skills' }),
      });

      const body = await response.json().catch(() => ({})) as { skills?: SuggestedSkillRow[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Could not load suggested skills.');
      setSuggestedSkills(body.skills ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load suggested skills.');
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const fetchAssessmentQuestions = useCallback(async () => {
    setQuestionsLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        window.location.href = '/auth?type=hirer&tab=login';
        return;
      }

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: 'list_assessment_questions' }),
      });

      const body = await response.json().catch(() => ({})) as { questions?: AssessmentQuestionRow[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Could not load assessment questions.');
      setAssessmentQuestions(body.questions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load assessment questions.');
    } finally {
      setQuestionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAccounts();
    void fetchSuggestedSkills();
    void fetchAssessmentQuestions();
  }, [fetchAccounts, fetchSuggestedSkills, fetchAssessmentQuestions]);

  const filteredAccounts = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return accounts;
    return accounts.filter((account) => {
      const haystack = [
        account.email,
        account.account_type,
        account.status,
        account.hirer?.company_name,
        account.hirer?.industry,
        account.candidate?.first_name,
        account.candidate?.role_category,
        account.candidate?.city,
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [accounts, filter]);

  const filteredCandidates = useMemo(() => {
    const candidates = accounts.filter((account) => account.account_type === 'candidate');
    const needle = candidateFilter.trim().toLowerCase();
    if (!needle) return candidates;
    return candidates.filter((account) => {
      const haystack = [
        account.email,
        account.status,
        account.candidate?.first_name,
        account.candidate?.role_category,
        account.candidate?.city,
        account.candidate?.profile_complete ? 'profile complete' : 'profile incomplete',
        account.candidate?.is_active ? 'active' : 'inactive',
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [accounts, candidateFilter]);

  const filteredSuggestedSkills = useMemo(() => {
    const needle = skillFilter.trim().toLowerCase();
    if (!needle) return suggestedSkills;
    return suggestedSkills.filter((skill) => {
      const haystack = [
        skill.raw_skill,
        skill.canonical_skill,
        skill.status,
        skill.source,
        skill.suggested_by,
        skill.suggested_by_role,
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [skillFilter, suggestedSkills]);

  const filteredAssessmentQuestions = useMemo(() => {
    const needle = questionFilter.trim().toLowerCase();
    if (!needle) return assessmentQuestions;
    return assessmentQuestions.filter((question) => {
      const haystack = [
        question.text,
        question.status,
        question.level,
        question.difficulty,
        question.source_pack_id,
        question.role_families?.name,
        question.assessment_scenarios?.title,
        ...(question.tags ?? []),
        ...(question.scoring_dimensions ?? []),
        ...(question.risk_areas ?? []),
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [assessmentQuestions, questionFilter]);

  const runAccountAction = useCallback(async (account: AccountRow, action: 'activate' | 'deactivate') => {
    if (actionInFlightRef.current) return;

    const reason = action === 'deactivate'
      ? window.prompt('Reason for deactivation? This is saved for audit.', account.deactivation_reason ?? '')
      : account.status === 'pending' ? 'Admin approved account' : 'Admin reactivated account';

    if (action === 'deactivate' && reason === null) return;

    actionInFlightRef.current = true;
    setActionUserId(account.auth_user_id);
    setError(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('You need to log in again.');

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          auth_user_id: account.auth_user_id,
          reason,
          actor: session.user.email ?? 'admin',
        }),
      });

      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? `Could not ${action} account.`);
      await fetchAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not ${action} account.`);
    } finally {
      actionInFlightRef.current = false;
      setActionUserId(null);
    }
  }, [fetchAccounts]);

  const runSkillAction = useCallback(async (skill: SuggestedSkillRow, action: 'approve_skill' | 'reject_skill') => {
    if (actionInFlightRef.current) return;

    const canonical = action === 'approve_skill'
      ? window.prompt('Canonical skill name to add to the skill table:', skill.canonical_skill ?? defaultCanonicalSkill(skill.raw_skill))
      : null;
    if (action === 'approve_skill' && !canonical?.trim()) return;

    const category = action === 'approve_skill'
      ? window.prompt('Skill category:', 'Engineering')
      : null;
    if (action === 'approve_skill' && !category?.trim()) return;

    const reason = action === 'reject_skill'
      ? window.prompt('Reason for rejection?', skill.rejection_reason ?? 'Not a supported skill')
      : null;
    if (action === 'reject_skill' && reason === null) return;

    actionInFlightRef.current = true;
    setActionSkillId(skill.id);
    setError(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('You need to log in again.');

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          suggested_skill_id: skill.id,
          canonical_skill: canonical?.trim(),
          category: category?.trim(),
          reason,
          actor: session.user.email ?? 'admin',
        }),
      });

      const body = await response.json().catch(() => ({})) as { error?: string; embedding_failures?: number };
      if (!response.ok) throw new Error(body.error ?? 'Could not review suggested skill.');
      if (body.embedding_failures) {
        setError(`${body.embedding_failures} embedding refresh attempt(s) failed. The skill was reviewed, but affected profiles or roles may need saving again.`);
      }
      await fetchSuggestedSkills();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not review suggested skill.');
    } finally {
      actionInFlightRef.current = false;
      setActionSkillId(null);
    }
  }, [fetchSuggestedSkills]);

  const runQuestionAction = useCallback(async (question: AssessmentQuestionRow, action: 'approve_question' | 'deactivate_question') => {
    if (actionInFlightRef.current) return;

    const reason = action === 'deactivate_question'
      ? window.prompt('Reason for deactivation?', 'Not suitable for platform assessment')
      : 'Admin approved platform question';
    if (action === 'deactivate_question' && reason === null) return;

    actionInFlightRef.current = true;
    setActionQuestionId(question.id);
    setError(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('You need to log in again.');

      const response = await fetch(edgeFunctionUrl('account-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          question_id: question.id,
          reason,
          actor: session.user.email ?? 'admin',
        }),
      });

      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Could not update assessment question.');
      await fetchAssessmentQuestions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update assessment question.');
    } finally {
      actionInFlightRef.current = false;
      setActionQuestionId(null);
    }
  }, [fetchAssessmentQuestions]);

  const handleSignOut = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      await fetch(edgeFunctionUrl('auth-logout'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      }).catch(() => {
        // Local sign-out below still clears the browser session if the edge call fails.
      });
    }
    await supabase.auth.signOut({ scope: 'local' });
    window.location.href = '/auth?type=hirer&tab=login';
  }, []);

  return (
    <main className="min-h-screen bg-gray-50 px-5 py-8 font-figtree text-gray-950">
      <div className="mx-auto w-full max-w-6xl">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--teal)' }}>Admin</p>
            <h1 className="m-0 font-syne text-3xl font-extrabold">Account controls</h1>
            <p className="mt-2 max-w-2xl text-sm text-gray-600">
              Activate accounts, deactivate accounts, and approve new skills before they enter matching.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'accounts' || activeTab === 'candidates') void fetchAccounts();
                else if (activeTab === 'skills') void fetchSuggestedSkills();
                else void fetchAssessmentQuestions();
              }}
              className="rounded-[var(--radius-md)] border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-800"
              disabled={loading || skillsLoading || questionsLoading}
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="rounded-[var(--radius-md)] border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-800"
            >
              Log out
            </button>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 rounded-[var(--radius-lg)] bg-gray-100 p-1 md:grid-cols-4">
          {([
            ['accounts', 'Accounts'],
            ['candidates', 'Candidates'],
            ['skills', 'Suggested skills'],
            ['questions', 'Assessment questions'],
          ] as Array<[AdminTab, string]>).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold ${
                activeTab === tab ? 'bg-white text-gray-950 shadow-sm' : 'text-gray-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mb-4 rounded-[var(--radius-lg)] border border-gray-200 bg-white p-4">
          {activeTab === 'accounts' ? (
            <label className="block text-sm font-semibold text-gray-800">
              Search accounts
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                className="mt-2 w-full rounded-[var(--radius-md)] border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
                placeholder="Email, company, candidate name, type, or status"
              />
            </label>
          ) : activeTab === 'candidates' ? (
            <label className="block text-sm font-semibold text-gray-800">
              Search candidates
              <input
                value={candidateFilter}
                onChange={(event) => setCandidateFilter(event.target.value)}
                className="mt-2 w-full rounded-[var(--radius-md)] border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
                placeholder="Email, name, role category, city, profile status, or account status"
              />
            </label>
          ) : activeTab === 'skills' ? (
            <label className="block text-sm font-semibold text-gray-800">
              Search suggested skills
              <input
                value={skillFilter}
                onChange={(event) => setSkillFilter(event.target.value)}
                className="mt-2 w-full rounded-[var(--radius-md)] border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
                placeholder="Skill, source, status, candidate, or role"
              />
            </label>
          ) : (
            <label className="block text-sm font-semibold text-gray-800">
              Search assessment questions
              <input
                value={questionFilter}
                onChange={(event) => setQuestionFilter(event.target.value)}
                className="mt-2 w-full rounded-[var(--radius-md)] border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
                placeholder="Question, role family, scenario, level, dimension, risk, or status"
              />
            </label>
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-[var(--radius-md)] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {error}
          </div>
        )}

        {activeTab === 'accounts' ? (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-gray-200 bg-white">
            {loading ? (
              <div className="p-6 text-sm text-gray-600">Loading accounts...</div>
            ) : filteredAccounts.length === 0 ? (
              <div className="p-6 text-sm text-gray-600">No accounts found.</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredAccounts.map((account) => {
                  const busy = actionUserId === account.auth_user_id;
                  const isDeactivated = account.status === 'deactivated';
                  const isPending = account.status === 'pending';

                  return (
                    <div key={account.auth_user_id} className="grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-center">
                      <div>
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <h2 className="m-0 text-base font-bold text-gray-950">{accountTitle(account)}</h2>
                          <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold capitalize text-gray-700">
                            {account.account_type}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                              isDeactivated
                                ? 'bg-red-50 text-red-700'
                                : account.status === 'pending'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {statusLabel(account)}
                          </span>
                        </div>
                        <p className="m-0 text-sm text-gray-600">{accountSubtitle(account)}</p>
                        {account.deactivation_reason && (
                          <p className="m-0 mt-2 text-xs text-red-700">Reason: {account.deactivation_reason}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {isPending ? (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'activate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                            style={{ background: 'var(--teal)' }}
                          >
                            {busy ? 'Approving...' : 'Approve'}
                          </button>
                        ) : isDeactivated ? (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'activate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                            style={{ background: 'var(--teal)' }}
                          >
                            {busy ? 'Activating...' : 'Activate'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'deactivate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                          >
                            {busy ? 'Deactivating...' : 'Deactivate'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeTab === 'candidates' ? (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-gray-200 bg-white">
            {loading ? (
              <div className="p-6 text-sm text-gray-600">Loading candidates...</div>
            ) : filteredCandidates.length === 0 ? (
              <div className="p-6 text-sm text-gray-600">No candidates found.</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredCandidates.map((account) => {
                  const busy = actionUserId === account.auth_user_id;
                  const isDeactivated = account.status === 'deactivated';
                  const isPending = account.status === 'pending';
                  const profileComplete = Boolean(account.candidate?.profile_complete);

                  return (
                    <div key={account.auth_user_id} className="grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-center">
                      <div>
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <h2 className="m-0 text-base font-bold text-gray-950">{accountTitle(account)}</h2>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                              isDeactivated
                                ? 'bg-red-50 text-red-700'
                                : isPending
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {statusLabel(account)}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                              profileComplete ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {profileComplete ? 'Profile complete' : 'Profile incomplete'}
                          </span>
                        </div>
                        <p className="m-0 text-sm text-gray-600">{accountSubtitle(account)}</p>
                        <p className="m-0 mt-2 text-xs text-gray-500">Joined {formatDate(account.created_at)}</p>
                        {account.deactivation_reason && (
                          <p className="m-0 mt-2 text-xs text-red-700">Reason: {account.deactivation_reason}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {isPending ? (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'activate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                            style={{ background: 'var(--teal)' }}
                          >
                            {busy ? 'Approving...' : 'Approve'}
                          </button>
                        ) : isDeactivated ? (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'activate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                            style={{ background: 'var(--teal)' }}
                          >
                            {busy ? 'Activating...' : 'Activate'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'deactivate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                          >
                            {busy ? 'Deactivating...' : 'Deactivate'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : activeTab === 'skills' ? (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-gray-200 bg-white">
            {skillsLoading ? (
              <div className="p-6 text-sm text-gray-600">Loading suggested skills...</div>
            ) : filteredSuggestedSkills.length === 0 ? (
              <div className="p-6 text-sm text-gray-600">No suggested skills found.</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredSuggestedSkills.map((skill) => {
                  const busy = actionSkillId === skill.id;
                  const isPending = skill.status === 'pending';

                  return (
                    <div key={skill.id} className="grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-center">
                      <div>
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <h2 className="m-0 text-base font-bold text-gray-950">{skill.raw_skill}</h2>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                              skill.status === 'approved'
                                ? 'bg-emerald-50 text-emerald-700'
                                : skill.status === 'rejected'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {skill.status}
                          </span>
                          <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
                            {skill.frequency} use{skill.frequency === 1 ? '' : 's'}
                          </span>
                        </div>
                        <p className="m-0 text-sm text-gray-600">
                          {[skill.source, skill.suggested_by, skill.suggested_by_role].filter(Boolean).join(' · ') || 'No source metadata'}
                        </p>
                        {skill.canonical_skill && (
                          <p className="m-0 mt-2 text-xs text-emerald-700">Canonical: {skill.canonical_skill}</p>
                        )}
                        {skill.rejection_reason && (
                          <p className="m-0 mt-2 text-xs text-red-700">Reason: {skill.rejection_reason}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {isPending ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void runSkillAction(skill, 'approve_skill')}
                              disabled={Boolean(actionSkillId)}
                              className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                              style={{ background: 'var(--teal)' }}
                            >
                              {busy ? 'Approving...' : 'Approve'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void runSkillAction(skill, 'reject_skill')}
                              disabled={Boolean(actionSkillId)}
                              className="rounded-[var(--radius-md)] border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                            >
                              {busy ? 'Rejecting...' : 'Reject'}
                            </button>
                          </>
                        ) : (
                          <span className="text-sm text-gray-500">
                            Reviewed{skill.reviewed_by ? ` by ${skill.reviewed_by}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-gray-200 bg-white">
            {questionsLoading ? (
              <div className="p-6 text-sm text-gray-600">Loading assessment questions...</div>
            ) : filteredAssessmentQuestions.length === 0 ? (
              <div className="p-6 text-sm text-gray-600">No assessment questions found.</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredAssessmentQuestions.map((question) => {
                  const busy = actionQuestionId === question.id;
                  const inactive = question.status === 'rejected';

                  return (
                    <div key={question.id} className="grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-center">
                      <div>
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <h2 className="m-0 text-base font-bold text-gray-950">{question.text}</h2>
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                            inactive ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                          }`}>
                            {inactive ? 'inactive' : question.status}
                          </span>
                          {question.level && (
                            <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">{question.level}</span>
                          )}
                          {question.difficulty && (
                            <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">{question.difficulty}</span>
                          )}
                        </div>
                        <p className="m-0 text-sm text-gray-600">
                          {[question.role_families?.name, question.assessment_scenarios?.title, question.source_pack_id].filter(Boolean).join(' · ') || 'No assessment metadata'}
                        </p>
                        {(question.scoring_dimensions?.length || question.risk_areas?.length) ? (
                          <p className="m-0 mt-2 text-xs text-gray-500">
                            {[...(question.scoring_dimensions ?? []), ...(question.risk_areas ?? [])].join(' · ')}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {inactive ? (
                          <button
                            type="button"
                            onClick={() => void runQuestionAction(question, 'approve_question')}
                            disabled={Boolean(actionQuestionId)}
                            className="rounded-[var(--radius-md)] border-0 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                            style={{ background: 'var(--teal)' }}
                          >
                            {busy ? 'Approving...' : 'Approve'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void runQuestionAction(question, 'deactivate_question')}
                            disabled={Boolean(actionQuestionId)}
                            className="rounded-[var(--radius-md)] border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                          >
                            {busy ? 'Deactivating...' : 'Deactivate'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
