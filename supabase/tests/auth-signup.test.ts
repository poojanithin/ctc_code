/**
 * Unit tests for auth-signup email validation logic.
 *
 * Tests the pure validation functions re-implemented in
 * helpers/email-validation-node.ts (same logic as the Deno edge function,
 * but without Deno-specific imports so Jest can run them in Node).
 *
 * Requirements: 1.1, 1.3, 9.3, 9.4
 */

import {
  validateEmail,
  extractDomain,
  DISPOSABLE_DOMAINS,
  CONSUMER_DOMAINS,
} from "./helpers/email-validation-node";

// ---------------------------------------------------------------------------
// 1. Email format validation
// ---------------------------------------------------------------------------

describe("Email format validation", () => {
  it("accepts a standard work email", () => {
    const result = validateEmail("user@company.com");
    expect(result.valid).toBe(true);
    expect(result.formatError).toBeUndefined();
  });

  it("accepts a dotted name with a short TLD", () => {
    const result = validateEmail("first.last@corp.io");
    expect(result.valid).toBe(true);
    expect(result.formatError).toBeUndefined();
  });

  it("accepts an email with a + alias", () => {
    const result = validateEmail("user+tag@example.org");
    expect(result.valid).toBe(true);
    expect(result.formatError).toBeUndefined();
  });

  it("rejects an email with no @ symbol", () => {
    const result = validateEmail("usercompany.com");
    expect(result.valid).toBe(false);
    expect(result.formatError).toBeDefined();
  });

  it("rejects an email with no domain after @", () => {
    const result = validateEmail("user@");
    expect(result.valid).toBe(false);
    expect(result.formatError).toBeDefined();
  });

  it("rejects an email with spaces", () => {
    const result = validateEmail("user @company.com");
    expect(result.valid).toBe(false);
    expect(result.formatError).toBeDefined();
  });

  it("rejects an empty string", () => {
    const result = validateEmail("");
    expect(result.valid).toBe(false);
    expect(result.formatError).toBeDefined();
  });

  it("rejects an email with no TLD (no dot in domain)", () => {
    const result = validateEmail("user@company");
    expect(result.valid).toBe(false);
    expect(result.formatError).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 2. Disposable domain blocking
// ---------------------------------------------------------------------------

describe("Disposable domain blocking", () => {
  const knownDisposable = [
    "mailinator.com",
    "tempmail.com",
    "guerrillamail.com",
    "yopmail.com",
    "trashmail.com",
  ];

  it.each(knownDisposable)(
    "blocks %s as a disposable domain",
    (domain) => {
      const result = validateEmail(`user@${domain}`);
      expect(result.valid).toBe(false);
      expect(result.disposableError).toBeDefined();
      expect(result.formatError).toBeUndefined();
    }
  );

  it("blocks every domain in the DISPOSABLE_DOMAINS list", () => {
    for (const domain of DISPOSABLE_DOMAINS) {
      const result = validateEmail(`test@${domain}`);
      expect(result.valid).toBe(false);
      expect(result.disposableError).toBeDefined();
    }
  });

  it("does not block an unknown domain", () => {
    const result = validateEmail("user@unknowndomain.com");
    expect(result.valid).toBe(true);
    expect(result.disposableError).toBeUndefined();
  });

  it("does not block a legitimate company domain", () => {
    const result = validateEmail("alice@acmecorp.com");
    expect(result.valid).toBe(true);
    expect(result.disposableError).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 3. Consumer domain detection
// ---------------------------------------------------------------------------

describe("Consumer domain detection", () => {
  it("returns consumerWarning for gmail.com but keeps valid=true", () => {
    const result = validateEmail("user@gmail.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
    expect(result.disposableError).toBeUndefined();
  });

  it("returns consumerWarning for yahoo.com but keeps valid=true", () => {
    const result = validateEmail("user@yahoo.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
  });

  it("returns consumerWarning for hotmail.com but keeps valid=true", () => {
    const result = validateEmail("user@hotmail.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
  });

  it("returns no warning for a company domain", () => {
    const result = validateEmail("alice@company.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeUndefined();
  });

  it("returns no warning for a startup .io domain", () => {
    const result = validateEmail("bob@startup.io");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeUndefined();
  });

  it("returns consumerWarning for every domain in CONSUMER_DOMAINS", () => {
    for (const domain of CONSUMER_DOMAINS) {
      const result = validateEmail(`test@${domain}`);
      expect(result.valid).toBe(true);
      expect(result.consumerWarning).toBeDefined();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Edge cases
// ---------------------------------------------------------------------------

describe("Edge cases", () => {
  it("handles mixed-case email — domain comparison is case-insensitive", () => {
    // USER@GMAIL.COM should trigger the consumer warning just like user@gmail.com
    const result = validateEmail("USER@GMAIL.COM");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
  });

  it("handles mixed-case disposable domain — blocks regardless of case", () => {
    const result = validateEmail("USER@MAILINATOR.COM");
    expect(result.valid).toBe(false);
    expect(result.disposableError).toBeDefined();
  });

  it("does NOT block a subdomain of a disposable domain (exact match only)", () => {
    // sub.mailinator.com is NOT in the list — only mailinator.com is
    const result = validateEmail("user@sub.mailinator.com");
    expect(result.valid).toBe(true);
    expect(result.disposableError).toBeUndefined();
  });

  it("applies consumer warning to email with + alias at gmail.com", () => {
    const result = validateEmail("user+alias@gmail.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
  });

  it("applies consumer warning to email with + alias at yahoo.com", () => {
    const result = validateEmail("newsletter+unsubscribe@yahoo.com");
    expect(result.valid).toBe(true);
    expect(result.consumerWarning).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 5. extractDomain helper
// ---------------------------------------------------------------------------

describe("extractDomain", () => {
  it("extracts the domain from a standard email", () => {
    expect(extractDomain("user@example.com")).toBe("example.com");
  });

  it("lower-cases the domain", () => {
    expect(extractDomain("user@EXAMPLE.COM")).toBe("example.com");
  });

  it("returns null when there is no @ symbol", () => {
    expect(extractDomain("userexample.com")).toBeNull();
  });

  it("returns null when nothing follows @", () => {
    expect(extractDomain("user@")).toBeNull();
  });

  it("uses the last @ when multiple @ symbols are present", () => {
    // Not a valid email, but extractDomain should still handle it gracefully
    expect(extractDomain("a@b@example.com")).toBe("example.com");
  });
});
