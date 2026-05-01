/**
 * MCQAssessmentScreen — timed MCQ test for a role.
 * Requirements: 3.2, 3.3, 3.4, 3.5
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  AppState, AppStateStatus,
} from 'react-native';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

const SECONDS_PER_QUESTION = 90;

interface MCQQuestion {
  id: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
}

interface Props {
  roleId: string;
  onComplete?: () => void;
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

  // Fetch questions on mount
  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setError('Not authenticated.'); setLoading(false); return; }
        // GET request with role_id as query param — returns assessment_id + questions
        const res = await fetch(`${edgeFunctionUrl('mcq-assessment')}?role_id=${roleId}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json() as { assessment_id?: string; questions?: MCQQuestion[]; error?: string };
        if (!res.ok || !data.questions) { setError(data.error ?? 'Failed to load assessment.'); setLoading(false); return; }
        setAssessmentId(data.assessment_id ?? null);
        setQuestions(data.questions);
        const init: Record<string, null> = {};
        data.questions.forEach((q) => { init[q.id] = null; });
        setAnswers(init);
      } catch {
        setError('Network error. Please try again.');
      } finally {
        setLoading(false);
      }
    })();
  }, [roleId]);

  // Tab/background detection — Requirement 3.5
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState: AppStateStatus) => {
      if (appStateRef.current === 'active' && nextState !== 'active') {
        tabFlagCount.current += 1;
        // Report to backend
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            await fetch(edgeFunctionUrl('mcq-tab-flag'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
              body: JSON.stringify({ role_id: roleId, assessment_id: assessmentId }),
            });
          }
        } catch { /* non-fatal */ }
        if (tabFlagCount.current >= 3) setInvalidated(true);
      }
      appStateRef.current = nextState;
    });
    return () => sub.remove();
  }, [roleId]);

  // Per-question countdown timer — Requirement 3.2, 3.3
  useEffect(() => {
    if (loading || questions.length === 0 || invalidated) return;
    setTimeLeft(SECONDS_PER_QUESTION);
    timerRef.current = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          // Auto-advance — Requirement 3.3
          advanceQuestion();
          return SECONDS_PER_QUESTION;
        }
        return t - 1;
      });
    }, 1000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [currentIndex, loading, questions.length, invalidated]);

  const advanceQuestion = useCallback(() => {
    setCurrentIndex((i) => {
      if (i + 1 >= questions.length) {
        submitAnswers();
        return i;
      }
      return i + 1;
    });
  }, [questions.length]);

  const handleAnswer = useCallback((questionId: string, option: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: option }));
    if (timerRef.current) clearInterval(timerRef.current);
    setCurrentIndex((i) => {
      if (i + 1 >= questions.length) {
        submitAnswers();
        return i;
      }
      return i + 1;
    });
  }, [questions.length]);

  const submitAnswers = useCallback(async () => {
    if (submitting) return;
    setSubmitting(true);
    if (timerRef.current) clearInterval(timerRef.current);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      await fetch(edgeFunctionUrl('mcq-assessment'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ assessment_id: assessmentId, role_id: roleId, answers }),
      });
      onComplete?.();
    } catch { /* non-fatal */ } finally {
      setSubmitting(false);
    }
  }, [roleId, answers, onComplete, submitting]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading assessment" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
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
      {/* Progress */}
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>{currentIndex + 1} / {questions.length}</Text>
        <Text style={[styles.timer, { color: timerColor }]} accessibilityLabel={`${timeLeft} seconds remaining`}>
          {timeLeft}s
        </Text>
      </View>

      {/* Timer bar */}
      <View style={styles.timerBarBg}>
        <View style={[styles.timerBarFill, { width: `${(timeLeft / SECONDS_PER_QUESTION) * 100}%` as `${number}%`, backgroundColor: timerColor }]} />
      </View>

      {/* Question */}
      <Text style={styles.questionText} accessibilityRole="header">{q.question_text}</Text>

      {/* Options — MCQ only, no free text — Requirement 3.4 */}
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
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 24, paddingTop: 56 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  progressText: { fontSize: 14, color: '#6b7280' },
  timer: { fontSize: 20, fontWeight: '700' },
  timerBarBg: { height: 4, backgroundColor: '#f3f4f6', borderRadius: 2, marginBottom: 32 },
  timerBarFill: { height: 4, borderRadius: 2 },
  questionText: { fontSize: 18, fontWeight: '600', color: '#111827', lineHeight: 26, marginBottom: 28 },
  optionsContainer: { gap: 12 },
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
  body: { fontSize: 15, color: '#6b7280', textAlign: 'center', lineHeight: 22 },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center' },
});
