import { CONSUMER_DOMAINS, DISPOSABLE_DOMAINS } from "./constants.ts";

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
      disposableError:
        "Please use a valid work or personal email address.",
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
