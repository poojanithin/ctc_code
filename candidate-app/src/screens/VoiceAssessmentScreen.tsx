/**
 * VoiceAssessmentScreen — record a voice note for a role-specific question.
 * Requirements: 4.1, 4.2, 4.3, 31.1, 31.2, 31.19
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, TextInput } from 'react-native';
import { Audio } from 'expo-av';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

const MAX_RECORDING_SECONDS = 60;

interface Props {
  roleId: string;
  assessmentId: string | null;
  question: string;
  voiceFailed?: boolean; // true = permanent failure, show re-record — Req 31.1
  onComplete?: () => void;
}

type ScreenState = 'idle' | 'recording' | 'uploading' | 'queued' | 'error' | 'failed' | 'reporting';

export default function VoiceAssessmentScreen({ roleId, assessmentId, question, voiceFailed, onComplete }: Props): React.JSX.Element {
  const [state, setState] = useState<ScreenState>(voiceFailed ? 'failed' : 'idle');
  const [timeLeft, setTimeLeft] = useState(MAX_RECORDING_SECONDS);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reportText, setReportText] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const recordingRef = useRef<Audio.Recording | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isStoppingRef = useRef(false);

  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const startRecording = useCallback(async () => {
    setErrorMsg(null);
    if (!assessmentId) {
      setErrorMsg('Assessment is still being prepared. Please go back and try again.');
      setState('error');
      return;
    }
    try {
      const { status } = await Audio.requestPermissionsAsync();
      if (status !== 'granted') {
        setErrorMsg('Microphone permission is required to record a voice note.');
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      recordingRef.current = recording;
      setState('recording');
      setTimeLeft(MAX_RECORDING_SECONDS);

      // 60-second max enforcement — Requirement 4.2
      timerRef.current = setInterval(() => {
        setTimeLeft((t) => {
          if (t <= 1) {
            clearInterval(timerRef.current!);
            timerRef.current = null;
            // Use setTimeout to call stopRecording outside the state updater
            setTimeout(() => stopRecording(), 0);
            return 0;
          }
          return t - 1;
        });
      }, 1000);
    } catch {
      setErrorMsg('Failed to start recording. Please try again.');
    }
  }, [assessmentId]);

  const stopRecording = useCallback(async () => {
    if (isStoppingRef.current) {
      console.log('[Voice] stopRecording called again — already stopping, ignoring');
      return;
    }
    isStoppingRef.current = true;
    stopTimer();
    if (!recordingRef.current) {
      isStoppingRef.current = false;
      return;
    }
    setState('uploading');
    try {
      await recordingRef.current.stopAndUnloadAsync();
      const uri = recordingRef.current.getURI();
      recordingRef.current = null;
      if (!uri) {
        setErrorMsg('Recording failed. Please try again.');
        setState('error');
        isStoppingRef.current = false;
        return;
      }

      // Upload to voice-upload edge function — Requirement 4.3
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setErrorMsg('Not authenticated.');
        setState('error');
        isStoppingRef.current = false;
        return;
      }
      if (!assessmentId) {
        setErrorMsg('Assessment is still being prepared. Please go back and try again.');
        setState('error');
        isStoppingRef.current = false;
        return;
      }

      const formData = new FormData();
      formData.append('audio', { uri, name: 'voice.m4a', type: 'audio/m4a' } as unknown as Blob);
      formData.append('role_id', roleId);
      formData.append('assessment_id', assessmentId);

      console.log('[Voice] Uploading audio, role_id:', roleId, 'assessment_id:', assessmentId);

      const res = await fetch(edgeFunctionUrl('voice-upload'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      });

      const data = await res.json() as { job_id?: string; status?: string; error?: string };
      console.log('[Voice] Upload response status:', res.status, '| body:', JSON.stringify(data));
      if (!res.ok) { setErrorMsg(data.error ?? 'Upload failed. Please try again.'); setState('error'); isStoppingRef.current = false; return; }

      setState('queued');
      // Notify parent after a short delay so user sees the "processing" state
      setTimeout(() => onComplete?.(), 2000);
    } catch {
      setErrorMsg('Upload failed. Please check your connection and try again.');
      setState('error');
      isStoppingRef.current = false;
    }
  }, [roleId, assessmentId, onComplete, stopTimer]);

  useEffect(() => {
    if (voiceFailed) setState('failed');
  }, [voiceFailed]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      recordingRef.current?.stopAndUnloadAsync().catch(() => {});
    };
  }, [stopTimer]);

  // Submit technical issue report — Requirement 31.19
  const handleSubmitReport = useCallback(async () => {
    if (!reportText.trim() || reportText.trim().length < 10) {
      Alert.alert('Please describe the issue in more detail.');
      return;
    }
    if (!assessmentId) {
      Alert.alert('Assessment ID not available. Please try again.');
      return;
    }
    setReportSubmitting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const res = await fetch(edgeFunctionUrl('assessment-report'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ role_id: roleId, assessment_id: assessmentId, issue_description: reportText.trim() }),
      });
      if (res.ok) {
        setReportSubmitted(true);
        setState('idle');
      } else {
        const data = await res.json() as { error?: string };
        Alert.alert('Error', data.error ?? 'Failed to submit report.');
      }
    } catch {
      Alert.alert('Error', 'Network error. Please try again.');
    } finally {
      setReportSubmitting(false);
    }
  }, [reportText, roleId, assessmentId]);

  const timerColor = timeLeft <= 10 ? '#dc2626' : timeLeft <= 20 ? '#f59e0b' : '#111827';

  return (
    <View style={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Voice assessment</Text>

      {/* Role-specific question — Requirement 4.1, 33.1 (protected container) */}
      <View style={styles.questionCard}>
        {/* Anti-photography overlay — Requirement 33.2 */}
        <View style={styles.polarisationOverlay} pointerEvents="none" />
        <Text style={styles.questionLabel}>Your question</Text>
        <Text style={styles.questionText}>{question}</Text>
      </View>

      {state === 'idle' && (
        <>
          <Text style={styles.voiceFraming}>
            One question. Speak naturally. No scripts, no perfect answers.
          </Text>
          <Text style={styles.voiceFraming}>
            If you freeze, take a breath and start again. You have 60 seconds and you only need to be yourself.
          </Text>
          <Text style={styles.voiceFramingEmphasis}>
            The best answer you can give is an honest one.
          </Text>

          {/* "I don't know" helper — Requirement 34.8 */}
          <Text style={styles.dontKnowHelper}>
            Do not know the answer? That is fine. Tell us how you would approach finding out.
          </Text>

          {/* Timer starts only when candidate taps "I'm ready" — Requirement 34.7 */}
          <TouchableOpacity
            style={styles.readyButton}
            onPress={startRecording}
            accessibilityRole="button"
            accessibilityLabel="I'm ready"
          >
            <Text style={styles.readyButtonText}>I'm ready</Text>
          </TouchableOpacity>
        </>
      )}

      {state === 'recording' && (
        <>
          <View style={styles.timerRow}>
            <Text style={[styles.timerText, { color: timerColor }]} accessibilityLabel={`${timeLeft} seconds remaining`}>
              {timeLeft}s remaining
            </Text>
          </View>
          <View style={styles.timerBarBg}>
            <View style={[styles.timerBarFill, { width: `${(timeLeft / MAX_RECORDING_SECONDS) * 100}%` as `${number}%`, backgroundColor: timerColor }]} />
          </View>
          <TouchableOpacity
            style={styles.stopButton}
            onPress={stopRecording}
            accessibilityRole="button"
            accessibilityLabel="Stop recording and submit"
          >
            <View style={styles.stopSquare} />
            <Text style={styles.stopButtonText}>Stop &amp; submit</Text>
          </TouchableOpacity>
        </>
      )}

      {state === 'uploading' && (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#111827" accessibilityLabel="Uploading" />
          <Text style={styles.statusText}>Uploading your recording…</Text>
        </View>
      )}

      {/* "Processing" state — Requirement 4.3 */}
      {state === 'queued' && (
        <View style={styles.center}>
          <Text style={styles.successIcon}>✓</Text>
          <Text style={styles.statusText}>Recording submitted. Processing in the background.</Text>
        </View>
      )}

      {state === 'error' && (
        <View style={styles.center}>
          <Text style={styles.errorText} accessibilityRole="alert">{errorMsg}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => { setState('idle'); setErrorMsg(null); setTimeLeft(MAX_RECORDING_SECONDS); }}
            accessibilityRole="button"
            accessibilityLabel="Try again"
          >
            <Text style={styles.retryButtonText}>Try again</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Permanent voice failure — re-record button — Requirement 31.1 */}
      {state === 'failed' && (
        <View style={styles.center}>
          <Text style={styles.errorText} accessibilityRole="alert">
            Your previous voice recording could not be processed because of a technical issue. This will not count against you. Please record your answer again.
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => { setState('idle'); setErrorMsg(null); setTimeLeft(MAX_RECORDING_SECONDS); isStoppingRef.current = false; }}
            accessibilityRole="button"
            accessibilityLabel="Re-record voice note"
          >
            <Text style={styles.retryButtonText}>Re-record</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Technical issue report — Requirement 31.19 */}
      {state === 'reporting' && (
        <View style={styles.center}>
          <Text style={styles.reportHeading}>Report a technical issue</Text>
          <Text style={styles.reportSubtext}>
            Only verified technical faults qualify for assessment resets. Scoring decisions cannot be appealed.
          </Text>
          <TextInput
            style={styles.reportInput}
            value={reportText}
            onChangeText={setReportText}
            placeholder="Describe the technical issue (e.g. app crashed, microphone failed, tab flag triggered by system error)"
            placeholderTextColor="#9ca3af"
            multiline
            numberOfLines={4}
            accessibilityLabel="Issue description"
          />
          <TouchableOpacity
            style={[styles.retryButton, reportSubmitting && { opacity: 0.6 }]}
            onPress={handleSubmitReport}
            disabled={reportSubmitting}
            accessibilityRole="button"
            accessibilityLabel="Submit report"
          >
            <Text style={styles.retryButtonText}>{reportSubmitting ? 'Submitting…' : 'Submit report'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cancelReportBtn}
            onPress={() => setState('idle')}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelReportText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Report submitted confirmation */}
      {reportSubmitted && (
        <View style={styles.reportConfirmBanner} accessibilityRole="alert">
          <Text style={styles.reportConfirmText}>
            We have received your report and will review within 48 hours. If a technical issue is confirmed your assessment will be reset.
          </Text>
        </View>
      )}

      {/* Technical issue report button — shown after queued or error — Requirement 31.19 */}
      {(state === 'queued' || state === 'error') && !reportSubmitted && (
        <TouchableOpacity
          style={styles.reportIssueBtn}
          onPress={() => setState('reporting')}
          accessibilityRole="button"
          accessibilityLabel="Report a technical issue"
        >
          <Text style={styles.reportIssueBtnText}>Report a technical issue</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 24, paddingTop: 56 },
  heading: { fontSize: 24, fontWeight: '700', color: '#111827', marginBottom: 24 },
  questionCard: {
    backgroundColor: '#f9fafb', borderRadius: 12, padding: 20, marginBottom: 28,
    borderWidth: 1, borderColor: '#e5e7eb', position: 'relative',
  },
  polarisationOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.15)', zIndex: 1, borderRadius: 12,
  },
  questionLabel: { fontSize: 12, fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  questionText: { fontSize: 17, color: '#111827', lineHeight: 24, fontWeight: '500' },
  instructions: { fontSize: 14, color: '#6b7280', marginBottom: 32, lineHeight: 20 },
  voiceFraming: { fontSize: 15, color: '#374151', lineHeight: 22, marginBottom: 12 },
  voiceFramingEmphasis: { fontSize: 15, fontWeight: '600', color: '#111827', marginBottom: 20 },
  dontKnowHelper: { fontSize: 13, color: '#6b7280', lineHeight: 18, marginBottom: 28, fontStyle: 'italic' },
  readyButton: {
    backgroundColor: '#111827', borderRadius: 50, paddingVertical: 18, paddingHorizontal: 40,
    alignItems: 'center',
  },
  readyButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  recordButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#111827', borderRadius: 50, paddingVertical: 18, paddingHorizontal: 32,
  },
  recordDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#ef4444', marginRight: 10 },
  recordButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  timerRow: { alignItems: 'center', marginBottom: 12 },
  timerText: { fontSize: 28, fontWeight: '700' },
  timerBarBg: { height: 6, backgroundColor: '#f3f4f6', borderRadius: 3, marginBottom: 32 },
  timerBarFill: { height: 6, borderRadius: 3 },
  stopButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#111827', borderRadius: 50, paddingVertical: 18, paddingHorizontal: 32,
  },
  stopSquare: { width: 12, height: 12, borderRadius: 2, backgroundColor: '#111827', marginRight: 10 },
  stopButtonText: { color: '#111827', fontSize: 16, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
  statusText: { fontSize: 15, color: '#6b7280', textAlign: 'center', marginTop: 16, lineHeight: 22 },
  successIcon: { fontSize: 48, color: '#16a34a', marginBottom: 8 },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 20 },
  retryButton: {
    backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 28,
  },
  retryButtonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  reportHeading: { fontSize: 18, fontWeight: '700', color: '#111827', marginBottom: 8, textAlign: 'center' },
  reportSubtext: { fontSize: 13, color: '#6b7280', textAlign: 'center', marginBottom: 16, lineHeight: 18 },
  reportInput: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 12, fontSize: 14, color: '#111827', width: '100%', minHeight: 100, textAlignVertical: 'top', marginBottom: 16 },
  cancelReportBtn: { marginTop: 12, paddingVertical: 8 },
  cancelReportText: { fontSize: 14, color: '#6b7280' },
  reportConfirmBanner: { backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0', borderRadius: 8, padding: 14, marginTop: 16 },
  reportConfirmText: { fontSize: 13, color: '#15803d', lineHeight: 18 },
  reportIssueBtn: { marginTop: 24, paddingVertical: 8, alignItems: 'center' },
  reportIssueBtnText: { fontSize: 13, color: '#9ca3af', textDecorationLine: 'underline' },
});
