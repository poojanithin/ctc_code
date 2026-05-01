-- =============================================================================
-- CutTheCrap Hiring Platform — Match Relay Addresses
-- Requirement 29
--
-- Creates the match_relays table for masked email relay.
-- Each match gets a unique relay address match-{uuid}@mail.cutthecrap.io.
-- Relays expire 30 days after creation.
-- =============================================================================

CREATE TABLE IF NOT EXISTS match_relays (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id       UUID        NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  relay_address  TEXT        NOT NULL UNIQUE,
  hirer_id       UUID        NOT NULL REFERENCES hirers(id),
  candidate_id   UUID        NOT NULL REFERENCES candidates(id),
  email_count    INTEGER     NOT NULL DEFAULT 0,
  expires_at     TIMESTAMPTZ NOT NULL,
  is_active      BOOLEAN     NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_match_relays_address
  ON match_relays (relay_address);

CREATE INDEX IF NOT EXISTS idx_match_relays_candidate
  ON match_relays (candidate_id);

CREATE INDEX IF NOT EXISTS idx_match_relays_expires
  ON match_relays (expires_at)
  WHERE is_active = true;

COMMENT ON TABLE match_relays IS
  'Masked email relay addresses for post-match communication. '
  'Each match gets a unique relay address. Neither side''s real email '
  'is exposed by the platform. Requirement 29.';

-- ---------------------------------------------------------------------------
-- Daily cron job to expire relay addresses
-- Requirement 29.14
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION expire_match_relays()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $func$
BEGIN
  UPDATE match_relays
  SET is_active = false
  WHERE expires_at < now()
    AND is_active = true;

  RAISE LOG 'expire_match_relays: deactivated expired relay addresses';
END;
$func$;

SELECT cron.schedule(
  'relay-expiry',
  '0 2 * * *',  -- daily at 2am
  $cron$ SELECT expire_match_relays(); $cron$
);
