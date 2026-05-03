-- Migration 20240026: Ghost Job Prevention
-- Requirements: 38.1-38.16
--
-- Adds ghost job detection, repost cooldown, accountability scoring,
-- and platform config for pilot mode.

-- ---------------------------------------------------------------------------
-- 1. Add columns to roles table
-- ---------------------------------------------------------------------------
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS repost_cooldown_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ghost_job_suspected BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ghost_job_flagged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_rate NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS last_hirer_review_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_archived_reason TEXT;

-- ---------------------------------------------------------------------------
-- 2. Add columns to hirers table
-- ---------------------------------------------------------------------------
ALTER TABLE hirers
  ADD COLUMN IF NOT EXISTS accountability_score NUMERIC(5,2) DEFAULT 100,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS total_roles_posted INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_candidates_reviewed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ghost_job_flag_count INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- 3. Create platform_config table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT UNIQUE NOT NULL,
  value JSONB DEFAULT '{}',
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Insert initial pilot mode config
INSERT INTO platform_config (key, value)
VALUES ('ghost_job_pilot_mode', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Add indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_roles_ghost_job_suspected
  ON roles (ghost_job_suspected) WHERE ghost_job_suspected = true;

CREATE INDEX IF NOT EXISTS idx_roles_auto_archived
  ON roles (auto_archived) WHERE auto_archived = true;

CREATE INDEX IF NOT EXISTS idx_roles_last_hirer_review_at
  ON roles (last_hirer_review_at);

CREATE INDEX IF NOT EXISTS idx_hirers_last_login_at
  ON hirers (last_login_at);

CREATE INDEX IF NOT EXISTS idx_hirers_accountability_score
  ON hirers (accountability_score);

-- ---------------------------------------------------------------------------
-- 5. Register pg_cron jobs
-- ---------------------------------------------------------------------------

-- Ghost job monitor — every 6 hours
SELECT cron.schedule(
  'ghost_job_monitor',
  '0 */6 * * *',
  $$SELECT net.http_post(
    url := current_setting('app.settings.supabase_url') || '/functions/v1/ghost-job-monitor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
    ),
    body := '{}'::jsonb
  )$$
);

-- Repost cooldown checker — every hour
SELECT cron.schedule(
  'repost_cooldown_checker',
  '0 * * * *',
  $$SELECT net.http_post(
    url := current_setting('app.settings.supabase_url') || '/functions/v1/repost-cooldown-checker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
    ),
    body := '{}'::jsonb
  )$$
);

-- Review rate calculator — daily at 3 AM UTC
SELECT cron.schedule(
  'review_rate_calculator',
  '0 3 * * *',
  $$SELECT net.http_post(
    url := current_setting('app.settings.supabase_url') || '/functions/v1/review-rate-calculator',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
    ),
    body := '{}'::jsonb
  )$$
);
