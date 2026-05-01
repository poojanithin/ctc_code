-- =============================================================================
-- CutTheCrap Hiring Platform — Role Expiry pg_cron Schedule
-- Requirements: 10.7
--
-- OVERVIEW
-- --------
-- This migration registers a pg_cron job that calls the role-expiry Edge
-- Function every hour. The Edge Function:
--   1. Finds all roles where expires_at < now() AND is_active = true
--   2. Sets is_active = false on those roles
--   3. Removes them from review_queue (DELETE WHERE role_id IN (...))
--   4. Returns 200 { expired_count, message }
--
-- PREREQUISITES
-- -------------
-- The pg_cron and pg_net extensions must be enabled on the database.
-- In Supabase, enable them via the Dashboard → Database → Extensions, or:
--
--   CREATE EXTENSION IF NOT EXISTS pg_cron;
--   CREATE EXTENSION IF NOT EXISTS pg_net;
--
-- CONFIGURATION
-- -------------
-- Set the Edge Function URL as a database setting so the cron job can read
-- it at runtime without hardcoding the project reference.
--
-- Run once after provisioning (replace <project-ref> with your Supabase project ref):
--
--   ALTER DATABASE postgres
--     SET app.role_expiry_url = 'https://<project-ref>.supabase.co/functions/v1/role-expiry';
--
-- The service role key is read from the existing app.service_role_key setting
-- (shared with the voice scorer webhook — see migration 20240003000000).
-- If that setting is not yet configured, set it with:
--
--   ALTER DATABASE postgres
--     SET app.service_role_key = '<your-service-role-key>';
--
-- For local development via supabase/config.toml:
--
--   [db.settings]
--   app.role_expiry_url = "https://<project-ref>.supabase.co/functions/v1/role-expiry"
--   app.service_role_key = "your-service-role-key"
--
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. Helper function: invoke_role_expiry()
--    Called by pg_cron every hour. Reads the Edge Function URL and service
--    role key from database settings, then fires an HTTP POST via pg_net.
--    All errors are caught and logged — the cron job never raises an
--    unhandled exception.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION invoke_role_expiry()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $func$
DECLARE
  v_url         TEXT;
  v_service_key TEXT;
  v_request_id  BIGINT;
BEGIN
  -- Read configuration from database settings.
  -- current_setting(..., true) returns NULL instead of raising an error
  -- when the setting is not defined.
  v_url         := current_setting('app.role_expiry_url', true);
  v_service_key := current_setting('app.service_role_key', true);

  IF v_url IS NULL OR v_url = '' THEN
    RAISE WARNING 'invoke_role_expiry: app.role_expiry_url is not set. '
      'Set it via ALTER DATABASE or supabase/config.toml. Skipping this run.';
    RETURN;
  END IF;

  -- Fire the HTTP POST to the role-expiry Edge Function via pg_net.
  -- net.http_post() is non-blocking — it enqueues the request and returns
  -- immediately, so the cron job completes without waiting for the response.
  BEGIN
    SELECT net.http_post(
      url     := v_url,
      body    := '{}'::TEXT,
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || COALESCE(v_service_key, '')
      )
    ) INTO v_request_id;

    RAISE LOG 'invoke_role_expiry: HTTP POST enqueued, pg_net request_id=%', v_request_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'invoke_role_expiry: pg_net.http_post failed, error: %', SQLERRM;
  END;
END;
$func$;

COMMENT ON FUNCTION invoke_role_expiry() IS
  'Called by pg_cron every hour to invoke the role-expiry Edge Function. '
  'Reads app.role_expiry_url and app.service_role_key from database settings. '
  'Uses pg_net for a non-blocking HTTP POST. All errors are caught and logged.';


-- ---------------------------------------------------------------------------
-- 2. Register the pg_cron schedule
--    Runs invoke_role_expiry() at the top of every hour.
--    cron.schedule() is idempotent when the job name already exists —
--    it updates the schedule rather than creating a duplicate.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'role-expiry',          -- job name (unique identifier)
  '0 * * * *',            -- every hour at :00
  $cron$
    SELECT invoke_role_expiry();
  $cron$
);

COMMENT ON FUNCTION invoke_role_expiry() IS
  'pg_cron job "role-expiry" calls this function every hour. '
  'To remove the schedule: SELECT cron.unschedule(''role-expiry'');';
