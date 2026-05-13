'use client';

import posthog from 'posthog-js';
import type { AnalyticsEventName } from './events';
import type { FeatureFlagKey } from './flags';

type UserType = 'candidate' | 'hirer' | 'admin';
type AnalyticsValue = string | number | boolean | null | undefined;
type AnalyticsProperties = Record<string, AnalyticsValue>;

const USER_PROPERTY_ALLOWLIST = new Set([
  'user_type',
  'company_id',
  'app_area',
  'role_level',
  'role_family',
]);

const EVENT_PROPERTY_ALLOWLIST = new Set([
  'user_id',
  'role_id',
  'candidate_id',
  'hirer_id',
  'company_id',
  'role_family',
  'role_level',
  'question_count',
  'assessment_duration_seconds',
  'completion_status',
  'score_band',
  'signal_level',
  'step_name',
  'source_page',
  'app_area',
  'path',
  'tab',
]);

const UUID_KEYS = new Set(['user_id', 'role_id', 'candidate_id', 'hirer_id', 'company_id']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let initialized = false;

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function configured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY && process.env.NEXT_PUBLIC_POSTHOG_HOST);
}

function ensureInitialized(): boolean {
  analytics.init();
  return initialized;
}

function isSafeValue(value: AnalyticsValue): value is string | number | boolean | null {
  return ['string', 'number', 'boolean'].includes(typeof value) || value === null;
}

function sanitizeProperties(
  properties: AnalyticsProperties | undefined,
  allowlist: Set<string>
): AnalyticsProperties {
  const clean: AnalyticsProperties = {};
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (!allowlist.has(key) || !isSafeValue(value)) continue;
    if (UUID_KEYS.has(key) && typeof value === 'string' && !UUID_PATTERN.test(value)) continue;
    clean[key] = value;
  }
  return clean;
}

export const analytics = {
  init(): void {
    if (!isBrowser() || initialized || !configured()) return;
    posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY as string, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      capture_pageview: false,
      autocapture: false,
      disable_session_recording: true,
      persistence: 'localStorage+cookie',
    });
    initialized = true;
  },

  identifyUser(
    userId: string | null | undefined,
    properties?: AnalyticsProperties & { user_type?: UserType }
  ): void {
    if (!isBrowser() || !ensureInitialized() || !userId || !UUID_PATTERN.test(userId)) return;
    posthog.identify(userId, sanitizeProperties(properties, USER_PROPERTY_ALLOWLIST));
  },

  reset(): void {
    if (!isBrowser() || !ensureInitialized()) return;
    posthog.reset();
  },

  capture(eventName: AnalyticsEventName, properties?: AnalyticsProperties): void {
    if (!isBrowser() || !ensureInitialized()) return;
    posthog.capture(eventName, sanitizeProperties(properties, EVENT_PROPERTY_ALLOWLIST));
  },

  capturePageView(properties?: AnalyticsProperties): void {
    if (!isBrowser() || !ensureInitialized()) return;
    const path = window.location.pathname;
    posthog.capture('$pageview', sanitizeProperties({ path, ...properties }, EVENT_PROPERTY_ALLOWLIST));
  },

  isFeatureEnabled(flagKey: FeatureFlagKey): boolean {
    if (!isBrowser() || !ensureInitialized()) return false;
    return posthog.isFeatureEnabled(flagKey) === true;
  },
};
