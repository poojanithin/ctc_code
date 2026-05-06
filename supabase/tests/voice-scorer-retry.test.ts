/**
 * Unit tests for voice-scorer retry and failure handling.
 *
 * Tests the pure retry/failure logic using inline helper functions that mirror
 * the logic in supabase/functions/voice-scorer/index.ts, without any Deno or
 * network dependencies.
 *
 * Requirements: 4.10
 */

// ---------------------------------------------------------------------------
// Constants — mirror the values in voice-scorer/index.ts
// ---------------------------------------------------------------------------

const DEEPGRAM_RETRY_LIMIT = 3;
const JOB_MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Helpers — inline implementations of the retry/failure logic
// ---------------------------------------------------------------------------

/**
 * Simulates the Deepgram retry loop.
 * Iterates through `responses` up to `maxRetries` times.
 * Returns on the first successful response, or exhausts all retries.
 */
function simulateDeepgramRetry(
  responses: Array<{ success: boolean }>,
  maxRetries: number
): { succeeded: boolean; attemptsUsed: number } {
  for (let i = 0; i < maxRetries; i++) {
    if (responses[i]?.success) {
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

/**
 * Simulates filler word ratio calculation.
 * Mirrors calculateFillerWordRatio from voice-scorer/index.ts.
 */
function calculateFillerWordRatio(transcript: string): number {
  if (!transcript || transcript.trim().length === 0) return 0;

  const FILLER_WORDS = [
    'um', 'uh', 'er', 'ah', 'like', 'you know', 'basically',
    'actually', 'literally', 'right', 'so', 'well', 'I mean',
  ];

  const words = transcript.toLowerCase().split(/\s+/).filter(w => w.length > 0);
  const totalWords = words.length;
  if (totalWords === 0) return 0;

  let fillerCount = 0;
  const text = transcript.toLowerCase();

  for (const filler of FILLER_WORDS) {
    if (filler.includes(' ')) {
      const regex = new RegExp(`\\b${filler}\\b`, 'gi');
      const matches = text.match(regex);
      if (matches) fillerCount += matches.length;
    } else {
      for (const word of words) {
        const clean = word.replace(/[^a-z]/g, '');
        if (clean === filler) fillerCount++;
      }
    }
  }

  return Math.min(fillerCount / totalWords, 1.0);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Deepgram transcription retry logic', () => {
  it('succeeds on attempt 1 when the first response is successful', () => {
    const responses = [{ success: true }, { success: false }, { success: false }];
    const result = simulateDeepgramRetry(responses, DEEPGRAM_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(1);
  });

  it('succeeds on attempt 2 when the first response fails and the second succeeds', () => {
    const responses = [{ success: false }, { success: true }, { success: false }];
    const result = simulateDeepgramRetry(responses, DEEPGRAM_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(2);
  });

  it('succeeds on attempt 3 when the first two responses fail and the third succeeds', () => {
    const responses = [{ success: false }, { success: false }, { success: true }];
    const result = simulateDeepgramRetry(responses, DEEPGRAM_RETRY_LIMIT);
    expect(result.succeeded).toBe(true);
    expect(result.attemptsUsed).toBe(3);
  });

  it('fails after 3 attempts when all responses fail', () => {
    const responses = [{ success: false }, { success: false }, { success: false }];
    const result = simulateDeepgramRetry(responses, DEEPGRAM_RETRY_LIMIT);
    expect(result.succeeded).toBe(false);
    expect(result.attemptsUsed).toBe(3);
  });

  it('DEEPGRAM_RETRY_LIMIT constant equals 3', () => {
    expect(DEEPGRAM_RETRY_LIMIT).toBe(3);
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

describe('Filler word ratio calculation', () => {
  it('returns 0 for empty transcript', () => {
    expect(calculateFillerWordRatio('')).toBe(0);
    expect(calculateFillerWordRatio('   ')).toBe(0);
  });

  it('returns 0 for transcript with no filler words', () => {
    const transcript = 'I built a distributed system that handled ten thousand requests per second';
    expect(calculateFillerWordRatio(transcript)).toBe(0);
  });

  it('detects single-word fillers', () => {
    const transcript = 'um I um built um a system';
    const ratio = calculateFillerWordRatio(transcript);
    expect(ratio).toBeGreaterThan(0);
    // 3 fillers out of 7 words ≈ 0.43
    expect(ratio).toBeCloseTo(3 / 7, 2);
  });

  it('ratio is always between 0 and 1', () => {
    const transcript = 'um uh er ah like basically actually literally';
    const ratio = calculateFillerWordRatio(transcript);
    expect(ratio).toBeGreaterThanOrEqual(0);
    expect(ratio).toBeLessThanOrEqual(1);
  });

  it('detects multi-word fillers like "you know"', () => {
    const transcript = 'you know I think you know it works';
    const ratio = calculateFillerWordRatio(transcript);
    expect(ratio).toBeGreaterThan(0);
  });
});
