/**
 * Unit tests for role-post validation logic.
 *
 * Tests the pure validation functions re-implemented in
 * helpers/role-post-validation-node.ts (same logic as the Deno edge function,
 * but without Deno-specific imports so Jest can run them in Node).
 *
 * Requirements: 10.4, 10.5, 10.6
 */

import {
  validateRolePostBody,
  computeExpiresAt,
  MCQ_QUESTIONS_MIN,
  WEEK_ONE_MAX_CHARS,
  REQUIRED_SKILLS_MAX,
  NICE_TO_HAVE_SKILLS_MAX,
  ROLE_EXPIRY_DAYS,
  UUID_REGEX,
} from "./helpers/role-post-validation-node";

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------

const VALID_UUID_1 = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const VALID_UUID_2 = "b2c3d4e5-f6a7-8901-bcde-f12345678901";
const VALID_UUID_3 = "c3d4e5f6-a7b8-9012-cdef-123456789012";
const VALID_UUID_4 = "d4e5f6a7-b8c9-0123-defa-234567890123";

/** Minimal valid body — all required fields with the smallest acceptable values. */
function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Senior Engineer",
    category: "Engineering",
    week_one: "You will onboard and ship your first feature.",
    required_skills: ["TypeScript"],
    experience_needed: "3-5",
    work_preference: "Remote",
    city: "London",
    salary_min: 60000,
    salary_max: 80000,
    team_size: "5-10",
    mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. MCQ minimum enforcement — Requirements 10.4, 10.5
// ---------------------------------------------------------------------------

describe("MCQ minimum enforcement (Requirements 10.4, 10.5)", () => {
  const MCQ_ERROR = "A minimum of 3 MCQ questions is required to post a role.";

  it("rejects 0 MCQ questions with the correct error message", () => {
    const result = validateRolePostBody(validBody({ mcq_question_ids: [] }));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe(MCQ_ERROR);
    }
  });

  it("rejects 1 MCQ question with the correct error message", () => {
    const result = validateRolePostBody(validBody({ mcq_question_ids: [VALID_UUID_1] }));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe(MCQ_ERROR);
    }
  });

  it("rejects 2 MCQ questions with the correct error message", () => {
    const result = validateRolePostBody(
      validBody({ mcq_question_ids: [VALID_UUID_1, VALID_UUID_2] })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe(MCQ_ERROR);
    }
  });

  it("accepts exactly 3 MCQ questions (minimum threshold)", () => {
    const result = validateRolePostBody(
      validBody({ mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3] })
    );
    expect(result.valid).toBe(true);
  });

  it("accepts 4 MCQ questions", () => {
    const result = validateRolePostBody(
      validBody({ mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3, VALID_UUID_4] })
    );
    expect(result.valid).toBe(true);
  });

  it("accepts 10 MCQ questions", () => {
    // Generate 10 distinct valid UUIDs
    const ids = Array.from(
      { length: 10 },
      (_, i) => `a0000000-0000-0000-0000-${String(i).padStart(12, "0")}`
    );
    const result = validateRolePostBody(validBody({ mcq_question_ids: ids }));
    expect(result.valid).toBe(true);
  });

  it(`MCQ_QUESTIONS_MIN constant equals ${MCQ_QUESTIONS_MIN}`, () => {
    expect(MCQ_QUESTIONS_MIN).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 2. Field validation
// ---------------------------------------------------------------------------

describe("Field validation", () => {
  // title
  it("rejects a missing title with 400", () => {
    const body = validBody();
    delete body.title;
    const result = validateRolePostBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  it("rejects an empty title with 400", () => {
    const result = validateRolePostBody(validBody({ title: "" }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  // category
  it("rejects an invalid category with 400", () => {
    const result = validateRolePostBody(validBody({ category: "Accounting" }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  it("accepts a valid category", () => {
    const result = validateRolePostBody(validBody({ category: "Design" }));
    expect(result.valid).toBe(true);
  });

  // week_one length boundary
  it(`accepts week_one of exactly ${WEEK_ONE_MAX_CHARS} characters`, () => {
    const result = validateRolePostBody(
      validBody({ week_one: "x".repeat(WEEK_ONE_MAX_CHARS) })
    );
    expect(result.valid).toBe(true);
  });

  it(`rejects week_one of ${WEEK_ONE_MAX_CHARS + 1} characters with 400`, () => {
    const result = validateRolePostBody(
      validBody({ week_one: "x".repeat(WEEK_ONE_MAX_CHARS + 1) })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  // required_skills boundary
  it(`accepts required_skills with ${REQUIRED_SKILLS_MAX} items`, () => {
    const skills = Array.from({ length: REQUIRED_SKILLS_MAX }, (_, i) => `Skill${i + 1}`);
    const result = validateRolePostBody(validBody({ required_skills: skills }));
    expect(result.valid).toBe(true);
  });

  it(`rejects required_skills with ${REQUIRED_SKILLS_MAX + 1} items with 400`, () => {
    const skills = Array.from({ length: REQUIRED_SKILLS_MAX + 1 }, (_, i) => `Skill${i + 1}`);
    const result = validateRolePostBody(validBody({ required_skills: skills }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  // nice_to_have_skills boundary
  it(`accepts nice_to_have_skills with ${NICE_TO_HAVE_SKILLS_MAX} items`, () => {
    const skills = Array.from(
      { length: NICE_TO_HAVE_SKILLS_MAX },
      (_, i) => `NiceSkill${i + 1}`
    );
    const result = validateRolePostBody(validBody({ nice_to_have_skills: skills }));
    expect(result.valid).toBe(true);
  });

  it(`rejects nice_to_have_skills with ${NICE_TO_HAVE_SKILLS_MAX + 1} items with 400`, () => {
    const skills = Array.from(
      { length: NICE_TO_HAVE_SKILLS_MAX + 1 },
      (_, i) => `NiceSkill${i + 1}`
    );
    const result = validateRolePostBody(validBody({ nice_to_have_skills: skills }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  // salary range
  it("rejects salary_max < salary_min with 400", () => {
    const result = validateRolePostBody(
      validBody({ salary_min: 80000, salary_max: 60000 })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  it("accepts salary_max === salary_min", () => {
    const result = validateRolePostBody(
      validBody({ salary_min: 70000, salary_max: 70000 })
    );
    expect(result.valid).toBe(true);
  });

  it("rejects salary_min = 0 with 400 (must be positive)", () => {
    const result = validateRolePostBody(
      validBody({ salary_min: 0, salary_max: 60000 })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 3. Expiry calculation — Requirement 10.6
// ---------------------------------------------------------------------------

describe("Expiry calculation (Requirement 10.6)", () => {
  it(`computeExpiresAt returns a date exactly ${ROLE_EXPIRY_DAYS} days from now (within 1 second)`, () => {
    const before = Date.now();
    const expiresAtStr = computeExpiresAt();
    const after = Date.now();

    const expiresAtMs = new Date(expiresAtStr).getTime();

    const expectedMin = before + ROLE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
    const expectedMax = after + ROLE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;

    // Allow 1 second of tolerance on each side
    expect(expiresAtMs).toBeGreaterThanOrEqual(expectedMin - 1000);
    expect(expiresAtMs).toBeLessThanOrEqual(expectedMax + 1000);
  });

  it("computeExpiresAt returns a valid ISO 8601 string", () => {
    const result = computeExpiresAt();
    expect(typeof result).toBe("string");
    expect(new Date(result).toISOString()).toBe(result);
  });

  it(`ROLE_EXPIRY_DAYS constant equals ${ROLE_EXPIRY_DAYS}`, () => {
    expect(ROLE_EXPIRY_DAYS).toBe(7);
  });
});

// ---------------------------------------------------------------------------
// 4. UUID validation — Requirement 10.5
// ---------------------------------------------------------------------------

describe("UUID validation in mcq_question_ids (Requirement 10.5)", () => {
  it("accepts a body with valid UUIDs in mcq_question_ids", () => {
    const result = validateRolePostBody(
      validBody({
        mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3],
      })
    );
    expect(result.valid).toBe(true);
  });

  it("rejects an invalid UUID string in mcq_question_ids with 400", () => {
    const result = validateRolePostBody(
      validBody({
        mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, "not-a-uuid"],
      })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toContain("not-a-uuid");
    }
  });

  it("rejects a plain integer string as a UUID", () => {
    const result = validateRolePostBody(
      validBody({
        mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, "12345"],
      })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  it("rejects a UUID missing hyphens", () => {
    const result = validateRolePostBody(
      validBody({
        mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, "a1b2c3d4e5f67890abcdef1234567890"],
      })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.status).toBe(400);
  });

  it("UUID_REGEX matches a valid lowercase UUID", () => {
    expect(UUID_REGEX.test("a1b2c3d4-e5f6-7890-abcd-ef1234567890")).toBe(true);
  });

  it("UUID_REGEX matches a valid uppercase UUID (case-insensitive)", () => {
    expect(UUID_REGEX.test("A1B2C3D4-E5F6-7890-ABCD-EF1234567890")).toBe(true);
  });

  it("UUID_REGEX rejects a string without hyphens", () => {
    expect(UUID_REGEX.test("a1b2c3d4e5f67890abcdef1234567890")).toBe(false);
  });

  it("UUID_REGEX rejects an empty string", () => {
    expect(UUID_REGEX.test("")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. Voice question validation — Requirement 4.1
// ---------------------------------------------------------------------------

describe("Voice question validation (Requirement 4.1)", () => {
  it("accepts a body without voice_question_id (field is optional in validation)", () => {
    // voice_question_id is optional at the validation layer — the UI enforces
    // it is present before submission, but the validator does not require it
    const result = validateRolePostBody(validBody());
    expect(result.valid).toBe(true);
  });

  it("accepts a body with a valid voice_question_id UUID", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: VALID_UUID_1 })
    );
    expect(result.valid).toBe(true);
  });

  it("rejects an invalid UUID string as voice_question_id with 400", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: "not-a-uuid" })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe("voice_question_id must be a valid UUID.");
    }
  });

  it("rejects a plain integer string as voice_question_id with 400", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: "12345" })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe("voice_question_id must be a valid UUID.");
    }
  });

  it("rejects a UUID missing hyphens as voice_question_id with 400", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: "a1b2c3d4e5f67890abcdef1234567890" })
    );
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.status).toBe(400);
      expect(result.error).toBe("voice_question_id must be a valid UUID.");
    }
  });

  it("accepts voice_question_id = undefined (treated as not provided)", () => {
    const body = validBody();
    delete body.voice_question_id;
    const result = validateRolePostBody(body);
    expect(result.valid).toBe(true);
  });

  it("accepts voice_question_id = null (treated as not provided)", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: null })
    );
    expect(result.valid).toBe(true);
  });

  it("preserves voice_question_id in the validated body when provided", () => {
    const result = validateRolePostBody(
      validBody({ voice_question_id: VALID_UUID_2 })
    );
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.body.voice_question_id).toBe(VALID_UUID_2);
    }
  });

  it("validated body has no voice_question_id when not provided", () => {
    const result = validateRolePostBody(validBody());
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.body.voice_question_id).toBeUndefined();
    }
  });

  it("voice_question_id validation is independent of mcq_question_ids — both valid together", () => {
    const result = validateRolePostBody(
      validBody({
        mcq_question_ids: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3],
        voice_question_id: VALID_UUID_4,
      })
    );
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.body.mcq_question_ids).toHaveLength(3);
      expect(result.body.voice_question_id).toBe(VALID_UUID_4);
    }
  });
});
