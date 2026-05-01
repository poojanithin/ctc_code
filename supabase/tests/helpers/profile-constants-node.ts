/**
 * Node.js-compatible re-export of constants from
 * supabase/functions/profile-upsert/constants.ts.
 *
 * The Deno edge function uses Deno-specific imports (.ts extensions, Deno globals)
 * which Jest/Node cannot resolve. This file re-implements the same constants
 * without any Deno dependencies so Jest can use them directly.
 *
 * Requirements: 16.1, 2.2, 2.3, 2.4
 */

// ---------------------------------------------------------------------------
// Enum values — must match CHECK constraints in the DB schema
// ---------------------------------------------------------------------------

export const ROLE_CATEGORIES = [
  "Engineering",
  "Design",
  "Product",
  "Marketing",
  "Operations",
  "Finance",
  "Other",
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

export const YEARS_EXPERIENCE_VALUES = ["0-2", "3-5", "6-10", "10+"] as const;

export type YearsExperience = (typeof YEARS_EXPERIENCE_VALUES)[number];

export const WHAT_YOU_WANT_NEXT_VALUES = [
  "New challenge",
  "More seniority",
  "Remote work",
  "Better pay",
  "Career change",
] as const;

export type WhatYouWantNext = (typeof WHAT_YOU_WANT_NEXT_VALUES)[number];

export const WORK_PREFERENCE_VALUES = [
  "Remote",
  "Hybrid",
  "On-site",
] as const;

export type WorkPreference = (typeof WORK_PREFERENCE_VALUES)[number];

// ---------------------------------------------------------------------------
// Prohibited fields — Requirement 16.1
// Reject any request body that contains these keys.
// ---------------------------------------------------------------------------

export const PROHIBITED_FIELDS = [
  "photo",
  "age",
  "gender",
  "nationality",
  "marital_status",
] as const;

export type ProhibitedField = (typeof PROHIBITED_FIELDS)[number];

// ---------------------------------------------------------------------------
// Category-specific allowed field keys — Requirement 2.4
// Only keys listed here are permitted inside category_fields for each category.
// ---------------------------------------------------------------------------

export const CATEGORY_FIELDS: Record<RoleCategory, string[]> = {
  Engineering: ["strongest_area", "primary_language", "last_role_type"],
  Design: ["specialisation", "tools", "last_role_type"],
  Product: ["focus_area", "stage_experience"],
  Marketing: ["channel_focus", "last_role_type"],
  Operations: ["ops_focus", "last_role_type"],
  Finance: ["finance_focus", "last_role_type"],
  Other: ["focus_area", "last_role_type"],
};
