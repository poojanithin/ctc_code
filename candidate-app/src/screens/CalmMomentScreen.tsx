/**
 * CalmMomentScreen — breathing circle + grounding question before assessment.
 * Requirement 34.3, 34.4
 *
 * 15 seconds of breathing animation with time-of-day message.
 * Then one grounding question — stored locally only, never sent to backend.
 * Then 5-second honest disclaimer before MCQ begins.
 */
import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated, TextInput,
  KeyboardAvoidingView, Platform,
} from 'react-native';

interface Props {
  onComplete: () => void;
}

type Stage = 'breathing' | 'grounding' | 'disclaimer';

function getTimeOfDayMessage(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning. You showed up. That already says something.';
  if (hour >= 12 && hour < 17) return 'Take a breath. You have got this.';
  if (hour >= 17 && hour < 21) return 'Long day? Take a moment. This will not take long.';
  return 'Still going. Respect. Take a breath first.';
}

export default function CalmMomentScreen({ onComplete }: Props): React.JSX.Element {
  const [stage, setStage] = useState<Stage>('breathing');
  const [groundingText, setGroundingText] = useState('');
  const [disclaimerCount, setDisclaimerCount] = useState(5);
  const breathAnim = useRef(new Animated.Value(0.6)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const timeMessage = getTimeOfDayMessage();

  // Breathing animation — expands on inhale, contracts on exhale
  useEffect(() => {
    if (stage !== 'breathing') return;

    Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }).start();

    const breathCycle = () => {
      Animated.sequence([
        Animated.timing(breathAnim, { toValue: 1.0, duration: 4000, useNativeDriver: true }),
        Animated.timing(breathAnim, { toValue: 0.6, duration: 4000, useNativeDriver: true }),
      ]).start(() => breathCycle());
    };
    breathCycle();

    // Advance after 15 seconds — Requirement 34.3
    const timer = setTimeout(() => setStage('grounding'), 15000);
    return () => clearTimeout(timer);
  }, [stage]);

  // Disclaimer countdown — 5 seconds then assessment begins
  useEffect(() => {
    if (stage !== 'disclaimer') return;
    const interval = setInterval(() => {
      setDisclaimerCount((c) => {
        if (c <= 1) {
          clearInterval(interval);
          onComplete();
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [stage, onComplete]);

  // Breathing stage
  if (stage === 'breathing') {
    return (
      <Animated.View style={[styles.container, { opacity: fadeAnim }]}>
        <Text style={styles.timeMessage}>{timeMessage}</Text>

        {/* Pulsing breathing circle */}
        <View style={styles.circleContainer}>
          <Animated.View style={[styles.circleOuter, { transform: [{ scale: breathAnim }] }]}>
            <View style={styles.circleInner} />
          </Animated.View>
          <Text style={styles.breathLabel}>Breathe</Text>
        </View>

        <Text style={styles.breathSubtext}>Inhale as it grows. Exhale as it shrinks.</Text>
      </Animated.View>
    );
  }

  // Grounding question stage
  if (stage === 'grounding') {
    return (
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Text style={styles.groundingHeading}>Just for you.</Text>
        <Text style={styles.groundingQuestion}>
          What is one thing you are genuinely proud of professionally?
        </Text>
        <Text style={styles.groundingNote}>
          This is never shown to anyone. It is just for you, right now.
        </Text>

        <TextInput
          style={styles.groundingInput}
          value={groundingText}
          onChangeText={setGroundingText}
          placeholder="Take your time…"
          placeholderTextColor="#9ca3af"
          multiline
          numberOfLines={4}
          accessibilityLabel="What are you proud of professionally"
        />

        <TouchableOpacity
          style={styles.continueBtn}
          onPress={() => setStage('disclaimer')}
          accessibilityRole="button"
          accessibilityLabel="Continue to assessment"
        >
          <Text style={styles.continueBtnText}>
            {groundingText.trim() ? 'Continue' : 'Skip for now'}
          </Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  // Disclaimer stage — 5 seconds, cannot skip
  return (
    <View style={styles.container}>
      <Text style={styles.disclaimerHeading}>We are not trying to trick you.</Text>

      <Text style={styles.disclaimerBody}>
        There are no perfect answers.
      </Text>
      <Text style={styles.disclaimerBody}>
        If you do not know something, say so and tell us how you would figure it out. That is the right answer.
      </Text>
      <Text style={styles.disclaimerEmphasis}>
        We are looking for real. Not polished.
      </Text>

      <View style={styles.countdownRow}>
        <Text style={styles.countdownText}>Starting in {disclaimerCount}…</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111827',
    paddingHorizontal: 32,
    paddingVertical: 56,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Breathing stage
  timeMessage: {
    fontSize: 18,
    color: '#d1d5db',
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 48,
    fontWeight: '500',
  },
  circleContainer: {
    alignItems: 'center',
    marginBottom: 32,
  },
  circleOuter: {
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  circleInner: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  breathLabel: {
    marginTop: 20,
    fontSize: 14,
    color: '#6b7280',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },
  breathSubtext: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
  },
  // Grounding stage
  groundingHeading: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 16,
    textAlign: 'center',
  },
  groundingQuestion: {
    fontSize: 18,
    color: '#d1d5db',
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 12,
  },
  groundingNote: {
    fontSize: 13,
    color: '#6b7280',
    textAlign: 'center',
    marginBottom: 28,
  },
  groundingInput: {
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 12,
    padding: 16,
    fontSize: 15,
    color: '#fff',
    minHeight: 100,
    textAlignVertical: 'top',
    marginBottom: 24,
  },
  continueBtn: {
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingVertical: 16,
    paddingHorizontal: 40,
    alignItems: 'center',
  },
  continueBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
  },
  // Disclaimer stage
  disclaimerHeading: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
    textAlign: 'center',
    marginBottom: 28,
  },
  disclaimerBody: {
    fontSize: 17,
    color: '#d1d5db',
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 16,
  },
  disclaimerEmphasis: {
    fontSize: 19,
    fontWeight: '600',
    color: '#fff',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 48,
  },
  countdownRow: {
    alignItems: 'center',
  },
  countdownText: {
    fontSize: 14,
    color: '#6b7280',
  },
});
