-- CutTheCrapp — hirer magic links, WhatsApp notification audit, and comparison tracking
-- Additive migration only. Existing RLS policies and matching logic are untouched.

ALTER TABLE hirers
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT,
  ADD COLUMN IF NOT EXISTS magic_link_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS magic_link_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS magic_link_redirect_path TEXT,
  ADD COLUMN IF NOT EXISTS magic_link_created_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hirers_magic_link_token_hash
  ON hirers (magic_link_token_hash)
  WHERE magic_link_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hirers_whatsapp_number
  ON hirers (whatsapp_number)
  WHERE whatsapp_number IS NOT NULL;

COMMENT ON COLUMN hirers.whatsapp_number IS
  'Optional E.164 WhatsApp number used for shortlist and login notifications.';
COMMENT ON COLUMN hirers.magic_link_token_hash IS
  'SHA-256 hash of the current one-time hirer magic-link token. Raw tokens are never stored.';
COMMENT ON COLUMN hirers.magic_link_redirect_path IS
  'Internal path to land on after a valid magic-link verification.';

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS comparison_viewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS comparison_view_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shortlist_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS shortlist_nudged_at TIMESTAMPTZ;

COMMENT ON COLUMN roles.comparison_viewed_at IS
  'Last time the owning hirer opened the role comparison view.';
COMMENT ON COLUMN roles.comparison_view_count IS
  'Number of comparison view opens by the owning hirer.';
COMMENT ON COLUMN roles.shortlist_notified_at IS
  'When the shortlist-ready WhatsApp/email notification was sent.';
COMMENT ON COLUMN roles.shortlist_nudged_at IS
  'When the 48-hour follow-up notification was last sent.';

ALTER TABLE applications
  DROP CONSTRAINT IF EXISTS applications_status_check;

ALTER TABLE applications
  ADD CONSTRAINT applications_status_check
  CHECK (
    status IN (
      'pending',
      'matched',
      'withdrawn',
      'expired',
      'rejected',
      'dismissed',
      'interview_requested',
      'passed'
    )
  );

CREATE TABLE IF NOT EXISTS whatsapp_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id UUID REFERENCES roles(id) ON DELETE SET NULL,
  trigger_type TEXT NOT NULL CHECK (
    trigger_type IN (
      'shortlist_ready',
      'shortlist_nudge',
      'candidate_interview_accepted',
      'weekly_digest',
      'magic_link',
      'interview_request_confirmed'
    )
  ),
  message_body TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered BOOLEAN NOT NULL DEFAULT false,
  whatsapp_message_id TEXT,
  magic_link_token_hash TEXT,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'email', 'none')),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'skipped')),
  error_message TEXT,
  retry_after TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_notifications_hirer_sent
  ON whatsapp_notifications (hirer_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_notifications_role_trigger
  ON whatsapp_notifications (role_id, trigger_type, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_notifications_magic_link_hash
  ON whatsapp_notifications (magic_link_token_hash)
  WHERE magic_link_token_hash IS NOT NULL;

ALTER TABLE whatsapp_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_notifications_select_own_hirer ON whatsapp_notifications;
CREATE POLICY whatsapp_notifications_select_own_hirer
  ON whatsapp_notifications
  FOR SELECT
  TO authenticated
  USING (
    hirer_id IN (
      SELECT id FROM hirers WHERE auth_user_id = auth.uid()
    )
  );
