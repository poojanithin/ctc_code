/**
 * ReactivationPrompt — shown on app open when candidate profile is inactive.
 * Requirements: 8.2, 8.3
 */
import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';

interface Props {
  onReactivated?: () => void;
}

export default function ReactivationPrompt({ onReactivated }: Props): React.JSX.Element | null {
  const [isInactive, setIsInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);

  // Check is_active on mount — Requirement 8.2
  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setChecked(true); return; }
        const { data } = await supabase
          .from('candidates')
          .select('is_active')
          .eq('auth_user_id', session.user.id)
          .single();
        setIsInactive(data?.is_active === false);
      } catch { /* non-fatal */ } finally {
        setChecked(true);
      }
    })();
  }, []);

  const handleReactivate = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      // Requirement 8.3 — set is_active = true, update last_active_at
      const { error } = await supabase
        .from('candidates')
        .update({ is_active: true, last_active_at: new Date().toISOString() })
        .eq('auth_user_id', session.user.id);
      if (!error) {
        setIsInactive(false);
        onReactivated?.();
      }
    } catch { /* non-fatal */ } finally {
      setLoading(false);
    }
  }, [onReactivated]);

  if (!checked || !isInactive) return null;

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.card}>
        <Text style={styles.title} accessibilityRole="header">Your profile is inactive</Text>
        <Text style={styles.body}>
          You haven't been active for 30 days. Reactivate to appear in role matches again.
        </Text>
        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleReactivate}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Reactivate profile"
          accessibilityState={{ disabled: loading, busy: loading }}
        >
          {loading
            ? <ActivityIndicator color="#fff" accessibilityLabel="Reactivating" />
            : <Text style={styles.buttonText}>Reactivate profile</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', zIndex: 100,
  },
  card: {
    backgroundColor: '#fff', borderRadius: 16, padding: 28, marginHorizontal: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 16, elevation: 10,
  },
  title: { fontSize: 20, fontWeight: '700', color: '#111827', marginBottom: 12 },
  body: { fontSize: 15, color: '#374151', lineHeight: 22, marginBottom: 24 },
  button: {
    backgroundColor: '#111827', borderRadius: 8, paddingVertical: 14,
    alignItems: 'center', minHeight: 50, justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
