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

export default function AdminAccountsPage() {
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionUserId, setActionUserId] = useState<string | null>(null);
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

  useEffect(() => {
    void fetchAccounts();
  }, [fetchAccounts]);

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
              Activate or deactivate hirer, candidate, and admin accounts. Deactivation also blocks login.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void fetchAccounts()}
              className="rounded-[var(--radius-md)] border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-800"
              disabled={loading}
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

        <div className="mb-4 rounded-[var(--radius-lg)] border border-gray-200 bg-white p-4">
          <label className="block text-sm font-semibold text-gray-800">
            Search accounts
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="mt-2 w-full rounded-[var(--radius-md)] border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
              placeholder="Email, company, candidate name, type, or status"
            />
          </label>
        </div>

        {error && (
          <div className="mb-4 rounded-[var(--radius-md)] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {error}
          </div>
        )}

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
                        <>
                          <button
                            type="button"
                            onClick={() => void runAccountAction(account, 'deactivate')}
                            disabled={Boolean(actionUserId)}
                            className="rounded-[var(--radius-md)] border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                          >
                            {busy ? 'Deactivating...' : 'Deactivate'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
