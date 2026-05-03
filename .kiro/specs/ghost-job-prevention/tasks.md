# Implementation Tasks: Ghost Job Prevention

## Task 1: Database Migration

- [x] 1.1 Create migration file `supabase/migrations/20240026000000_ghost_job_prevention.sql`
  - [x] 1.1.1 Add columns to `roles` table: `repost_cooldown_until` (TIMESTAMPTZ), `ghost_job_suspected` (BOOLEAN DEFAULT false), `ghost_job_flagged_at` (TIMESTAMPTZ), `review_rate` (NUMERIC(5,2)), `last_hirer_review_at` (TIMESTAMPTZ), `auto_archived` (BOOLEAN DEFAULT false), `auto_archived_reason` (TEXT)
  - [x] 1.1.2 Add columns to `hirers` table: `accountability_score` (NUMERIC(5,2) DEFAULT 100), `last_login_at` (TIMESTAMPTZ), `total_roles_posted` (INTEGER DEFAULT 0), `total_candidates_reviewed` (INTEGER DEFAULT 0), `ghost_job_flag_count` (INTEGER DEFAULT 0)
  - [x] 1.1.3 Create `platform_config` table with columns: `id` (UUID PK), `key` (TEXT UNIQUE), `value` (JSONB DEFAULT '{}'), `updated_at` (TIMESTAMPTZ DEFAULT now())
  - [x] 1.1.4 Insert initial platform_config row: `{ key: 'ghost_job_pilot_mode', value: 'true' }`
  - [x] 1.1.5 Add partial indexes: `idx_roles_ghost_job_suspected` (WHERE ghost_job_suspected = true), `idx_roles_auto_archived` (WHERE auto_archived = true), `idx_roles_last_hirer_review_at`, `idx_hirers_last_login_at`, `idx_hirers_accountability_score`, `idx_platform_config_key` (unique)
  - [x] 1.1.6 Register pg_cron jobs: `ghost_job_monitor` (every 6 hours), `repost_cooldown_checker` (every hour), `review_rate_calculator` (daily at 3 AM)

## Task 2: Pure Logic Modules (Testable with PBT)

- [x] 2.1 Create `supabase/functions/_shared/ghost-job-logic.ts` with pure computation functions
  - [x] 2.1.1 Implement `computeExpiresAt(postedAt: Date): Date` — returns postedAt + 7 days exactly
  - [x] 2.1.2 Implement `computeRepostCooldownUntil(expiresAt: Date): Date` — returns expiresAt + 24 hours
  - [x] 2.1.3 Implement `isRepostAllowed(repostCount: number, cooldownUntil: Date | null, now: Date): { allowed: boolean; reason?: string }` — checks count < 3 and cooldown elapsed
  - [x] 2.1.4 Implement `countUnreviewedCandidates(queue: Array<{ hirer_reviewed: boolean; is_complete: boolean; is_valid: boolean }>): number` — filters by hirer_reviewed=false AND is_complete=true AND is_valid=true
  - [x] 2.1.5 Implement `computeAccountabilityScore(metrics: { ghost_job_flag_count: number; repost_without_review_count: number; review_rate: number; avg_response_days: number }): number` — applies formula, clamps to [0, 100]
  - [x] 2.1.6 Implement `shouldTriggerNudge(role: { posted_at: Date; reviewed_count: number; queue_size_with_completed_assessments: number }, now: Date): boolean` — 3+ days active, 0 reviews, 5+ completed candidates
  - [x] 2.1.7 Implement `shouldFlagGhostJob(role: { decision_count: number; queue_size_with_completed_assessments: number }): boolean` — 0 decisions AND 5+ completed candidates
  - [x] 2.1.8 Implement `getInactivityAction(lastLoginAt: Date | null, now: Date): 'none' | 'warning_14' | 'warning_21' | 'auto_archive_30'` — graduated inactivity thresholds
  - [x] 2.1.9 Implement `computePostingAgeLabel(postedAt: Date, expiresAt: Date, now: Date): string` — "Posted today", "Posted X days ago", or "Expires today"
  - [x] 2.1.10 Implement `computeExpiryCountdown(expiresAt: Date, now: Date): string` — "Expires in X days Y hours"
  - [x] 2.1.11 Implement `shouldExcludeFromGhostDetection(queueEntries: Array<{ is_complete: boolean; is_valid: boolean }>): boolean` — true if all assessments are incomplete/invalid
  - [x] 2.1.12 Implement `filterCarryForwardCandidates(queue: Array<{ candidate_id: string; hirer_reviewed: boolean; is_complete: boolean; is_valid: boolean }>, withdrawnCandidateIds: Set<string>): Array<{ candidate_id: string }>` — returns unreviewed candidates with completed valid assessments, excluding withdrawn candidates

- [ ] 2.2 Write property-based tests for ghost-job-logic.ts using fast-check
  - [x] 2.2.1 PBT: Property 1 — Expiry computation (computeExpiresAt always returns postedAt + 7 days)
  - [x] 2.2.2 PBT: Property 2 — Unreviewed candidate filter correctness (countUnreviewedCandidates matches manual filter)
  - [x] 2.2.3 PBT: Property 5 — Repost chain integrity (repost_count logic in isRepostAllowed)
  - [x] 2.2.4 PBT: Property 6 — Repost limit enforcement (isRepostAllowed rejects when count >= 3)
  - [x] 2.2.5 PBT: Property 7 — Cooldown computation and enforcement (computeRepostCooldownUntil + isRepostAllowed time check)
  - [x] 2.2.6 PBT: Property 8 — Ghost job nudge conditions (shouldTriggerNudge multi-condition logic)
  - [x] 2.2.7 PBT: Property 9 — Ghost job flagging conditions (shouldFlagGhostJob)
  - [x] 2.2.8 PBT: Property 12 — Posting age label computation (computePostingAgeLabel)
  - [x] 2.2.9 PBT: Property 13 — Accountability score computation and clamping (computeAccountabilityScore)
  - [x] 2.2.10 PBT: Property 14 — Incomplete assessment exclusion (shouldExcludeFromGhostDetection)
  - [x] 2.2.11 PBT: Property 16 — Pilot mode prevents auto-archiving (tested via ghost-job-monitor with pilot flag)
  - [x] 2.2.12 PBT: Property 15 — Withdrawal exclusion from carry-forward (filterCarryForwardCandidates excludes withdrawn candidates for any combination of queue entries and withdrawal sets)

## Task 3: Modify role-expiry Edge Function

- [ ] 3.1 Update `supabase/functions/role-expiry/index.ts` to set `repost_cooldown_until = expires_at + 24 hours` on each expired role
  - [ ] 3.1.1 Import `computeRepostCooldownUntil` from `_shared/ghost-job-logic.ts`
  - [ ] 3.1.2 After setting `is_active = false`, update `repost_cooldown_until` on each expired role using the computed value
  - [ ] 3.1.3 Log `repost_cooldown_set` to audit_logs for each expired role

## Task 4: Modify hirer-decision Edge Function

- [ ] 4.1 Update `supabase/functions/hirer-decision/index.ts` to track review activity
  - [ ] 4.1.1 After recording a decision, update `roles.last_hirer_review_at = now()` for the role
  - [ ] 4.1.2 After recording a decision, update `review_queue.hirer_reviewed = true` for the candidate/role pair
  - [ ] 4.1.3 Increment `hirers.total_candidates_reviewed` by 1

## Task 5: Modify role-post Edge Function (Repost Enhancements)

- [ ] 5.1 Add repost validation to `supabase/functions/role-post/index.ts`
  - [ ] 5.1.1 Import `isRepostAllowed` and `computeRepostCooldownUntil` from `_shared/ghost-job-logic.ts`
  - [ ] 5.1.2 When `reposted_from` is provided, fetch the original role's `repost_count`, `repost_cooldown_until`, and `ghost_job_suspected`
  - [ ] 5.1.3 Validate repost is allowed using `isRepostAllowed` — return 403 with appropriate message if not
  - [ ] 5.1.4 Accept `gate_confirmed` (boolean) and `gate_override` (boolean) in request body for repost requests
  - [ ] 5.1.5 When `gate_override = true`, log `ghost_job_repost_override` to audit_logs
- [ ] 5.2 Add candidate carry-forward logic to role-post
  - [ ] 5.2.1 After creating the new role, query unreviewed candidates from the original role's review_queue (hirer_reviewed = false, assessment is_complete = true, is_valid = true)
  - [ ] 5.2.2 Exclude candidates who have withdrawn their application from the original role
  - [ ] 5.2.3 Recalculate rank_score for carried-forward candidates using the new role's weight configuration and private job context before inserting into the new review_queue with fresh timestamps
  - [ ] 5.2.4 Trigger `role_reposted_candidate` notification for each carried-forward candidate via notification-worker
  - [ ] 5.2.5 Archive the original role (set is_active = false) after successful repost
- [ ] 5.3 Update `supabase/functions/role-post/validation.ts` to accept new repost fields
  - [ ] 5.3.1 Add `gate_confirmed` (optional boolean) to RolePostBody interface and validation
  - [ ] 5.3.2 Add `gate_override` (optional boolean) to RolePostBody interface and validation
- [ ] 5.4 Increment `hirers.total_roles_posted` by 1 after successful role creation

## Task 6: Create ghost-job-monitor Edge Function

- [ ] 6.1 Create `supabase/functions/ghost-job-monitor/index.ts`
  - [ ] 6.1.1 Set up Deno.serve handler with service-role auth (no user auth — called by pg_cron)
  - [ ] 6.1.2 Read `ghost_job_pilot_mode` from `platform_config` table
  - [ ] 6.1.3 Implement active role ghost job detection: fetch all active roles, for each check nudge conditions using `shouldTriggerNudge`, trigger `ghost_job_nudge` notification if conditions met
  - [ ] 6.1.4 Implement expiry ghost job flagging: fetch recently expired roles (expired in last 6 hours), for each check `shouldFlagGhostJob`, set `ghost_job_suspected = true` and `ghost_job_flagged_at = now()`, increment `hirers.ghost_job_flag_count`, log `ghost_job_flagged` to audit_logs
  - [ ] 6.1.5 Implement repeated repost detection: fetch repost chains with `repost_count >= 2` and zero matches, trigger `no_match_advice` notification, auto-archive if hirer inactive 5+ days (unless pilot mode)
  - [ ] 6.1.6 Implement hirer inactivity monitoring: fetch hirers with active roles, check `getInactivityAction`, trigger appropriate notifications, auto-archive at 30 days (unless pilot mode)
  - [ ] 6.1.7 In pilot mode: log all signals to audit_logs but skip auto-archive actions
  - [ ] 6.1.8 Use `shouldExcludeFromGhostDetection` to skip roles where all candidates have incomplete assessments
  - [ ] 6.1.9 Return summary response: `{ processed_roles, flagged, archived, notifications_sent }`

## Task 7: Create repost-cooldown-checker Edge Function

- [ ] 7.1 Create `supabase/functions/repost-cooldown-checker/index.ts`
  - [ ] 7.1.1 Set up Deno.serve handler with service-role auth
  - [ ] 7.1.2 Find expired roles where `repost_cooldown_until` is NULL
  - [ ] 7.1.3 Set `repost_cooldown_until = expires_at + 24 hours` using `computeRepostCooldownUntil`
  - [ ] 7.1.4 Return `{ updated_count, message }`

## Task 8: Create review-rate-calculator Edge Function

- [ ] 8.1 Create `supabase/functions/review-rate-calculator/index.ts`
  - [ ] 8.1.1 Set up Deno.serve handler with service-role auth
  - [ ] 8.1.2 For each active role: count total candidates in review_queue, count reviewed candidates (hirer_reviewed = true), compute review_rate = reviewed / total (default 1.0 if total = 0), update `roles.review_rate`
  - [ ] 8.1.3 For each hirer: gather metrics (ghost_job_flag_count, repost_without_review_count, review_rate across all roles, avg_response_days), compute accountability_score using `computeAccountabilityScore`, update `hirers.accountability_score`
  - [ ] 8.1.4 For hirers with accountability_score < 60: trigger notification and log to audit_logs
  - [ ] 8.1.5 Return `{ roles_updated, hirers_updated, low_score_notifications }`

## Task 9: Modify notification-worker

- [ ] 9.1 Add new event types to `supabase/functions/notification-worker/index.ts`
  - [ ] 9.1.1 Add `ghost_job_nudge` event type to NotificationEvent union and validateEventBody switch
  - [ ] 9.1.2 Add `repost_warning` event type
  - [ ] 9.1.3 Add `no_match_advice` event type
  - [ ] 9.1.4 Add `inactivity_warning_1` event type
  - [ ] 9.1.5 Add `inactivity_warning_2` event type
  - [ ] 9.1.6 Add `auto_archive_notification` event type
  - [ ] 9.1.7 Add `role_reposted_candidate` event type
- [ ] 9.2 Implement handlers for each new event type
  - [ ] 9.2.1 `handleGhostJobNudge`: fetch hirer email, send gentle email encouraging candidate review
  - [ ] 9.2.2 `handleRepostWarning`: fetch hirer email, send warning about ghost-flagged role repost
  - [ ] 9.2.3 `handleNoMatchAdvice`: fetch hirer email + role details, send email with actionable suggestions
  - [ ] 9.2.4 `handleInactivityWarning1`: fetch hirer email, send 14-day inactivity warning
  - [ ] 9.2.5 `handleInactivityWarning2`: fetch hirer email, send 21-day final warning
  - [ ] 9.2.6 `handleAutoArchiveNotification`: fetch hirer email, send email explaining auto-archive and next steps
  - [ ] 9.2.7 `handleRoleRepostedCandidate`: fetch candidate push tokens, send push notification that role was reposted and application is still active
- [ ] 9.3 Add new event types to the main switch/case dispatch in the handler

## Task 10: Modify Hirer Dashboard

- [ ] 10.1 Add repost gate modal to `hirer-web/src/app/dashboard/page.tsx`
  - [ ] 10.1.1 Create RepostGateModal component with mandatory gate question: "Before reposting — have you reviewed the candidates from the previous run?"
  - [ ] 10.1.2 Implement "Yes" path: check for zero decisions on previous role, show secondary prompt if zero decisions detected
  - [ ] 10.1.3 Implement "No" path: fetch unreviewed count, display blocking message with count and link to review page
  - [ ] 10.1.4 Implement secondary prompt with "Review candidates now" (navigate to review page) and "I confirm I have reviewed and none were suitable" (proceed with gate_override=true)
  - [ ] 10.1.5 Prevent modal dismissal without answering (no close button, no click-outside dismiss)
- [ ] 10.2 Update handleRepost to use gate modal flow
  - [ ] 10.2.1 Show RepostGateModal before calling role-post API
  - [ ] 10.2.2 Pass `gate_confirmed` and `gate_override` flags to role-post API call
  - [ ] 10.2.3 Handle 403 responses for cooldown and repost limit with appropriate UI messages
- [ ] 10.3 Add per-role engagement indicators to dashboard
  - [ ] 10.3.1 Fetch `review_rate`, `repost_count`, `ghost_job_suspected`, `repost_cooldown_until` for each role
  - [ ] 10.3.2 Display review rate percentage badge on each role row
  - [ ] 10.3.3 Display repost count on each role row
  - [ ] 10.3.4 Display ghost job warning badge when `ghost_job_suspected = true`
  - [ ] 10.3.5 Display expiry countdown as human-readable timer using `computeExpiryCountdown` logic
- [ ] 10.4 Add cooldown UI to expired role cards
  - [ ] 10.4.1 Display cooldown countdown when `repost_cooldown_until > now()`
  - [ ] 10.4.2 Disable repost button during cooldown period
  - [ ] 10.4.3 Enable repost button when cooldown has elapsed
- [ ] 10.5 Add platform-level nudge message
  - [ ] 10.5.1 Calculate average review rate across all active roles
  - [ ] 10.5.2 Display nudge banner when average review rate < 20%: "You have unreviewed candidates waiting. Reviewing helps you find the right match faster."
- [ ] 10.6 Add "Create fresh role" button when repost limit reached
  - [ ] 10.6.1 When `repost_count >= 3`, show "Create fresh role" button instead of "Repost"
  - [ ] 10.6.2 "Create fresh role" navigates to `/roles/new` with pre-filled data from the previous role
- [ ] 10.7 Add ghost job suspected warning on repost
  - [ ] 10.7.1 When reposting a `ghost_job_suspected` role, show additional warning with mandatory checkbox: "I confirm this role is actively open and I commit to reviewing candidates within 48 hours of matching."

## Task 11: Modify SwipeStackScreen

- [ ] 11.1 Add posting age label to `candidate-app/src/screens/SwipeStackScreen.tsx`
  - [ ] 11.1.1 Add `posted_at` and `expires_at` to the role query select fields
  - [ ] 11.1.2 Implement posting age label logic: "Posted today" if < 1 day, "Posted X days ago" otherwise
  - [ ] 11.1.3 Implement "Expires today" label when `expires_at - now < 24 hours`
  - [ ] 11.1.4 Display the label on the role card below the category text

## Task 12: Track Hirer Login Activity

- [ ] 12.1 Update hirer dashboard to track last login
  - [ ] 12.1.1 On dashboard page load (after successful auth), update `hirers.last_login_at = now()` via Supabase client
  - [ ] 12.1.2 Update `supabase/functions/auth-signup/index.ts` to set `hirers.last_login_at = now()` on every successful hirer login (OAuth complete or session refresh). Dashboard load is a fallback for cases where auth-signup is not invoked.
