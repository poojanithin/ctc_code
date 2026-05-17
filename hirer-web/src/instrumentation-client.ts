// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: "https://fc485060fb2ed557d92c9c60cb25d2a9@o4511336034074624.ingest.de.sentry.io/4511336053342288",

  // Add optional integrations for additional features
  integrations: [Sentry.replayIntegration()],

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate: 1,
  // Enable logs to be sent to Sentry
  enableLogs: true,

  // Define how likely Replay events are sampled.
  // This sets the sample rate to be 10%. You may want this to be 100% while
  // in development and sample at a lower rate in production
  replaysSessionSampleRate: 0.1,

  // Define how likely Replay events are sampled when an error occurs.
  replaysOnErrorSampleRate: 1.0,

  // Enable sending user PII (Personally Identifiable Information)
  // DISABLED — platform must never send PII to external services
  sendDefaultPii: false,

  beforeSend(event, hint) {
    const originalException = hint.originalException;
    const message = originalException instanceof Error
      ? originalException.message
      : typeof originalException === 'string'
        ? originalException
        : event.exception?.values?.[0]?.value ?? '';

    if (message.includes("Lock broken by another request with the 'steal' option")) {
      return null;
    }

    return event;
  },
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
