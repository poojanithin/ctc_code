# Requirements Document

## Introduction

Ghost Job Prevention ensures that every role listed on CutTheCrap is actively hiring. Roles auto-expire after 7 days, hirers must review candidates before reposting, and the platform monitors engagement to detect and act on ghost job signals. The goal is to protect candidate time and maintain platform trust.

## Glossary

- **Backend**: The Supabase edge function layer that handles server-side logic, scheduled jobs, and database operations.
- **Hirer_Web**: The Next.js hirer web application at `hirer-web/`.
- **Candidate_App**: The React Native/Expo candidate application at `candidate-app/`.
- **Role**: A job listing posted by a hirer, stored in the `roles` table.
- **Repost**: The act of creating a new role record from an expired role, copying questions and carrying forward unreviewed candidates.
- **Ghost_Job**: A role listing where the hirer is not actively reviewing candidates or hiring.
- **Swipe_Stack**: The candidate-facing card stack of active roles available for swiping.
- **Review_Queue**: The hirer-facing queue of matched candidates for a given role, stored in the `review_queue` table.
- **Accountability_Score**: An internal numeric score reflecting a hirer's engagement quality, never shown to hirers or candidates.
- **Repost_Chain**: The linked sequence of role records connected via `reposted_from` references, originating from a single original role.
- **Ghost_Job_Monitor**: A scheduled edge function that runs every 6 hours to detect ghost job signals and trigger actions.
- **Cooldown_Period**: A mandatory 24-hour waiting period between role expiry and repost eligibility.
- **Audit_Logs**: The `audit_logs` table used for recording platform events with 90-day retention.

## Requirements

### Requirement 1: 7-Day Auto-Expiry

**User Story:** As a platform operator, I want all roles to auto-expire exactly 7 days after posting, so that stale listings are removed without manual intervention.

#### Acceptance Criteria

1. WHEN a role is posted, THE Backend SHALL set `expires_at` to exactly 7 days after `posted_at`.
2. WHEN `expires_at` is reached, THE Backend SHALL set `is_active` to false on the role record.
3. WHEN a role expires, THE Backend SHALL remove the role from all candidate Swipe_Stack queries by setting `is_active` to false.
4. WHILE a role has `is_active` = false AND `expires_at` < now(), THE Hirer_Web SHALL display the role on the hirer dashboard with status "Expired".
5. WHILE a role has `is_active` = false, THE Candidate_App SHALL exclude the role from all Swipe_Stack results.
6. THE Backend SHALL enforce that no extension mechanism exists for `expires_at` — the value is immutable after posting.

### Requirement 2: Repost with Mandatory Gate Question

**User Story:** As a platform operator, I want hirers to confirm they have reviewed previous candidates before reposting, so that candidates are not ignored across multiple runs.

#### Acceptance Criteria

1. WHEN a hirer initiates a repost of an expired role, THE Hirer_Web SHALL display a mandatory gate question: "Before reposting — have you reviewed the candidates from the previous run?"
2. WHEN the hirer answers "Yes" to the gate question, THE Hirer_Web SHALL proceed with the repost flow.
3. WHEN the hirer answers "No" to the gate question, THE Hirer_Web SHALL block the repost and display: "You have X unreviewed candidates from the previous run. Please review them before reposting. It takes less than 10 minutes." where X is the count of unreviewed candidates.
4. THE Hirer_Web SHALL prevent the gate question from being skipped or dismissed without answering.
5. THE Backend SHALL define an unreviewed candidate as a candidate in the Review_Queue with `hirer_reviewed` = false AND the corresponding assessment has `is_complete` = true AND `is_valid` = true.
6. WHEN a hirer answers "Yes" to the gate question AND the Backend detects zero hirer decisions recorded on the previous role, THE Hirer_Web SHALL display a secondary prompt: "Our records show no candidates were reviewed. Are you sure you want to repost without reviewing?" with two options: "Review candidates now" and "I confirm I have reviewed and none were suitable."
6. WHEN the hirer selects "Review candidates now" on the secondary prompt, THE Hirer_Web SHALL navigate the hirer to the review page for the previous role.
7. WHEN the hirer selects "I confirm I have reviewed and none were suitable" on the secondary prompt, THE Backend SHALL allow the repost to proceed AND log the event to Audit_Logs with action_type "ghost_job_repost_override".

### Requirement 3: Repost Creates Fresh Role Record

**User Story:** As a hirer, I want reposting to create a new role with a fresh timer while preserving my questions and unreviewed candidates, so that I can continue hiring without re-entering data.

#### Acceptance Criteria

1. WHEN a repost is executed, THE Backend SHALL create a new role record with a fresh 7-day `expires_at` timer.
2. WHEN a repost is executed, THE Backend SHALL copy all MCQ and voice questions from the original role to the new role record.
3. WHEN a repost is executed, THE Backend SHALL carry forward unreviewed candidates from the original role's Review_Queue to the new role's Review_Queue.
4. WHEN a repost is executed, THE Backend SHALL set `reposted_from` on the new role to reference the expired role's ID.
5. WHEN a repost is executed, THE Backend SHALL increment `repost_count` on the new role record relative to the original role's count.
6. WHEN unreviewed candidates are carried forward to a reposted role, THE Backend SHALL notify those candidates via push notification that the role has been reposted.

### Requirement 4: Repost Limit

**User Story:** As a platform operator, I want to limit reposts to 3 per role chain, so that hirers are encouraged to create fresh roles rather than indefinitely recycling stale listings.

#### Acceptance Criteria

1. THE Backend SHALL enforce a maximum of 3 reposts per Repost_Chain.
2. WHEN a hirer attempts to repost a role that has reached the 3-repost limit, THE Hirer_Web SHALL display: "This role has been reposted 3 times. Please create a new role to continue hiring for this position."
3. THE Backend SHALL store `repost_count` on each role record and inherit the count through the Repost_Chain via the `reposted_from` reference.
4. WHEN a hirer reaches the 3-repost limit, THE Hirer_Web SHALL display a "Create fresh role" button that pre-fills the new role form with the previous role's data.
5. WHEN a hirer manually archives a role before expiry, THE Backend SHALL preserve the repost count — the 3-repost limit still applies to the Repost_Chain.

### Requirement 5: Repost Cooldown

**User Story:** As a platform operator, I want a 24-hour cooldown between role expiry and repost, so that hirers take time to review existing candidates before reposting.

#### Acceptance Criteria

1. THE Backend SHALL enforce a minimum 24-hour cooldown between role expiry and repost eligibility.
2. WHEN a role expires, THE Backend SHALL set `repost_cooldown_until` to `expires_at` + 24 hours on the expired role record.
3. WHEN a hirer attempts to repost within the 24-hour cooldown window, THE Hirer_Web SHALL display: "You can repost this role in [X hours]. Take this time to review your existing candidates."
4. THE Hirer_Web SHALL display a visible cooldown countdown on the expired role card in the hirer dashboard.
5. WHEN the cooldown period has elapsed, THE Hirer_Web SHALL enable the repost action on the expired role card.

### Requirement 6: Ghost Job Detection — Engagement Monitoring

**User Story:** As a platform operator, I want the platform to track hirer engagement per role and flag suspected ghost jobs, so that inactive listings are identified and acted upon.

#### Acceptance Criteria

1. THE Backend SHALL track the following engagement metrics per role: total candidates in queue, total candidates reviewed, total yes decisions, total no decisions, and days since last hirer login to review the role.
2. WHEN a role has been active for 3 or more days AND the hirer has reviewed zero candidates AND at least 5 candidates are in the Review_Queue, THE Ghost_Job_Monitor SHALL trigger a nudge email to the hirer.
3. WHEN a role expires with zero hirer decisions AND at least 5 candidates were in the Review_Queue, THE Backend SHALL set `ghost_job_suspected` = true on the role record AND log the event to Audit_Logs with action_type "ghost_job_flagged".
4. WHEN a hirer attempts to repost a role flagged as `ghost_job_suspected`, THE Hirer_Web SHALL display an additional warning with a mandatory checkbox: "I confirm this role is actively open and I commit to reviewing candidates within 48 hours of matching."
5. THE Backend SHALL store `last_hirer_review_at` on the role record, updated each time the hirer makes a decision on a candidate for that role.

### Requirement 7: Ghost Job Detection — Repeated Repost with No Matches

**User Story:** As a platform operator, I want to detect roles that are repeatedly reposted with zero matches, so that hirers receive actionable advice or roles are auto-archived.

#### Acceptance Criteria

1. WHEN a role has been reposted 2 or more times AND has zero matches across all runs in the Repost_Chain, THE Ghost_Job_Monitor SHALL send an email to the hirer with actionable suggestions for improving the role listing.
2. WHEN a role has been reposted 2 or more times with zero matches AND the hirer has not logged in for 5 or more days, THE Ghost_Job_Monitor SHALL auto-archive the role by setting `is_active` = false and `auto_archived` = true with `auto_archived_reason` = "no_matches_inactive_hirer".

### Requirement 8: Ghost Job Detection — Hirer Inactivity

**User Story:** As a platform operator, I want to escalate warnings and eventually auto-archive roles when a hirer is inactive for extended periods, so that candidates are not left waiting on unresponsive hirers.

#### Acceptance Criteria

1. WHEN a hirer has not logged in for 14 days AND has active roles, THE Ghost_Job_Monitor SHALL send a warning email to the hirer.
2. WHEN a hirer has not logged in for 21 days AND has active roles, THE Ghost_Job_Monitor SHALL send a final warning email to the hirer.
3. WHEN a hirer has not logged in for 30 days AND has active roles, THE Ghost_Job_Monitor SHALL auto-archive all active roles for the hirer AND set `auto_archived` = true with `auto_archived_reason` = "hirer_inactivity_30_days" AND send a notification to the hirer.

### Requirement 9: Candidate Transparency

**User Story:** As a candidate, I want to see how recently a role was posted and be notified when a role is archived, so that I can make informed decisions about where to invest my time.

#### Acceptance Criteria

1. WHEN a role is displayed in the Swipe_Stack, THE Candidate_App SHALL show the posting age as a human-readable label: "Posted today", "Posted X days ago".
2. WHEN a role is displayed in the Swipe_Stack AND the role expires within 24 hours, THE Candidate_App SHALL show the label "Expires today" instead of the posting age to create urgency.
3. WHEN a role is archived (manually or automatically), THE Backend SHALL immediately remove the role from all Swipe_Stack queries.
4. WHEN a role is archived AND candidates have pending applications on the role, THE Backend SHALL notify those candidates via push notification that the role has been archived.

### Requirement 10: Hirer Accountability Score

**User Story:** As a platform operator, I want an internal accountability score per hirer based on engagement quality, so that the platform can take graduated actions on low-engagement hirers.

#### Acceptance Criteria

1. THE Backend SHALL compute an Accountability_Score per hirer using the formula: `accountability_score = 100 - (ghost_job_flag_count * 20) - (repost_without_review_count * 10) - ((1 - review_rate) * 30) - (avg_response_days_capped_at_7 * 5)` where `review_rate` is the ratio of reviewed candidates to total candidates across all roles, `avg_response_days_capped_at_7` is the average number of days between candidate entering the queue and hirer decision (capped at 7), and `repost_without_review_count` is the number of reposts where the hirer had zero decisions on the previous run.
2. THE Backend SHALL enforce a minimum Accountability_Score of 0 and a maximum of 100.
3. WHEN a hirer's Accountability_Score falls below 60, THE Backend SHALL reduce the queue refresh rate for the hirer's roles.
4. WHEN a hirer's Accountability_Score falls below 60, THE Backend SHALL flag the hirer for internal monitoring AND send a supportive email with suggestions for improvement.
5. THE Backend SHALL store the Accountability_Score on the `hirers` table and recalculate it daily.
6. THE Hirer_Web SHALL NOT display the Accountability_Score to hirers.
7. THE Candidate_App SHALL NOT display the Accountability_Score to candidates.

### Requirement 11: Hirer Dashboard Ghost Job Indicators

**User Story:** As a hirer, I want to see engagement indicators on my dashboard, so that I am aware of my review progress and any ghost job warnings.

#### Acceptance Criteria

1. THE Hirer_Web SHALL display per-role indicators on the dashboard: review rate percentage, repost count, expiry countdown timer, and ghost job warning badge when applicable.
2. WHEN a hirer's review rate is below 20% across multiple active roles, THE Hirer_Web SHALL display a platform-level nudge message encouraging the hirer to review candidates.
3. THE Hirer_Web SHALL display the expiry countdown as a human-readable timer (e.g., "Expires in 2 days 5 hours").

### Requirement 12: Edge Cases — Account Lifecycle

**User Story:** As a platform operator, I want ghost job prevention rules to apply correctly during account suspension, deletion, and manual archival, so that candidates are always protected.

#### Acceptance Criteria

1. WHEN a hirer account is suspended, THE Backend SHALL archive all active roles for the hirer AND notify candidates with pending applications.
2. WHEN a hirer account is deleted, THE Backend SHALL archive all active roles for the hirer AND notify candidates with pending applications.
3. WHEN a hirer creates a fresh role for the same position (not via repost), THE Backend SHALL assign a clean repost counter of 0.
4. WHEN candidates are in the Review_Queue but have not completed assessments, THE Ghost_Job_Monitor SHALL NOT flag the role as a ghost job.
5. WHEN a candidate withdraws an application, THE Backend SHALL respect the withdrawal across all reposts in the Repost_Chain.
6. WHEN unreviewed candidates are carried forward to a reposted role, THE Backend SHALL notify those candidates that the role has been reposted and their application is still active.

### Requirement 13: Pilot Phase Behaviour

**User Story:** As a platform operator, I want lenient ghost job thresholds during the pilot phase, so that early hirers are monitored but not penalised by auto-archiving.

#### Acceptance Criteria

1. WHILE the platform has fewer than 50 active hirers, THE Ghost_Job_Monitor SHALL apply lenient thresholds for ghost job detection.
2. WHILE the platform is in pilot phase, THE Ghost_Job_Monitor SHALL monitor and log ghost job signals but SHALL NOT auto-archive roles.
3. WHILE the platform is in pilot phase, THE Ghost_Job_Monitor SHALL send nudge emails with softer language.

### Requirement 14: Schema Additions

**User Story:** As a developer, I want the database schema extended with ghost job prevention fields, so that the Backend can track and enforce all ghost job rules.

#### Acceptance Criteria

1. THE Backend SHALL add the following columns to the `roles` table: `repost_cooldown_until` (TIMESTAMPTZ), `ghost_job_suspected` (BOOLEAN DEFAULT false), `ghost_job_flagged_at` (TIMESTAMPTZ), `review_rate` (NUMERIC), `last_hirer_review_at` (TIMESTAMPTZ), `auto_archived` (BOOLEAN DEFAULT false), `auto_archived_reason` (TEXT).
2. THE Backend SHALL add the following columns to the `hirers` table: `accountability_score` (NUMERIC DEFAULT 100), `last_login_at` (TIMESTAMPTZ), `total_roles_posted` (INTEGER DEFAULT 0), `total_candidates_reviewed` (INTEGER DEFAULT 0), `ghost_job_flag_count` (INTEGER DEFAULT 0).
3. THE Backend SHALL create migration number 20240026 for all schema changes.
4. THE Backend SHALL add appropriate indexes on `ghost_job_suspected`, `auto_archived`, `last_hirer_review_at`, and `last_login_at` columns.

### Requirement 15: Scheduled Jobs

**User Story:** As a platform operator, I want scheduled jobs to continuously monitor for ghost jobs and enforce cooldowns, so that the system operates autonomously.

#### Acceptance Criteria

1. THE Backend SHALL create a `ghost-job-monitor` edge function that runs every 6 hours via pg_cron.
2. THE Backend SHALL create a `repost-cooldown-checker` edge function that runs hourly via pg_cron to enforce cooldown periods.
3. THE Backend SHALL create a `review-rate-calculator` edge function that runs daily via pg_cron to recalculate review rates and accountability scores.
4. WHEN the `ghost-job-monitor` runs, THE Backend SHALL check all active roles for ghost job signals as defined in Requirements 6, 7, and 8.
5. WHEN the `review-rate-calculator` runs, THE Backend SHALL update `review_rate` on each active role and `accountability_score` on each hirer.

### Requirement 16: Notification Types

**User Story:** As a platform operator, I want new email notification types for ghost job prevention, so that hirers and candidates receive timely communications.

#### Acceptance Criteria

1. THE notification-worker SHALL support the following new event types: `ghost_job_nudge`, `repost_warning`, `no_match_advice`, `inactivity_warning_1`, `inactivity_warning_2`, `auto_archive_notification`, `role_reposted_candidate`.
2. WHEN a `ghost_job_nudge` event is received, THE notification-worker SHALL send a gentle email to the hirer encouraging candidate review.
3. WHEN an `auto_archive_notification` event is received, THE notification-worker SHALL send an email to the hirer explaining the auto-archive and next steps.
4. WHEN a `role_reposted_candidate` event is received, THE notification-worker SHALL send a push notification to affected candidates informing them the role has been reposted.
5. WHEN an `inactivity_warning_1` event is received, THE notification-worker SHALL send a warning email to the hirer about 14-day inactivity.
6. WHEN an `inactivity_warning_2` event is received, THE notification-worker SHALL send a final warning email to the hirer about 21-day inactivity.
7. WHEN a `no_match_advice` event is received, THE notification-worker SHALL send an email to the hirer with actionable suggestions for improving the role listing.
