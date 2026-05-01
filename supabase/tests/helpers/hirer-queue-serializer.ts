/**
 * Minimal hirer queue serialiser.
 *
 * Represents what the hirer review API would return for a candidate entry.
 * Only the fields listed here are included in the output — demographic fields
 * and identity fields are intentionally excluded.
 *
 * Requirements: 12.2, 16.1, 16.2
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The shape of a candidate record as it might arrive from the database
 * (including any extra fields that should be stripped).
 */
export interface CandidateRecord {
  id?: string;
  role_category?: string;
  years_experience?: string;
  skills?: string[];
  what_you_want_next?: string;
  work_preference?: string;
  city?: string;
  category_fields?: Record<string, unknown>;
  profile_complete?: boolean;
  last_active_at?: string;
  // Identity fields — must never appear in hirer queue output
  last_name?: string;
  contact_email?: string;
  // Demographic fields — must never appear in hirer queue output
  photo?: string;
  age?: number | string;
  gender?: string;
  nationality?: string;
  marital_status?: string;
  // Allow arbitrary extra fields
  [key: string]: unknown;
}

/**
 * The shape of a candidate entry as returned to the hirer review queue.
 * Contains only non-identifying, non-demographic fields.
 */
export interface HirerQueueEntry {
  id: string | undefined;
  role_category: string | undefined;
  years_experience: string | undefined;
  skills: string[] | undefined;
  what_you_want_next: string | undefined;
  work_preference: string | undefined;
  city: string | undefined;
  category_fields: Record<string, unknown> | undefined;
  profile_complete: boolean | undefined;
  last_active_at: string | undefined;
}

// ---------------------------------------------------------------------------
// Serialiser
// ---------------------------------------------------------------------------

/**
 * Serialise a candidate record for the hirer review queue.
 *
 * Only includes the fields that hirers are permitted to see before a match.
 * Demographic fields (photo, age, gender, nationality, marital_status) and
 * identity fields (last_name, contact_email) are explicitly excluded by
 * constructing a new object with only the allowed keys.
 *
 * Requirements: 12.2, 16.1, 16.2
 */
export function serializeForHirerQueue(candidate: CandidateRecord): HirerQueueEntry {
  return {
    id: candidate.id,
    role_category: candidate.role_category,
    years_experience: candidate.years_experience,
    skills: candidate.skills,
    what_you_want_next: candidate.what_you_want_next,
    work_preference: candidate.work_preference,
    city: candidate.city,
    category_fields: candidate.category_fields,
    profile_complete: candidate.profile_complete,
    last_active_at: candidate.last_active_at,
  };
}
