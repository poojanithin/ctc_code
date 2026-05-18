-- =============================================================================
-- CutTheCrapp — Role-triggered sourcing campaigns
--
-- Adds a separate pre-consent sourcing layer. Sourced people are not inserted
-- into candidates, applications, review_queue, or matches until they click
-- through and explicitly apply using the existing candidate flow.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sourcing_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'failed')),
  role_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_query JSONB NOT NULL DEFAULT '{}'::jsonb,
  daily_send_cap INTEGER NOT NULL DEFAULT 20 CHECK (daily_send_cap BETWEEN 0 AND 500),
  total_send_cap INTEGER NOT NULL DEFAULT 100 CHECK (total_send_cap BETWEEN 0 AND 5000),
  leads_found_count INTEGER NOT NULL DEFAULT 0 CHECK (leads_found_count >= 0),
  outreach_sent_count INTEGER NOT NULL DEFAULT 0 CHECK (outreach_sent_count >= 0),
  clicked_count INTEGER NOT NULL DEFAULT 0 CHECK (clicked_count >= 0),
  applied_count INTEGER NOT NULL DEFAULT 0 CHECK (applied_count >= 0),
  bounced_count INTEGER NOT NULL DEFAULT 0 CHECK (bounced_count >= 0),
  unsubscribed_count INTEGER NOT NULL DEFAULT 0 CHECK (unsubscribed_count >= 0),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (role_id)
);

CREATE INDEX IF NOT EXISTS idx_sourcing_campaigns_hirer_created
  ON sourcing_campaigns(hirer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sourcing_campaigns_role
  ON sourcing_campaigns(role_id);

CREATE TABLE IF NOT EXISTS sourcing_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES sourcing_campaigns(id) ON DELETE CASCADE,
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  contact_email TEXT,
  contact_email_hash TEXT,
  display_name TEXT,
  source TEXT NOT NULL,
  source_url TEXT,
  observed_skills TEXT[] NOT NULL DEFAULT '{}'::text[],
  observed_location TEXT,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'discovered'
    CHECK (
      status IN (
        'discovered',
        'outreach_queued',
        'outreach_sent',
        'clicked',
        'applied',
        'bounced',
        'unsubscribed',
        'suppressed',
        'skipped'
      )
    ),
  tracking_token UUID NOT NULL DEFAULT gen_random_uuid(),
  email_template_version TEXT,
  sent_at TIMESTAMPTZ,
  clicked_at TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, dedupe_key),
  UNIQUE (tracking_token)
);

CREATE INDEX IF NOT EXISTS idx_sourcing_leads_campaign_status
  ON sourcing_leads(campaign_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sourcing_leads_role_status
  ON sourcing_leads(role_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sourcing_leads_email_hash
  ON sourcing_leads(contact_email_hash)
  WHERE contact_email_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS sourcing_outreach_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES sourcing_campaigns(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES sourcing_leads(id) ON DELETE SET NULL,
  event TEXT NOT NULL
    CHECK (
      event IN (
        'campaign_created',
        'lead_discovered',
        'lead_suppressed',
        'outreach_queued',
        'outreach_sent',
        'outreach_failed',
        'clicked',
        'applied',
        'bounced',
        'unsubscribed'
      )
    ),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sourcing_outreach_events_campaign_created
  ON sourcing_outreach_events(campaign_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sourcing_outreach_events_lead_created
  ON sourcing_outreach_events(lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sourcing_suppression_list (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_email_hash TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribe', 'bounce', 'complaint', 'manual')),
  source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE sourcing_campaigns IS
  'One auto-created sourcing campaign per posted role. Contains only campaign summary data visible to the owning hirer.';

COMMENT ON TABLE sourcing_leads IS
  'Pre-consent sourced leads. Service-role only; never joined into candidates/applications until the person explicitly applies.';

COMMENT ON TABLE sourcing_outreach_events IS
  'Audit trail for sourcing lead discovery, outreach, clicks, opt-outs, and applications.';

COMMENT ON TABLE sourcing_suppression_list IS
  'Global hashed email suppression list for sourced outreach opt-outs, bounces, and complaints.';

ALTER TABLE sourcing_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE sourcing_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE sourcing_outreach_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sourcing_suppression_list ENABLE ROW LEVEL SECURITY;

CREATE POLICY sourcing_campaigns_select_own
  ON sourcing_campaigns
  FOR SELECT
  TO authenticated
  USING (hirer_id = get_hirer_id_for_user());

-- sourcing_leads, sourcing_outreach_events, and sourcing_suppression_list have
-- no authenticated policies by design. They are service-role only because they
-- contain pre-consent lead/contact metadata.
