-- =============================================================================
-- CutTheCrap Hiring Platform — Voice Scorer pg_cron Schedule
-- Requirements: 4.3, 4.9, 4.10
--
-- OVERVIEW
-- --------
-- The voice_score_job_inserted trigger (migration 20240003) fires the scorer
-- via pg_net when app.voice_scorer_url is configured. This migration adds a
-- pg_cron job as a reliable fallback that polls voice_score_jobs every minute
-- for any jobs stuck in 'queued' status and calls the voice-scorer Edge Function.
--
-- This ensures jobs are never permanently stuck even if:
--   - app.voice_scorer_url was not set when the job was inserted
--   - The pg_net HTTP call failed silently
--   - The trigger fired but the Edge Function was temporarily unavailable
--
-- CONFIGURATION
-- -------------
-- Set the Edge Function URL and service role key as database settings:
--
--   ALTER DATABASE postgres
--     SET app.voice_scorer_url = 'https://<project-ref>.supabase.co/functions/v1/voice-scorer';
--
--   ALTER DATABASE postgres
--     SET app.service_role_key = '<your-service-role-key>';
--
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 1. Helper function: invoke_voice_scorer_for_queued_jobs()
--    Called by pg_cron every minute. Finds all jobs in 'queued' status
--    that have been waiting for more than 10 seconds (avoids racing with
--    the trigger which fires immediately on INSERT) and calls the
--    voice-scorer Edge Function for each one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION invoke_voice_scorer_for_queued_jobs()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $func$
DECLARE
  v_url         TEXT := 'https://qddgfxilizyqlybxrlsy.supabase.co/functions/v1/voice-scorer';
  v_service_key TEXT;
  v_job         RECORD;
  v_request_id  BIGINT;
BEGIN
  -- Read service role key from Supabase Vault
  SELECT decrypted_secret INTO v_service_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_service_key IS NULL OR v_service_key = '' THEN
    RAISE WARNING 'invoke_voice_scorer_for_queued_jobs: service_role_key not found in Vault. '
      'Run: SELECT vault.create_secret(''<key>'', ''service_role_key'', ''...'');';
    RETURN;
  END IF;

  -- Find queued jobs older than 10 seconds (give the trigger a chance to fire first)
  -- and not exceeding 3 attempts (Requirement 4.10)
  FOR v_job IN
    SELECT id
    FROM voice_score_jobs
    WHERE status = 'queued'
      AND attempt_count < 3
      AND enqueued_at < now() - INTERVAL '10 seconds'
    ORDER BY enqueued_at ASC
    LIMIT 5  -- process at most 5 per minute to avoid overloading
  LOOP
    BEGIN
      SELECT net.http_post(
        url     := v_url,
        body    := jsonb_build_object('job_id', v_job.id)::TEXT,
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || COALESCE(v_service_key, '')
        )
      ) INTO v_request_id;

      RAISE LOG 'invoke_voice_scorer_for_queued_jobs: dispatched job_id=%, pg_net request_id=%',
        v_job.id, v_request_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'invoke_voice_scorer_for_queued_jobs: pg_net.http_post failed for job_id=%, error: %',
        v_job.id, SQLERRM;
    END;
  END LOOP;
END;
$func$;

COMMENT ON FUNCTION invoke_voice_scorer_for_queued_jobs() IS
  'Called by pg_cron every minute. Finds voice_score_jobs rows stuck in '
  '''queued'' status and dispatches them to the voice-scorer Edge Function '
  'via pg_net. Acts as a reliable fallback when the INSERT trigger fires '
  'but the HTTP call fails or app.voice_scorer_url was not set at insert time.';


-- ---------------------------------------------------------------------------
-- 2. Register the pg_cron schedule — every minute
-- ---------------------------------------------------------------------------
SELECT cron.schedule(
  'voice-scorer-poll',
  '* * * * *',
  $cron$
    SELECT invoke_voice_scorer_for_queued_jobs();
  $cron$
);
