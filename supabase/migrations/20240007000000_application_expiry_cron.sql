-- =============================================================================
-- CutTheCrap Hiring Platform — Application Expiry pg_cron Schedule
-- Requirements: 6.8
--
-- OVERVIEW
-- --------
-- This migration registers a pg_cron job that calls the application-expiry
-- Edge Function every hour. The Edge Function:
--   1. Finds all applications where expires_at < now() AND status = 'pending'
--   2. Sets status = 'expired' on those applications
--   3. Returns 200 { expired_count, message }
--
-- When an application expires, the candidate's slot is freed — the 5-active-
-- application limit (Requirement 6.6) counts only 'pending' rows, so expiring
-- an application allows the candidate to apply to a new role.
--
-- Applications have expires_at = applied_at + 72 hours (set at insert time).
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
--     SET app.application_expiry_url = 'https://<project-ref>.supabase.co/functions/v1/application-expiry';
--
-- The service role key is read from the existing app.service_role_key setting
-- (shared with the voice scorer webhook and role expiry — see migrations
-- 20240003000000 and 20240004000000).
-- If that setting is not yet configured, set it with:
--
--   ALTER DATABASE postgres
--     SET app.service_role_key = '<your-service-role-key>';
--
-- For local development via supabase/config.toml:
--
--   [db.settings]
--   app.application_expiry_url = "https://<project-ref>.supabase.co/functions/v1/application-expiry"
--   app.service_role_key = "your-service-role-key"
--
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. Helper function: invoke_application_expiry()
--    Called by pg_cron every hour. Reads the Edge Function URL and service
--    role key from database settings, then fires an HTTP POST via pg_net.
--    All errors are caught and logged — the cron job never raises an
--    unhandled exception.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION invoke_application_expiry()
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
  v_url         := current_setting('app.application_expiry_url', true);
  v_service_key := current_setting('app.service_role_key', true);

  IF v_url IS NULL OR v_url = '' THEN
    RAISE WARNING 'invoke_application_expiry: app.application_expiry_url is not set. '
      'Set it via ALTER DATABASE or supabase/config.toml. Skipping this run.';
    RETURN;
  END IF;

  -- Fire the HTTP POST to the application-expiry Edge Function via pg_net.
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

    RAISE LOG 'invoke_application_expiry: HTTP POST enqueued, pg_net request_id=%', v_request_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'invoke_application_expiry: pg_net.http_post failed, error: %', SQLERRM;
  END;
END;
$func$;

COMMENT ON FUNCTION invoke_application_expiry() IS
  'Called by pg_cron every hour to invoke the application-expiry Edge Function. '
  'Reads app.application_expiry_url and app.service_role_key from database settings. '
  'Uses pg_net for a non-blocking HTTP POST. All errors are caught and logged.';


-- ---------------------------------------------------------------------------
-- 2. Register the pg_cron schedule
--    Runs invoke_application_expiry() at the top of every hour.
--    cron.schedule() is idempotent when the job name already exists —
--    it updates the schedule rather than creating a duplicate.
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'application-expiry',   -- job name (unique identifier)
  '0 * * * *',            -- every hour at :00
  $cron$
    SELECT invoke_application_expiry();
  $cron$
);

COMMENT ON FUNCTION invoke_application_expiry() IS
  'pg_cron job "application-expiry" calls this function every hour. '
  'To remove the schedule: SELECT cron.unschedule(''application-expiry'');';
