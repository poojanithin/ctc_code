# Implementation Plan: CutTheCrap Hiring Platform

## Overview

Incremental implementation of the CutTheCrap two-sided hiring platform. Tasks are ordered to build the data layer first, then backend edge functions, then both client apps, wiring everything together at each stage. The stack is Supabase (PostgreSQL + Auth + Storage + Realtime + Edge Functions), Next.js (Hirer_Web), and React Native/Expo (Candidate_App).

## Tasks

- [x] 1. Database schema, RLS, and seed data
  - [x] 1.1 Create PostgreSQL migration with all tables
    - Write the full schema migration: `candidates`, `candidate_identity`, `hirers`, `roles`, `question_bank`, `role_questions`, `voice_questions`, `role_voice_questions`, `applications`, `assessments`, `voice_score_jobs`, `matches`, `review_queue`, `audit_logs`, `push_tokens`
    - Include all CHECK constraints (array lengths, enum values, char limits)
    - Include all foreign keys and UNIQUE constraints
    - _Requirements: 2.7, 10.1, 13.1, 16.1, 17.1, 21.3_

  - [x] 1.2 Write RLS policies for every table
    - Enable RLS on all tables
    - Implement candidate policies (own-row read/write on `candidates`, `assessments`, `applications`, `matches`, `push_tokens`)
    - Implement hirer policies (own-row read/write on `hirers`, `roles`, `question_bank`, `voice_questions`, `role_questions`, `role_voice_questions`; read-only on `review_queue` and `applications` for own roles)
    - Implement the `candidate_identity` join guard function (only returns data when `applications.matched = true`)
    - Block direct access to `voice_score_jobs` and `audit_logs` for non-service roles
    - _Requirements: 17.1, 17.2, 17.3, 17.4_

  - [x]* 1.3 Write property test for array constraint enforcement (P8)
    - **Property 8: Role array constraints are database-enforced**
    - **Validates: Requirements 2.1 (skills max 5), 10.1 (required_skills max 8, nice_to_have max 4)**
    - Generate oversized arrays for `candidates.skills`, `roles.required_skills`, `roles.nice_to_have_skills` and assert each INSERT/UPDATE throws a check constraint error

  - [x] 1.4 Configure database webhook to trigger voice scorer
    - Replace pg_cron + pg_net polling with a Supabase database webhook on `voice_score_jobs` INSERT events
    - Configure the webhook to call the `voice-scorer` Edge Function URL with the new job's `id` as the payload
    - This avoids pg_net availability issues and eliminates constant DB polling on free/pro tiers
    - _Requirements: 4.3, 4.10_

- [x] 2. Supabase Auth and signup edge functions
  - [x] 2.1 Implement `auth-signup` edge function
    - Validate email format and block known disposable domains (mailinator, tempmail, guerrillamail)
    - Warn (but allow) consumer domains (gmail, yahoo, hotmail)
    - Create Supabase Auth user; on first Google OAuth login, return a flag prompting for company details
    - _Requirements: 1.1, 1.2, 1.3, 9.1, 9.2, 9.3, 9.4_

  - [x] 2.2 Implement JWT config and session management
    - Set JWT max expiry to 1 hour in Supabase Auth config
    - Implement refresh token rotation on each use
    - Implement session invalidation on logout
    - _Requirements: 1.4, 1.5_

  - [x]* 2.3 Write unit tests for `auth-signup`
    - Test disposable domain blocking, duplicate email rejection, valid signup success
    - _Requirements: 1.1, 1.3, 9.3, 9.4_

- [x] 3. Candidate profile edge function and identity isolation
  - [x] 3.1 Implement `profile-upsert` edge function
    - Validate all required structured fields (role_category enum, years_experience enum, skills array 1–5, work_preference enum)
    - Reject any attempt to include photo, age, gender, nationality, or marital_status fields
    - Write first_name + structured fields to `candidates`; write last_name + contact_email to `candidate_identity`
    - Set `profile_complete = true` when all required fields are present
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 16.1_

  - [x]* 3.2 Write property test for demographic field exclusion (P1)
    - **Property 1: No demographic data in candidate scoring path**
    - **Validates: Requirements 16.1, 16.2, 12.2**
    - Generate arbitrary candidate records, run through the hirer queue serialiser, assert `last_name`, `contact_email`, `photo`, `age`, `nationality`, `gender`, `marital_status` are absent from output

- [x] 4. Hirer role posting and question bank edge functions
  - [x] 4.1 Implement `role-post` edge function
    - Validate all structured role fields; enforce `week_one` max 280 chars
    - Enforce minimum 3 MCQ questions attached before accepting submission
    - Set `expires_at = posted_at + 7 days`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [x] 4.2 Implement question bank CRUD operations
    - Create/update/delete MCQ questions in `question_bank`; auto-save new questions created during role posting
    - Propagate edits to future assessments only (do not mutate completed assessment records)
    - Warn before deleting a question attached to an active role
    - Create/update/delete voice questions in `voice_questions`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5_

  - [x] 4.3 Implement role expiry cron job
    - Write a pg_cron or Edge Function scheduled job that sets `is_active = false` on roles where `expires_at < now()`
    - Remove expired roles from candidate swipe stacks (filter in `review_queue` queries)
    - _Requirements: 10.7_

  - [x]* 4.4 Write unit tests for `role-post` validation
    - Test MCQ minimum enforcement, field validation, expiry calculation
    - _Requirements: 10.4, 10.5, 10.6_

- [x] 5. MCQ assessment edge function
  - [x] 5.1 Implement MCQ assessment serving and submission
    - Serve up to 10 questions from the role's `question_bank` (all if fewer than 10)
    - Accept MCQ submission: calculate score as percentage, store in `assessments.mcq_score`
    - Enforce 1 attempt per candidate per role (rate limit + DB unique constraint)
    - Expose score to hirer; never return score to candidate
    - _Requirements: 3.1, 3.7, 3.8, 18.1_

  - [x] 5.2 Implement tab-flag and speed-flag logic
    - Increment `tab_flag_count` on each focus-loss event; invalidate assessment at count = 3
    - Flag assessment as `speed_flagged = true` when total completion time < 180 seconds
    - _Requirements: 3.5, 3.6, 18.5_

  - [x] 5.3 Write property test for MCQ speed flag threshold (P7)
    - **Property 7: MCQ speed flag threshold is consistent**
    - **Validates: Requirements 18.5**
    - Generate arbitrary completion times; assert `speed_flagged = true` iff `completionTimeSeconds < 180`

  - [x]* 5.4 Write unit tests for tab-flag invalidation
    - Test that assessment is invalidated exactly at flag count 3, not before
    - _Requirements: 3.5, 3.6_

- [x] 6. Voice assessment pipeline
  - [x] 6.1 Implement `voice-upload` edge function
    - Validate file type (audio only; reject all other MIME types)
    - Upload audio to Supabase Storage
    - Insert a `voice_score_jobs` row with `status = 'queued'`
    - Return `{ job_id, status: 'queued' }` with HTTP 202
    - _Requirements: 4.3, 18.3_

  - [x] 6.2 Implement `voice-scorer` edge function
    - On invocation, immediately set `voice_score_jobs.status = 'processing'` and `started_at = now()` before any external API calls — prevents double-pickup if the webhook fires twice
    - Set a 25-second wall-clock timeout on the combined Whisper + Claude chain; if exceeded, set `status = 'failed'`, increment `attempt_count`, and re-queue (set back to `'queued'`) if `attempt_count < 3`
    - Fetch audio from Storage, call Whisper API for transcription
    - Call Claude API with anti-bias prompt ("Score content only. Do not infer gender, accent, nationality, or background")
    - Validate Claude response against `VoiceScoreOutput` JSON schema; retry up to 3 times on schema mismatch
    - Store score + summary in `assessments`; delete audio file and transcript after scoring
    - Mark job `completed` or `failed` (after 3 attempts); notify candidate on failure
    - _Requirements: 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 16.4, 22.1, 22.2_

  - [x]* 6.3 Write property test for voice score round-trip integrity (P5)
    - **Property 5: Voice score JSON round-trip integrity**
    - **Validates: Requirements 22.3**
    - Generate arbitrary `VoiceScoreOutput` objects; serialise to JSON and deserialise; assert all fields present and within valid ranges (scores 1–10, summary is string, red_flags is array)

  - [x]* 6.4 Write unit tests for `voice-scorer` retry and failure handling
    - Test schema validation rejection, retry count enforcement, failure notification trigger
    - _Requirements: 4.10, 22.2_

- [x] 7. Assessment gate and matching engine
  - [x] 7.1 Implement assessment gate enforcement
    - Write the gate check: `is_complete = true AND is_valid = true` required before candidate enters `review_queue`
    - Update `assessments.is_complete` and `assessments.is_valid` when both MCQ and voice are done and valid
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 7.2 Implement `matching-engine` edge function
    - Eligibility check: role_category match, ≥3 skills overlap, work preference compatibility, location compatibility, experience within 1 band, assessment gate passed
    - Ranking formula: `skills_overlap * 0.35 + mcq_score_norm * 0.25 + voice_score_norm * 0.20 + selectivity * 0.10 + completeness * 0.05 + recency * 0.05`
    - Cap `review_queue` at top 30 per role
    - Log every eligibility check and ranking score components to `audit_logs`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 16.5_

  - [x]* 7.3 Write property test for assessment gate invariant (P2)
    - **Property 2: Assessment gate is never bypassed**
    - **Validates: Requirements 5.1, 5.2**
    - For arbitrary `review_queue` entries, assert a corresponding `assessments` row exists with `is_complete = true AND is_valid = true`

  - [x] 7.4 Implement selectivity score calculation
    - Compute `selectivity_score = 1 - (candidate_yes_count / total_roles_seen)` and store in `review_queue`
    - _Requirements: 13.2_

  - [x]* 7.5 Write property test for selectivity score monotonicity (P6)
    - **Property 6: Selectivity score is monotonically correct**
    - **Validates: Requirements 13.2**
    - Generate candidate pairs where A has lower yes-ratio than B; assert `selectivityScore(A) > selectivityScore(B)`

- [x] 8. Checkpoint — core backend complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Candidate swipe and application management
  - [x] 9.1 Implement `swipe-candidate` edge function
    - Record `candidate_yes` or `candidate_no` in `applications`
    - Enforce 5 active application limit; return 429 with slot-limit message when exceeded
    - Trigger matching engine update on `candidate_yes`
    - Log swipe to `audit_logs`
    - _Requirements: 6.3, 6.4, 6.6, 6.7, 21.1_

  - [x]* 9.2 Write property test for application slot limit (P3)
    - **Property 3: Application slot limit is never exceeded**
    - **Validates: Requirements 6.6, 6.7**
    - For arbitrary candidate IDs, assert count of `applications` with `status = 'pending'` never exceeds 5

  - [x] 9.3 Implement application expiry job
    - Write a scheduled job that sets `status = 'expired'` on applications where `expires_at < now()` and `status = 'pending'`
    - _Requirements: 6.8_

  - [x] 9.4 Implement `application-withdraw` edge function
    - Set `status = 'withdrawn'` on the specified application, remove candidate from `review_queue` for that role, free the application slot
    - Block withdrawal if `applications.matched = true`; return a 409 with a clear error message
    - Log withdrawal to `audit_logs`
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [x] 9.5 Implement `account-delete` edge function
    - Hard-delete candidate profile, assessments, applications, and identity records
    - Anonymise any existing match records; schedule permanent deletion of anonymised matches after 30 days
    - This is a separate function from `application-withdraw` — different risk profile, different confirmation flow
    - _Requirements: 19.1, 19.2_

- [x] 10. Hirer decision and mutual match flow
  - [x] 10.1 Implement `hirer-decision` edge function
    - Record `hirer_yes` or `hirer_no` on the application
    - Check for mutual match (`candidate_yes AND hirer_yes`); if matched, insert `matches` row and set `applications.matched = true`
    - Join `candidate_identity` (only when `matched = true`) to build `HirerMatchReveal` payload
    - Broadcast Supabase Realtime event on match
    - Log hirer decision to `audit_logs`
    - _Requirements: 14.1, 14.4, 14.5, 17.4, 21.1_

  - [x]* 10.2 Write property test for identity reveal guard (P4)
    - **Property 4: Identity is never revealed before match**
    - **Validates: Requirements 14.4, 17.4**
    - For arbitrary unmatched applications, call the hirer candidate queue API and assert `last_name` and `contact_email` are absent from every candidate object in the response

  - [x] 10.3 Implement `notification-worker` edge function
    - Send Expo push notification to candidate on match: "You matched with a company — check matches."
    - Send SendGrid email to hirer on match with full match details
    - Send Expo push to candidate 24 hours before application expiry: "Application expires in 24 hours."
    - Send Expo push to candidate when a new role matches their profile: "New role matched your profile."
    - _Requirements: 15.1, 15.2, 15.3, 15.4_

  - [x] 10.4 Implement `audit-logger` utility
    - Write the shared `appendAuditLog(entry: AuditLogEntry)` utility used by all edge functions
    - Set `expires_at = timestamp + 90 days` on every entry
    - _Requirements: 21.1, 21.2, 21.3, 16.5_

- [x] 11. Candidate_App — auth and profile screens
  - [x] 11.1 Implement Signup / Login screen
    - Email + password form with validation; Google OAuth button
    - Call `auth-signup` edge function; handle "account already exists" error
    - Require privacy policy and terms of service acceptance before account creation
    - _Requirements: 1.1, 1.2, 1.3, 19.4_

  - [x] 11.2 Implement Profile Builder screen
    - Structured form: first name, role category (dropdown), years of experience (dropdown), skills (tag select, max 5), "what you want next" (tag select), work preference (dropdown), city
    - Category-specific fields (2–3 dropdowns/tag selects based on selected category)
    - Optional link fields: portfolio URL, GitHub URL, LinkedIn URL
    - No photo, CV, nationality, age, gender, or marital status fields
    - Highlight missing required fields on submit; call `profile-upsert`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8_

  - [x] 11.3 Implement Settings / Profile screen with account deletion
    - Edit profile (calls `profile-upsert`)
    - One-tap account deletion accessible from this screen; calls `account-delete` (separate from application withdrawal)
    - _Requirements: 19.3_

- [x] 12. Candidate_App — assessment screens
  - [x] 12.1 Implement MCQ Assessment screen
    - Display question card with 4 answer options (MCQ format, zero free text)
    - Visible 90-second countdown timer per question, cannot be paused
    - Auto-advance on timer expiry, recording no answer
    - Detect tab/app-background events and report to backend (tab flag increment)
    - Submit completed answers to MCQ edge function
    - _Requirements: 3.2, 3.3, 3.4, 3.5_

  - [x] 12.2 Implement Voice Assessment screen
    - Display role-specific voice question
    - Record button with 60-second maximum duration enforcement
    - Upload audio via `voice-upload` edge function; show "processing" state while job is queued
    - _Requirements: 4.1, 4.2, 4.3_

- [x] 13. Candidate_App — swipe stack and applications
  - [x] 13.1 Implement Swipe Stack screen
    - Display role cards showing: role title, company size, work preference, city, salary range, required skills, "what you'll do in week one"
    - Do NOT display company name before match
    - Tap to flip card for additional details
    - Physics-based swipe animation at 60 fps; load each new card within 500ms
    - Call `swipe-candidate` on swipe; show slot-limit message when at 5 active applications
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.9, 6.10_

  - [x] 13.2 Implement Active Applications screen
    - List active applications with "Withdraw" action per item
    - Call withdrawal endpoint; disable Withdraw for matched applications
    - _Requirements: 7.1, 7.2, 7.3_

  - [x] 13.3 Implement Matches screen with realtime subscription
    - Subscribe to Supabase Realtime match events
    - Display match reveal cards: company name, role title, hirer contact email, message "You matched. Reach out directly."
    - Register and store Expo push token in `push_tokens`
    - _Requirements: 14.2, 15.1_

  - [x] 13.4 Implement candidate profile reactivation prompt
    - On app open, check `is_active`; if false, display reactivation prompt with one-tap reactivation
    - Call backend to set `is_active = true` and update `last_active_at`
    - _Requirements: 8.2, 8.3_

- [x] 14. Hirer_Web — auth and dashboard
  - [x] 14.1 Implement Signup / Login page
    - Email + password form; Google OAuth button
    - On first Google OAuth login, prompt for company name, company size, industry
    - Handle "account already exists" error
    - _Requirements: 9.1, 9.2, 9.3_

  - [x] 14.2 Implement Active Roles Dashboard page
    - List active roles: title, posted date, expiry date, candidates reviewed count, matches count
    - "Repost" button (resets expiry to now + 7 days); "Archive" button (deactivates role)
    - _Requirements: 20.1, 20.2, 20.3_

- [x] 15. Hirer_Web — role posting and question bank
  - [x] 15.1 Implement Role Posting page
    - Structured form with all required fields (no free text areas, no copy-paste description)
    - `week_one` field with 280-character limit enforced in UI
    - Required skills tag select (max 8); nice-to-have tag select (max 4)
    - MCQ question attachment (minimum 3 required); block submission with message if fewer than 3
    - Submit calls `role-post` edge function
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x] 15.2 Implement Question Bank page
    - Table view: question text, tag, roles-using count, edit/delete actions
    - Filter and search by tag
    - Create/edit form: question text, 4 options (A–D), correct answer, tag
    - Warn before deleting a question attached to an active role
    - _Requirements: 11.1, 11.2, 11.5, 11.6_

- [x] 16. Hirer_Web — candidate review and match reveal
  - [x] 16.1 Implement Candidate Review page
    - Single candidate card centered on screen: skills match strength, top 5 skills, years of experience, city, work preference, MCQ score %, voice AI summary, short answer responses
    - No candidate name, photo, nationality, age, or gender displayed
    - Right arrow key → `hirer_yes`; left arrow key → `hirer_no`; advance to next card
    - "X reviewed today" counter in top right
    - "You've reviewed all candidates for this role." message when queue is empty
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_

  - [x] 16.2 Implement Match Reveal page with realtime subscription
    - Subscribe to Supabase Realtime match events
    - Display full match details: candidate full name, contact email, links, skills, MCQ score breakdown, voice summary, short answer responses, message "You matched. Take it from here."
    - _Requirements: 14.3, 14.4_

- [x] 17. Candidate profile auto-deactivation and background jobs
  - [x] 17.1 Implement 30-day inactivity deactivation job
    - Write a scheduled job that sets `is_active = false` and removes from all `review_queue` rows for candidates where `last_active_at < now() - 30 days`
    - On deactivation, trigger a push notification to the candidate: "Your profile is inactive. Tap to reactivate."
    - _Requirements: 8.1, 15.1_

  - [x] 17.2 Implement role expiry notification to hirer
    - When a role's `expires_at` is reached and `is_active` is set to `false` (by the job in task 4.3), send an email to the hirer: "Your role [title] has expired. Repost to keep receiving candidates."
    - _Requirements: 10.7_

- [x] 18. API security and rate limiting
  - [x] 18.1 Implement rate limiting middleware for all edge functions
    - Voice upload: 5 req/hour/candidate
    - Candidate swipe: 50 req/hour/candidate
    - Hirer decision: 200 req/hour/hirer
    - MCQ submission: 1 attempt/candidate/role
    - _Requirements: 18.1_

  - [x] 18.2 Implement server-side input validation across all edge functions
    - Validate all inputs before processing; reject malformed requests with 400
    - Ensure all API keys (Claude, Whisper) are read from server-side environment variables only
    - Enforce HTTPS + HSTS headers
    - _Requirements: 18.2, 18.4, 23.3_

- [x] 19. Final checkpoint — full integration
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP — **except P4 (task 10.2, identity reveal guard), which must be run before any hirer-facing API goes live. A failure here means personal data leaks to hirers before a match.**
- Each task references specific requirements for traceability
- Property tests (P1–P8) validate the correctness invariants defined in the design document
- The `candidate_identity` join guard (task 1.2) is the single most critical security control — it must be implemented and tested before any hirer-facing API goes live
- `application-withdraw` (task 9.4) and `account-delete` (task 9.5) are intentionally separate edge functions — do not merge them
- All API keys must remain server-side only; never reference them in client code
