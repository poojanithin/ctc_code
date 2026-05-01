/**
 * P5 — Voice score JSON round-trip integrity
 *
 * **Validates: Requirements 22.3**
 *
 * Property: For any valid VoiceScoreOutput object, serialising to JSON and
 * deserialising SHALL produce a structurally equivalent object with all
 * required fields present and within valid ranges.
 *
 * Uses Jest + fast-check for property-based testing.
 */

import * as fc from 'fast-check';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The expected JSON output from the voice-scorer Edge Function.
 * Mirrors the VoiceScoreOutput interface in supabase/functions/voice-scorer/index.ts
 */
interface VoiceScoreOutput {
  relevance: number;      // 1-10
  clarity: number;        // 1-10
  specificity: number;    // 1-10
  overall_score: number;  // 1-10
  summary: string;        // non-empty string
  red_flags: string[];
}

// ---------------------------------------------------------------------------
// Schema validation — inline copy of the logic from voice-scorer/index.ts
// ---------------------------------------------------------------------------

/**
 * Validate that a parsed object conforms to the VoiceScoreOutput schema.
 * Returns the typed object on success, or null on failure.
 *
 * This is an inline copy of validateVoiceScoreOutput from the voice-scorer
 * Edge Function, kept here so the test has no runtime dependency on Deno.
 */
function validateVoiceScoreOutput(raw: unknown): VoiceScoreOutput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const obj = raw as Record<string, unknown>;

  // All four numeric scores must be numbers in the range [1, 10]
  for (const field of ['relevance', 'clarity', 'specificity', 'overall_score'] as const) {
    const val = obj[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 1 || val > 10) {
      return null;
    }
  }

  // summary must be a non-empty string
  if (typeof obj.summary !== 'string' || obj.summary.trim().length === 0) {
    return null;
  }

  // red_flags must be an array of strings
  if (!Array.isArray(obj.red_flags)) {
    return null;
  }
  for (const flag of obj.red_flags) {
    if (typeof flag !== 'string') {
      return null;
    }
  }

  return {
    relevance: obj.relevance as number,
    clarity: obj.clarity as number,
    specificity: obj.specificity as number,
    overall_score: obj.overall_score as number,
    summary: obj.summary as string,
    red_flags: obj.red_flags as string[],
  };
}

// ---------------------------------------------------------------------------
// Arbitrary — generates valid VoiceScoreOutput objects
// ---------------------------------------------------------------------------

const voiceScoreOutputArb: fc.Arbitrary<VoiceScoreOutput> = fc.record({
  relevance: fc.integer({ min: 1, max: 10 }),
  clarity: fc.integer({ min: 1, max: 10 }),
  specificity: fc.integer({ min: 1, max: 10 }),
  overall_score: fc.integer({ min: 1, max: 10 }),
  summary: fc.string({ minLength: 1 }),
  red_flags: fc.array(fc.string()),
});

// ---------------------------------------------------------------------------
// P5 — Voice score JSON round-trip integrity
// ---------------------------------------------------------------------------

describe('P5 — Voice score JSON round-trip integrity', () => {
  // -------------------------------------------------------------------------
  // Property test
  // -------------------------------------------------------------------------

  /**
   * Property: for any valid VoiceScoreOutput, JSON.stringify → JSON.parse
   * produces an object with all fields present and within valid ranges.
   *
   * **Validates: Requirements 22.3**
   */
  it('all fields survive JSON round-trip with valid ranges (property test)', () => {
    fc.assert(
      fc.property(voiceScoreOutputArb, (output) => {
        const roundTripped = JSON.parse(JSON.stringify(output)) as Record<string, unknown>;

        // Numeric scores must be in [1, 10]
        if (
          typeof roundTripped.relevance !== 'number' ||
          roundTripped.relevance < 1 ||
          roundTripped.relevance > 10
        ) return false;

        if (
          typeof roundTripped.clarity !== 'number' ||
          roundTripped.clarity < 1 ||
          roundTripped.clarity > 10
        ) return false;

        if (
          typeof roundTripped.specificity !== 'number' ||
          roundTripped.specificity < 1 ||
          roundTripped.specificity > 10
        ) return false;

        if (
          typeof roundTripped.overall_score !== 'number' ||
          roundTripped.overall_score < 1 ||
          roundTripped.overall_score > 10
        ) return false;

        // summary must be a non-empty string
        if (typeof roundTripped.summary !== 'string' || roundTripped.summary.length === 0) {
          return false;
        }

        // red_flags must be an array
        if (!Array.isArray(roundTripped.red_flags)) return false;

        return true;
      }),
      { numRuns: 500 },
    );
  });

  /**
   * Property: round-tripped values are deeply equal to the originals.
   *
   * **Validates: Requirements 22.3**
   */
  it('round-tripped object is deeply equal to the original (property test)', () => {
    fc.assert(
      fc.property(voiceScoreOutputArb, (output) => {
        const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

        return (
          roundTripped.relevance === output.relevance &&
          roundTripped.clarity === output.clarity &&
          roundTripped.specificity === output.specificity &&
          roundTripped.overall_score === output.overall_score &&
          roundTripped.summary === output.summary &&
          JSON.stringify(roundTripped.red_flags) === JSON.stringify(output.red_flags)
        );
      }),
      { numRuns: 500 },
    );
  });

  // -------------------------------------------------------------------------
  // Explicit round-trip tests
  // -------------------------------------------------------------------------

  it('empty red_flags array round-trips correctly', () => {
    const output: VoiceScoreOutput = {
      relevance: 7,
      clarity: 8,
      specificity: 6,
      overall_score: 7,
      summary: 'Candidate answered clearly and gave a relevant example.',
      red_flags: [],
    };

    const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

    expect(roundTripped.red_flags).toEqual([]);
    expect(Array.isArray(roundTripped.red_flags)).toBe(true);
    expect(roundTripped.red_flags).toHaveLength(0);
  });

  it('red_flags with multiple items round-trips correctly', () => {
    const output: VoiceScoreOutput = {
      relevance: 4,
      clarity: 5,
      specificity: 3,
      overall_score: 4,
      summary: 'Candidate was evasive and contradicted themselves.',
      red_flags: ['Evasive on salary expectations', 'Contradicted earlier statement', 'Incoherent closing'],
    };

    const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

    expect(roundTripped.red_flags).toEqual([
      'Evasive on salary expectations',
      'Contradicted earlier statement',
      'Incoherent closing',
    ]);
    expect(roundTripped.red_flags).toHaveLength(3);
  });

  it('all scores at minimum (1) round-trip correctly', () => {
    const output: VoiceScoreOutput = {
      relevance: 1,
      clarity: 1,
      specificity: 1,
      overall_score: 1,
      summary: 'Very poor response.',
      red_flags: ['Did not answer the question'],
    };

    const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

    expect(roundTripped.relevance).toBe(1);
    expect(roundTripped.clarity).toBe(1);
    expect(roundTripped.specificity).toBe(1);
    expect(roundTripped.overall_score).toBe(1);
  });

  it('all scores at maximum (10) round-trip correctly', () => {
    const output: VoiceScoreOutput = {
      relevance: 10,
      clarity: 10,
      specificity: 10,
      overall_score: 10,
      summary: 'Exceptional response with concrete examples and clear structure.',
      red_flags: [],
    };

    const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

    expect(roundTripped.relevance).toBe(10);
    expect(roundTripped.clarity).toBe(10);
    expect(roundTripped.specificity).toBe(10);
    expect(roundTripped.overall_score).toBe(10);
  });

  it('summary with special characters (quotes, newlines) round-trips correctly', () => {
    const output: VoiceScoreOutput = {
      relevance: 8,
      clarity: 7,
      specificity: 9,
      overall_score: 8,
      summary: 'Candidate said "I built a system that handled 10k req/s".\nThey gave a specific example.\nOverall strong answer.',
      red_flags: [],
    };

    const roundTripped = JSON.parse(JSON.stringify(output)) as VoiceScoreOutput;

    expect(roundTripped.summary).toBe(output.summary);
    expect(roundTripped.summary).toContain('"');
    expect(roundTripped.summary).toContain('\n');
  });

  // -------------------------------------------------------------------------
  // Schema validation — validateVoiceScoreOutput
  // -------------------------------------------------------------------------

  describe('validateVoiceScoreOutput', () => {
    // -----------------------------------------------------------------------
    // Accepts valid objects
    // -----------------------------------------------------------------------

    it('accepts a fully valid VoiceScoreOutput object', () => {
      const valid: VoiceScoreOutput = {
        relevance: 7,
        clarity: 8,
        specificity: 6,
        overall_score: 7,
        summary: 'Good answer with a concrete example.',
        red_flags: [],
      };

      expect(validateVoiceScoreOutput(valid)).not.toBeNull();
    });

    it('accepts a valid object with non-empty red_flags', () => {
      const valid: VoiceScoreOutput = {
        relevance: 3,
        clarity: 4,
        specificity: 2,
        overall_score: 3,
        summary: 'Weak answer with evasion.',
        red_flags: ['Evasive', 'Contradictory'],
      };

      expect(validateVoiceScoreOutput(valid)).not.toBeNull();
    });

    it('accepts boundary scores of 1 and 10', () => {
      const atMin: VoiceScoreOutput = {
        relevance: 1,
        clarity: 1,
        specificity: 1,
        overall_score: 1,
        summary: 'Minimal.',
        red_flags: [],
      };
      const atMax: VoiceScoreOutput = {
        relevance: 10,
        clarity: 10,
        specificity: 10,
        overall_score: 10,
        summary: 'Excellent.',
        red_flags: [],
      };

      expect(validateVoiceScoreOutput(atMin)).not.toBeNull();
      expect(validateVoiceScoreOutput(atMax)).not.toBeNull();
    });

    // -----------------------------------------------------------------------
    // Rejects out-of-range scores
    // -----------------------------------------------------------------------

    it('rejects relevance = 0 (below minimum)', () => {
      const invalid = { relevance: 0, clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects relevance = 11 (above maximum)', () => {
      const invalid = { relevance: 11, clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects clarity = 0 (below minimum)', () => {
      const invalid = { relevance: 5, clarity: 0, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects clarity = 11 (above maximum)', () => {
      const invalid = { relevance: 5, clarity: 11, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects specificity = 0 (below minimum)', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 0, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects specificity = 11 (above maximum)', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 11, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects overall_score = 0 (below minimum)', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 0, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects overall_score = 11 (above maximum)', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 11, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    // -----------------------------------------------------------------------
    // Rejects missing fields
    // -----------------------------------------------------------------------

    it('rejects object missing relevance', () => {
      const invalid = { clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects object missing clarity', () => {
      const invalid = { relevance: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects object missing specificity', () => {
      const invalid = { relevance: 5, clarity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects object missing overall_score', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects object missing summary', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects object missing red_flags', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, summary: 'ok' };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    // -----------------------------------------------------------------------
    // Rejects wrong types
    // -----------------------------------------------------------------------

    it('rejects relevance as string', () => {
      const invalid = { relevance: '7', clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects overall_score as null', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: null, summary: 'ok', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects red_flags as a string instead of array', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: 'none' };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects red_flags containing a non-string element', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, summary: 'ok', red_flags: ['valid', 42] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    // -----------------------------------------------------------------------
    // Rejects empty summary
    // -----------------------------------------------------------------------

    it('rejects empty string summary', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, summary: '', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    it('rejects whitespace-only summary', () => {
      const invalid = { relevance: 5, clarity: 5, specificity: 5, overall_score: 5, summary: '   ', red_flags: [] };
      expect(validateVoiceScoreOutput(invalid)).toBeNull();
    });

    // -----------------------------------------------------------------------
    // Rejects non-object inputs
    // -----------------------------------------------------------------------

    it('rejects null', () => {
      expect(validateVoiceScoreOutput(null)).toBeNull();
    });

    it('rejects an array', () => {
      expect(validateVoiceScoreOutput([])).toBeNull();
    });

    it('rejects a string', () => {
      expect(validateVoiceScoreOutput('{"relevance":5}')).toBeNull();
    });

    it('rejects a number', () => {
      expect(validateVoiceScoreOutput(42)).toBeNull();
    });
  });
});
