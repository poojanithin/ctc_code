/**
 * AssessmentFlowScreen — orchestrates Calm → MCQ → Voice → Send-off sequence.
 *
 * Flow:
 *   1. Calm moment (breathing + grounding + disclaimer) — Requirement 34.3, 34.4, 34.5
 *   2. MCQ assessment
 *   3. Voice assessment
 *   4. Send-off screen — Requirement 34.9
 *   5. Call onComplete
 *
 * Requirements: 3.1–3.8, 4.1–4.3, 5.1, 34
 */
import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { supabase, edgeFunctionUrl } from '../lib/supabase';
import MCQAssessmentScreen from './MCQAssessmentScreen';
import VoiceAssessmentScreen from './VoiceAssessmentScreen';
import CalmMomentScreen from './CalmMomentScreen';

type Stage = 'loading' | 'calm' | 'mcq' | 'voice' | 'sendoff' | 'error';

interface Props {
  roleId: string;
  onComplete?: () => void;
}

export default function AssessmentFlowScreen({ roleId, onComplete }: Props): React.JSX.Element {
  const [stage, setStage] = useState<Stage>('loading');
  const [voiceQuestion, setVoiceQuestion] = useState<string>('Tell us about a challenge you solved and how you approached it.');
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fetch the voice question and assessment_id for this role on mount
  useEffect(() => {
    (async () => {
      console.log('[AssessmentFlow] Mounting for role:', roleId);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setError('Not authenticated.'); return; }

        console.log('[AssessmentFlow] Fetching voice question for role:', roleId);
        const { data, error: dbErr } = await supabase
          .from('role_voice_questions')
          .select('voice_questions(question_text)')
          .eq('role_id', roleId)
          .limit(1)
          .single();

        console.log('[AssessmentFlow] Voice question fetch result:', JSON.stringify(data), 'error:', dbErr?.message);

        if (data?.voice_questions) {
          const vq = data.voice_questions as { question_text: string } | { question_text: string }[];
          const questionText = Array.isArray(vq) ? vq[0]?.question_text : vq?.question_text;
          if (questionText) {
            console.log('[AssessmentFlow] Voice question set:', questionText);
            setVoiceQuestion(questionText);
          } else {
            console.warn('[AssessmentFlow] Voice question text empty — using default');
          }
        } else {
          console.warn('[AssessmentFlow] No voice question found for role — using default');
        }

        // Fetch the existing assessment_id for this candidate+role
        // Needed so VoiceAssessmentScreen can pass it to voice-upload
        const { data: candidateData } = await supabase
          .from('candidates')
          .select('id')
          .eq('auth_user_id', session.user.id)
          .single();

        if (candidateData) {
          const { data: assessmentData } = await supabase
            .from('assessments')
            .select('id')
            .eq('candidate_id', candidateData.id)
            .eq('role_id', roleId)
            .maybeSingle();

          if (assessmentData?.id) {
            console.log('[AssessmentFlow] Found existing assessment_id:', assessmentData.id);
            setAssessmentId(assessmentData.id);
          } else {
            console.log('[AssessmentFlow] No existing assessment — MCQ screen will create one');
          }
        }
      } catch (err) {
        console.warn('[AssessmentFlow] Setup fetch failed (using defaults):', err);
      }
      console.log('[AssessmentFlow] Advancing to calm moment stage');
      setStage('calm');
    })();
  }, [roleId]);

  const handleMCQComplete = useCallback((completedAssessmentId?: string) => {
    console.log('[AssessmentFlow] MCQ complete — advancing to voice stage, assessment_id:', completedAssessmentId ?? assessmentId);
    if (completedAssessmentId) setAssessmentId(completedAssessmentId);
    setStage('voice');
  }, [assessmentId]);

  const handleVoiceComplete = useCallback(async () => {
    console.log('[AssessmentFlow] Voice complete — advancing to send-off stage');
    setStage('sendoff');

    // Trigger matching engine after both assessments complete
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const { data: candidateData } = await supabase
        .from('candidates')
        .select('id')
        .eq('auth_user_id', session.user.id)
        .single();

      if (candidateData) {
        await fetch(edgeFunctionUrl('matching-engine'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            trigger: 'candidate_swipe',
            candidate_id: candidateData.id,
          }),
        });
      }
    } catch { /* non-fatal */ }

    // Small delay so user sees the "done" state before returning
    setTimeout(() => onComplete?.(), 2000);
  }, [onComplete]);

  if (stage === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading assessment" />
        <Text style={styles.loadingText}>Preparing your assessment…</Text>
      </View>
    );
  }

  if (stage === 'error' || error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error ?? 'Something went wrong.'}</Text>
      </View>
    );
  }

  // Calm moment — breathing + grounding + disclaimer — Requirement 34.3, 34.4, 34.5
  if (stage === 'calm') {
    return (
      <CalmMomentScreen onComplete={() => setStage('mcq')} />
    );
  }

  if (stage === 'mcq') {
    return (
      <MCQAssessmentScreen
        roleId={roleId}
        onComplete={handleMCQComplete}
      />
    );
  }

  if (stage === 'voice') {
    return (
      <View style={styles.flex}>
        {/* Transition banner */}
        <View style={styles.progressBar}>
          <View style={[styles.progressStep, styles.progressStepDone]}>
            <Text style={styles.progressStepText}>✓ Quick check</Text>
          </View>
          <View style={styles.progressDivider} />
          <View style={[styles.progressStep, styles.progressStepActive]}>
            <Text style={styles.progressStepTextActive}>Voice</Text>
          </View>
        </View>
        <VoiceAssessmentScreen
          roleId={roleId}
          assessmentId={assessmentId}
          question={voiceQuestion}
          onComplete={handleVoiceComplete}
        />
      </View>
    );
  }

  // Send-off screen — Requirement 34.9
  if (stage === 'sendoff') {
    return (
      <View style={styles.sendoffContainer}>
        <Text style={styles.sendoffIcon}>✓</Text>
        <Text style={styles.sendoffTitle}>Done. That took courage.</Text>
        <Text style={styles.sendoffBody}>
          Whatever happens next, you just showed up as yourself. That is the only thing that ever actually works.
        </Text>
        <Text style={styles.sendoffBody}>
          Now let the matches come to you.
        </Text>
        <TouchableOpacity
          style={styles.sendoffBtn}
          onPress={() => onComplete?.()}
          accessibilityRole="button"
          accessibilityLabel="Back to roles"
        >
          <Text style={styles.sendoffBtnText}>Back to roles</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Fallback done state
  return (
    <View style={styles.center}>
      <Text style={styles.doneIcon}>✓</Text>
      <Text style={styles.doneTitle}>Done. That took courage.</Text>
      <Text style={styles.doneSubtext}>Now let the matches come to you.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: '#fff' },
  loadingText: { fontSize: 15, color: '#6b7280', marginTop: 16 },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center' },
  progressBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, paddingHorizontal: 24, backgroundColor: '#f9fafb',
    borderBottomWidth: 1, borderBottomColor: '#e5e7eb',
  },
  progressStep: {
    paddingHorizontal: 16, paddingVertical: 6, borderRadius: 20,
    backgroundColor: '#f3f4f6',
  },
  progressStepDone: { backgroundColor: '#dcfce7' },
  progressStepActive: { backgroundColor: '#111827' },
  progressStepText: { fontSize: 13, fontWeight: '600', color: '#16a34a' },
  progressStepTextActive: { fontSize: 13, fontWeight: '600', color: '#fff' },
  progressDivider: { width: 24, height: 1, backgroundColor: '#d1d5db', marginHorizontal: 8 },
  doneIcon: { fontSize: 56, color: '#16a34a', marginBottom: 16 },
  doneTitle: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 12 },
  doneSubtext: { fontSize: 15, color: '#6b7280', textAlign: 'center', lineHeight: 22 },
  // Send-off screen
  sendoffContainer: {
    flex: 1, backgroundColor: '#111827', paddingHorizontal: 32, paddingVertical: 64,
    justifyContent: 'center', alignItems: 'center',
  },
  sendoffIcon: { fontSize: 56, color: '#16a34a', marginBottom: 24 },
  sendoffTitle: { fontSize: 26, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 20 },
  sendoffBody: { fontSize: 17, color: '#d1d5db', textAlign: 'center', lineHeight: 26, marginBottom: 16 },
  sendoffBtn: {
    marginTop: 32, backgroundColor: '#fff', borderRadius: 10,
    paddingVertical: 16, paddingHorizontal: 40,
  },
  sendoffBtnText: { fontSize: 16, fontWeight: '700', color: '#111827' },
});
