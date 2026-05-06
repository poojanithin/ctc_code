'use client';

export interface GhostNudgeState {
  isNudging: boolean;
  candidatesWaiting: number;
  daysSinceLastReview: number;
  isExpiringSoon: boolean; // under 2 days
  repostState: 'eligible' | 'cooldown' | 'limit_reached';
  cooldownHoursRemaining: number;
  repostsUsed: number;
  repostsRemaining: number;
}

export function computeGhostNudge(role: {
  posted_at: string;
  expires_at: string;
  is_active: boolean;
  _waiting_count: number;
  last_hirer_review_at: string | null;
  repost_count: number;
  repost_cooldown_until: string | null;
}): GhostNudgeState {
  const now = Date.now();
  const postedAt = new Date(role.posted_at).getTime();
  const expiresAt = new Date(role.expires_at).getTime();
  const daysSincePosted = (now - postedAt) / (24 * 60 * 60 * 1000);
  const hoursUntilExpiry = (expiresAt - now) / (60 * 60 * 1000);

  // Last review time
  const lastReviewAt = role.last_hirer_review_at ? new Date(role.last_hirer_review_at).getTime() : postedAt;
  const hoursSinceLastReview = (now - lastReviewAt) / (60 * 60 * 1000);
  const daysSinceLastReview = Math.floor(hoursSinceLastReview / 24);

  // Nudge criteria: active, 3+ days old, candidates waiting, 48+ hours since last review
  const isNudging = role.is_active && daysSincePosted >= 3 && role._waiting_count > 0 && hoursSinceLastReview >= 48;

  // Expiring soon: under 2 days
  const isExpiringSoon = hoursUntilExpiry > 0 && hoursUntilExpiry < 48;

  // Repost state
  let repostState: 'eligible' | 'cooldown' | 'limit_reached' = 'eligible';
  let cooldownHoursRemaining = 0;

  if (role.repost_count >= 3) {
    repostState = 'limit_reached';
  } else if (role.repost_cooldown_until) {
    const cooldownEnd = new Date(role.repost_cooldown_until).getTime();
    if (cooldownEnd > now) {
      repostState = 'cooldown';
      cooldownHoursRemaining = Math.ceil((cooldownEnd - now) / (60 * 60 * 1000));
    }
  }

  return {
    isNudging,
    candidatesWaiting: role._waiting_count,
    daysSinceLastReview,
    isExpiringSoon,
    repostState,
    cooldownHoursRemaining,
    repostsUsed: role.repost_count,
    repostsRemaining: Math.max(0, 3 - role.repost_count),
  };
}
