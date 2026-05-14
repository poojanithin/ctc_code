-- pg_net.http_post expects a JSONB body in production. Passing TEXT caused
-- voice scorer dispatch to be swallowed by the EXCEPTION blocks, leaving jobs
-- queued with attempt_count = 0.

CREATE OR REPLACE FUNCTION notify_voice_scorer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net, pg_temp
AS $$
DECLARE
  v_url             TEXT;
  v_service_key     TEXT;
  v_payload         JSONB;
  v_pg_net_exists   BOOLEAN;
  v_request_id      BIGINT;
BEGIN
  v_url := COALESCE(
    NULLIF(current_setting('app.voice_scorer_url', true), ''),
    'https://qddgfxilizyqlybxrlsy.supabase.co/functions/v1/voice-scorer'
  );

  SELECT decrypted_secret INTO v_service_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_service_key IS NULL OR v_service_key = '' THEN
    v_service_key := current_setting('app.service_role_key', true);
  END IF;

  v_payload := jsonb_build_object('job_id', NEW.id);

  SELECT EXISTS (
    SELECT 1
    FROM pg_extension
    WHERE extname = 'pg_net'
  ) INTO v_pg_net_exists;

  IF v_pg_net_exists AND v_url IS NOT NULL AND v_url <> '' AND v_service_key IS NOT NULL AND v_service_key <> '' THEN
    BEGIN
      SELECT net.http_post(
        url     := v_url,
        body    := v_payload,
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'Authorization', 'Bearer ' || v_service_key
        )
      ) INTO v_request_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_voice_scorer: pg_net.http_post failed for job_id=%, error: %',
        NEW.id, SQLERRM;

      INSERT INTO voice_scorer_notifications (job_id)
      VALUES (NEW.id)
      ON CONFLICT DO NOTHING;
    END;
  ELSE
    BEGIN
      INSERT INTO voice_scorer_notifications (job_id)
      VALUES (NEW.id)
      ON CONFLICT DO NOTHING;

      RAISE WARNING 'notify_voice_scorer: dispatcher not configured for job %. pg_net_exists=%, url_set=%, service_key_set=%',
        NEW.id,
        v_pg_net_exists,
        v_url IS NOT NULL AND v_url <> '',
        v_service_key IS NOT NULL AND v_service_key <> '';
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_voice_scorer: fallback notification insert failed for job_id=%, error: %',
        NEW.id, SQLERRM;
    END;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION notify_voice_scorer() IS
  'Trigger function that fires after each INSERT on voice_score_jobs. '
  'Invokes voice-scorer via pg_net using app.voice_scorer_url and the Vault '
  'service_role_key secret, then falls back to voice_scorer_notifications.';

CREATE OR REPLACE FUNCTION invoke_voice_scorer_for_queued_jobs()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net, pg_temp
AS $func$
DECLARE
  v_url         TEXT := 'https://qddgfxilizyqlybxrlsy.supabase.co/functions/v1/voice-scorer';
  v_service_key TEXT;
  v_job         RECORD;
  v_request_id  BIGINT;
BEGIN
  SELECT decrypted_secret INTO v_service_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_service_key IS NULL OR v_service_key = '' THEN
    RAISE WARNING 'invoke_voice_scorer_for_queued_jobs: service_role_key not found in Vault. '
      'Run: SELECT vault.create_secret(''<key>'', ''service_role_key'', ''...'');';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT id
    FROM voice_score_jobs
    WHERE status = 'queued'
      AND attempt_count < 3
      AND enqueued_at < now() - INTERVAL '10 seconds'
    ORDER BY enqueued_at ASC
    LIMIT 5
  LOOP
    BEGIN
      SELECT net.http_post(
        url     := v_url,
        body    := jsonb_build_object('job_id', v_job.id),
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

UPDATE voice_scorer_notifications notification
SET processed = true
WHERE processed = false
  AND EXISTS (
    SELECT 1
    FROM voice_score_jobs job
    WHERE job.id = notification.job_id
      AND job.status <> 'queued'
  );
