/**
 * WelcomeScreen — one-time philosophy screen shown on first login.
 * Requirement 34.1
 *
 * Sets the emotional tone: this is a mutual match, not a job application.
 * No skip option. 10 seconds minimum read time before button appears.
 */
import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated,
} from 'react-native';

interface Props {
  onContinue: () => void;
}

export default function WelcomeScreen({ onContinue }: Props): React.JSX.Element {
  const [buttonVisible, setButtonVisible] = useState(false);
  const fadeAnim = React.useRef(new Animated.Value(0)).current;
  const buttonFade = React.useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Fade in the content
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 1200,
      useNativeDriver: true,
    }).start();

    // Show button after 10 seconds — Requirement 34.1
    const timer = setTimeout(() => {
      setButtonVisible(true);
      Animated.timing(buttonFade, {
        toValue: 1,
        duration: 600,
        useNativeDriver: true,
      }).start();
    }, 10000);

    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.content, { opacity: fadeAnim }]}>
        <Text style={styles.headline}>This is not a job application.</Text>

        <Text style={styles.body}>
          You are not being evaluated by a faceless company. You are finding your match.
        </Text>

        <Text style={styles.body}>
          You swipe on roles. They swipe on you. When it is mutual, something real happens.
        </Text>

        <Text style={styles.body}>
          If it does not match, that is not rejection. That is just not the right fit. Something better is coming.
        </Text>

        <Text style={styles.emphasis}>
          Be yourself. That is the only thing that works here.
        </Text>
      </Animated.View>

      {buttonVisible && (
        <Animated.View style={{ opacity: buttonFade, width: '100%' }}>
          <TouchableOpacity
            style={styles.button}
            onPress={onContinue}
            accessibilityRole="button"
            accessibilityLabel="Let's go"
          >
            <Text style={styles.buttonText}>Let's go</Text>
          </TouchableOpacity>
        </Animated.View>
      )}

      {!buttonVisible && (
        <View style={styles.readingIndicator}>
          <Text style={styles.readingText}>Take a moment to read this.</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111827',
    paddingHorizontal: 32,
    paddingVertical: 64,
    justifyContent: 'space-between',
  },
  content: { flex: 1, justifyContent: 'center' },
  headline: {
    fontSize: 28,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 32,
    lineHeight: 36,
  },
  body: {
    fontSize: 17,
    color: '#d1d5db',
    lineHeight: 26,
    marginBottom: 20,
  },
  emphasis: {
    fontSize: 19,
    fontWeight: '600',
    color: '#fff',
    marginTop: 12,
    lineHeight: 28,
  },
  button: {
    backgroundColor: '#fff',
    borderRadius: 12,
    paddingVertical: 18,
    alignItems: 'center',
    marginBottom: 16,
  },
  buttonText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  readingIndicator: {
    alignItems: 'center',
    paddingBottom: 16,
  },
  readingText: {
    fontSize: 13,
    color: '#6b7280',
  },
});
