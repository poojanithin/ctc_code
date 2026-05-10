/**
 * App.tsx — Root component for the CutTheCrap Candidate_App.
 *
 * Auth flow:
 *   - No session → AuthScreen
 *   - Session + no profile → ProfileBuilderScreen
 *   - Session + profile → Main tab navigator (Swipe, Applications, Matches, Settings)
 *
 * Also renders the ReactivationPrompt overlay when the candidate's profile
 * is inactive (Requirement 8.2).
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  SafeAreaView,
  AppState,
  AppStateStatus,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenCapture from 'expo-screen-capture';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './src/lib/supabase';
import AuthScreen from './src/screens/AuthScreen';
import ProfileBuilderScreen from './src/screens/ProfileBuilderScreen';
import CVOnboardingScreen from './src/screens/CVOnboardingScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import SwipeStackScreen from './src/screens/SwipeStackScreen';
import ActiveApplicationsScreen from './src/screens/ActiveApplicationsScreen';
import MatchesScreen from './src/screens/MatchesScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import ReactivationPrompt from './src/components/ReactivationPrompt';
import ErrorBoundary from './src/components/ErrorBoundary';
import * as Sentry from '@sentry/react-native';

Sentry.init({
  dsn: 'https://5d7b1cac20636ecbdc937996ec7b6d08@o4511336034074624.ingest.de.sentry.io/4511336089518160',

  // Adds more context data to events (IP address, cookies, user, etc.)
  // For more information, visit: https://docs.sentry.io/platforms/react-native/data-management/data-collected/
  sendDefaultPii: true,

  // Enable Logs
  enableLogs: true,

  // Configure Session Replay
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1,
  integrations: [Sentry.mobileReplayIntegration(), Sentry.feedbackIntegration()],

  // uncomment the line below to enable Spotlight (https://spotlightjs.com)
  // spotlight: __DEV__,
});

type Tab = 'swipe' | 'applications' | 'matches' | 'settings';

function AppContent(): React.JSX.Element {
  const [session, setSession] = useState<Session | null>(null);
  const [initialising, setInitialising] = useState(true);
  const [profileComplete, setProfileComplete] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('swipe');
  // When true, candidate chose "Fill manually" from CV onboarding
  const [useManualForm, setUseManualForm] = useState(false);
  // Welcome screen shown once on first login
  const [welcomeSeen, setWelcomeSeen] = useState<boolean | null>(null);

  // Prevent screenshots and screen recording on all screens
  useEffect(() => {
    ScreenCapture.preventScreenCaptureAsync();
    return () => {
      ScreenCapture.allowScreenCaptureAsync();
    };
  }, []);

  // Refresh session when app returns to foreground
  useEffect(() => {
    const handleAppStateChange = async (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        const { error } = await supabase.auth.refreshSession();
        if (error) {
          setSession(null);
          setProfileComplete(null);
        }
      }
    };
    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => subscription.remove();
  }, []);

  // Check profile completeness after login
  const checkProfile = useCallback(async (userId: string) => {
    const { data } = await supabase
      .from('candidates')
      .select('profile_complete')
      .eq('auth_user_id', userId)
      .single();
    setProfileComplete(data?.profile_complete ?? false);

    // Check if welcome screen has been seen (stored in AsyncStorage via supabase auth metadata)
    // Simple approach: use a flag in the candidates table or AsyncStorage
    // We use a local state flag — resets on app reinstall which is fine
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      // Check if this is a new session (first login) by looking at created_at
      const createdAt = new Date(session.user.created_at);
      const now = new Date();
      const isNewUser = (now.getTime() - createdAt.getTime()) < 60 * 60 * 1000; // within 1 hour
      setWelcomeSeen(!isNewUser);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      if (s) checkProfile(s.user.id);
      setInitialising(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (s) {
        checkProfile(s.user.id);
      } else {
        setProfileComplete(null);
      }
    });

    return () => subscription.unsubscribe();
  }, [checkProfile]);

  if (initialising) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading" />
      </View>
    );
  }

  if (!session) {
    return (
      <>
        <StatusBar style="dark" />
        <AuthScreen />
      </>
    );
  }

  // Profile check still loading
  if (profileComplete === null) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading profile" />
      </View>
    );
  }

  // Welcome screen — shown once on first login — Requirement 34.1
  if (welcomeSeen === false) {
    return (
      <>
        <StatusBar style="light" />
        <WelcomeScreen onContinue={() => setWelcomeSeen(true)} />
      </>
    );
  }

  // Profile not yet complete — show CV onboarding or manual form
  if (!profileComplete) {
    return (
      <>
        <StatusBar style="dark" />
        {useManualForm
          ? <ProfileBuilderScreen onComplete={() => setProfileComplete(true)} />
          : <CVOnboardingScreen
              onComplete={() => setProfileComplete(true)}
              onFillManually={() => setUseManualForm(true)}
            />
        }
      </>
    );
  }

  // Main app
  const renderScreen = () => {
    switch (activeTab) {
      case 'swipe': return <SwipeStackScreen />;
      case 'applications': return <ActiveApplicationsScreen />;
      case 'matches': return <MatchesScreen />;
      case 'settings': return <SettingsScreen onAccountDeleted={() => setSession(null)} />;
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />

      {/* Reactivation overlay — Requirement 8.2 */}
      <ReactivationPrompt />

      {/* Screen content */}
      <View style={styles.screen}>{renderScreen()}</View>

      {/* Bottom tab bar */}
      <View style={styles.tabBar} accessibilityRole="tablist">
        {(
          [
            { key: 'swipe', label: 'Roles', icon: '⚡' },
            { key: 'applications', label: 'Applied', icon: '📋' },
            { key: 'matches', label: 'Matches', icon: '✓' },
            { key: 'settings', label: 'Settings', icon: '⚙' },
          ] as Array<{ key: Tab; label: string; icon: string }>
        ).map(({ key, label, icon }) => (
          <TouchableOpacity
            key={key}
            style={[styles.tabItem, activeTab === key && styles.tabItemActive]}
            onPress={() => setActiveTab(key)}
            testID={`tab-${key}`}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: activeTab === key }}
          >
            <Text style={styles.tabIcon}>{icon}</Text>
            <Text style={[styles.tabLabel, activeTab === key && styles.tabLabelActive]}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

export default Sentry.wrap(function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  screen: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
    backgroundColor: '#fff',
    paddingBottom: 4,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    gap: 2,
  },
  tabItemActive: {},
  tabIcon: { fontSize: 20 },
  tabLabel: { fontSize: 11, color: '#9ca3af' },
  tabLabelActive: { color: '#111827', fontWeight: '600' },
});
