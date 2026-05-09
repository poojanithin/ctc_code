-- =============================================================================
-- CutTheCrapp — Add 'dismissed' to applications.status constraint
--
-- The candidate app sends direction="no" which sets status='dismissed'.
-- The original CHECK constraint only allowed: pending, matched, withdrawn, expired, rejected.
-- This migration adds 'dismissed' to the allowed values.
--
-- A dismissed application:
--   - Does NOT count toward the 10 active application limit (limit counts 'pending' only)
--   - Permanently excludes the role from the candidate's swipe stack
--   - Is never shown to the hirer
-- =============================================================================

-- Drop the existing CHECK constraint and recreate with 'dismissed' included
ALTER TABLE applications
  DROP CONSTRAINT IF EXISTS applications_status_check;

ALTER TABLE applications
  ADD CONSTRAINT applications_status_check
  CHECK (status IN ('pending', 'matched', 'withdrawn', 'expired', 'rejected', 'dismissed'));
