-- =============================================================================
-- CutTheCrap Hiring Platform — Voice Scorer Webhook Trigger
-- Requirements: 4.3, 4.10
--
-- OVERVIEW
-- --------
-- This migration replaces the pg_cron + pg_net polling approach with a
-- PostgreSQL trigger that fires immediately after each INSERT on
-- voice_score_jobs. The trigger calls the voice-scorer Edge Function via
-- pg_net (if available) or falls back to a lightweight notification table
-- that the Edge Function can poll as a secondary mechanism.
--
-- WHY THIS APPROACH
-- -----------------
-- • No constant DB polling — the Edge Function is invoked only when a new
--   job is created, reducing unnecessary load on free/pro tier databases.
-- • No pg_net dependency for the happy path — Supabase Database Webhooks
--   (configured via the Dashboard) handle the HTTP call natively without
--   requiring the pg_net extension to be enabled.
-- • The trigger is a belt-and-suspenders fallback for environments where
--   the Dashboard webhook is not configured or pg_net is unavailable.
--
-- CONFIGURATION
-- -------------
-- Set the Edge Function URL and service role key as database settings so
-- the trigger function can read them at runtime without hardcoding secrets.
--
-- Option A — ALTER DATABASE (run once after provisioning):
--
--   ALTER DATABASE postgres
--     SET app.voice_scorer_url = 'https://<project-ref>.supabase.co/functions/v1/voice-scorer';
--
--   ALTER DATABASE postgres
--     SET app.service_role_key = '<your-service-role-key>';
--
-- Option B — supabase/config.toml (local dev):
--
--   [db.settings]
--   app.voice_scorer_url = "https://<project-ref>.supabase.co/functions/v1/voice-scorer"
--   app.service_role_key = "your-service-role-key"
--
-- The Edge Function URL format is:
--   https://<project-ref>.supabase.co/functions/v1/voice-scorer
--
-- REPLACING pg_cron
-- -----------------
-- This trigger replaces the pg_cron schedule described in the initial schema
-- comments. If pg_cron was previously configured, remove it with:
--
--   SELECT cron.unschedule('voice-scorer');
--
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. Fallback notification table
--    Used when pg_net is unavailable. The voice-scorer Edge Function can
--    poll this table (or subscribe via Supabase Realtime) as a fallback.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS voice_scorer_notifications (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id     UUID        NOT NULL REFERENCES voice_score_jobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed  BOOLEAN     NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_voice_scorer_notifications_unprocessed
  ON voice_scorer_notifications (processed, created_at)
  WHERE processed = false;

COMMENT ON TABLE voice_scorer_notifications IS
  'Fallback notification table used when pg_net is unavailable. '
  'The voice-scorer Edge Function polls this table for unprocessed entries '
  'and marks them processed=true after pickup. '
  'Entries are cleaned up automatically via ON DELETE CASCADE when the '
  'parent voice_score_jobs row is deleted.';


-- ---------------------------------------------------------------------------
-- 2. Trigger function: notify_voice_scorer()
--    Fires AFTER INSERT on voice_score_jobs FOR EACH ROW.
--
--    Execution order:
--      a) Read Edge Function URL and service role key from database settings.
--      b) If pg_net is available, POST {"job_id": NEW.id} to the Edge Function.
--      c) If pg_net is NOT available, insert a row into voice_scorer_notifications
--         so the Edge Function can pick it up via polling or Realtime.
--      d) Any error is caught and logged — the trigger NEVER raises an
--         exception that would roll back the INSERT into voice_score_jobs.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION notify_voice_scorer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_url             TEXT;
  v_service_key     TEXT;
  v_payload         JSONB;
  v_pg_net_exists   BOOLEAN;
  v_request_id      BIGINT;
BEGIN
  -- Read configuration from database settings (set via ALTER DATABASE or config.toml).
  -- The second argument 'true' makes current_setting() return NULL instead of
  -- raising an error when the setting is not defined.
  v_url         := current_setting('app.voice_scorer_url', true);
  v_service_key := current_setting('app.service_role_key', true);

  -- Build the JSON payload for the Edge Function.
  v_payload := jsonb_build_object('job_id', NEW.id);

  -- Check whether the pg_net extension is installed and available.
  SELECT EXISTS (
    SELECT 1
    FROM pg_extension
    WHERE extname = 'pg_net'
  ) INTO v_pg_net_exists;

  IF v_pg_net_exists AND v_url IS NOT NULL AND v_url <> '' THEN
    -- ---------------------------------------------------------------------------
    -- Happy path: use pg_net to POST to the voice-scorer Edge Function.
    -- net.http_post() is non-blocking — it enqueues the HTTP request and
    -- returns immediately, so the INSERT into voice_score_jobs is not delayed.
    -- ---------------------------------------------------------------------------
    BEGIN
      SELECT net.http_post(
        url     := v_url,
        body    := v_payload::TEXT,
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || COALESCE(v_service_key, '')
        )
      ) INTO v_request_id;
    EXCEPTION WHEN OTHERS THEN
      -- pg_net call failed — fall through to the notification table fallback.
      RAISE WARNING 'notify_voice_scorer: pg_net.http_post failed for job_id=%, error: %',
        NEW.id, SQLERRM;
      -- Insert fallback notification so the job is not lost.
      INSERT INTO voice_scorer_notifications (job_id)
      VALUES (NEW.id)
      ON CONFLICT DO NOTHING;
    END;

  ELSE
    -- ---------------------------------------------------------------------------
    -- Fallback path: pg_net is not available, or the URL is not configured.
    -- Insert a notification row so the Edge Function can poll for new jobs.
    -- The Edge Function should subscribe to this table via Supabase Realtime
    -- or poll it on a short interval as a secondary trigger mechanism.
    -- ---------------------------------------------------------------------------
    BEGIN
      INSERT INTO voice_scorer_notifications (job_id)
      VALUES (NEW.id)
      ON CONFLICT DO NOTHING;

      IF v_url IS NULL OR v_url = '' THEN
        RAISE WARNING 'notify_voice_scorer: app.voice_scorer_url is not set. '
          'Job % inserted into voice_scorer_notifications for fallback polling. '
          'Set app.voice_scorer_url via ALTER DATABASE or supabase/config.toml.',
          NEW.id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Even the fallback failed — log and continue. The job row still exists
      -- in voice_score_jobs and can be picked up by a manual retry or cron.
      RAISE WARNING 'notify_voice_scorer: fallback notification insert failed for job_id=%, error: %',
        NEW.id, SQLERRM;
    END;
  END IF;

  -- Always return NEW so the original INSERT succeeds regardless of what
  -- happened above. The trigger must never block the main transaction.
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION notify_voice_scorer() IS
  'Trigger function that fires after each INSERT on voice_score_jobs. '
  'Attempts to call the voice-scorer Edge Function via pg_net HTTP POST. '
  'Falls back to inserting a row into voice_scorer_notifications if pg_net '
  'is unavailable or the URL setting is not configured. '
  'All errors are caught — the trigger never blocks the parent INSERT.';


-- ---------------------------------------------------------------------------
-- 3. Trigger: voice_score_job_inserted
--    Attaches notify_voice_scorer() to voice_score_jobs INSERT events.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS voice_score_job_inserted ON voice_score_jobs;

CREATE TRIGGER voice_score_job_inserted
  AFTER INSERT ON voice_score_jobs
  FOR EACH ROW
  EXECUTE FUNCTION notify_voice_scorer();

COMMENT ON TRIGGER voice_score_job_inserted ON voice_score_jobs IS
  'Fires notify_voice_scorer() after each new voice scoring job is inserted. '
  'This replaces the pg_cron polling approach and ensures the voice-scorer '
  'Edge Function is invoked immediately when a new job is enqueued.';
