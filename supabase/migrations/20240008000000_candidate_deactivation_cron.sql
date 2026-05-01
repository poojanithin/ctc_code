-- =============================================================================
-- CutTheCrap — Candidate 30-day inactivity deactivation pg_cron schedule
-- Requirements: 8.1
-- =============================================================================

CREATE OR REPLACE FUNCTION invoke_candidate_deactivation()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $func$
DECLARE
  v_url         TEXT;
  v_service_key TEXT;
BEGIN
  v_url         := current_setting('app.candidate_deactivation_url', true);
  v_service_key := current_setting('app.service_role_key', true);

  IF v_url IS NULL OR v_url = '' THEN
    RAISE WARNING 'invoke_candidate_deactivation: app.candidate_deactivation_url is not set. Skipping.';
    RETURN;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url     := v_url,
      body    := '{}'::TEXT,
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || COALESCE(v_service_key, '')
      )
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'invoke_candidate_deactivation: pg_net.http_post failed: %', SQLERRM;
  END;
END;
$func$;

-- Run daily at 02:00 UTC
SELECT cron.schedule(
  'candidate-deactivation',
  '0 2 * * *',
  $cron$
    SELECT invoke_candidate_deactivation();
  $cron$
);
