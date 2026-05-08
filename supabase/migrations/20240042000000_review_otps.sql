-- =============================================================================
-- CutTheCrapp Hiring Platform — Review Link OTP Verification
--
-- Adds email-based OTP verification for shared review links.
-- Reviewers must verify their email before seeing candidate data.
-- Removes the generic copy-link concept (all tokens are email-bound).
--
-- Table: review_otps — stores hashed OTP codes with expiry and attempt limits
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. review_otps — OTP verification records
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_otps (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  share_link_id UUID        NOT NULL REFERENCES match_share_links(id) ON DELETE CASCADE,
  email         TEXT        NOT NULL,
  otp_hash      TEXT        NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  attempts      INTEGER     NOT NULL DEFAULT 0,
  verified_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  CHECK (attempts >= 0 AND attempts <= 10)
);

CREATE INDEX IF NOT EXISTS idx_review_otps_link_email
  ON review_otps (share_link_id, email);

CREATE INDEX IF NOT EXISTS idx_review_otps_expires
  ON review_otps (expires_at);

COMMENT ON TABLE review_otps IS
  'OTP verification for shared review links. Each row represents one '
  'OTP send event. Verified_at is set when the reviewer enters the '
  'correct code. Max 5 attempts per OTP, 10-minute expiry.';

-- ---------------------------------------------------------------------------
-- 2. Add verified_at column to match_share_links for session tracking
-- ---------------------------------------------------------------------------
ALTER TABLE match_share_links
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

COMMENT ON COLUMN match_share_links.verified_at IS
  'Set when the reviewer successfully verifies via OTP. Used to gate '
  'access to candidate data on the public review page.';

-- ---------------------------------------------------------------------------
-- 3. RLS — locked down, accessed via service role only
-- ---------------------------------------------------------------------------
ALTER TABLE review_otps ENABLE ROW LEVEL SECURITY;

-- No public policies — all access goes through edge functions with service role.

-- ---------------------------------------------------------------------------
-- 4. Cleanup function — delete expired OTPs (run via pg_cron or manual)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cleanup_expired_review_otps()
RETURNS void
LANGUAGE plpgsql
AS $func$
BEGIN
  DELETE FROM review_otps WHERE expires_at < now() - interval '1 hour';
END;
$func$;
