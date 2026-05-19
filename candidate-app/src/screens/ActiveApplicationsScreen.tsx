/**
 * ActiveApplicationsScreen — list active applications with Withdraw action.
 * Also shows assessment status and allows resuming incomplete assessments.
 * Requirements: 7.1, 7.2, 7.3
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, Alert,
} from 'react-native';
import { supabase, edgeFunctionUrl } from '../lib/supabase';
import AssessmentFlowScreen from './AssessmentFlowScreen';

interface Application {
  id: string;
  role_id: string;
  status: string;
  matched: boolean;
  applied_at: string;
  expires_at: string;
  hirer_yes: boolean | null;
  roles: { title: string; city: string; work_preference: string } | null;
  // Assessment status — fetched separately
  assessment_complete: boolean;
  assessment_mcq_done: boolean;
  assessment_voice_done: boolean;
  assessment_voice_failed: boolean;
  assessment_voice_processing: boolean;
  assessment_invalidated: boolean;
}

export default function ActiveApplicationsScreen(): React.JSX.Element {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  // When set, renders AssessmentFlowScreen for that role inline
  const [resumingAssessment, setResumingAssessment] = useState<{ roleId: string; roleTitle: string } | null>(null);

  const fetchApplications = useCallback(async () => {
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

      const { data, error: dbErr } = await supabase
        .from('applications')
        .select('id,role_id,status,matched,applied_at,expires_at,hirer_yes,roles(title,city,work_preference)')
        .eq('candidate_id', candidateData.id)
        .in('status', ['pending', 'matched', 'rejected'])
        .order('applied_at', { ascending: false });

      if (dbErr) { setError('Failed to load applications.'); setLoading(false); return; }

      // Fetch assessment status for each application
      const enriched = await Promise.all((data ?? []).map(async (app) => {
        const { data: assessment } = await supabase
          .from('candidate_assessments_view')
          .select('is_complete, is_valid, mcq_completed_at, mcq_invalidated, voice_completed_at, voice_job_id, voice_failed, created_at')
          .eq('role_id', app.role_id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const role = Array.isArray(app.roles) ? app.roles[0] ?? null : app.roles;

        return {
          ...app,
          roles: role,
          assessment_complete: assessment?.is_complete === true && assessment?.is_valid === true,
          assessment_mcq_done: !!assessment?.mcq_completed_at,
          assessment_voice_done: !!assessment?.voice_completed_at,
          assessment_voice_failed: assessment?.voice_failed === true,
          assessment_voice_processing: !!assessment?.voice_job_id && !assessment?.voice_completed_at && assessment?.voice_failed !== true,
          assessment_invalidated: assessment?.mcq_invalidated === true,
        } as Application;
      }));

      setApplications(enriched);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchApplications(); }, [fetchApplications]);

  const handleWithdraw = useCallback((app: Application) => {
    if (app.matched) return; // Requirement 7.3 — cannot withdraw matched
    Alert.alert(
      'Withdraw application',
      `Withdraw your application for ${app.roles?.title ?? 'this role'}? This will free up an application slot.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            setWithdrawing(app.id);
            try {
              const { data: { session } } = await supabase.auth.getSession();
              if (!session) return;
              const res = await fetch(edgeFunctionUrl('application-withdraw'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
                body: JSON.stringify({ application_id: app.id }),
              });
              if (res.ok) {
                setApplications((prev) => prev.filter((a) => a.id !== app.id));
              } else {
                const resData = await res.json() as { error?: string };
                Alert.alert('Error', resData.error ?? 'Failed to withdraw. Please try again.');
              }
            } catch {
              Alert.alert('Error', 'Network error. Please try again.');
            } finally {
              setWithdrawing(null);
            }
          },
        },
      ]
    );
  }, []);

  // If resuming an assessment, render it full-screen
  if (resumingAssessment) {
    return (
      <AssessmentFlowScreen
        roleId={resumingAssessment.roleId}
        onComplete={() => {
          setResumingAssessment(null);
          fetchApplications(); // refresh to show updated assessment status
        }}
      />
    );
  }

  if (loading) {
    return <View style={styles.center}><ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading applications" /></View>;
  }
  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={fetchApplications} accessibilityRole="button" accessibilityLabel="Retry">
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Applications</Text>
      <Text style={styles.subheading}>{applications.filter(a => a.status === 'pending').length} / 10 active slots used</Text>
      {applications.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>No active applications.</Text>
          <Text style={styles.emptySubtext}>Swipe right on a role to apply.</Text>
        </View>
      ) : (
        <FlatList
          data={applications}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const expiresAt = new Date(item.expires_at);
            const hoursLeft = Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 3600000));
            const isWithdrawing = withdrawing === item.id;

            // Application status badge
            let appStatusLabel = '';
            let appStatusStyle = styles.badgePending;
            let appStatusTextStyle = styles.badgeTextPending;

            if (item.status === 'matched') {
              appStatusLabel = '✓ Matched';
              appStatusStyle = styles.badgeDone;
              appStatusTextStyle = styles.badgeTextDone;
            } else if (item.status === 'rejected') {
              appStatusLabel = 'Not progressed';
              appStatusStyle = styles.badgeRejected;
              appStatusTextStyle = styles.badgeTextRejected;
            } else if (item.hirer_yes === true) {
              appStatusLabel = '👀 Hirer interested';
              appStatusStyle = styles.badgePartial;
              appStatusTextStyle = styles.badgeTextPartial;
            } else {
              appStatusLabel = 'Under review';
              appStatusStyle = styles.badgePending;
              appStatusTextStyle = styles.badgeTextPending;
            }

            // Assessment status
            let assessmentLabel = '';
            let assessmentBadgeStyle = styles.badgePending;
            let assessmentTextStyle = styles.badgeTextPending;

            if (item.assessment_invalidated) {
              assessmentLabel = 'Assessment needs restart';
              assessmentBadgeStyle = styles.badgeRejected;
              assessmentTextStyle = styles.badgeTextRejected;
            } else if (item.assessment_voice_failed) {
              assessmentLabel = 'Voice needs retry';
              assessmentBadgeStyle = styles.badgeRejected;
              assessmentTextStyle = styles.badgeTextRejected;
            } else if (item.assessment_complete) {
              assessmentLabel = '✓ Assessment done';
              assessmentBadgeStyle = styles.badgeDone;
              assessmentTextStyle = styles.badgeTextDone;
            } else if (item.assessment_voice_processing) {
              assessmentLabel = 'Voice processing';
              assessmentBadgeStyle = styles.badgePartial;
              assessmentTextStyle = styles.badgeTextPartial;
            } else if (item.assessment_mcq_done) {
              assessmentLabel = 'Voice pending';
              assessmentBadgeStyle = styles.badgePartial;
              assessmentTextStyle = styles.badgeTextPartial;
            } else {
              assessmentLabel = 'Assessment required';
              assessmentBadgeStyle = styles.badgePending;
              assessmentTextStyle = styles.badgeTextPending;
            }

            const canResume = !item.assessment_complete && !item.assessment_voice_processing && item.status === 'pending';
            const canWithdraw = !item.matched && item.status !== 'rejected';

            return (
              <View style={[styles.card, item.status === 'rejected' && styles.cardRejected]}>
                <View style={styles.cardTop}>
                  <View style={styles.cardContent}>
                    <Text style={styles.roleTitle}>{item.roles?.title ?? 'Unknown role'}</Text>
                    <Text style={styles.roleMeta}>{item.roles?.city} · {item.roles?.work_preference}</Text>
                    {item.status === 'pending' && <Text style={styles.expiry}>Expires in {hoursLeft}h</Text>}
                  </View>
                  {/* Withdraw — Requirement 7.1; disabled if matched or rejected (Req 7.3) */}
                  {canWithdraw && (
                    <TouchableOpacity
                      style={[styles.withdrawBtn, isWithdrawing && styles.withdrawBtnDisabled]}
                      onPress={() => handleWithdraw(item)}
                      disabled={isWithdrawing}
                      accessibilityRole="button"
                      accessibilityLabel={`Withdraw application for ${item.roles?.title}`}
                      accessibilityState={{ disabled: isWithdrawing }}
                    >
                      {isWithdrawing
                        ? <ActivityIndicator size="small" color="#dc2626" accessibilityLabel="Withdrawing" />
                        : <Text style={styles.withdrawBtnText}>Withdraw</Text>}
                    </TouchableOpacity>
                  )}
                </View>

                {/* Application status row */}
                <View style={[styles.assessmentBadge, appStatusStyle, { marginBottom: 8 }]}>
                  <Text style={[styles.assessmentBadgeText, appStatusTextStyle]}>{appStatusLabel}</Text>
                </View>

                {/* Assessment status row — only show for pending applications */}
                {item.status === 'pending' && (
                  <View style={styles.assessmentRow}>
                    <View style={[styles.assessmentBadge, assessmentBadgeStyle]}>
                      <Text style={[styles.assessmentBadgeText, assessmentTextStyle]}>{assessmentLabel}</Text>
                    </View>
                    {canResume && (
                      <TouchableOpacity
                        style={styles.resumeBtn}
                        onPress={() => setResumingAssessment({ roleId: item.role_id, roleTitle: item.roles?.title ?? 'Role' })}
                        accessibilityRole="button"
                        accessibilityLabel={`Complete assessment for ${item.roles?.title}`}
                      >
                        <Text style={styles.resumeBtnText}>
                          {item.assessment_invalidated ? 'Restart assessment →' : item.assessment_mcq_done ? 'Record voice →' : 'Start assessment →'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingTop: 56 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  heading: { fontSize: 24, fontWeight: '700', color: '#111827', paddingHorizontal: 24, marginBottom: 4 },
  subheading: { fontSize: 14, color: '#6b7280', paddingHorizontal: 24, marginBottom: 20 },
  list: { paddingHorizontal: 24, paddingBottom: 40 },
  card: {
    borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12,
    padding: 16, marginBottom: 12, backgroundColor: '#fff',
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 12 },
  cardContent: { flex: 1, marginRight: 12 },
  roleTitle: { fontSize: 16, fontWeight: '600', color: '#111827', marginBottom: 4 },
  roleMeta: { fontSize: 13, color: '#6b7280', marginBottom: 4 },
  expiry: { fontSize: 12, color: '#f59e0b' },
  withdrawBtn: {
    borderWidth: 1, borderColor: '#fecaca', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 8, minWidth: 80, alignItems: 'center',
  },
  withdrawBtnDisabled: { borderColor: '#e5e7eb' },
  withdrawBtnText: { fontSize: 14, fontWeight: '600', color: '#dc2626' },
  withdrawBtnTextDisabled: { color: '#9ca3af' },
  // Assessment status row
  assessmentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  assessmentBadge: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  assessmentBadgeText: { fontSize: 12, fontWeight: '600' },
  badgePending: { backgroundColor: '#fef3c7' },
  badgeTextPending: { color: '#92400e' },
  badgePartial: { backgroundColor: '#eff6ff' },
  badgeTextPartial: { color: '#1d4ed8' },
  badgeDone: { backgroundColor: '#dcfce7' },
  badgeTextDone: { color: '#16a34a' },
  badgeRejected: { backgroundColor: '#f3f4f6' },
  badgeTextRejected: { color: '#6b7280' },
  cardRejected: { opacity: 0.7, borderColor: '#f3f4f6' },
  resumeBtn: { paddingVertical: 4, paddingHorizontal: 8 },
  resumeBtnText: { fontSize: 13, fontWeight: '600', color: '#2563eb' },
  // Shared
  emptyText: { fontSize: 16, fontWeight: '600', color: '#111827', marginBottom: 8 },
  emptySubtext: { fontSize: 14, color: '#6b7280' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
