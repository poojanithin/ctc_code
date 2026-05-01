/**
 * P1 — No demographic data in candidate scoring path
 *
 * Validates: Requirements 16.1, 16.2, 12.2
 *
 * Two test suites:
 *
 * 1. validateProfileBody rejects prohibited fields
 *    — The profile-upsert validation layer must reject any body containing
 *      photo, age, gender, nationality, or marital_status.
 *
 * 2. Hirer queue serialiser excludes demographic fields
 *    — The hirer review queue serialiser must never include demographic or
 *      identity fields in its output, regardless of what the candidate record
 *      contains.
 *
 * Uses Jest + fast-check for property-based testing.
 */

import * as fc from "fast-check";
import { PROHIBITED_FIELDS } from "./helpers/profile-constants-node";
import { validateProfileBody } from "./helpers/profile-validation-node";
import {
  CandidateRecord,
  serializeForHirerQueue,
} from "./helpers/hirer-queue-serializer";

// ---------------------------------------------------------------------------
// Shared arbitraries
// ---------------------------------------------------------------------------

/**
 * A valid profile body that passes all validation checks except for the
 * prohibited-field check. Used as the base for injecting prohibited fields.
 */
const validProfileBodyArb = fc.record({
  first_name: fc.constantFrom("Alice", "Bob", "Charlie", "Dana"),
  last_name: fc.constantFrom("Smith", "Jones", "Lee", "Patel"),
  contact_email: fc.constantFrom(
    "alice@example.com",
    "bob@example.com",
    "charlie@example.com",
  ),
  role_category: fc.constantFrom(
    "Engineering",
    "Design",
    "Product",
    "Marketing",
    "Operations",
    "Finance",
    "Other",
  ),
  years_experience: fc.constantFrom("0-2", "3-5", "6-10", "10+"),
  skills: fc
    .array(fc.constantFrom("TypeScript", "React", "Node.js", "Python", "SQL"), {
      minLength: 1,
      maxLength: 5,
    })
    .filter((arr) => new Set(arr).size === arr.length), // deduplicate
  what_you_want_next: fc.constantFrom(
    "New challenge",
    "More seniority",
    "Remote work",
    "Better pay",
    "Career change",
  ),
  work_preference: fc.constantFrom("Remote", "Hybrid", "On-site"),
  city: fc.constantFrom("London", "Berlin", "Paris", "Amsterdam"),
  category_fields: fc.constant({}),
});

/**
 * Arbitrary that generates a non-empty subset of PROHIBITED_FIELDS.
 * Used to inject at least one prohibited field into a body.
 */
const prohibitedFieldSubsetArb = fc
  .subarray([...PROHIBITED_FIELDS], { minLength: 1 })
  .map((fields) => fields as string[]);

/**
 * Arbitrary value for a prohibited field (string, number, or null).
 */
const prohibitedFieldValueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.string(),
  fc.integer({ min: 0, max: 120 }),
  fc.constant(null),
  fc.constant(""),
);

// ---------------------------------------------------------------------------
// Suite 1 — validateProfileBody rejects prohibited fields
// ---------------------------------------------------------------------------

describe("P1 — validateProfileBody rejects prohibited fields", () => {
  /**
   * Property: for any body containing at least one of the PROHIBITED_FIELDS,
   * validateProfileBody returns valid=false with "Field not permitted: <field>".
   *
   * Validates: Requirements 16.1
   */
  it("rejects any body containing at least one prohibited field (property test)", () => {
    fc.assert(
      fc.property(
        validProfileBodyArb,
        prohibitedFieldSubsetArb,
        fc.array(prohibitedFieldValueArb, { minLength: 1, maxLength: 5 }),
        (validBody, prohibitedFields, values) => {
          // Build a body with the valid fields plus the prohibited ones
          const bodyWithProhibited: Record<string, unknown> = { ...validBody };
          prohibitedFields.forEach((field, i) => {
            bodyWithProhibited[field] = values[i % values.length];
          });

          const result = validateProfileBody(bodyWithProhibited);

          // Must be invalid
          if (result.valid !== false) return false;

          // Error message must reference one of the prohibited fields that was injected
          const errorMentionsProhibitedField = prohibitedFields.some((field) =>
            result.error.includes(`Field not permitted: ${field}`),
          );
          return errorMentionsProhibitedField;
        },
      ),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Individual prohibited field tests
  // -------------------------------------------------------------------------

  it('rejects body containing "photo"', () => {
    const body = buildValidBody({ photo: "https://example.com/photo.jpg" });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toBe("Field not permitted: photo");
    }
  });

  it('rejects body containing "age"', () => {
    const body = buildValidBody({ age: 28 });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toBe("Field not permitted: age");
    }
  });

  it('rejects body containing "gender"', () => {
    const body = buildValidBody({ gender: "female" });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toBe("Field not permitted: gender");
    }
  });

  it('rejects body containing "nationality"', () => {
    const body = buildValidBody({ nationality: "British" });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toBe("Field not permitted: nationality");
    }
  });

  it('rejects body containing "marital_status"', () => {
    const body = buildValidBody({ marital_status: "single" });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toBe("Field not permitted: marital_status");
    }
  });

  it("rejects body containing multiple prohibited fields (checks first encountered)", () => {
    const body = buildValidBody({
      photo: "https://example.com/photo.jpg",
      age: 30,
      gender: "male",
    });
    const result = validateProfileBody(body);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      // The error must reference one of the prohibited fields
      const mentionsProhibited = PROHIBITED_FIELDS.some((f) =>
        result.error.includes(`Field not permitted: ${f}`),
      );
      expect(mentionsProhibited).toBe(true);
    }
  });

  it("accepts a valid body with no prohibited fields", () => {
    const body = buildValidBody();
    const result = validateProfileBody(body);
    expect(result.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Suite 2 — Hirer queue serialiser excludes demographic fields
// ---------------------------------------------------------------------------

/**
 * The complete set of fields that must never appear in the hirer queue output.
 * Includes both identity fields and demographic fields.
 */
const FIELDS_EXCLUDED_FROM_HIRER_QUEUE = [
  "last_name",
  "contact_email",
  "photo",
  "age",
  "nationality",
  "gender",
  "marital_status",
] as const;

describe("P1 — hirer queue serialiser excludes demographic fields", () => {
  /**
   * Arbitrary that generates a candidate record with arbitrary extra fields
   * including all demographic and identity fields.
   */
  const candidateWithDemographicsArb: fc.Arbitrary<CandidateRecord> = fc.record(
    {
      // Valid candidate fields
      id: fc.uuid(),
      role_category: fc.constantFrom(
        "Engineering",
        "Design",
        "Product",
        "Marketing",
        "Operations",
        "Finance",
        "Other",
      ),
      years_experience: fc.constantFrom("0-2", "3-5", "6-10", "10+"),
      skills: fc.array(
        fc.constantFrom("TypeScript", "React", "Node.js", "Python", "SQL"),
        { minLength: 1, maxLength: 5 },
      ),
      what_you_want_next: fc.constantFrom(
        "New challenge",
        "More seniority",
        "Remote work",
        "Better pay",
        "Career change",
      ),
      work_preference: fc.constantFrom("Remote", "Hybrid", "On-site"),
      city: fc.constantFrom("London", "Berlin", "Paris", "Amsterdam"),
      category_fields: fc.constant({}),
      profile_complete: fc.boolean(),
      last_active_at: fc.date().map((d) => d.toISOString()),
      // Identity fields — must be stripped
      last_name: fc.string({ minLength: 1 }),
      contact_email: fc.emailAddress(),
      // Demographic fields — must be stripped
      photo: fc.webUrl(),
      age: fc.integer({ min: 18, max: 99 }),
      gender: fc.constantFrom("male", "female", "non-binary", "prefer not to say"),
      nationality: fc.constantFrom("British", "German", "French", "American"),
      marital_status: fc.constantFrom("single", "married", "divorced", "widowed"),
    },
    { requiredKeys: ["id"] },
  );

  /**
   * Property: for any candidate object (including demographic fields),
   * serializeForHirerQueue output must not contain any of the excluded fields.
   *
   * Validates: Requirements 16.1, 16.2, 12.2
   */
  it(
    "never includes demographic or identity fields in output (property test)",
    () => {
      fc.assert(
        fc.property(candidateWithDemographicsArb, (candidate) => {
          const output = serializeForHirerQueue(candidate);
          const outputKeys = Object.keys(output);

          const outputRecord = output as unknown as Record<string, unknown>;
          for (const field of FIELDS_EXCLUDED_FROM_HIRER_QUEUE) {
            if (outputKeys.includes(field)) {
              return false;
            }
            // Also check the value is not present (even if key exists with undefined)
            if (field in outputRecord && outputRecord[field] !== undefined) {
              return false;
            }
          }
          return true;
        }),
        { numRuns: 200 },
      );
    },
  );

  // -------------------------------------------------------------------------
  // Explicit example tests
  // -------------------------------------------------------------------------

  it("strips all demographic fields from a fully-populated candidate record", () => {
    const candidate: CandidateRecord = {
      id: "00000000-0000-0000-0000-000000000001",
      role_category: "Engineering",
      years_experience: "3-5",
      skills: ["TypeScript", "React", "Node.js"],
      what_you_want_next: "New challenge",
      work_preference: "Remote",
      city: "London",
      category_fields: { strongest_area: "backend", primary_language: "TypeScript" },
      profile_complete: true,
      last_active_at: "2024-01-15T10:00:00.000Z",
      // Identity fields
      last_name: "Smith",
      contact_email: "alice.smith@example.com",
      // Demographic fields
      photo: "https://example.com/photo.jpg",
      age: 28,
      gender: "female",
      nationality: "British",
      marital_status: "single",
    };

    const output = serializeForHirerQueue(candidate);

    // Must not contain any excluded fields
    for (const field of FIELDS_EXCLUDED_FROM_HIRER_QUEUE) {
      expect(output).not.toHaveProperty(field);
    }

    // Must contain the expected allowed fields
    expect(output.id).toBe("00000000-0000-0000-0000-000000000001");
    expect(output.role_category).toBe("Engineering");
    expect(output.years_experience).toBe("3-5");
    expect(output.skills).toEqual(["TypeScript", "React", "Node.js"]);
    expect(output.what_you_want_next).toBe("New challenge");
    expect(output.work_preference).toBe("Remote");
    expect(output.city).toBe("London");
    expect(output.profile_complete).toBe(true);
    expect(output.last_active_at).toBe("2024-01-15T10:00:00.000Z");
  });

  it("strips demographic fields even when they are null or empty string", () => {
    const candidate: CandidateRecord = {
      id: "00000000-0000-0000-0000-000000000002",
      role_category: "Design",
      years_experience: "0-2",
      skills: ["Figma"],
      what_you_want_next: "Remote work",
      work_preference: "Hybrid",
      city: "Berlin",
      category_fields: {},
      profile_complete: false,
      last_active_at: "2024-01-10T08:00:00.000Z",
      // Demographic fields with null/empty values
      photo: "",
      age: 0,
      gender: "",
      nationality: "",
      marital_status: "",
      last_name: "",
      contact_email: "",
    };

    const output = serializeForHirerQueue(candidate);

    for (const field of FIELDS_EXCLUDED_FROM_HIRER_QUEUE) {
      expect(output).not.toHaveProperty(field);
    }
  });

  it("output contains exactly the expected set of keys", () => {
    const candidate: CandidateRecord = {
      id: "00000000-0000-0000-0000-000000000003",
      role_category: "Product",
      years_experience: "6-10",
      skills: ["Product Strategy", "Roadmapping"],
      what_you_want_next: "More seniority",
      work_preference: "On-site",
      city: "Paris",
      category_fields: { focus_area: "B2B" },
      profile_complete: true,
      last_active_at: "2024-01-20T12:00:00.000Z",
      last_name: "Dupont",
      contact_email: "marie.dupont@example.com",
      photo: "https://example.com/photo.jpg",
      age: 35,
      gender: "female",
      nationality: "French",
      marital_status: "married",
    };

    const output = serializeForHirerQueue(candidate);
    const outputKeys = Object.keys(output).sort();

    const expectedKeys = [
      "id",
      "role_category",
      "years_experience",
      "skills",
      "what_you_want_next",
      "work_preference",
      "city",
      "category_fields",
      "profile_complete",
      "last_active_at",
    ].sort();

    expect(outputKeys).toEqual(expectedKeys);
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a minimal valid profile body, optionally merging extra fields.
 * The base body passes all validation checks.
 */
function buildValidBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    first_name: "Alice",
    last_name: "Smith",
    contact_email: "alice@example.com",
    role_category: "Engineering",
    years_experience: "3-5",
    skills: ["TypeScript", "React", "Node.js"],
    what_you_want_next: "New challenge",
    work_preference: "Remote",
    city: "London",
    category_fields: {},
    ...extra,
  };
}
