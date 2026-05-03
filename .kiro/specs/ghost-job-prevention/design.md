# Design Document: Ghost Job Prevention

## Overview

Ghost Job Prevention adds automated lifecycle management and engagement monitoring to CutTheCrap's role posting system. The feature ensures every listed role is actively hiring by enforcing 7-day auto-expiry, gating reposts behind candidate review, tracking hirer engagement, and auto-archiving neglected roles.

The system operates across three layers:
1. **Database schema extensions** — new columns on `roles` and `hirers` tables, plus indexes for ghost job queries
2. **Scheduled edge functions** — `ghost-job-monitor` (every 6 hours), `repost-cooldown-checker` (hourly), `review-rate-calculator` (daily) running via pg_cron
3. **UI changes** — repost gate flow on hirer dashboard, engagement indicators, posting age labels on candidate swipe stack

Key design decisions:
- **Accountability scores are internal only** — never exposed to hirers or candidates, used solely for platform-level graduated actions
- **Pilot phase is config-driven** — a `ghost_job_pilot_mode` flag in a `platform_config` table controls whether auto-archiving is active, avoiding code changes when graduating from pilot
- **Repost creates a new role record** — consistent with the existing `reposted_from` / `repost_count` pattern already in the codebase
- **Cooldown is enforced server-side** — the `role-post` edge function validates cooldown, the dashboard shows a countdown as a UX convenience

## Architecture

```mermaid
graph TD
    subgraph "Hirer Web (Next.js)"
        Dashboard[Dashboard Page]
        RepostGate[Repost Gate Modal]
    end

    subgraph "Candidate App (React Native)"
        SwipeStack[SwipeStackScreen]
    end

    subgraph "Edge Functions (Deno)"
        RolePost[role-post]
        RoleExpiry[role-expiry]
        HirerDecision[hirer-decision]
        GhostMonitor[ghost-job-monitor]
        CooldownChecker[repost-cooldown-checker]
        ReviewCalc[review-rate-calculator]
        NotifWorker[notification-worker]
    end

    subgraph "Database (Supabase/Postgres)"
        Roles[(roles)]
        Hirers[(hirers)]
        ReviewQueue[(review_queue)]
        AuditLogs[(audit_logs)]
        PlatformConfig[(platform_config)]
    end

    subgraph "Scheduled (pg_cron)"
        CronGhost[Every 6 hours]
        CronCooldown[Every 1 hour]
        CronReview[Every 24 hours]
    end

    Dashboard --> RepostGate
    RepostGate -->|repost request| RolePost
    RolePost -->|validate cooldown, repost_count| Roles
    RolePost -->|carry forward candidates| ReviewQueue

    SwipeStack -->|fetch active roles| Roles

    HirerDecision -->|update last_hirer_review_at| Roles

    CronGhost --> GhostMonitor
    CronCooldown --> CooldownChecker
    CronReview --> ReviewCalc

    GhostMonitor -->|flag/archive roles| Roles
    GhostMonitor -->|send notifications| NotifWorker
    GhostMonitor -->|check pilot mode| PlatformConfig
    GhostMonitor -->|log events| AuditLogs

    CooldownChecker -->|set repost_cooldown_until| Roles

    ReviewCalc -->|update review_rate| Roles
    ReviewCalc -->|update accountability_score| Hirers

    RoleExpiry -->|set repost_cooldown_until on expiry| Roles
```

### Component Interaction Flow — Repost

```mermaid
sequenceDiagram
    participant H as Hirer (Dashboard)
    participant GateUI as Repost Gate Modal
    participant API as role-post Edge Function
    participant DB as Supabase DB
    participant NW as notification-worker

    H->>GateUI: Click "Repost"
    GateUI->>DB: Fetch unreviewed count for role
    GateUI->>H: Show gate question
    H->>GateUI: Answer "Yes, I reviewed"
    GateUI->>DB: Check hirer_decision count on previous role
    alt Zero decisions detected
        GateUI->>H: Show secondary prompt
        H->>GateUI: Confirm override
    end
    GateUI->>API: POST /role-post (with reposted_from, gate_confirmed)
    API->>DB: Validate cooldown (repost_cooldown_until < now)
    API->>DB: Validate repost_count < 3
    API->>DB: Create new role record
    API->>DB: Copy questions to new role
    API->>DB: Carry forward unreviewed candidates
    API->>DB: Archive original role
    API->>NW: Notify carried-forward candidates
    API->>DB: Log to audit_logs
    API-->>H: 201 { role_id, expires_at }
```

## Components and Interfaces

### 1. Database Migration (20240026)

**File:** `supabase/migrations/20240026000000_ghost_job_prevention.sql`

Adds columns to `roles` and `hirers`, creates `platform_config` table, adds indexes, and registers pg_cron jobs.

### 2. role-post Edge Function (Modified)

**File:** `supabase/functions/role-post/index.ts`

**Changes:**
- Validate `repost_cooldown_until` — reject repost if cooldown has not elapsed
- Validate `repost_count` < 3 — reject if limit reached
- Accept `gate_confirmed` and `gate_override` flags from the repost flow
- Log `ghost_job_repost_override` to audit_logs when override is used
- Carry forward unreviewed candidates from the original role's review_queue to the new role
- Trigger `role_reposted_candidate` notification for carried-forward candidates
- Set `repost_cooldown_until` on the expired original role when creating the repost

### 3. role-expiry Edge Function (Modified)

**File:** `supabase/functions/role-expiry/index.ts`

**Changes:**
- Set `repost_cooldown_until = expires_at + 24 hours` on each expired role

### 4. hirer-decision Edge Function (Modified)

**File:** `supabase/functions/hirer-decision/index.ts`

**Changes:**
- Update `last_hirer_review_at` on the role record when a decision is made
- Update `review_queue.hirer_reviewed = true` for the candidate when a decision is made

### 5. ghost-job-monitor Edge Function (New)

**File:** `supabase/functions/ghost-job-monitor/index.ts`

**Responsibilities:**
- Runs every 6 hours via pg_cron
- Checks active roles for ghost job signals (Req 6: 3+ days active, 0 reviews, 5+ candidates in queue)
- Flags roles as `ghost_job_suspected` on expiry with zero decisions (Req 6.3)
- Detects repeated reposts with zero matches (Req 7)
- Monitors hirer inactivity at 14/21/30 day thresholds (Req 8)
- Checks `platform_config.ghost_job_pilot_mode` — if true, logs but does not auto-archive
- Triggers notification-worker for nudge/warning emails
- Logs all actions to audit_logs

**Interface:**
```typescript
// POST /ghost-job-monitor (called by pg_cron, service-role auth)
// Response: { processed_roles: number, flagged: number, archived: number, notifications_sent: number }
```

### 6. repost-cooldown-checker Edge Function (New)

**File:** `supabase/functions/repost-cooldown-checker/index.ts`

**Responsibilities:**
- Runs hourly via pg_cron
- Ensures `repost_cooldown_until` is set on all expired roles that don't have it yet (backfill safety net)

**Interface:**
```typescript
// POST /repost-cooldown-checker (called by pg_cron, service-role auth)
// Response: { updated_count: number, message: string }
```

### 7. review-rate-calculator Edge Function (New)

**File:** `supabase/functions/review-rate-calculator/index.ts`

**Responsibilities:**
- Runs daily via pg_cron
- Calculates `review_rate` per active role: `reviewed_count / total_in_queue`
- Calculates `accountability_score` per hirer using the formula from Req 10.1
- Clamps score to [0, 100]
- Updates `hirers.accountability_score`
- Triggers notifications for hirers below score 60

**Interface:**
```typescript
// POST /review-rate-calculator (called by pg_cron, service-role auth)
// Response: { roles_updated: number, hirers_updated: number, low_score_notifications: number }
```

### 8. notification-worker (Modified)

**File:** `supabase/functions/notification-worker/index.ts`

**New event types added:**
- `ghost_job_nudge` — gentle email to hirer encouraging review
- `repost_warning` — warning when reposting a ghost-flagged role
- `no_match_advice` — actionable suggestions for improving role listing
- `inactivity_warning_1` — 14-day inactivity warning
- `inactivity_warning_2` — 21-day inactivity warning (final)
- `auto_archive_notification` — email explaining auto-archive and next steps
- `role_reposted_candidate` — push notification to candidates that their role was reposted

### 9. Hirer Dashboard (Modified)

**File:** `hirer-web/src/app/dashboard/page.tsx`

**Changes:**
- Add repost gate modal with mandatory question before repost
- Add secondary prompt when zero decisions detected
- Show per-role indicators: review rate %, repost count, expiry countdown, ghost job warning badge
- Show cooldown countdown on expired roles
- Show platform-level nudge when review rate < 20% across roles
- Show "Create fresh role" button when repost limit (3) is reached
- Disable repost button during cooldown period

### 10. SwipeStackScreen (Modified)

**File:** `candidate-app/src/screens/SwipeStackScreen.tsx`

**Changes:**
- Add posting age label: "Posted today", "Posted X days ago"
- Add "Expires today" label when role expires within 24 hours

## Data Models

### roles table — New Columns

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| `repost_cooldown_until` | TIMESTAMPTZ | NULL | Earliest time a repost is allowed (expires_at + 24h) |
| `ghost_job_suspected` | BOOLEAN | false | Flagged by ghost-job-monitor |
| `ghost_job_flagged_at` | TIMESTAMPTZ | NULL | When the ghost job flag was set |
| `review_rate` | NUMERIC(5,2) | NULL | Ratio of reviewed to total candidates in queue |
| `last_hirer_review_at` | TIMESTAMPTZ | NULL | Last time hirer made a decision on this role |
| `auto_archived` | BOOLEAN | false | Whether the role was auto-archived by the system |
| `auto_archived_reason` | TEXT | NULL | Reason for auto-archive (e.g., "hirer_inactivity_30_days") |

### hirers table — New Columns

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| `accountability_score` | NUMERIC(5,2) | 100 | Internal engagement quality score [0-100] |
| `last_login_at` | TIMESTAMPTZ | NULL | Last time hirer accessed the platform |
| `total_roles_posted` | INTEGER | 0 | Lifetime count of roles posted |
| `total_candidates_reviewed` | INTEGER | 0 | Lifetime count of candidates reviewed |
| `ghost_job_flag_count` | INTEGER | 0 | Number of times roles were flagged as ghost jobs |

### platform_config table (New)

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| `id` | UUID | gen_random_uuid() | Primary key |
| `key` | TEXT | — | Config key (unique) |
| `value` | JSONB | '{}' | Config value |
| `updated_at` | TIMESTAMPTZ | now() | Last update timestamp |

Initial row: `{ key: 'ghost_job_pilot_mode', value: true }`

### New Indexes

- `idx_roles_ghost_job_suspected` on `roles(ghost_job_suspected)` WHERE `ghost_job_suspected = true`
- `idx_roles_auto_archived` on `roles(auto_archived)` WHERE `auto_archived = true`
- `idx_roles_last_hirer_review_at` on `roles(last_hirer_review_at)`
- `idx_hirers_last_login_at` on `hirers(last_login_at)`
- `idx_hirers_accountability_score` on `hirers(accountability_score)`
- `idx_platform_config_key` on `platform_config(key)` (unique)

### New pg_cron Jobs

| Job | Schedule | Edge Function | Description |
|-----|----------|---------------|-------------|
| `ghost_job_monitor` | `0 */6 * * *` | ghost-job-monitor | Every 6 hours — detect ghost jobs |
| `repost_cooldown_checker` | `0 * * * *` | repost-cooldown-checker | Every hour — enforce cooldowns |
| `review_rate_calculator` | `0 3 * * *` | review-rate-calculator | Daily at 3 AM — recalculate scores |

### Accountability Score Formula

```
accountability_score = 100
  - (ghost_job_flag_count × 20)
  - (repost_without_review_count × 10)
  - ((1 - review_rate) × 30)
  - (avg_response_days_capped_at_7 × 5)
```

Where:
- `review_rate` = total candidates reviewed / total candidates across all roles
- `avg_response_days_capped_at_7` = average days between candidate entering queue and hirer decision, capped at 7
- `repost_without_review_count` = number of reposts where hirer had zero decisions on previous run
- Result clamped to [0, 100]

### Audit Log Action Types (New)

| action_type | Trigger | Description |
|-------------|---------|-------------|
| `ghost_job_flagged` | ghost-job-monitor | Role flagged as suspected ghost job |
| `ghost_job_repost_override` | role-post | Hirer confirmed repost despite zero reviews |
| `ghost_job_auto_archived` | ghost-job-monitor | Role auto-archived due to inactivity |
| `ghost_job_nudge_sent` | ghost-job-monitor | Nudge email sent to hirer |
| `ghost_job_inactivity_warning` | ghost-job-monitor | Inactivity warning sent |
| `repost_cooldown_set` | role-expiry | Cooldown period set on expired role |
| `accountability_score_updated` | review-rate-calculator | Hirer score recalculated |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Role expiry is always 7 days after posting

*For any* role posting with a valid `posted_at` timestamp (whether a fresh post or a repost), `expires_at` SHALL equal `posted_at + 7 days` exactly.

**Validates: Requirements 1.1, 3.1**

### Property 2: Unreviewed candidate filter correctness

*For any* set of review_queue entries with varying `hirer_reviewed`, `is_complete`, and `is_valid` values, the unreviewed candidate count SHALL equal the count of entries where `hirer_reviewed = false` AND the corresponding assessment has `is_complete = true` AND `is_valid = true`.

**Validates: Requirements 2.5**

### Property 3: Question preservation on repost (round-trip)

*For any* role with a set of MCQ question IDs and an optional voice question ID, after reposting, the new role SHALL have exactly the same set of MCQ question IDs and the same voice question ID as the original role.

**Validates: Requirements 3.2**

### Property 4: Unreviewed candidate carry-forward

*For any* role with a review_queue containing a mix of reviewed and unreviewed candidates (where unreviewed means `hirer_reviewed = false` AND assessment `is_complete = true` AND `is_valid = true`), after reposting, the new role's review_queue SHALL contain exactly the unreviewed candidates from the original role and no reviewed candidates.

**Validates: Requirements 3.3**

### Property 5: Repost chain integrity

*For any* role, if it is a fresh post (no `reposted_from`), `repost_count` SHALL be 0. If it is a repost of a role with `repost_count = N`, the new role SHALL have `repost_count = N + 1` AND `reposted_from` SHALL reference the original role's ID.

**Validates: Requirements 3.4, 3.5, 12.3**

### Property 6: Repost limit enforcement

*For any* role with `repost_count >= 3`, a repost attempt SHALL be rejected. *For any* role with `repost_count < 3`, a repost attempt SHALL be allowed (assuming other conditions are met).

**Validates: Requirements 4.1**

### Property 7: Cooldown computation and enforcement

*For any* expired role, `repost_cooldown_until` SHALL equal `expires_at + 24 hours`. *For any* repost attempt where `now() < repost_cooldown_until`, the repost SHALL be rejected.

**Validates: Requirements 5.1, 5.2**

### Property 8: Ghost job nudge trigger conditions

*For any* active role where `(now() - posted_at) >= 3 days` AND the hirer has reviewed zero candidates AND at least 5 candidates are in the review_queue with completed valid assessments, the ghost-job-monitor SHALL trigger a nudge notification. If any of these three conditions is not met, no nudge SHALL be triggered for that role.

**Validates: Requirements 6.2**

### Property 9: Ghost job flagging on expiry

*For any* role that expires with zero hirer decisions AND at least 5 candidates were in the review_queue with completed valid assessments, `ghost_job_suspected` SHALL be set to true. If either condition is not met, `ghost_job_suspected` SHALL remain false.

**Validates: Requirements 6.3**

### Property 10: Repeated repost with zero matches detection

*For any* repost chain where `repost_count >= 2` AND total matches across all roles in the chain is zero, the ghost-job-monitor SHALL trigger a no-match advice notification. If additionally the hirer has not logged in for 5+ days, the role SHALL be auto-archived (unless pilot mode is active).

**Validates: Requirements 7.1, 7.2**

### Property 11: Graduated inactivity response

*For any* hirer with active roles, if `(now() - last_login_at) >= 14 days`, a warning notification SHALL be sent. If `>= 21 days`, a final warning SHALL be sent. If `>= 30 days`, all active roles SHALL be auto-archived (unless pilot mode is active). No action SHALL be taken if `< 14 days`.

**Validates: Requirements 8.1, 8.2, 8.3**

### Property 12: Posting age label computation

*For any* role displayed in the swipe stack, if `(now() - posted_at) < 1 day`, the label SHALL be "Posted today". If `(now() - posted_at) >= 1 day`, the label SHALL be "Posted X days ago" where X is the floor of the day difference. If `(expires_at - now()) < 24 hours` AND the role is still active, the label SHALL be "Expires today" instead.

**Validates: Requirements 9.1, 9.2**

### Property 13: Accountability score computation and clamping

*For any* set of hirer metrics (`ghost_job_flag_count`, `repost_without_review_count`, `review_rate`, `avg_response_days_capped_at_7`), the accountability score SHALL equal `100 - (ghost_job_flag_count × 20) - (repost_without_review_count × 10) - ((1 - review_rate) × 30) - (avg_response_days_capped_at_7 × 5)`, clamped to the range [0, 100].

**Validates: Requirements 10.1, 10.2**

### Property 14: Incomplete assessment exclusion from ghost job detection

*For any* role where all candidates in the review_queue have assessments with `is_complete = false` OR `is_valid = false`, the ghost-job-monitor SHALL NOT flag the role as a ghost job, regardless of hirer review activity.

**Validates: Requirements 12.4**

### Property 15: Withdrawal propagation across repost chain

*For any* candidate who withdraws an application on a role, the candidate SHALL not appear in the review_queue of any role in the same repost chain (including the current role and all future reposts).

**Validates: Requirements 12.5**

### Property 16: Pilot mode prevents auto-archiving

*For any* ghost job signal that would normally trigger auto-archiving, if `ghost_job_pilot_mode = true`, the system SHALL log the event to audit_logs but SHALL NOT set `is_active = false` or `auto_archived = true` on any role.

**Validates: Requirements 13.2**

## Error Handling

### Edge Function Error Handling

All new and modified edge functions follow the existing error handling patterns:

| Error Scenario | Response | Behavior |
|---------------|----------|----------|
| Repost during cooldown | 403 `{ error: "Repost cooldown active. You can repost after {time}." }` | Reject with remaining time |
| Repost limit exceeded | 403 `{ error: "This role has been reposted 3 times. Please create a new role." }` | Reject with guidance |
| Ghost-job-monitor DB failure | 500 logged, job continues | Non-fatal — process remaining roles |
| Notification delivery failure | Logged, not propagated | Best-effort — never blocks primary operation |
| Review-rate-calculator division by zero | Score defaults to 100 | No candidates = no penalty |
| Cooldown computation on role without expires_at | Skip role, log warning | Defensive — should not happen |
| Audit log insert failure | Logged to console | Non-fatal — never blocks primary operation |

### Dashboard Error Handling

| Error Scenario | UI Behavior |
|---------------|-------------|
| Failed to fetch unreviewed count | Show gate question with "Unable to verify review status. Please check your review queue." |
| Failed to fetch cooldown status | Disable repost button, show "Unable to check repost eligibility." |
| Repost API returns 403 (cooldown) | Show cooldown message with remaining time |
| Repost API returns 403 (limit) | Show limit message with "Create fresh role" button |
| Network error during repost | Show retry option |

### Candidate App Error Handling

| Error Scenario | UI Behavior |
|---------------|-------------|
| Missing posted_at on role | Don't show posting age label |
| Missing expires_at on role | Don't show expiry label |

## Testing Strategy

### Property-Based Tests

Property-based testing is appropriate for this feature because it contains significant pure computation logic (accountability score formula, cooldown computation, expiry calculation, ghost job detection conditions, label formatting) that varies meaningfully with inputs.

**Library:** [fast-check](https://github.com/dubzzz/fast-check) (TypeScript PBT library)

**Configuration:**
- Minimum 100 iterations per property test
- Each test tagged with: `Feature: ghost-job-prevention, Property {N}: {title}`

**Properties to implement as PBT:**
- Property 1: Expiry computation (pure date arithmetic)
- Property 2: Unreviewed candidate filter (set filtering logic)
- Property 5: Repost chain integrity (counter arithmetic)
- Property 6: Repost limit enforcement (boundary condition)
- Property 7: Cooldown computation and enforcement (date arithmetic + comparison)
- Property 8: Ghost job nudge conditions (multi-condition logic)
- Property 9: Ghost job flagging conditions (multi-condition logic)
- Property 12: Posting age label computation (date formatting logic)
- Property 13: Accountability score computation (formula + clamping)
- Property 14: Incomplete assessment exclusion (filtering logic)
- Property 16: Pilot mode prevents auto-archiving (conditional behavior)

**Properties better suited to integration/example tests:**
- Property 3: Question preservation on repost (requires DB round-trip)
- Property 4: Unreviewed candidate carry-forward (requires DB operations)
- Property 10: Repeated repost detection (requires repost chain traversal in DB)
- Property 11: Graduated inactivity response (requires DB state + time)
- Property 15: Withdrawal propagation (requires DB operations across chain)

### Unit Tests (Example-Based)

- Gate question UI flow (modal display, blocking, navigation)
- Secondary prompt display when zero decisions detected
- Dashboard indicator rendering (review rate, repost count, badges)
- Cooldown countdown display
- "Create fresh role" button when limit reached
- Notification event type validation for each new event type
- Audit log entry creation for each new action type

### Integration Tests

- Full repost flow: expire role → wait cooldown → gate question → repost → verify new role + carried candidates
- Ghost-job-monitor end-to-end: create role with ghost signals → run monitor → verify flagging/notifications
- Review-rate-calculator end-to-end: create roles with decisions → run calculator → verify scores
- Notification delivery for each new event type
- Account suspension/deletion → role archival + candidate notification
- Withdrawal propagation across a 3-role repost chain

### Existing Test Compatibility

All 221 existing tests must continue to pass. The changes are additive:
- New columns have defaults (false, NULL, 0, 100) so existing data is unaffected
- New edge functions are independent — no changes to existing function signatures
- Modified functions (role-post, role-expiry, hirer-decision) add behavior without changing existing response shapes
- The `platform_config` table is new and doesn't affect existing queries
