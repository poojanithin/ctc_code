'use client';
/**
 * Match Reveal page — realtime subscription, full candidate details on match.
 * Requirements: 14.3, 14.4
 */
import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

interface MatchRecord {
  id: string;
  matched_at: string;
  candidate_id: string;
  role_id: string;
  candidate_first_name?: string;
  relay_email?: string;
  skills?: string[];
  years_experience?: string;
  city?: string;
  country?: string;
  location_flexibility?: string;
  requires_visa_sponsorship?: boolean;
  work_preference?: string;
  portfolio_url?: string;
  github_url?: string;
  linkedin_url?: string;
  mcq_score?: number | null;
  voice_summary?: string | null;
  role_title?: string;
}

export default function MatchesPage() {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newMatchId, setNewMatchId] = useState<string | null>(null);

  const fetchMatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      const { data: hirerData } = await supabase.from('hirers').select('id').eq('auth_user_id', session.user.id).single();
      if (!hirerData) { window.location.href = '/auth'; return; }

      const { data: matchData, error: matchErr } = await supabase
        .from('matches')
        .select('id,matched_at,candidate_id,role_id')
        .eq('hirer_id', hirerData.id)
        .is('anonymised_at', null)
        .order('matched_at', { ascending: false });

      if (matchErr) { setError('Failed to load matches.'); return; }

      // Enrich each match with candidate profile + relay address
      const enriched = await Promise.all((matchData ?? []).map(async (m) => {
        const [{ data: candidate }, { data: assessment }, { data: role }, { data: relay }] = await Promise.all([
          supabase.from('candidates').select('first_name,skills,years_experience,city,country,location_flexibility,requires_visa_sponsorship,work_preference,portfolio_url,github_url,linkedin_url').eq('id', m.candidate_id).single(),
          supabase.from('assessments').select('mcq_score,voice_summary').eq('candidate_id', m.candidate_id).eq('role_id', m.role_id).single(),
          supabase.from('roles').select('title').eq('id', m.role_id).single(),
          supabase.from('match_relays').select('relay_address').eq('match_id', m.id).eq('is_active', true).maybeSingle(),
        ]);
        return {
          ...m,
          candidate_first_name: candidate?.first_name ?? 'Candidate',
          relay_email: relay?.relay_address ?? null,
          skills: (candidate?.skills ?? []) as string[],
          years_experience: candidate?.years_experience ?? '',
          city: candidate?.city ?? '',
          country: candidate?.country ?? '',
          location_flexibility: candidate?.location_flexibility ?? '',
          requires_visa_sponsorship: candidate?.requires_visa_sponsorship ?? false,
          work_preference: candidate?.work_preference ?? '',
          portfolio_url: candidate?.portfolio_url ?? null,
          github_url: candidate?.github_url ?? null,
          linkedin_url: candidate?.linkedin_url ?? null,
          mcq_score: assessment?.mcq_score ?? null,
          voice_summary: assessment?.voice_summary ?? null,
          role_title: role?.title ?? '',
        } as MatchRecord;
      }));

      setMatches(enriched);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMatches();

    // Realtime subscription — Req 14.3
    const setupRealtime = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: hirerData } = await supabase.from('hirers').select('id').eq('auth_user_id', session.user.id).single();
      if (!hirerData) return;

      const channel = supabase
        .channel(`matches:${hirerData.id}`)
        .on('broadcast', { event: 'match_created' }, (payload) => {
          const matchId = (payload.payload as { match_id?: string })?.match_id;
          if (matchId) setNewMatchId(matchId);
          fetchMatches();
        })
        .subscribe();

      return () => { supabase.removeChannel(channel); };
    };

    const cleanup = setupRealtime();
    return () => { cleanup.then((fn) => fn?.()); };
  }, [fetchMatches]);

  if (loading) return <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3"><p>Loading matches…</p></div>;
  if (error) return <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3"><p className="text-red-600" role="alert">{error}</p><button onClick={fetchMatches}>Retry</button></div>;

  return (
    <main className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex justify-between items-center mb-7">
        <h1 className="text-2xl font-bold text-gray-900 m-0">Matches</h1>
        <a href="/dashboard" className="text-gray-500 no-underline text-sm">← Dashboard</a>
      </div>

      {newMatchId && (
        <div className="flex justify-between items-center bg-green-50 border border-green-200 rounded-lg px-4 py-3 mb-5 text-sm text-green-700 font-medium" role="alert" aria-live="polite">
          🎉 New match! Scroll down to see the details.
          <button className="bg-transparent border-none cursor-pointer text-gray-500 text-base" onClick={() => setNewMatchId(null)} aria-label="Dismiss">✕</button>
        </div>
      )}

      {matches.length === 0 ? (
        <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3">
          <p className="text-lg font-semibold text-gray-900">No matches yet.</p>
          <p className="text-sm text-gray-500 text-center">Keep reviewing candidates — matches appear here in real time.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {matches.map((m) => (
            <div key={m.id} className={`border border-gray-200 rounded-2xl p-7 bg-white shadow-sm ${m.id === newMatchId ? 'border-green-300 shadow-[0_0_0_3px_rgba(134,239,172,0.3)]' : ''}`}>
              <div className="flex justify-between items-center mb-2">
                <span className="bg-green-600 text-white rounded-full px-2.5 py-0.5 text-xs font-bold">✓ Matched</span>
                <span className="text-[13px] text-gray-400">{new Date(m.matched_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
              </div>

              <p className="text-sm text-gray-500 m-0 mb-2">{m.role_title}</p>

              {/* Candidate first name only — Requirement 29.2 */}
              <h2 className="text-[22px] font-bold text-gray-900 m-0 mb-3">{m.candidate_first_name}</h2>

              {/* Relay address — never candidate's real email — Requirement 29.2 */}
              {m.relay_email ? (
                <div className="bg-green-50 border border-green-200 rounded-lg p-3.5 mb-5">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide m-0 mb-1.5">Email to reach your match</p>
                  <a href={`mailto:${m.relay_email}`} className="text-base font-bold text-blue-600 underline block mb-1.5">{m.relay_email}</a>
                  <p className="text-xs text-gray-500 m-0">Your real email will not be revealed unless you share it directly.</p>
                </div>
              ) : (
                <p className="text-gray-400 text-[13px] mb-4">Relay address unavailable</p>
              )}

              <div className="grid grid-cols-2 gap-4 mb-5">
                <MetaItem label="Experience" value={`${m.years_experience} yrs`} />
                <MetaItem label="Location" value={m.city && m.country ? `${m.city}, ${m.country}` : (m.city ?? '')} />
                <MetaItem label="Work pref" value={m.work_preference ?? ''} />
                <MetaItem label="MCQ score" value={m.mcq_score != null ? `${m.mcq_score}%` : '—'} />
                <MetaItem label="Visa required" value={m.requires_visa_sponsorship ? 'Yes' : 'No'} />
                <MetaItem label="Open to relocation" value={m.location_flexibility === 'anywhere' || m.location_flexibility === 'same_region' || m.location_flexibility === 'same_country' ? 'Yes' : 'City only'} />
              </div>

              {m.skills && m.skills.length > 0 && (
                <div className="mb-4">
                  <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {m.skills.map((s) => <span key={s} className="bg-blue-50 text-blue-700 rounded-full px-3 py-1 text-[13px] font-medium">{s}</span>)}
                  </div>
                </div>
              )}

              {m.voice_summary && (
                <div className="mb-4">
                  <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide m-0 mb-2">Voice summary</p>
                  <p className="text-sm text-gray-700 leading-relaxed m-0">{m.voice_summary}</p>
                </div>
              )}

              {(m.portfolio_url || m.github_url || m.linkedin_url) && (
                <div className="flex gap-4 mb-4">
                  {m.portfolio_url && <a href={m.portfolio_url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 underline">Portfolio ↗</a>}
                  {m.github_url && <a href={m.github_url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 underline">GitHub ↗</a>}
                  {m.linkedin_url && <a href={m.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 underline">LinkedIn ↗</a>}
                </div>
              )}

              <p className="text-[15px] font-bold text-gray-900 mt-4 mb-1 pt-4 border-t border-gray-100">You matched. Reach out to the candidate directly.</p>
              <p className="text-xs text-gray-400 m-0">For formal onboarding documentation, request directly from the candidate.</p>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">{label}</span>
      <span className="text-[15px] text-gray-900 font-medium">{value}</span>
    </div>
  );
}
