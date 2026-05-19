/**
 * AuthScreen — Signup / Login screen for the Candidate_App.
 *
 * Features:
 *  - Tab switcher: "Sign Up" / "Log In"
 *  - Email + password fields with client-side validation
 *  - "Sign Up" calls the auth-signup edge function (Requirement 1.1)
 *  - "Log In" calls Supabase Auth signInWithPassword (Requirement 1.1)
 *  - Google OAuth button via expo-auth-session (Requirement 1.2)
 *  - Privacy policy + terms of service checkbox required for signup (Requirement 19.4)
 *  - "Account already exists" error handling (Requirement 1.3)
 *
 * Requirements: 1.1, 1.2, 1.3, 19.4
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  Image,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Linking,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as AuthSession from 'expo-auth-session';
import { supabase, edgeFunctionUrl, edgeFunctionAnonHeaders } from '../lib/supabase';

// Required so the auth session can redirect back to the app after OAuth.
WebBrowser.maybeCompleteAuthSession();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
type AuthTab = 'signup' | 'login';

interface FormState {
  email: string;
  password: string;
  acceptedTerms: boolean;
}

interface FormErrors {
  email?: string;
  password?: string;
  terms?: string;
  general?: string;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmail(email: string): string | undefined {
  if (!email.trim()) return 'Email is required.';
  if (!EMAIL_REGEX.test(email.trim())) return 'Enter a valid email address.';
  return undefined;
}

function validatePassword(password: string): string | undefined {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  return undefined;
}

// ---------------------------------------------------------------------------
// AuthScreen component
// ---------------------------------------------------------------------------
export default function AuthScreen(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<AuthTab>('signup');
  const [form, setForm] = useState<FormState>({
    email: '',
    password: '',
    acceptedTerms: false,
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);

  // -------------------------------------------------------------------------
  // Field update helpers
  // -------------------------------------------------------------------------
  const setEmail = useCallback((value: string) => {
    setForm((prev) => ({ ...prev, email: value }));
    setErrors((prev) => ({ ...prev, email: undefined, general: undefined }));
  }, []);

  const setPassword = useCallback((value: string) => {
    setForm((prev) => ({ ...prev, password: value }));
    setErrors((prev) => ({ ...prev, password: undefined, general: undefined }));
  }, []);

  const toggleTerms = useCallback(() => {
    setForm((prev) => ({ ...prev, acceptedTerms: !prev.acceptedTerms }));
    setErrors((prev) => ({ ...prev, terms: undefined }));
  }, []);

  const switchTab = useCallback((tab: AuthTab) => {
    setActiveTab(tab);
    setErrors({});
  }, []);

  // -------------------------------------------------------------------------
  // Client-side validation
  // -------------------------------------------------------------------------
  function validateForm(tab: AuthTab): FormErrors {
    const errs: FormErrors = {};
    const emailErr = validateEmail(form.email);
    if (emailErr) errs.email = emailErr;
    const passwordErr = validatePassword(form.password);
    if (passwordErr) errs.password = passwordErr;
    if (tab === 'signup' && !form.acceptedTerms) {
      errs.terms = 'You must accept the Privacy Policy and Terms of Service to create an account.';
    }
    return errs;
  }

  // -------------------------------------------------------------------------
  // Sign Up — calls auth-signup edge function (Requirement 1.1, 19.4)
  // -------------------------------------------------------------------------
  const handleSignUp = useCallback(async () => {
    const errs = validateForm('signup');
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setLoading(true);
    setErrors({});

    try {
      const url = edgeFunctionUrl('auth-signup');
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...edgeFunctionAnonHeaders() },
        body: JSON.stringify({
          type: 'email',
          email: form.email.trim().toLowerCase(),
          password: form.password,
          role: 'candidate',
        }),
      });

      const data = (await response.json()) as {
        user_id?: string;
        message?: string;
        error?: string;
        warning?: string;
      };

      if (response.status === 409) {
        // Requirement 1.3 — "account already exists" error
        setErrors({
          general: 'An account with this email already exists. Try logging in instead.',
        });
        return;
      }

      if (!response.ok) {
        setErrors({ general: data.error ?? 'Sign up failed. Please try again.' });
        return;
      }

      // Account created — now sign in to get a session
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: form.email.trim().toLowerCase(),
        password: form.password,
      });

      if (signInError) {
        setErrors({ general: 'Account created but sign-in failed. Please log in.' });
      }
      // On success, the parent component observes the auth state change and
      // navigates away from this screen.
    } catch {
      setErrors({ general: 'Network error. Check your connection and try again.' });
    } finally {
      setLoading(false);
    }
  }, [form]);

  // -------------------------------------------------------------------------
  // Log In — calls Supabase Auth directly (Requirement 1.1)
  // -------------------------------------------------------------------------
  const handleLogIn = useCallback(async () => {
    const errs: FormErrors = {};
    const emailErr = validateEmail(form.email);
    if (emailErr) errs.email = emailErr;
    const passwordErr = validatePassword(form.password);
    if (passwordErr) errs.password = passwordErr;

    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setLoading(true);
    setErrors({});

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: form.email.trim().toLowerCase(),
        password: form.password,
      });

      if (error) {
        if (
          error.message.toLowerCase().includes('invalid login') ||
          error.message.toLowerCase().includes('invalid credentials') ||
          error.message.toLowerCase().includes('email not confirmed')
        ) {
          setErrors({ general: 'Incorrect email or password.' });
        } else {
          setErrors({ general: error.message });
        }
      }
      // On success, auth state change is observed by the parent.
    } catch {
      setErrors({ general: 'Network error. Check your connection and try again.' });
    } finally {
      setLoading(false);
    }
  }, [form]);

  // -------------------------------------------------------------------------
  // Google OAuth — expo-auth-session (Requirement 1.2)
  // -------------------------------------------------------------------------
  const handleGoogleOAuth = useCallback(async () => {
    if (activeTab === 'signup' && !form.acceptedTerms) {
      setErrors({ terms: 'You must accept the Privacy Policy and Terms of Service to create an account.' });
      return;
    }

    setOauthLoading(true);
    setErrors({});

    try {
      const redirectUrl = AuthSession.makeRedirectUri({
        scheme: 'cuthecrap',
        path: 'auth/callback',
      });

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          skipBrowserRedirect: true,
        },
      });

      if (error || !data.url) {
        setErrors({ general: error?.message ?? 'Google sign-in failed. Please try again.' });
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);

      if (result.type === 'success' && result.url) {
        // Extract tokens from the redirect URL and set the session
        const url = new URL(result.url);
        const accessToken = url.searchParams.get('access_token');
        const refreshToken = url.searchParams.get('refresh_token');

        if (accessToken && refreshToken) {
          const { error: sessionError } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (sessionError) {
            setErrors({ general: 'Failed to complete Google sign-in. Please try again.' });
          }
          // On success, auth state change is observed by the parent.
        } else {
          // Tokens may be in the hash fragment — handle via deep link
          const hashParams = new URLSearchParams(url.hash.replace('#', ''));
          const hashAccessToken = hashParams.get('access_token');
          const hashRefreshToken = hashParams.get('refresh_token');

          if (hashAccessToken && hashRefreshToken) {
            const { error: sessionError } = await supabase.auth.setSession({
              access_token: hashAccessToken,
              refresh_token: hashRefreshToken,
            });
            if (sessionError) {
              setErrors({ general: 'Failed to complete Google sign-in. Please try again.' });
            }
          } else {
            setErrors({ general: 'Google sign-in did not return a valid session.' });
          }
        }
      } else if (result.type === 'cancel' || result.type === 'dismiss') {
        // User cancelled — no error to show
      } else {
        setErrors({ general: 'Google sign-in was not completed.' });
      }
    } catch {
      setErrors({ general: 'Network error. Check your connection and try again.' });
    } finally {
      setOauthLoading(false);
    }
  }, [activeTab, form.acceptedTerms]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  const isSignUp = activeTab === 'signup';

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <Image
          source={require('../../assets/logo-wordmark.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityLabel="CutTheCrapp"
        />
        <Text style={styles.tagline}>Find roles without the noise.</Text>

        {/* Tab switcher */}
        <View style={styles.tabRow} accessibilityRole="tablist">
          <TouchableOpacity
            style={[styles.tab, isSignUp && styles.tabActive]}
            onPress={() => switchTab('signup')}
            testID="auth-signup-tab"
            accessibilityRole="tab"
            accessibilityLabel="Sign Up tab"
            accessibilityState={{ selected: isSignUp }}
          >
            <Text style={[styles.tabText, isSignUp && styles.tabTextActive]}>
              Sign Up
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, !isSignUp && styles.tabActive]}
            onPress={() => switchTab('login')}
            testID="auth-login-tab"
            accessibilityRole="tab"
            accessibilityLabel="Log In tab"
            accessibilityState={{ selected: !isSignUp }}
          >
            <Text style={[styles.tabText, !isSignUp && styles.tabTextActive]}>
              Log In
            </Text>
          </TouchableOpacity>
        </View>

        {/* General error banner */}
        {errors.general ? (
          <View
            style={styles.errorBanner}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.errorBannerText}>{errors.general}</Text>
          </View>
        ) : null}

        {/* Email field */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label} nativeID="emailLabel">
            Email
          </Text>
          <TextInput
            style={[styles.input, errors.email ? styles.inputError : null]}
            value={form.email}
            onChangeText={setEmail}
            testID="auth-email-input"
            placeholder="you@example.com"
            placeholderTextColor="#9ca3af"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            accessibilityLabel="Email address"
            accessibilityLabelledBy="emailLabel"
            accessibilityHint="Enter your email address"
          />
          {errors.email ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {errors.email}
            </Text>
          ) : null}
        </View>

        {/* Password field */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label} nativeID="passwordLabel">
            Password
          </Text>
          <TextInput
            style={[styles.input, errors.password ? styles.inputError : null]}
            value={form.password}
            onChangeText={setPassword}
            testID="auth-password-input"
            placeholder={isSignUp ? 'At least 8 characters' : 'Your password'}
            placeholderTextColor="#9ca3af"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            textContentType={isSignUp ? 'newPassword' : 'password'}
            accessibilityLabel="Password"
            accessibilityLabelledBy="passwordLabel"
            accessibilityHint={
              isSignUp
                ? 'Enter a password with at least 8 characters'
                : 'Enter your password'
            }
          />
          {errors.password ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {errors.password}
            </Text>
          ) : null}
        </View>

        {/* Privacy policy + ToS checkbox — signup only (Requirement 19.4) */}
        {isSignUp ? (
          <View style={styles.termsRow}>
            <TouchableOpacity
              style={[styles.checkbox, form.acceptedTerms && styles.checkboxChecked]}
              onPress={toggleTerms}
              accessibilityRole="checkbox"
              accessibilityLabel="Accept Privacy Policy and Terms of Service"
              accessibilityState={{ checked: form.acceptedTerms }}
            >
              {form.acceptedTerms ? (
                <Text style={styles.checkmark}>✓</Text>
              ) : null}
            </TouchableOpacity>

            <Text style={styles.termsText}>
              {'I accept the '}
              <Text
                style={styles.termsLink}
                onPress={() => Linking.openURL('https://cutthecrapp.me/privacy')}
                accessibilityRole="link"
                accessibilityLabel="Privacy Policy (opens in browser)"
              >
                Privacy Policy
              </Text>
              {' and '}
              <Text
                style={styles.termsLink}
                onPress={() => Linking.openURL('https://cutthecrapp.me/terms')}
                accessibilityRole="link"
                accessibilityLabel="Terms of Service (opens in browser)"
              >
                Terms of Service
              </Text>
            </Text>
          </View>
        ) : null}

        {errors.terms ? (
          <Text style={[styles.fieldError, styles.termsError]} accessibilityRole="alert">
            {errors.terms}
          </Text>
        ) : null}

        {/* Primary CTA button */}
        <TouchableOpacity
          style={[styles.primaryButton, loading && styles.buttonDisabled]}
          onPress={isSignUp ? handleSignUp : handleLogIn}
          disabled={loading}
          testID={isSignUp ? 'auth-create-account-button' : 'auth-login-button'}
          accessibilityRole="button"
          accessibilityLabel={isSignUp ? 'Create account' : 'Log in'}
          accessibilityState={{ disabled: loading, busy: loading }}
        >
          {loading ? (
            <ActivityIndicator color="#ffffff" accessibilityLabel="Loading" />
          ) : (
            <Text style={styles.primaryButtonText}>
              {isSignUp ? 'Create Account' : 'Log In'}
            </Text>
          )}
        </TouchableOpacity>

        {/* Divider */}
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>or</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Google OAuth button (Requirement 1.2) */}
        <TouchableOpacity
          style={[styles.googleButton, oauthLoading && styles.buttonDisabled]}
          onPress={handleGoogleOAuth}
          disabled={oauthLoading}
          accessibilityRole="button"
          accessibilityLabel={
            isSignUp ? 'Sign up with Google' : 'Log in with Google'
          }
          accessibilityState={{ disabled: oauthLoading, busy: oauthLoading }}
        >
          {oauthLoading ? (
            <ActivityIndicator color="#374151" accessibilityLabel="Loading" />
          ) : (
            <>
              <Text style={styles.googleIcon} aria-hidden>G</Text>
              <Text style={styles.googleButtonText}>
                {isSignUp ? 'Sign up with Google' : 'Log in with Google'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        {/* Switch tab hint */}
        <View style={styles.switchRow}>
          <Text style={styles.switchText}>
            {isSignUp ? 'Already have an account? ' : "Don't have an account? "}
          </Text>
          <TouchableOpacity
            onPress={() => switchTab(isSignUp ? 'login' : 'signup')}
            accessibilityRole="button"
            accessibilityLabel={isSignUp ? 'Switch to Log In' : 'Switch to Sign Up'}
          >
            <Text style={styles.switchLink}>
              {isSignUp ? 'Log In' : 'Sign Up'}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.legalText}>
          By using CutTheCrapp, you agree to our{' '}
          <Text style={styles.legalLink} onPress={() => Linking.openURL('https://cutthecrapp.me/terms')}>Terms of Service</Text>
          {' '}and{' '}
          <Text style={styles.legalLink} onPress={() => Linking.openURL('https://cutthecrapp.me/privacy')}>Privacy Policy</Text>.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const BRAND_COLOR = '#111827'; // near-black
const ACCENT_COLOR = '#2563eb'; // blue-600

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 64,
    paddingBottom: 40,
  },

  // Header
  logo: {
    width: 280,
    height: 66,
    alignSelf: 'center',
    marginBottom: 10,
  },
  tagline: {
    fontSize: 14,
    color: '#6b7280',
    textAlign: 'center',
    marginBottom: 32,
  },

  // Tabs
  tabRow: {
    flexDirection: 'row',
    borderRadius: 8,
    backgroundColor: '#f3f4f6',
    padding: 4,
    marginBottom: 24,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  tabActive: {
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  tabText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#6b7280',
  },
  tabTextActive: {
    color: BRAND_COLOR,
    fontWeight: '600',
  },

  // Error banner
  errorBanner: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  errorBannerText: {
    color: '#dc2626',
    fontSize: 14,
    lineHeight: 20,
  },

  // Form fields
  fieldGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    color: BRAND_COLOR,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: BRAND_COLOR,
    backgroundColor: '#ffffff',
  },
  inputError: {
    borderColor: '#dc2626',
  },
  fieldError: {
    color: '#dc2626',
    fontSize: 13,
    marginTop: 4,
  },

  // Terms checkbox
  termsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 4,
    marginTop: 4,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderWidth: 2,
    borderColor: '#d1d5db',
    borderRadius: 4,
    marginRight: 10,
    marginTop: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  checkboxChecked: {
    backgroundColor: ACCENT_COLOR,
    borderColor: ACCENT_COLOR,
  },
  checkmark: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 16,
  },
  termsText: {
    flex: 1,
    fontSize: 14,
    color: '#374151',
    lineHeight: 20,
  },
  termsLink: {
    color: ACCENT_COLOR,
    textDecorationLine: 'underline',
  },
  termsError: {
    marginBottom: 12,
  },

  // Buttons
  primaryButton: {
    backgroundColor: BRAND_COLOR,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 16,
    minHeight: 50,
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.6,
  },

  // Divider
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#e5e7eb',
  },
  dividerText: {
    marginHorizontal: 12,
    fontSize: 13,
    color: '#9ca3af',
  },

  // Google button
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    paddingVertical: 13,
    backgroundColor: '#ffffff',
    marginBottom: 24,
    minHeight: 50,
  },
  googleIcon: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ea4335',
    marginRight: 8,
  },
  googleButtonText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#374151',
  },

  // Switch tab
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  switchText: {
    fontSize: 14,
    color: '#6b7280',
  },
  switchLink: {
    fontSize: 14,
    color: ACCENT_COLOR,
    fontWeight: '600',
  },
  legalText: {
    fontSize: 11,
    color: '#9ca3af',
    textAlign: 'center',
    marginTop: 16,
    lineHeight: 16,
  },
  legalLink: {
    color: '#6b7280',
    textDecorationLine: 'underline',
  },
});
