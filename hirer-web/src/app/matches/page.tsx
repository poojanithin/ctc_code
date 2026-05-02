'use client';
/**
 * Match Reveal page — realtime subscription, full candidate details on match.
 * Requirements: 14.3, 14.4
 */
import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase';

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
  const supabase = createClient();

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
  }, [supabase]);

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
  }, [fetchMatches, supabase]);

  if (loading) return <div style={styles.center}><p>Loading matches…</p></div>;
  if (error) return <div style={styles.center}><p style={{ color: '#dc2626' }} role="alert">{error}</p><button onClick={fetchMatches}>Retry</button></div>;

  return (
    <main style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.heading}>Matches</h1>
        <a href="/dashboard" style={styles.backLink}>← Dashboard</a>
      </div>

      {newMatchId && (
        <div style={styles.newMatchBanner} role="alert" aria-live="polite">
          🎉 New match! Scroll down to see the details.
          <button style={styles.dismissBtn} onClick={() => setNewMatchId(null)} aria-label="Dismiss">✕</button>
        </div>
      )}

      {matches.length === 0 ? (
        <div style={styles.center}>
          <p style={styles.emptyText}>No matches yet.</p>
          <p style={styles.emptySubtext}>Keep reviewing candidates — matches appear here in real time.</p>
        </div>
      ) : (
        <div style={styles.matchList}>
          {matches.map((m) => (
            <div key={m.id} style={{ ...styles.matchCard, ...(m.id === newMatchId ? styles.matchCardNew : {}) }}>
              <div style={styles.matchHeader}>
                <span style={styles.matchBadge}>✓ Matched</span>
                <span style={styles.matchDate}>{new Date(m.matched_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
              </div>

              <p style={styles.roleTitle}>{m.role_title}</p>

              {/* Candidate first name only — Requirement 29.2 */}
              <h2 style={styles.candidateName}>{m.candidate_first_name}</h2>

              {/* Relay address — never candidate's real email — Requirement 29.2 */}
              {m.relay_email ? (
                <div style={styles.relayBox}>
                  <p style={styles.relayLabel}>Email to reach your match</p>
                  <a href={`mailto:${m.relay_email}`} style={styles.relayEmail}>{m.relay_email}</a>
                  <p style={styles.relayNote}>Your real email will not be revealed unless you share it directly.</p>
                </div>
              ) : (
                <p style={{ color: '#9ca3af', fontSize: '13px', marginBottom: '16px' }}>Relay address unavailable</p>
              )}

              <div style={styles.metaGrid}>
                <MetaItem label="Experience" value={`${m.years_experience} yrs`} />
                <MetaItem label="Location" value={m.city && m.country ? `${m.city}, ${m.country}` : (m.city ?? '')} />
                <MetaItem label="Work pref" value={m.work_preference ?? ''} />
                <MetaItem label="MCQ score" value={m.mcq_score != null ? `${m.mcq_score}%` : '—'} />
                <MetaItem label="Visa required" value={m.requires_visa_sponsorship ? 'Yes' : 'No'} />
                <MetaItem label="Open to relocation" value={m.location_flexibility === 'anywhere' || m.location_flexibility === 'same_region' || m.location_flexibility === 'same_country' ? 'Yes' : 'City only'} />
              </div>

              {m.skills && m.skills.length > 0 && (
                <div style={styles.section}>
                  <p style={styles.sectionLabel}>Skills</p>
                  <div style={styles.skillsRow}>
                    {m.skills.map((s) => <span key={s} style={styles.skillTag}>{s}</span>)}
                  </div>
                </div>
              )}

              {m.voice_summary && (
                <div style={styles.section}>
                  <p style={styles.sectionLabel}>Voice summary</p>
                  <p style={styles.voiceSummary}>{m.voice_summary}</p>
                </div>
              )}

              {(m.portfolio_url || m.github_url || m.linkedin_url) && (
                <div style={styles.linksRow}>
                  {m.portfolio_url && <a href={m.portfolio_url} target="_blank" rel="noopener noreferrer" style={styles.link}>Portfolio ↗</a>}
                  {m.github_url && <a href={m.github_url} target="_blank" rel="noopener noreferrer" style={styles.link}>GitHub ↗</a>}
                  {m.linkedin_url && <a href={m.linkedin_url} target="_blank" rel="noopener noreferrer" style={styles.link}>LinkedIn ↗</a>}
                </div>
              )}

              <p style={styles.ctaMessage}>You matched. Reach out to the candidate directly.</p>
              <p style={styles.onboardingNote}>For formal onboarding documentation, request directly from the candidate.</p>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
      <span style={{ fontSize: '11px', fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.05em' }}>{label}</span>
      <span style={{ fontSize: '15px', color: '#111827', fontWeight: 500 }}>{value}</span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: '720px', margin: '0 auto', padding: '48px 24px' },
  center: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '50vh', gap: '12px' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '28px' },
  heading: { fontSize: '28px', fontWeight: 700, color: '#111827', margin: 0 },
  backLink: { color: '#6b7280', textDecoration: 'none', fontSize: '14px' },
  newMatchBanner: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px',
    padding: '12px 16px', marginBottom: '20px', fontSize: '14px', color: '#15803d', fontWeight: 500,
  },
  dismissBtn: { background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280', fontSize: '16px' },
  matchList: { display: 'flex', flexDirection: 'column', gap: '20px' },
  matchCard: {
    border: '1px solid #e5e7eb', borderRadius: '16px', padding: '28px',
    backgroundColor: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
  },
  matchCardNew: { borderColor: '#86efac', boxShadow: '0 0 0 3px rgba(134,239,172,0.3)' },
  matchHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' },
  matchBadge: { backgroundColor: '#16a34a', color: '#fff', borderRadius: '20px', padding: '3px 10px', fontSize: '12px', fontWeight: 700 },
  matchDate: { fontSize: '13px', color: '#9ca3af' },
  roleTitle: { fontSize: '14px', color: '#6b7280', margin: '0 0 8px' },
  candidateName: { fontSize: '22px', fontWeight: 700, color: '#111827', margin: '0 0 12px' },
  relayBox: { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '14px', marginBottom: '20px' },
  relayLabel: { fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase' as const, letterSpacing: '0.05em', margin: '0 0 6px' },
  relayEmail: { fontSize: '16px', fontWeight: 700, color: '#2563eb', textDecoration: 'underline', display: 'block', marginBottom: '6px' },
  relayNote: { fontSize: '12px', color: '#6b7280', margin: 0 },
  email: { fontSize: '15px', color: '#2563eb', textDecoration: 'underline', display: 'block', marginBottom: '20px' },
  metaGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' },
  section: { marginBottom: '16px' },
  sectionLabel: { fontSize: '11px', fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 8px' },
  skillsRow: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  skillTag: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: '20px', padding: '4px 12px', fontSize: '13px', fontWeight: 500 },
  voiceSummary: { fontSize: '14px', color: '#374151', lineHeight: '1.6', margin: 0 },
  linksRow: { display: 'flex', gap: '16px', marginBottom: '16px' },
  link: { fontSize: '14px', color: '#2563eb', textDecoration: 'underline' },
  ctaMessage: { fontSize: '15px', fontWeight: 700, color: '#111827', margin: '16px 0 4px', paddingTop: '16px', borderTop: '1px solid #f3f4f6' },
  onboardingNote: { fontSize: '12px', color: '#9ca3af', margin: 0 },
  emptyText: { fontSize: '18px', fontWeight: 600, color: '#111827' },
  emptySubtext: { fontSize: '14px', color: '#6b7280', textAlign: 'center' },
};
