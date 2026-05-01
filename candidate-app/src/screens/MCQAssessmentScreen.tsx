/**
 * MCQAssessmentScreen — timed MCQ test for a role.
 * Requirements: 3.2, 3.3, 3.4, 3.5
 *
 * Fix log:
 * - Removed stale closure bugs: handleAnswer and advanceQuestion no longer
 *   call submitAnswers inside a setCurrentIndex updater. Instead they set a
 *   ref flag (shouldSubmitRef) and a separate useEffect watches for it.
 * - Added completion_time_seconds to POST body (backend requires it).
 * - Added detailed console logging throughout for easier debugging.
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
  onComplete?: (assessmentId?: string) => void;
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

  // Refs — stable across renders, safe to read inside callbacks and effects
  const tabFlagCount = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const startTimeRef = useRef<number>(Date.now());
  // Flag set when the last question is answered/expired — triggers submit effect
  const shouldSubmitRef = useRef(false);
  // Prevent double-submit
  const hasSubmittedRef = useRef(false);
  // Keep latest answers accessible in the submit effect without stale closure
  const answersRef = useRef<Record<string, string | null>>({});
  const assessmentIdRef = useRef<string | null>(null);

  // Keep refs in sync with state
  useEffect(() => { answersRef.current = answers; }, [answers]);
  useEffect(() => { assessmentIdRef.current = assessmentId; }, [assessmentId]);

  // ---------------------------------------------------------------------------
  // Fetch questions on mount
  // ---------------------------------------------------------------------------
  useEffect(() => {
    (async () => {
      console.log('[MCQ] Fetching questions for role:', roleId);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          console.warn('[MCQ] No session — cannot fetch questions');
          setError('Not authenticated.');
          setLoading(false);
          return;
        }

        const url = `${edgeFunctionUrl('mcq-assessment')}?role_id=${roleId}`;
        console.log('[MCQ] GET', url);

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

        console.log('[MCQ] GET response status:', res.status, '| body:', JSON.stringify(data));

        // 409 = MCQ already completed for this role — skip straight to voice
        if (res.status === 409) {
          console.log('[MCQ] Assessment already completed — skipping to voice');
          setLoading(false);
          onComplete?.(assessmentIdRef.current ?? undefined);
          return;
        }

        if (!res.ok || !data.questions) {
          console.error('[MCQ] Failed to load questions:', data.error);
          setError(data.error ?? 'Failed to load assessment.');
          setLoading(false);
          return;
        }

        console.log('[MCQ] Loaded', data.questions.length, 'questions, assessment_id:', data.assessment_id);
        setAssessmentId(data.assessment_id ?? null);
        setQuestions(data.questions);
        startTimeRef.current = Date.now();

        const init: Record<string, null> = {};
        data.questions.forEach((q) => { init[q.id] = null; });
        setAnswers(init);
      } catch (err) {
        console.error('[MCQ] Network error fetching questions:', err);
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
        console.warn('[MCQ] App backgrounded — tab flag count:', tabFlagCount.current);

        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session && assessmentIdRef.current) {
            const res = await fetch(edgeFunctionUrl('mcq-tab-flag'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
              body: JSON.stringify({ role_id: roleId, assessment_id: assessmentIdRef.current }),
            });
            console.log('[MCQ] tab-flag response status:', res.status);
          } else {
            console.log('[MCQ] tab-flag skipped — no assessment_id yet (assessment not started)');
          }
        } catch (err) {
          console.warn('[MCQ] tab-flag report failed (non-fatal):', err);
        }

        if (tabFlagCount.current >= 3) {
          console.warn('[MCQ] 3 tab flags reached — invalidating assessment');
          setInvalidated(true);
        }
      }
      appStateRef.current = nextState;
    });
    return () => sub.remove();
  }, [roleId]);

  // ---------------------------------------------------------------------------
  // Per-question countdown timer — Requirements 3.2, 3.3
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (loading || questions.length === 0 || invalidated || submitting) return;

    console.log('[MCQ] Starting timer for question', currentIndex + 1, '/', questions.length);
    setTimeLeft(SECONDS_PER_QUESTION);

    timerRef.current = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          console.log('[MCQ] Timer expired on question', currentIndex + 1, '— auto-advancing');
          clearInterval(timerRef.current!);
          timerRef.current = null;
          // Advance outside the updater to avoid side effects inside setState
          setTimeout(() => advanceToNext(currentIndex, questions.length), 0);
          return SECONDS_PER_QUESTION;
        }
        return t - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, loading, questions.length, invalidated, submitting]);

  // ---------------------------------------------------------------------------
  // Submit effect — watches shouldSubmitRef, fires when last question done
  // Using an effect keyed on currentIndex ensures it runs after state settles
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!shouldSubmitRef.current) return;
    if (hasSubmittedRef.current) {
      console.log('[MCQ] Submit already in progress — skipping duplicate');
      return;
    }
    shouldSubmitRef.current = false;
    hasSubmittedRef.current = true;
    void doSubmit();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, answers]);

  // ---------------------------------------------------------------------------
  // Helpers — stable functions that don't close over changing state
  // ---------------------------------------------------------------------------

  /** Advance to next question or flag for submission if on last question. */
  const advanceToNext = useCallback((index: number, total: number) => {
    if (index + 1 >= total) {
      console.log('[MCQ] Last question reached — flagging for submit');
      shouldSubmitRef.current = true;
      // Trigger the submit effect by bumping currentIndex (stays at last index)
      setCurrentIndex(index);
    } else {
      console.log('[MCQ] Advancing to question', index + 2);
      setCurrentIndex(index + 1);
    }
  }, []);

  const handleAnswer = useCallback((questionId: string, option: string) => {
    console.log('[MCQ] Answer selected for question', questionId, ':', option);

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    setAnswers((prev) => {
      const updated = { ...prev, [questionId]: option };
      answersRef.current = updated;
      return updated;
    });

    setCurrentIndex((i) => {
      const total = questions.length;
      if (i + 1 >= total) {
        console.log('[MCQ] Last question answered — flagging for submit');
        shouldSubmitRef.current = true;
        return i; // stay on last index to trigger submit effect
      }
      console.log('[MCQ] Moving to question', i + 2, '/', total);
      return i + 1;
    });
  }, [questions.length]);

  // ---------------------------------------------------------------------------
  // Submit — reads from refs so it always has the latest answers
  // ---------------------------------------------------------------------------
  const doSubmit = async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const completionTime = Math.round((Date.now() - startTimeRef.current) / 1000);
    const currentAnswers = answersRef.current;
    const currentAssessmentId = assessmentIdRef.current;

    console.log('[MCQ] Submitting assessment');
    console.log('[MCQ]   assessment_id:', currentAssessmentId);
    console.log('[MCQ]   role_id:', roleId);
    console.log('[MCQ]   answers:', JSON.stringify(currentAnswers));
    console.log('[MCQ]   completion_time_seconds:', completionTime);

    setSubmitting(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        console.error('[MCQ] No session at submit time');
        setSubmitting(false);
        return;
      }

      const body = {
        assessment_id: currentAssessmentId,
        role_id: roleId,
        answers: currentAnswers,
        completion_time_seconds: completionTime,
      };

      console.log('[MCQ] POST mcq-assessment body:', JSON.stringify(body));

      const res = await fetch(edgeFunctionUrl('mcq-assessment'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(body),
      });

      const data = await res.json() as { score_recorded?: boolean; message?: string; error?: string };
      console.log('[MCQ] POST response status:', res.status, '| body:', JSON.stringify(data));

      if (!res.ok) {
        console.error('[MCQ] Submit failed:', data.error);
        // Still call onComplete so the flow continues to voice assessment
        // A failed MCQ submit should not block the candidate entirely
      } else {
        console.log('[MCQ] Submit succeeded:', data.message);
      }

      console.log('[MCQ] Calling onComplete — advancing to voice assessment');
      onComplete?.(currentAssessmentId ?? undefined);
    } catch (err) {
      console.error('[MCQ] Network error during submit:', err);
      // Still advance — do not strand the candidate on a network blip
      console.log('[MCQ] Calling onComplete despite error — advancing to voice assessment');
      onComplete?.();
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
  if (!q) {
    console.warn('[MCQ] No question at index', currentIndex, '— questions.length:', questions.length);
    return <View style={styles.center}><Text style={styles.body}>No questions available.</Text></View>;
  }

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
  body: { fontSize: 15, color: '#6b7280', textAlign: 'center', lineHeight: 22, marginTop: 12 },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center' },
});
