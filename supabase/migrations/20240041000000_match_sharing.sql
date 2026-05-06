-- =============================================================================
-- CutTheCrap Hiring Platform — Match Sharing & Review
--
-- Enables hirers to share a subset of confirmed matches with external reviewers
-- (typically a tech lead) for a read-only comparison view. Reviewers leave a
-- verdict (recommend / pass) plus optional note per candidate. No login for
-- reviewer. Token-based access. Link expires automatically.
--
-- Data model:
--   match_share_groups — one row per "share event"
--   match_share_links  — one row per token (per-recipient + optional copy-link)
--   match_share_verdicts — one row per (link, match, reviewer) verdict
--
-- Privacy:
--   - Reviewer never sees candidate names, audio, demographics
--   - Each reviewer sees only their own verdicts
--   - Public endpoints (no auth) scoped by opaque token only
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. match_share_groups — logical share event
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS match_share_groups (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id      UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id       UUID        NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  match_ids     UUID[]      NOT NULL,
  note          TEXT,
  expiry_days   INTEGER     NOT NULL DEFAULT 7
                CHECK (expiry_days IN (3, 7, 14)),
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (cardinality(match_ids) >= 1),
  CHECK (char_length(coalesce(note, '')) <= 300)
);

CREATE INDEX IF NOT EXISTS idx_share_groups_hirer
  ON match_share_groups (hirer_id);

CREATE INDEX IF NOT EXISTS idx_share_groups_role
  ON match_share_groups (role_id);

CREATE INDEX IF NOT EXISTS idx_share_groups_expires
  ON match_share_groups (expires_at);

COMMENT ON TABLE match_share_groups IS
  'Logical share event. Each row represents one hirer sharing one '
  'subset of matches with one or more reviewers. Links (tokens) '
  'belong to a group.';

-- ---------------------------------------------------------------------------
-- 2. match_share_links — per-recipient tokens
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS match_share_links (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id        UUID        NOT NULL REFERENCES match_share_groups(id) ON DELETE CASCADE,
  token           TEXT        NOT NULL UNIQUE,
  reviewer_email  TEXT,  -- null for generic copy-link token
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (reviewer_email IS NULL OR reviewer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

CREATE INDEX IF NOT EXISTS idx_share_links_token
  ON match_share_links (token);

CREATE INDEX IF NOT EXISTS idx_share_links_group
  ON match_share_links (group_id);

COMMENT ON TABLE match_share_links IS
  'Per-reviewer access token. Email recipients get a unique token '
  'bound to their email. Copy-link use case gets a token with '
  'reviewer_email = NULL (reviewer provides email when submitting a verdict).';

-- ---------------------------------------------------------------------------
-- 3. match_share_verdicts — reviewer input
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS match_share_verdicts (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  share_link_id   UUID        NOT NULL REFERENCES match_share_links(id) ON DELETE CASCADE,
  match_id        UUID        NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  verdict         TEXT        CHECK (verdict IN ('recommend', 'pass') OR verdict IS NULL),
  note            TEXT,
  reviewer_email  TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (share_link_id, match_id, reviewer_email),
  CHECK (char_length(coalesce(note, '')) <= 1000),
  CHECK (reviewer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

CREATE INDEX IF NOT EXISTS idx_share_verdicts_link
  ON match_share_verdicts (share_link_id);

CREATE INDEX IF NOT EXISTS idx_share_verdicts_match
  ON match_share_verdicts (match_id);

COMMENT ON TABLE match_share_verdicts IS
  'Reviewer verdicts on shared candidates. Unique on '
  '(share_link_id, match_id, reviewer_email) so each reviewer has at '
  'most one verdict per candidate per share link.';

-- ---------------------------------------------------------------------------
-- 4. RLS — all tables locked. Public reviewer access goes through edge
--    functions using the service role. Hirer access goes through edge
--    functions that verify hirer_id ownership.
-- ---------------------------------------------------------------------------
ALTER TABLE match_share_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_share_verdicts ENABLE ROW LEVEL SECURITY;

-- Hirers can read their own share groups (used by the verdict-summary query).
CREATE POLICY share_groups_owner_read ON match_share_groups
  FOR SELECT
  TO authenticated
  USING (
    hirer_id IN (
      SELECT id FROM hirers WHERE auth_user_id = auth.uid()
    )
  );

-- Hirers can read links belonging to their groups.
CREATE POLICY share_links_owner_read ON match_share_links
  FOR SELECT
  TO authenticated
  USING (
    group_id IN (
      SELECT id FROM match_share_groups
      WHERE hirer_id IN (
        SELECT id FROM hirers WHERE auth_user_id = auth.uid()
      )
    )
  );

-- Hirers can read verdicts on their shares.
CREATE POLICY share_verdicts_owner_read ON match_share_verdicts
  FOR SELECT
  TO authenticated
  USING (
    share_link_id IN (
      SELECT l.id FROM match_share_links l
      JOIN match_share_groups g ON g.id = l.group_id
      WHERE g.hirer_id IN (
        SELECT id FROM hirers WHERE auth_user_id = auth.uid()
      )
    )
  );

-- No public (anon) policies — reviewer reads/writes go via service role.

-- ---------------------------------------------------------------------------
-- 5. Trigger — keep updated_at fresh on verdict upserts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION touch_match_share_verdict()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $func$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$func$;

DROP TRIGGER IF EXISTS trg_touch_match_share_verdict ON match_share_verdicts;
CREATE TRIGGER trg_touch_match_share_verdict
  BEFORE UPDATE ON match_share_verdicts
  FOR EACH ROW
  EXECUTE FUNCTION touch_match_share_verdict();
