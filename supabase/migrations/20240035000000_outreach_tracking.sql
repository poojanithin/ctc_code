-- =============================================================================
-- Outreach Tracking
-- Adds outreach state columns to matches table
-- =============================================================================

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS outreach_status TEXT NOT NULL DEFAULT 'not_contacted'
    CHECK (outreach_status IN ('not_contacted', 'outreach_sent', 'replied')),
  ADD COLUMN IF NOT EXISTS outreach_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ;
