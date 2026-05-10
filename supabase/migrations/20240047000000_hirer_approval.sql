-- =============================================================================
-- CutTheCrapp — Hirer Approval System
--
-- Hirers can sign up freely but must be approved before accessing the platform.
-- approved_at = NULL means pending review.
-- approved_at = timestamp means active.
-- Invite token holders are auto-approved on signup.
-- =============================================================================

-- Add approved_at column (NULL = pending, timestamp = approved)
ALTER TABLE hirers
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- Auto-approve the existing hirer (uvhireee@gmail.com)
UPDATE hirers SET approved_at = now() WHERE approved_at IS NULL;

COMMENT ON COLUMN hirers.approved_at IS
  'NULL = pending admin approval. Set to timestamp when approved. '
  'Invite-token signups are auto-approved. Dashboard blocked until approved.';
