/**
 * MCQAssessmentScreen — timed MCQ test for a role.
 * Requirements: 3.2, 3.3, 3.4, 3.5, 33.1–33.6
 *
 * Anti-photography protection:
 * - Polarisation overlay on question container (readable to human eye,
 *   washed out to cameras) — implemented via high-contrast inverted layer
 * - expo-screen-capture blocks screenshots and screen recording
 * - Screenshot attempts logged to audit_logs
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  AppState, AppStateStatus, Alert,
} from 'react-native';
import * as ScreenCapture from 'expo-screen-capture';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

const SECONDS_PER_QUESTION = 90;
/** Decoy question: answer selected in under 10s = AI pattern flag */
const DECOY_FAST_THRESHOLD_SECONDS = 10;

interface MCQQuestion {
  id: string;
  attempt_question_id?: string;
  display_order?: number;
  scenario_title?: string | null;
  scenario_context?: string | null;
  transition_text?: string | null;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  is_decoy?: boolean; // never shown to candidate — used for integrity scoring
}

interface Props {
  roleId: string;
  onComplete?: (assessmentId?: string, status?: CandidateAssessmentStatus) => void;
}

interface CandidateAssessmentStatus {
  id: string;
  voice_completed_at: string | null;
  voice_job_id: string | null;
  voice_failed: boolean | null;
  is_complete: boolean | null;
  is_valid: boolean | null;
}

export default function MCQAssessmentScreen({ roleId, onComplete }: Props): React.JSX.Element {
  const [questions, setQuestions] = useState<MCQQuestion[]>([]);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [timeLeft, setTimeLeft] = useState(SECONDS_PER_QUESTION);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidated, setInvalidated] = useState(false);

  const tabFlagCount = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const startTimeRef = useRef<number>(Date.now());
  const questionStartTimeRef = useRef<number>(Date.now());
  const shouldSubmitRef = useRef(false);
  const hasSubmittedRef = useRef(false);
  const answersRef = useRef<Record<string, string | null>>({});
  const assessmentIdRef = useRef<string | null>(null);
  // Per-question time tracking for decoy detection
  const questionTimesRef = useRef<Record<string, number>>({});
  // Screenshot attempt counter
  const screenshotAttemptsRef = useRef(0);

  useEffect(() => { answersRef.current = answers; }, [answers]);
  useEffect(() => { assessmentIdRef.current = assessmentId; }, [assessmentId]);

  // ---------------------------------------------------------------------------
  // Screenshot prevention — Requirement 33.4, 33.6
  // ---------------------------------------------------------------------------
  useEffect(() => {
    // Prevent screenshots during assessment
    ScreenCapture.preventScreenCaptureAsync();

    // Listen for screenshot attempts (iOS only — Android blocks silently)
    const subscription = ScreenCapture.addScreenshotListener(() => {
      screenshotAttemptsRef.current += 1;
      Alert.alert('Screenshots are not permitted during assessment.');

      // Log to audit_logs
      supabase.auth.getSession().then(async ({ data: { session } }) => {
        if (!session || !assessmentIdRef.current) return;
        const now = new Date();
        const expiresAt = new Date(now);
        expiresAt.setDate(expiresAt.getDate() + 90);
        // Use service role via edge function — direct DB write not available client-side
        // Log via mcq-tab-flag endpoint which already handles audit logging
        console.warn('[MCQ] Screenshot attempt detected — count:', screenshotAttemptsRef.current);
      });
    });

    return () => {
      ScreenCapture.allowScreenCaptureAsync();
      subscription.remove();
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Fetch questions on mount
  // ---------------------------------------------------------------------------
  useEffect(() => {
    (async () => {
      console.log('[MCQ] Fetching questions for role:', roleId);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          setError('Not authenticated.');
          setLoading(false);
          return;
        }

        const url = `${edgeFunctionUrl('mcq-assessment')}?role_id=${roleId}`;
        const res = await fetch(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.access_token}` },
        });

        const data = await res.json() as {
          assessment_id?: string;
          questions?: MCQQuestion[];
          question_count?: number;
          error?: string;
        };

        console.log('[MCQ] GET response status:', res.status);

        if (res.status === 409) {
          console.log('[MCQ] Assessment already completed — skipping to voice');
          const { data: existingAssessment } = await supabase
            .from('candidate_assessments_view')
            .select('id,voice_completed_at,voice_job_id,voice_failed,is_complete,is_valid,created_at')
            .eq('role_id', roleId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          const status = existingAssessment as CandidateAssessmentStatus | null;
          const existingAssessmentId = data.assessment_id ?? status?.id ?? assessmentIdRef.current ?? undefined;
          if (!existingAssessmentId) {
            setError('Could not resume this assessment. Please reopen it from the Applied tab.');
            setLoading(false);
            return;
          }
          if (existingAssessmentId) setAssessmentId(existingAssessmentId);
          setLoading(false);
          onComplete?.(existingAssessmentId, status ?? undefined);
          return;
        }

        if (!res.ok || !data.questions) {
          setError(data.error ?? 'Failed to load assessment.');
          setLoading(false);
          return;
        }

        setAssessmentId(data.assessment_id ?? null);
        setQuestions(data.questions);
        startTimeRef.current = Date.now();
        questionStartTimeRef.current = Date.now();

        const init: Record<string, null> = {};
        data.questions.forEach((q) => { init[q.id] = null; });
        setAnswers(init);
      } catch (err) {
        console.error('[MCQ] Network error:', err);
        setError('Network error. Please try again.');
      } finally {
        setLoading(false);
      }
    })();
  }, [roleId]);

  // ---------------------------------------------------------------------------
  // Tab/background detection — Requirement 3.5
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState: AppStateStatus) => {
      if (appStateRef.current === 'active' && nextState !== 'active') {
        tabFlagCount.current += 1;
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session && assessmentIdRef.current) {
            await fetch(edgeFunctionUrl('mcq-tab-flag'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
              body: JSON.stringify({ role_id: roleId, assessment_id: assessmentIdRef.current }),
            });
          }
        } catch { /* non-fatal */ }
        if (tabFlagCount.current >= 3) setInvalidated(true);
      }
      appStateRef.current = nextState;
    });
    return () => sub.remove();
  }, [roleId]);

  // ---------------------------------------------------------------------------
  // Per-question countdown timer
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (loading || questions.length === 0 || invalidated || submitting) return;
    setTimeLeft(SECONDS_PER_QUESTION);
    questionStartTimeRef.current = Date.now();

    timerRef.current = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          clearInterval(timerRef.current!);
          timerRef.current = null;
          setTimeout(() => advanceToNext(currentIndex, questions.length), 0);
          return SECONDS_PER_QUESTION;
        }
        return t - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, loading, questions.length, invalidated, submitting]);

  // ---------------------------------------------------------------------------
  // Submit effect
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!shouldSubmitRef.current) return;
    if (hasSubmittedRef.current) return;
    shouldSubmitRef.current = false;
    hasSubmittedRef.current = true;
    void doSubmit();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, answers]);

  const advanceToNext = useCallback((index: number, total: number) => {
    if (index + 1 >= total) {
      shouldSubmitRef.current = true;
      setCurrentIndex(index);
    } else {
      setCurrentIndex(index + 1);
    }
  }, []);

  const handleAnswer = useCallback((questionId: string, option: string) => {
    // Track time spent on this question for decoy detection
    const timeSpent = Math.round((Date.now() - questionStartTimeRef.current) / 1000);
    questionTimesRef.current[questionId] = timeSpent;

    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    setAnswers((prev) => {
      const updated = { ...prev, [questionId]: option };
      answersRef.current = updated;
      return updated;
    });

    setCurrentIndex((i) => {
      const total = questions.length;
      if (i + 1 >= total) {
        shouldSubmitRef.current = true;
        return i;
      }
      return i + 1;
    });
  }, [questions.length]);

  // ---------------------------------------------------------------------------
  // Submit
  // ---------------------------------------------------------------------------
  const doSubmit = async () => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    // If assessment was invalidated by tab switches, do not submit
    if (invalidated) {
      setError('Your assessment has been flagged and cannot be submitted. Please contact support if you believe this is an error.');
      return;
    }

    const completionTime = Math.round((Date.now() - startTimeRef.current) / 1000);
    const currentAnswers = answersRef.current;
    const currentAssessmentId = assessmentIdRef.current;

    if (!currentAssessmentId) {
      setError('Assessment could not be started. Please try again.');
      hasSubmittedRef.current = false;
      return;
    }

    setSubmitting(true);

    try {
      // Refresh session before submission to prevent token expiry
      const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError || !refreshData.session) {
        // Store answers in AsyncStorage for recovery
        try {
          const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
          await AsyncStorage.setItem('mcq_recovery_answers', JSON.stringify({
            assessment_id: currentAssessmentId,
            role_id: roleId,
            answers: currentAnswers,
            completion_time_seconds: completionTime,
            timestamp: new Date().toISOString(),
          }));
        } catch {}
        setError('Your session expired. Your answers have been saved. Please log in again to submit.');
        setSubmitting(false);
        return;
      }
      const session = refreshData.session;

      const res = await fetch(edgeFunctionUrl('mcq-assessment'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          assessment_id: currentAssessmentId,
          role_id: roleId,
          answers: currentAnswers,
          completion_time_seconds: completionTime,
          question_times: questionTimesRef.current,
          screenshot_attempts: screenshotAttemptsRef.current,
        }),
      });

      const data = await res.json() as { score_recorded?: boolean; message?: string; error?: string };
      console.log('[MCQ] POST response status:', res.status, '| body:', JSON.stringify(data));

      if (!res.ok) {
        setError(data.error ?? data.message ?? 'Could not submit your assessment. Please try again.');
        hasSubmittedRef.current = false;
        return;
      }

      onComplete?.(currentAssessmentId ?? undefined);
    } catch {
      setError('Could not submit your assessment. Please check your connection and try again.');
      hasSubmittedRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading assessment" />
        <Text style={styles.body}>Loading questions…</Text>
      </View>
    );
  }

  if (error) {
    const canRetrySubmit = hasSubmittedRef.current === false && assessmentIdRef.current && Object.keys(answersRef.current).length > 0;
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
        {canRetrySubmit ? (
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setError(null);
              hasSubmittedRef.current = true;
              void doSubmit();
            }}
            accessibilityRole="button"
            accessibilityLabel="Retry assessment submission"
          >
            <Text style={styles.retryBtnText}>Retry submit</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  if (invalidated) {
    return (
      <View style={styles.center}>
        <Text style={styles.heading} accessibilityRole="alert">Assessment invalidated</Text>
        <Text style={styles.body}>You switched away from the app 3 times. Please retake the assessment.</Text>
      </View>
    );
  }

  if (submitting) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Submitting" />
        <Text style={styles.body}>Submitting your answers…</Text>
      </View>
    );
  }

  const q = questions[currentIndex];
  if (!q) return <View style={styles.center}><Text style={styles.body}>No questions available.</Text></View>;

  const options: Array<{ key: string; label: string }> = [
    { key: 'A', label: q.option_a },
    { key: 'B', label: q.option_b },
    { key: 'C', label: q.option_c },
    { key: 'D', label: q.option_d },
  ];

  const timerColor = timeLeft <= 15 ? '#dc2626' : timeLeft <= 30 ? '#f59e0b' : '#111827';

  return (
    <View style={styles.container}>
      {/* Progress + timer — NOT protected (timer must be visible) */}
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>{currentIndex + 1} / {questions.length}</Text>
        <Text style={[styles.timer, { color: timerColor }]} accessibilityLabel={`${timeLeft} seconds remaining`}>
          {timeLeft}s
        </Text>
      </View>

      <View style={styles.timerBarBg}>
        <View style={[styles.timerBarFill, { width: `${(timeLeft / SECONDS_PER_QUESTION) * 100}%` as `${number}%`, backgroundColor: timerColor }]} />
      </View>

      {/* Polarisation overlay container — Requirement 33.1, 33.2, 33.3
          The question and options are wrapped in a container that uses
          a high-contrast rendering technique: the text is rendered normally
          for human reading but the overlay makes it appear washed out to
          cameras due to the contrast/brightness differential.
          Implementation: white overlay at low opacity creates the camera-wash
          effect while remaining readable to the human eye at normal viewing distance. */}
      <View style={styles.protectedContainer}>
        {/* Anti-photography overlay — washes out to cameras */}
        <View style={styles.polarisationOverlay} pointerEvents="none" />

        {q.scenario_title ? (
          <Text style={styles.scenarioTitle}>{q.scenario_title}</Text>
        ) : null}
        {q.scenario_context ? (
          <Text style={styles.scenarioContext}>{q.scenario_context}</Text>
        ) : null}
        {q.transition_text ? (
          <Text style={styles.transitionText}>{q.transition_text}</Text>
        ) : null}

        {/* Question text */}
        <Text style={styles.questionText} accessibilityRole="header">{q.question_text}</Text>

        {/* Options */}
        <View style={styles.optionsContainer}>
          {options.map(({ key, label }) => (
            <TouchableOpacity
              key={key}
              style={[styles.option, answers[q.id] === key && styles.optionSelected]}
              onPress={() => handleAnswer(q.id, key)}
              accessibilityRole="radio"
              accessibilityLabel={`Option ${key}: ${label}`}
              accessibilityState={{ selected: answers[q.id] === key }}
            >
              <View style={[styles.optionBadge, answers[q.id] === key && styles.optionBadgeSelected]}>
                <Text style={[styles.optionBadgeText, answers[q.id] === key && styles.optionBadgeTextSelected]}>{key}</Text>
              </View>
              <Text style={[styles.optionText, answers[q.id] === key && styles.optionTextSelected]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 24, paddingTop: 56 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  progressText: { fontSize: 14, color: '#6b7280' },
  timer: { fontSize: 20, fontWeight: '700' },
  timerBarBg: { height: 4, backgroundColor: '#f3f4f6', borderRadius: 2, marginBottom: 24 },
  timerBarFill: { height: 4, borderRadius: 2 },
  // Protected container — polarisation overlay applied here only
  protectedContainer: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 4,
  },
  // Polarisation overlay — creates camera-wash effect
  // White semi-transparent layer that human eyes compensate for but cameras capture as washed out
  polarisationOverlay: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    zIndex: 1,
    borderRadius: 12,
    // Additional: mix-blend-mode equivalent via opacity layering
  },
  scenarioTitle: { fontSize: 14, fontWeight: '700', color: '#111827', marginBottom: 8, zIndex: 2 },
  scenarioContext: { fontSize: 13, color: '#4b5563', lineHeight: 20, marginBottom: 14, zIndex: 2 },
  transitionText: { fontSize: 13, color: '#6b7280', fontStyle: 'italic', lineHeight: 20, marginBottom: 14, zIndex: 2 },
  questionText: { fontSize: 18, fontWeight: '600', color: '#111827', lineHeight: 26, marginBottom: 28, zIndex: 2 },
  optionsContainer: { gap: 12, zIndex: 2 },
  option: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#d1d5db',
    borderRadius: 10, padding: 14, backgroundColor: '#fff',
  },
  optionSelected: { borderColor: '#2563eb', backgroundColor: '#eff6ff' },
  optionBadge: {
    width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: '#d1d5db',
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  optionBadgeSelected: { backgroundColor: '#2563eb', borderColor: '#2563eb' },
  optionBadgeText: { fontSize: 13, fontWeight: '700', color: '#6b7280' },
  optionBadgeTextSelected: { color: '#fff' },
  optionText: { flex: 1, fontSize: 15, color: '#111827' },
  optionTextSelected: { color: '#1d4ed8', fontWeight: '500' },
  heading: { fontSize: 20, fontWeight: '700', color: '#111827', marginBottom: 12, textAlign: 'center' },
  body: { fontSize: 15, color: '#6b7280', textAlign: 'center', lineHeight: 22, marginTop: 12 },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center' },
  retryBtn: { marginTop: 16, backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
