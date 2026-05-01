# Supabase Configuration Notes — Voice Scorer Webhook

This document explains the two ways to configure the voice-scorer trigger: via the Supabase Dashboard (no SQL required) and via the SQL trigger migration already applied to the database.

---

## Option 1 — Supabase Dashboard Webhook (Recommended)

Supabase supports configuring database webhooks directly from the Dashboard UI. This is the simplest approach and does **not** require `pg_net` to be enabled.

### Steps

1. Open your Supabase project in the [Dashboard](https://supabase.com/dashboard).
2. Navigate to **Database → Webhooks** in the left sidebar.
3. Click **Create a new hook**.
4. Fill in the form:

   | Field | Value |
   |---|---|
   | **Name** | `voice_score_job_inserted` |
   | **Table** | `voice_score_jobs` |
   | **Events** | `INSERT` |
   | **Type** | HTTP Request |
   | **Method** | `POST` |
   | **URL** | `https://<project-ref>.supabase.co/functions/v1/voice-scorer` |

5. Under **HTTP Headers**, add:

   | Header | Value |
   |---|---|
   | `Content-Type` | `application/json` |
   | `Authorization` | `Bearer <your-service-role-key>` |

6. Under **HTTP Payload**, select **Record** → the webhook will automatically POST the new row as JSON. The `voice-scorer` Edge Function should read `payload.record.id` as the `job_id`.

   Alternatively, if you want a minimal payload, select **Custom** and enter:
   ```json
   {"job_id": "{{ NEW.id }}"}
   ```

7. Click **Create hook**.

> **Note:** The Dashboard webhook is handled natively by Supabase infrastructure — no `pg_net` extension is needed. This is the preferred approach for production.

---

## Option 2 — SQL Trigger (Already Applied)

The migration `20240003000000_voice_scorer_webhook.sql` installs a PostgreSQL trigger (`voice_score_job_inserted`) that fires `notify_voice_scorer()` after each INSERT on `voice_score_jobs`.

This trigger:
- Uses `pg_net.http_post()` to call the Edge Function if `pg_net` is available.
- Falls back to inserting a row into `voice_scorer_notifications` if `pg_net` is not available.

### Required Database Settings

Set these once after provisioning (or in `supabase/config.toml` for local dev):

```sql
-- Run in the Supabase SQL editor or via psql
ALTER DATABASE postgres
  SET app.voice_scorer_url = 'https://<project-ref>.supabase.co/functions/v1/voice-scorer';

ALTER DATABASE postgres
  SET app.service_role_key = '<your-service-role-key>';
```

Or in `supabase/config.toml`:

```toml
[db.settings]
app.voice_scorer_url = "https://<project-ref>.supabase.co/functions/v1/voice-scorer"
app.service_role_key = "your-service-role-key"
```

> **Security note:** The service role key grants full database access. Never expose it in client-side code. Store it only in server-side environment variables or Supabase Vault.

---

## Option 3 — Supabase Vault (Most Secure)

For production, store the service role key in [Supabase Vault](https://supabase.com/docs/guides/database/vault) instead of a plain database setting:

```sql
-- Store the secret in Vault
SELECT vault.create_secret(
  'your-service-role-key',
  'voice_scorer_service_key',
  'Service role key for voice-scorer Edge Function webhook'
);

-- Read it in the trigger function
SELECT decrypted_secret
FROM vault.decrypted_secrets
WHERE name = 'voice_scorer_service_key';
```

Update `notify_voice_scorer()` to read from Vault instead of `current_setting()` if this approach is preferred.

---

## Fallback Polling via `voice_scorer_notifications`

If neither the Dashboard webhook nor `pg_net` is available, the SQL trigger inserts a row into `voice_scorer_notifications` for each new job. The `voice-scorer` Edge Function can subscribe to this table via **Supabase Realtime** or poll it on a short interval:

```typescript
// Realtime subscription (in the Edge Function or a background worker)
supabase
  .channel('voice-scorer-notifications')
  .on('postgres_changes', {
    event: 'INSERT',
    schema: 'public',
    table: 'voice_scorer_notifications',
    filter: 'processed=eq.false',
  }, async (payload) => {
    const jobId = payload.new.job_id;
    await processVoiceScoringJob(jobId);
    // Mark as processed
    await supabase
      .from('voice_scorer_notifications')
      .update({ processed: true })
      .eq('id', payload.new.id);
  })
  .subscribe();
```

---

## Replacing pg_cron

If `pg_cron` was previously configured for voice scoring, remove the schedule:

```sql
SELECT cron.unschedule('voice-scorer');
```

The webhook trigger replaces polling entirely — the Edge Function is now invoked on-demand per job rather than on a fixed interval.

---

## Edge Function URL Format

```
https://<project-ref>.supabase.co/functions/v1/voice-scorer
```

Find your `<project-ref>` in the Supabase Dashboard under **Project Settings → General**.
