/**
 * SettingsScreen — edit profile, account deletion, and data transparency.
 * Requirements: 19.3, 30.5
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, edgeFunctionUrl } from '../lib/supabase';
import ProfileBuilderScreen from './ProfileBuilderScreen';

interface Props {
  onAccountDeleted?: () => void;
}

type HirerPreview = {
  skills: string[];
  secondary_skills: string[];
  years_experience: string;
  work_preference: string;
  city: string;
  country: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  scale_experience: string | null;
};

export default function SettingsScreen({ onAccountDeleted }: Props): React.JSX.Element {
  const [editingProfile, setEditingProfile] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hirerPreview, setHirerPreview] = useState<HirerPreview | null>(null);

  const fetchHirerPreview = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    const { data } = await supabase
      .from('candidates')
      .select('skills,secondary_skills,years_experience,work_preference,city,country,location_flexibility,requires_visa_sponsorship,extracted_projects,scale_experience')
      .eq('auth_user_id', session.user.id)
      .single();

    if (data) setHirerPreview(data as HirerPreview);
  }, []);

  // Fetch what hirers see — Requirement 30.5
  useEffect(() => {
    fetchHirerPreview();
  }, [fetchHirerPreview]);

  const formatLocationFlexibility = (value: string | null | undefined) => {
    switch (value) {
      case 'city_only': return 'City only';
      case 'same_country': return 'Same country';
      case 'same_region': return 'Same region';
      case 'anywhere': return 'Anywhere';
      default: return value ?? 'Not set';
    }
  };

  const handleLogout = useCallback(async () => {
    await supabase.auth.signOut();
    await AsyncStorage.clear();
  }, []);

  // One-tap account deletion — Requirement 19.3
  const handleDeleteAccount = useCallback(() => {
    Alert.alert(
      'Delete account',
      'This will permanently delete your profile, assessments, and applications. Matches are anonymised for 30 days then deleted. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete my account',
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              const { data: { session } } = await supabase.auth.getSession();
              if (!session) return;
              const res = await fetch(edgeFunctionUrl('account-delete'), {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${session.access_token}` },
              });
              if (res.ok) {
                await supabase.auth.signOut();
                onAccountDeleted?.();
              } else {
                const data = await res.json() as { error?: string };
                Alert.alert('Error', data.error ?? 'Failed to delete account. Please try again.');
              }
            } catch {
              Alert.alert('Error', 'Network error. Please try again.');
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  }, [onAccountDeleted]);

  if (editingProfile) {
    return (
      <ProfileBuilderScreen onComplete={() => {
        setEditingProfile(false);
        void fetchHirerPreview();
      }} />
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Settings</Text>

      <TouchableOpacity
        style={styles.row}
        onPress={() => setEditingProfile(true)}
        testID="settings-edit-profile-button"
        accessibilityRole="button"
        accessibilityLabel="Edit profile"
      >
        <Text style={styles.rowText}>Edit profile</Text>
        <Text style={styles.rowChevron}>›</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.row}
        onPress={handleLogout}
        accessibilityRole="button"
        accessibilityLabel="Log out"
      >
        <Text style={styles.rowText}>Log out</Text>
        <Text style={styles.rowChevron}>›</Text>
      </TouchableOpacity>

      {/* What hirers see — Requirement 30.5 */}
      {hirerPreview && (
        <View style={styles.hirerPreviewSection} testID="settings-hirer-preview">
          <Text style={styles.hirerPreviewHeading}>What hirers see about you</Text>
          <Text style={styles.hirerPreviewSubtext}>
            Raw CVs are never shared. Hirers only see this structured data — no company names, no university names, no employment gaps.
          </Text>

          <View style={styles.hirerPreviewCard}>
            <Text style={styles.hirerPreviewLabel}>Skills</Text>
            <View style={styles.hirerPreviewTags}>
              {(hirerPreview.skills ?? []).map(s => (
                <Text key={s} style={styles.hirerPreviewTag}>{s}</Text>
              ))}
            </View>

            {(hirerPreview.secondary_skills ?? []).length > 0 ? (
              <>
                <Text style={styles.hirerPreviewLabel}>Additional skills</Text>
                <View style={styles.hirerPreviewTags}>
                  {(hirerPreview.secondary_skills ?? []).map(s => (
                    <Text key={s} style={styles.hirerPreviewTagMuted}>{s}</Text>
                  ))}
                </View>
              </>
            ) : null}

            <Text style={styles.hirerPreviewLabel}>Experience</Text>
            <Text style={styles.hirerPreviewValue}>{hirerPreview.years_experience} years</Text>

            <Text style={styles.hirerPreviewLabel}>Work preference</Text>
            <Text style={styles.hirerPreviewValue}>{hirerPreview.work_preference}</Text>

            <Text style={styles.hirerPreviewLabel}>City</Text>
            <Text style={styles.hirerPreviewValue}>{hirerPreview.city}</Text>

            <Text style={styles.hirerPreviewLabel}>Country</Text>
            <Text style={styles.hirerPreviewValue}>{hirerPreview.country}</Text>

            <Text style={styles.hirerPreviewLabel}>Location flexibility</Text>
            <Text style={styles.hirerPreviewValue}>{formatLocationFlexibility(hirerPreview.location_flexibility)}</Text>

            <Text style={styles.hirerPreviewLabel}>Visa sponsorship</Text>
            <Text style={styles.hirerPreviewValue}>{hirerPreview.requires_visa_sponsorship ? 'Required' : 'Not required'}</Text>

            {hirerPreview.scale_experience ? (
              <>
                <Text style={styles.hirerPreviewLabel}>Largest system built</Text>
                <Text style={styles.hirerPreviewValue}>{hirerPreview.scale_experience}</Text>
              </>
            ) : null}

            {(hirerPreview.extracted_projects ?? []).length > 0 ? (
              <>
                <Text style={styles.hirerPreviewLabel}>Projects</Text>
                {(hirerPreview.extracted_projects ?? []).slice(0, 3).map((p, i) => (
                  <Text key={i} style={styles.hirerPreviewProject}>
                    • {p.description}{p.scale ? ` (${p.scale})` : ''}
                  </Text>
                ))}
              </>
            ) : null}
          </View>
        </View>
      )}

      <View style={styles.dangerZone}>
        <Text style={styles.dangerLabel}>Danger zone</Text>
        <TouchableOpacity
          style={[styles.deleteButton, deleting && styles.buttonDisabled]}
          onPress={handleDeleteAccount}
          disabled={deleting}
          accessibilityRole="button"
          accessibilityLabel="Delete account"
          accessibilityState={{ disabled: deleting, busy: deleting }}
        >
          {deleting
            ? <ActivityIndicator color="#dc2626" accessibilityLabel="Deleting" />
            : <Text style={styles.deleteButtonText}>Delete my account</Text>}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 56, paddingBottom: 48, backgroundColor: '#fff' },
  heading: { fontSize: 24, fontWeight: '700', color: '#111827', marginBottom: 32 },
  row: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: '#f3f4f6',
  },
  rowText: { fontSize: 16, color: '#111827' },
  rowChevron: { fontSize: 20, color: '#9ca3af' },
  dangerZone: { marginTop: 48 },
  hirerPreviewSection: { marginTop: 40 },
  hirerPreviewHeading: { fontSize: 16, fontWeight: '700', color: '#111827', marginBottom: 6 },
  hirerPreviewSubtext: { fontSize: 13, color: '#6b7280', marginBottom: 16, lineHeight: 18 },
  hirerPreviewCard: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 16, backgroundColor: '#f9fafb' },
  hirerPreviewLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 12, marginBottom: 4 },
  hirerPreviewValue: { fontSize: 14, color: '#111827' },
  hirerPreviewTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  hirerPreviewTag: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: '500' },
  hirerPreviewTagMuted: { backgroundColor: '#f3f4f6', color: '#6b7280', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: '500' },
  hirerPreviewProject: { fontSize: 13, color: '#374151', marginBottom: 4, lineHeight: 18 },
  dangerLabel: { fontSize: 13, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 },
  deleteButton: {
    borderWidth: 1, borderColor: '#fecaca', borderRadius: 8,
    paddingVertical: 14, alignItems: 'center', backgroundColor: '#fef2f2', minHeight: 50, justifyContent: 'center',
  },
  deleteButtonText: { color: '#dc2626', fontSize: 15, fontWeight: '600' },
  buttonDisabled: { opacity: 0.6 },
});
