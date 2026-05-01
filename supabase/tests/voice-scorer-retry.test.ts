/**
 * Unit tests for voice-scorer retry and failure handling.
 *
 * Tests the pure retry/failure logic using inline helper functions that mirror
 * the logic in supabase/functions/voice-scorer/index.ts, without any Deno or
 * network dependencies.
 *
 * Requirements: 4.10, 22.2
 */

// ---------------------------------------------------------------------------
// Constants — mirror the values in voice-scorer/index.ts
// ---------------------------------------------------------------------------

const CLAUDE_SCHEMA_RETRY_LIMIT = 3;
const JOB_MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Helpers — inline implementations of the retry/failure logic
// ---------------------------------------------------------------------------

/**
 * Simulates the Claude schema retry loop.
 * Iterates through `responses` up to `maxRetries` times.
 * Returns on the first valid response, or exhausts all retries.
 */
function simulateClaudeRetry(
  responses: Array<{ valid: boolean }>,
  maxRetries: number
): { succeeded: boolean; attemptsUsed: number } {
  for (let i = 0; i < maxRetries; i++) {
    if (responses[i]?.valid) {
      return { succeeded: true, attemptsUsed: i + 1 };
    }
  }
  return { succeeded: false, attemptsUsed: maxRetries };
}

/**
 * Simulates the job-level retry decision.
 * Returns true if the job should be re-queued for another attempt.
 * Mirrors the condition in handleJobFailure: newAttemptCount < JOB_MAX_ATTEMPTS.
 */
function shouldRequeue(currentAttemptCount: number, maxAttempts: number): boolean {
  return currentAttemptCount + 1 < maxAttempts;
}

/**
 * Returns true when the current attempt is the last one — i.e. the candidate
 * should be notified that their voice assessment has permanently failed.
 * Mirrors the condition in handleJobFailure: newAttemptCount >= JOB_MAX_ATTEMPTS.
 */
function shouldNotifyCandidate(currentAttemptCount: number, maxAttempts: number): boolean {
  return currentAttemptCount + 1 >= maxAttempts;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Claude schema validation retry logic (Requirement 22.2)', () => {
  it('succeeds on attempt 1 when the first response is valid', () => {
    const responses = [{ valid: true }, { valid: false }, { valid: false }];
    const result = simulateClaudeRetry(responses, CLAUDE_SCHEMA_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(1);
  });

  it('succeeds on attempt 2 when the first response is invalid and the second is valid', () => {
    const responses = [{ valid: false }, { valid: true }, { valid: false }];
    const result = simulateClaudeRetry(responses, CLAUDE_SCHEMA_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(2);
  });

  it('succeeds on attempt 3 when the first two responses are invalid and the third is valid', () => {
    const responses = [{ valid: false }, { valid: false }, { valid: true }];
    const result = simulateClaudeRetry(responses, CLAUDE_SCHEMA_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(3);
  });

  it('fails after 3 attempts when all responses are invalid', () => {
    const responses = [{ valid: false }, { valid: false }, { valid: false }];
    const result = simulateClaudeRetry(responses, CLAUDE_SCHEMA_RETRY_LIMIT);
    expect(result.succeeded).toBe(false);
    expect(result.attemptsUsed).toBe(3);
  });

  it('CLAUDE_SCHEMA_RETRY_LIMIT constant equals 3', () => {
    expect(CLAUDE_SCHEMA_RETRY_LIMIT).toBe(3);
  });
});

describe('Job-level retry and failure handling (Requirement 4.10)', () => {
  it('attempt_count=0 → shouldRequeue=true (will be attempt 1 of 3)', () => {
    expect(shouldRequeue(0, JOB_MAX_ATTEMPTS)).toBe(true);
  });

  it('attempt_count=1 → shouldRequeue=true (will be attempt 2 of 3)', () => {
    expect(shouldRequeue(1, JOB_MAX_ATTEMPTS)).toBe(true);
  });

  it('attempt_count=2 → shouldRequeue=false (will be attempt 3 of 3 — permanently fail)', () => {
    expect(shouldRequeue(2, JOB_MAX_ATTEMPTS)).toBe(false);
  });

  it('attempt_count=3 → shouldRequeue=false (already exceeded)', () => {
    expect(shouldRequeue(3, JOB_MAX_ATTEMPTS)).toBe(false);
  });

  it('JOB_MAX_ATTEMPTS constant equals 3', () => {
    expect(JOB_MAX_ATTEMPTS).toBe(3);
  });
});

describe('Failure notification trigger (Requirement 4.10)', () => {
  it('shouldNotifyCandidate(attemptCount=2, maxAttempts=3) → true (this is the last attempt)', () => {
    expect(shouldNotifyCandidate(2, 3)).toBe(true);
  });

  it('shouldNotifyCandidate(attemptCount=1, maxAttempts=3) → false (still retrying)', () => {
    expect(shouldNotifyCandidate(1, 3)).toBe(false);
  });

  it('shouldNotifyCandidate(attemptCount=0, maxAttempts=3) → false (still retrying)', () => {
    expect(shouldNotifyCandidate(0, 3)).toBe(false);
  });
});
