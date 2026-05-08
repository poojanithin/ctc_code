-- =============================================================================
-- CutTheCrapp — Hirer In-App Notifications
--
-- Bell notification system for hirers. Events are inserted by edge functions
-- and displayed in a dropdown in the dashboard header.
-- =============================================================================

CREATE TABLE IF NOT EXISTS hirer_notifications (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id    UUID        NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  type        TEXT        NOT NULL,
  title       TEXT        NOT NULL,
  body        TEXT,
  metadata    JSONB,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hirer_notifications_hirer_unread
  ON hirer_notifications (hirer_id, read_at)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hirer_notifications_hirer_created
  ON hirer_notifications (hirer_id, created_at DESC);

COMMENT ON TABLE hirer_notifications IS
  'In-app notifications for hirers. Displayed in the bell dropdown. '
  'Types: match_created, verdict_submitted, candidate_replied, role_expiring, role_expired.';

-- RLS
ALTER TABLE hirer_notifications ENABLE ROW LEVEL SECURITY;

-- Hirers can read their own notifications
CREATE POLICY notifications_owner_read ON hirer_notifications
  FOR SELECT TO authenticated
  USING (hirer_id IN (SELECT id FROM hirers WHERE auth_user_id = auth.uid()));

-- Hirers can update (mark as read) their own notifications
CREATE POLICY notifications_owner_update ON hirer_notifications
  FOR UPDATE TO authenticated
  USING (hirer_id IN (SELECT id FROM hirers WHERE auth_user_id = auth.uid()));

-- Enable realtime for live badge updates
ALTER PUBLICATION supabase_realtime ADD TABLE hirer_notifications;
