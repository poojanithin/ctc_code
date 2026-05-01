/**
 * Node.js-compatible re-implementation of the email validation logic from
 * supabase/functions/auth-signup/email-validation.ts and constants.ts.
 *
 * The Deno edge function uses Deno-specific imports (.ts extensions, Deno globals)
 * which Jest/Node cannot resolve. This file re-implements the same pure logic
 * without any Deno dependencies so Jest can test it directly.
 *
 * Requirements: 1.1, 1.3, 9.3, 9.4
 */

// ---------------------------------------------------------------------------
// Constants (mirrored from constants.ts)
// ---------------------------------------------------------------------------

/**
 * Known disposable email domains — blocked at signup.
 * Requirements: 9.4
 */
export const DISPOSABLE_DOMAINS: string[] = [
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.biz",
  "guerrillamail.de",
  "guerrillamailblock.com",
  "throwaway.email",
  "throwam.com",
  "yopmail.com",
  "yopmail.fr",
  "sharklasers.com",
  "grr.la",
  "spam4.me",
  "trashmail.com",
  "trashmail.me",
  "trashmail.net",
  "trashmail.at",
  "trashmail.io",
  "dispostable.com",
  "fakeinbox.com",
  "mailnull.com",
  "spamgourmet.com",
  "maildrop.cc",
  "getairmail.com",
  "filzmail.com",
  "tempr.email",
  "discard.email",
  "spamherelots.com",
];

/**
 * Consumer email domains — allowed but trigger a warning for hirers.
 * Requirements: 9.4
 */
export const CONSUMER_DOMAINS: string[] = [
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "live.com",
  "msn.com",
];

// ---------------------------------------------------------------------------
// Validation logic (mirrored from email-validation.ts)
// ---------------------------------------------------------------------------

/** Basic RFC-5321-ish email format check. */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailValidationResult {
  valid: boolean;
  /** Set when the format is invalid. */
  formatError?: string;
  /** Set when the domain is on the disposable list. */
  disposableError?: string;
  /** Set when the domain is a consumer domain (warning only, not a block). */
  consumerWarning?: string;
}

/**
 * Extract the domain part of an email address (lower-cased).
 * Returns null if the email has no recognisable domain.
 */
export function extractDomain(email: string): string | null {
  const atIndex = email.lastIndexOf("@");
  if (atIndex === -1) return null;
  const domain = email.slice(atIndex + 1).toLowerCase().trim();
  return domain.length > 0 ? domain : null;
}

/**
 * Validate an email address for format, disposable-domain blocking,
 * and consumer-domain detection.
 *
 * Requirements: 9.4
 */
export function validateEmail(email: string): EmailValidationResult {
  if (!EMAIL_REGEX.test(email)) {
    return {
      valid: false,
      formatError: "Invalid email address format.",
    };
  }

  const domain = extractDomain(email);
  if (!domain) {
    return {
      valid: false,
      formatError: "Invalid email address format.",
    };
  }

  if (DISPOSABLE_DOMAINS.includes(domain)) {
    return {
      valid: false,
      disposableError: "Please use a valid work or personal email address.",
    };
  }

  const isConsumer = CONSUMER_DOMAINS.includes(domain);

  return {
    valid: true,
    consumerWarning: isConsumer
      ? "We recommend using your company email address."
      : undefined,
  };
}
