-- CutTheCrapp — Central account activation controls
--
-- Existing state remains authoritative:
-- - hirers.approved_at controls hirer access
-- - candidates.is_active controls candidate matching eligibility
-- These profile columns provide a single admin/audit surface across account types.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deactivation_reason TEXT,
  ADD COLUMN IF NOT EXISTS deactivated_by TEXT,
  ADD COLUMN IF NOT EXISTS reactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reactivated_by TEXT;

CREATE INDEX IF NOT EXISTS idx_profiles_deactivated_at
  ON profiles (deactivated_at)
  WHERE deactivated_at IS NOT NULL;

COMMENT ON COLUMN profiles.deactivated_at IS
  'Non-null means this auth account has been administratively deactivated.';

COMMENT ON COLUMN profiles.deactivation_reason IS
  'Admin-supplied reason for deactivation, for operational audit only.';
