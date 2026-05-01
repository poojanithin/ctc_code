/**
 * VoiceAssessmentScreen — record a voice note for a role-specific question.
 * Requirements: 4.1, 4.2, 4.3
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Audio } from 'expo-av';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

const MAX_RECORDING_SECONDS = 60;

interface Props {
  roleId: string;
  assessmentId: string | null;
  question: string;
  onComplete?: () => void;
}

type ScreenState = 'idle' | 'recording' | 'uploading' | 'queued' | 'error';

export default function VoiceAssessmentScreen({ roleId, assessmentId, question, onComplete }: Props): React.JSX.Element {
  const [state, setState] = useState<ScreenState>('idle');
  const [timeLeft, setTimeLeft] = useState(MAX_RECORDING_SECONDS);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recordingRef = useRef<Audio.Recording | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isStoppingRef = useRef(false);

  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const startRecording = useCallback(async () => {
    setErrorMsg(null);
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
  }, []);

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
      if (!uri) { setErrorMsg('Recording failed. Please try again.'); setState('error'); return; }

      // Upload to voice-upload edge function — Requirement 4.3
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setErrorMsg('Not authenticated.'); setState('error'); return; }

      const formData = new FormData();
      formData.append('audio', { uri, name: 'voice.m4a', type: 'audio/m4a' } as unknown as Blob);
      formData.append('role_id', roleId);
      if (assessmentId) {
        formData.append('assessment_id', assessmentId);
      } else {
        console.warn('[Voice] No assessment_id available — upload may fail');
      }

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

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      recordingRef.current?.stopAndUnloadAsync().catch(() => {});
    };
  }, [stopTimer]);

  const timerColor = timeLeft <= 10 ? '#dc2626' : timeLeft <= 20 ? '#f59e0b' : '#111827';

  return (
    <View style={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">Voice assessment</Text>

      {/* Role-specific question — Requirement 4.1 */}
      <View style={styles.questionCard}>
        <Text style={styles.questionLabel}>Your question</Text>
        <Text style={styles.questionText}>{question}</Text>
      </View>

      {state === 'idle' && (
        <>
          <Text style={styles.instructions}>
            Record a voice note answering the question above. Max 60 seconds.
          </Text>
          <TouchableOpacity
            style={styles.recordButton}
            onPress={startRecording}
            accessibilityRole="button"
            accessibilityLabel="Start recording"
          >
            <View style={styles.recordDot} />
            <Text style={styles.recordButtonText}>Start recording</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 24, paddingTop: 56 },
  heading: { fontSize: 24, fontWeight: '700', color: '#111827', marginBottom: 24 },
  questionCard: {
    backgroundColor: '#f9fafb', borderRadius: 12, padding: 20, marginBottom: 28,
    borderWidth: 1, borderColor: '#e5e7eb',
  },
  questionLabel: { fontSize: 12, fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  questionText: { fontSize: 17, color: '#111827', lineHeight: 24, fontWeight: '500' },
  instructions: { fontSize: 14, color: '#6b7280', marginBottom: 32, lineHeight: 20 },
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
});
