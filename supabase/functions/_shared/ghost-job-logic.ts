/**
 * ghost-job-logic.ts — Pure computation functions for ghost job prevention.
 *
 * All functions are pure (no side effects, no DB calls) so they can be
 * tested with property-based testing in Node.js.
 *
 * Requirements: 38.1-38.16
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const MAX_REPOSTS = 3;

// ---------------------------------------------------------------------------
// Expiry and cooldown
// ---------------------------------------------------------------------------

/** Returns postedAt + 7 days exactly. Requirement 38.1 */
export function computeExpiresAt(postedAt: Date): Date {
  return new Date(postedAt.getTime() + SEVEN_DAYS_MS);
}

/** Returns expiresAt + 24 hours. Requirement 38.5 */
export function computeRepostCooldownUntil(expiresAt: Date): Date {
  return new Date(expiresAt.getTime() + TWENTY_FOUR_HOURS_MS);
}

// ---------------------------------------------------------------------------
// Repost validation
// ---------------------------------------------------------------------------

export interface RepostAllowedResult {
  allowed: boolean;
  reason?: string;
  hoursRemaining?: number;
}

/**
 * Check if a repost is allowed based on count and cooldown.
 * Requirements: 38.4, 38.5
 */
export function isRepostAllowed(
  repostCount: number,
  cooldownUntil: Date | null,
  now: Date
): RepostAllowedResult {
  if (repostCount >= MAX_REPOSTS) {
    return {
      allowed: false,
      reason: "This role has been reposted 3 times. Please create a new role to continue hiring for this position.",
    };
  }

  if (cooldownUntil && now.getTime() < cooldownUntil.getTime()) {
    const hoursRemaining = Math.ceil(
      (cooldownUntil.getTime() - now.getTime()) / (60 * 60 * 1000)
    );
    return {
      allowed: false,
      reason: `You can repost this role in ${hoursRemaining} hour${hoursRemaining !== 1 ? "s" : ""}. Take this time to review your existing candidates.`,
      hoursRemaining,
    };
  }

  return { allowed: true };
}

// ---------------------------------------------------------------------------
// Unreviewed candidate counting
// ---------------------------------------------------------------------------

export interface QueueEntry {
  candidate_id: string;
  hirer_reviewed: boolean;
  is_complete: boolean;
  is_valid: boolean;
}

/**
 * Count unreviewed candidates: hirer_reviewed=false AND is_complete=true AND is_valid=true.
 * Requirement 38.2 AC5
 */
export function countUnreviewedCandidates(
  queue: Array<{ hirer_reviewed: boolean; is_complete: boolean; is_valid: boolean }>
): number {
  return queue.filter(
    (e) => !e.hirer_reviewed && e.is_complete && e.is_valid
  ).length;
}

// ---------------------------------------------------------------------------
// Carry-forward filtering
// ---------------------------------------------------------------------------

/**
 * Filter candidates eligible for carry-forward to a reposted role.
 * Returns unreviewed candidates with completed valid assessments,
 * excluding withdrawn candidates.
 * Requirements: 38.3 AC3, 38.12 AC5
 */
export function filterCarryForwardCandidates(
  queue: QueueEntry[],
  withdrawnCandidateIds: Set<string>
): QueueEntry[] {
  return queue.filter(
    (e) =>
      !e.hirer_reviewed &&
      e.is_complete &&
      e.is_valid &&
      !withdrawnCandidateIds.has(e.candidate_id)
  );
}

// ---------------------------------------------------------------------------
// Accountability score
// ---------------------------------------------------------------------------

export interface AccountabilityMetrics {
  ghost_job_flag_count: number;
  repost_without_review_count: number;
  review_rate: number; // 0.0 to 1.0
  avg_response_days: number; // capped at 7
}

/**
 * Compute the effective ghost job flag count with time-based decay.
 *
 * Decay rules:
 *   - Flag < 90 days old → counts fully (weight 1.0)
 *   - Flag 90-180 days old → counts as half (weight 0.5)
 *   - Flag > 180 days old → counts as zero (weight 0.0)
 *
 * The raw ghost_job_flag_count on the hirers table is kept as a lifetime
 * counter for audit purposes. This function computes the effective count
 * from individual flag event timestamps.
 */
export function computeEffectiveGhostFlagCount(
  flagEvents: Array<{ flagged_at: Date }>,
  now: Date
): number {
  const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
  const ONE_EIGHTY_DAYS_MS = 180 * 24 * 60 * 60 * 1000;

  let effective = 0;
  for (const event of flagEvents) {
    const ageMs = now.getTime() - event.flagged_at.getTime();
    if (ageMs < NINETY_DAYS_MS) {
      effective += 1.0;
    } else if (ageMs < ONE_EIGHTY_DAYS_MS) {
      effective += 0.5;
    }
    // > 180 days: counts as 0
  }
  return effective;
}

/**
 * Compute accountability score.
 *
 * Formula:
 *   score = 100
 *     - ghost_job_flag_count * 20    (unbounded; each flag costs 20 points)
 *     - repost_without_review_count * 10  (unbounded; each bad repost costs 10)
 *     - (1 - review_rate) * 30       (max -30 when review_rate = 0)
 *     - min(avg_response_days, 7) * 5  (max -35 when response >= 7 days)
 *
 * Worst case: score goes below 0, clamped to 0.
 * Best case: 100 (no flags, no bad reposts, 100% review rate, instant response).
 *
 * Result clamped to [0, 100].
 */
export function computeAccountabilityScore(metrics: AccountabilityMetrics): number {
  const raw =
    100 -
    metrics.ghost_job_flag_count * 20 -
    metrics.repost_without_review_count * 10 -
    (1 - metrics.review_rate) * 30 -
    Math.min(metrics.avg_response_days, 7) * 5;

  return Math.max(0, Math.min(100, Math.round(raw * 100) / 100));
}

// ---------------------------------------------------------------------------
// Ghost job detection conditions
// ---------------------------------------------------------------------------

/**
 * Should we send a nudge email for this role?
 * Conditions: 3+ days active, 0 reviews, 5+ candidates with completed assessments.
 * Requirement 38.6 AC2
 */
export function shouldTriggerNudge(
  role: {
    posted_at: Date;
    reviewed_count: number;
    queue_size_with_completed_assessments: number;
  },
  now: Date
): boolean {
  const daysSincePosted =
    (now.getTime() - role.posted_at.getTime()) / (24 * 60 * 60 * 1000);
  return (
    daysSincePosted >= 3 &&
    role.reviewed_count === 0 &&
    role.queue_size_with_completed_assessments >= 5
  );
}

/**
 * Should this role be flagged as ghost_job_suspected on expiry?
 * Conditions: 0 hirer decisions AND 5+ candidates with completed assessments.
 * Requirement 38.6 AC3
 */
export function shouldFlagGhostJob(role: {
  decision_count: number;
  queue_size_with_completed_assessments: number;
}): boolean {
  return (
    role.decision_count === 0 &&
    role.queue_size_with_completed_assessments >= 5
  );
}

/**
 * Should this role be excluded from ghost job detection?
 * True if ALL candidates have incomplete or invalid assessments.
 * Requirement 38.12 AC4
 */
export function shouldExcludeFromGhostDetection(
  queueEntries: Array<{ is_complete: boolean; is_valid: boolean }>
): boolean {
  if (queueEntries.length === 0) return true;
  return queueEntries.every((e) => !e.is_complete || !e.is_valid);
}

// ---------------------------------------------------------------------------
// Hirer inactivity
// ---------------------------------------------------------------------------

export type InactivityAction =
  | "none"
  | "warning_14"
  | "warning_21"
  | "auto_archive_30";

/**
 * Determine the inactivity action based on last login.
 * Requirement 38.8
 */
export function getInactivityAction(
  lastLoginAt: Date | null,
  now: Date
): InactivityAction {
  if (!lastLoginAt) return "auto_archive_30"; // never logged in = treat as 30+ days

  const daysSinceLogin =
    (now.getTime() - lastLoginAt.getTime()) / (24 * 60 * 60 * 1000);

  if (daysSinceLogin >= 30) return "auto_archive_30";
  if (daysSinceLogin >= 21) return "warning_21";
  if (daysSinceLogin >= 14) return "warning_14";
  return "none";
}

// ---------------------------------------------------------------------------
// Posting age label
// ---------------------------------------------------------------------------

/**
 * Compute the posting age label for the candidate swipe stack.
 * Requirement 38.9 AC1, AC2
 */
export function computePostingAgeLabel(
  postedAt: Date,
  expiresAt: Date,
  now: Date
): string {
  const hoursUntilExpiry =
    (expiresAt.getTime() - now.getTime()) / (60 * 60 * 1000);

  // "Expires today" takes priority when < 24 hours until expiry and still active
  if (hoursUntilExpiry > 0 && hoursUntilExpiry < 24) {
    return "Expires today";
  }

  const daysSincePosted =
    (now.getTime() - postedAt.getTime()) / (24 * 60 * 60 * 1000);

  if (daysSincePosted < 1) return "Posted today";

  const days = Math.floor(daysSincePosted);
  return `Posted ${days} day${days !== 1 ? "s" : ""} ago`;
}

/**
 * Compute the expiry countdown for the hirer dashboard.
 * Requirement 38.11 AC3
 */
export function computeExpiryCountdown(expiresAt: Date, now: Date): string {
  const diffMs = expiresAt.getTime() - now.getTime();

  if (diffMs <= 0) {
    const sinceDiffMs = now.getTime() - expiresAt.getTime();
    const days = Math.floor(sinceDiffMs / (24 * 60 * 60 * 1000));
    const hours = Math.floor(
      (sinceDiffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000)
    );
    if (days > 0) return `Expired ${days} day${days !== 1 ? "s" : ""} ago`;
    return `Expired ${hours} hour${hours !== 1 ? "s" : ""} ago`;
  }

  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor(
    (diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000)
  );

  if (days > 0) {
    return `Expires in ${days} day${days !== 1 ? "s" : ""} ${hours} hour${hours !== 1 ? "s" : ""}`;
  }
  return `Expires in ${hours} hour${hours !== 1 ? "s" : ""}`;
}
