/**
 * MatchesScreen — realtime match reveal cards + push token registration.
 * Requirements: 14.2, 15.1
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, FlatList, StyleSheet, ActivityIndicator, Linking, TouchableOpacity,
} from 'react-native';
import { supabase } from '../lib/supabase';

interface Match {
  id: string;
  matched_at: string;
  roles: {
    title: string;
    required_skills: string[];
    week_one: string;
    team_size: string;
  } | null;
  hirers: { company_name: string; contact_email: string } | null;
}

export default function MatchesScreen(): React.JSX.Element {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Push token registration skipped in Expo Go — requires development build
  const registerPushToken = useCallback(async (_candidateId: string) => {
    // expo-notifications is not supported in Expo Go SDK 53+
    // Will be enabled in production development build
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

      await registerPushToken(candidateData.id);

      const { data, error: dbErr } = await supabase
        .from('matches')
        .select('id,matched_at,roles(title,required_skills,week_one,team_size),hirers(company_name,contact_email)')
        .eq('candidate_id', candidateData.id)
        .is('anonymised_at', null)
        .order('matched_at', { ascending: false });

      if (dbErr) { setError('Failed to load matches.'); setLoading(false); return; }
      setMatches((data ?? []) as Match[]);

      // Realtime subscription — Requirement 14.2
      const channel = supabase
        .channel(`matches:${candidateData.id}`)
        .on('broadcast', { event: 'match_created' }, (payload) => {
          // Refetch to get full match details
          fetchMatches();
        })
        .subscribe();

      return () => { supabase.removeChannel(channel); };
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [registerPushToken]);

  useEffect(() => { fetchMatches(); }, [fetchMatches]);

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
              <View style={styles.matchBadge}><Text style={styles.matchBadgeText}>✓ Matched</Text></View>
              {/* Requirement 14.2 — company name revealed on match */}
              <Text style={styles.companyName}>{item.hirers?.company_name ?? 'Company'}</Text>
              <Text style={styles.roleTitle}>{item.roles?.title ?? 'Role'}</Text>

              {/* Required skills */}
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

              {/* Week one */}
              {item.roles?.week_one ? (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>What you'll do in week one</Text>
                  <Text style={styles.weekOne}>{item.roles.week_one}</Text>
                </View>
              ) : null}

              {/* Team size */}
              {item.roles?.team_size ? (
                <Text style={styles.meta}>Team size: {item.roles.team_size}</Text>
              ) : null}

              <Text style={styles.message}>You matched. Reach out directly.</Text>
              {item.hirers?.contact_email ? (
                <TouchableOpacity
                  onPress={() => Linking.openURL(`mailto:${item.hirers!.contact_email}`)}
                  accessibilityRole="link"
                  accessibilityLabel={`Email ${item.hirers.contact_email}`}
                >
                  <Text style={styles.email}>{item.hirers.contact_email}</Text>
                </TouchableOpacity>
              ) : null}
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
  companyName: { fontSize: 20, fontWeight: '700', color: '#111827', marginBottom: 4 },
  roleTitle: { fontSize: 15, color: '#374151', marginBottom: 12 },
  section: { marginBottom: 12 },
  sectionLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  skillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  skillTag: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12, fontWeight: '500' },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 20 },
  meta: { fontSize: 13, color: '#6b7280', marginBottom: 12 },
  message: { fontSize: 14, fontWeight: '600', color: '#15803d', marginBottom: 8 },
  email: { fontSize: 15, color: '#2563eb', textDecorationLine: 'underline', marginBottom: 8 },
  matchedAt: { fontSize: 12, color: '#9ca3af' },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#111827', marginBottom: 8 },
  emptySubtext: { fontSize: 14, color: '#6b7280' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
