/**
 * MatchesScreen — realtime match reveal cards.
 * Requirements: 14.2, 15.1, 28.4–28.7
 *
 * On match reveal, candidate sees:
 *   - Company name + role title
 *   - Required skills
 *   - Week one description
 *   - Match label
 *   - "The company will reach out to you directly."
 *
 * NOT shown to candidate at any point:
 *   - Hirer contact email or recruiter details
 *   - Team size
 *   - Any scoring data
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, FlatList, StyleSheet, ActivityIndicator, TouchableOpacity,
} from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';

interface Match {
  id: string;
  matched_at: string;
  outreach_status: 'not_contacted' | 'outreach_sent' | 'replied';
  roles: {
    title: string;
    category: string;
    required_skills: string[];
    week_one: string;
  } | null;
  hirers: {
    company_name: string;
  } | null;
}

export default function MatchesScreen(): React.JSX.Element {
  const [matches, setMatches] = useState<Match[]>([]);
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const registerPushToken = useCallback(async (currentCandidateId: string) => {
    try {
      const existingPermission = await Notifications.getPermissionsAsync();
      let finalStatus = existingPermission.status;

      if (finalStatus !== 'granted') {
        const requestedPermission = await Notifications.requestPermissionsAsync();
        finalStatus = requestedPermission.status;
      }

      if (finalStatus !== 'granted') return;

      const easExtra = Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined;
      const projectId = Constants.easConfig?.projectId ?? easExtra?.projectId;
      const tokenResult = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      const token = tokenResult.data;
      if (!token) return;

      await supabase
        .from('push_tokens')
        .upsert({ candidate_id: currentCandidateId, token }, { onConflict: 'candidate_id,token' });
    } catch (err) {
      console.warn('[Matches] Push token registration skipped:', err);
    }
  }, []);

  const fetchMatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); setLoading(false); return; }

      const { data: candidateData } = await supabase
        .from('candidates')
        .select('id')
        .eq('auth_user_id', session.user.id)
        .single();

      if (!candidateData) { setError('Profile not found.'); setLoading(false); return; }
      setCandidateId(candidateData.id);

      await registerPushToken(candidateData.id);

      // Fetch matches — hirers.contact_email intentionally excluded (Req 28.6)
      // team_size intentionally excluded (Req 28.8)
      const { data, error: dbErr } = await supabase
        .from('matches')
        .select('id,matched_at,outreach_status,roles(title,category,required_skills,week_one),hirers(company_name)')
        .eq('candidate_id', candidateData.id)
        .is('anonymised_at', null)
        .order('matched_at', { ascending: false });

      if (dbErr) { setError('Failed to load matches.'); setLoading(false); return; }
      const normalized = (data ?? []).map((match) => ({
        ...match,
        roles: Array.isArray(match.roles) ? match.roles[0] ?? null : match.roles,
        hirers: Array.isArray(match.hirers) ? match.hirers[0] ?? null : match.hirers,
      }));
      setMatches(normalized as Match[]);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [registerPushToken]);

  useEffect(() => { fetchMatches(); }, [fetchMatches]);

  useEffect(() => {
    if (!candidateId) return undefined;

    // Realtime subscription — Requirement 14.2
    const channel = supabase
      .channel(`matches:${candidateId}`)
      .on('broadcast', { event: 'match_created' }, () => { fetchMatches(); })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [candidateId, fetchMatches]);

  if (loading) {
    return <View style={styles.center}><ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading matches" /></View>;
  }
  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={fetchMatches} accessibilityRole="button" accessibilityLabel="Retry">
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Matches</Text>
      {matches.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>No matches yet.</Text>
          <Text style={styles.emptySubtext}>Keep swiping — your match is out there.</Text>
        </View>
      ) : (
        <FlatList
          data={matches}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.matchBadge}>
                <Text style={styles.matchBadgeText}>You both said yes.</Text>
              </View>

              {/* Company name — revealed on match — Requirement 14.2 */}
              <Text style={styles.companyName}>{item.hirers?.company_name ?? 'Company'}</Text>

              {/* Role category + title */}
              {item.roles?.category ? (
                <Text style={styles.category}>{item.roles.category}</Text>
              ) : null}
              <Text style={styles.roleTitle}>{item.roles?.title ?? 'Role'}</Text>

              {/* Required skills — revealed on match — Requirement 28.4 */}
              {item.roles?.required_skills && item.roles.required_skills.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Required skills</Text>
                  <View style={styles.skillsRow}>
                    {item.roles.required_skills.map((s) => (
                      <Text key={s} style={styles.skillTag}>{s}</Text>
                    ))}
                  </View>
                </View>
              )}

              {/* Week one — Requirement 28.4 */}
              {item.roles?.week_one ? (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Week one</Text>
                  <Text style={styles.weekOne}>{item.roles.week_one}</Text>
                </View>
              ) : null}

              {/* Status message based on outreach state */}
              {item.outreach_status === 'not_contacted' && (
                <Text style={styles.message}>You both said yes. The company will reach out to you soon.</Text>
              )}
              {item.outreach_status === 'outreach_sent' && (
                <Text style={styles.messageOutreach}>The company has reached out — check your email.</Text>
              )}
              {item.outreach_status === 'replied' && (
                <View style={styles.nudgeBox}>
                  <Text style={styles.nudgeText}>You&apos;re connected. If they&apos;d like to continue, they&apos;ll share their contact details directly.</Text>
                </View>
              )}

              <Text style={styles.matchedAt}>
                {new Date(item.matched_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
              </Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingTop: 56 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  heading: { fontSize: 24, fontWeight: '700', color: '#111827', paddingHorizontal: 24, marginBottom: 20 },
  list: { paddingHorizontal: 24, paddingBottom: 40 },
  card: {
    borderWidth: 1, borderColor: '#bbf7d0', borderRadius: 16, padding: 20,
    marginBottom: 16, backgroundColor: '#f0fdf4',
  },
  matchBadge: {
    alignSelf: 'flex-start', backgroundColor: '#16a34a', borderRadius: 20,
    paddingHorizontal: 10, paddingVertical: 4, marginBottom: 12,
  },
  matchBadgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  companyName: { fontSize: 20, fontWeight: '700', color: '#111827', marginBottom: 2 },
  category: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  roleTitle: { fontSize: 16, color: '#374151', fontWeight: '600', marginBottom: 14 },
  section: { marginBottom: 14 },
  sectionLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  skillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  skillTag: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12, fontWeight: '500' },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 20 },
  message: { fontSize: 14, fontWeight: '600', color: '#15803d', marginBottom: 8, marginTop: 4 },
  messageOutreach: { fontSize: 14, fontWeight: '600', color: '#0F9B8E', marginBottom: 8, marginTop: 4 },
  nudgeBox: { backgroundColor: '#E1F5EE', borderRadius: 8, padding: 12, marginTop: 8, marginBottom: 8 },
  nudgeText: { fontSize: 13, color: '#085041', lineHeight: 18 },
  matchedAt: { fontSize: 12, color: '#9ca3af' },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#111827', marginBottom: 8 },
  emptySubtext: { fontSize: 14, color: '#6b7280' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
