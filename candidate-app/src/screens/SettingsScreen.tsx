/**
 * SettingsScreen — edit profile and account deletion.
 * Requirements: 19.3
 */
import React, { useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView,
} from 'react-native';
import { supabase, edgeFunctionUrl } from '../lib/supabase';
import ProfileBuilderScreen from './ProfileBuilderScreen';

interface Props {
  onAccountDeleted?: () => void;
}

export default function SettingsScreen({ onAccountDeleted }: Props): React.JSX.Element {
  const [editingProfile, setEditingProfile] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleLogout = useCallback(async () => {
    await supabase.auth.signOut();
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
      <ProfileBuilderScreen onComplete={() => setEditingProfile(false)} />
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Settings</Text>

      <TouchableOpacity
        style={styles.row}
        onPress={() => setEditingProfile(true)}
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
  dangerLabel: { fontSize: 13, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 },
  deleteButton: {
    borderWidth: 1, borderColor: '#fecaca', borderRadius: 8,
    paddingVertical: 14, alignItems: 'center', backgroundColor: '#fef2f2', minHeight: 50, justifyContent: 'center',
  },
  deleteButtonText: { color: '#dc2626', fontSize: 15, fontWeight: '600' },
  buttonDisabled: { opacity: 0.6 },
});
