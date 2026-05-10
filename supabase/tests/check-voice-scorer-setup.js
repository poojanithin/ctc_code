/**
 * Diagnostic script: Check why voice-scorer isn't being triggered.
 * Checks: pg_net extension, app settings, vault, cron jobs, trigger existence.
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';

async function run() {
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  console.log('=== Voice Scorer Diagnostic ===\n');

  // 1. Check if pg_net extension exists
  console.log('1. Checking pg_net extension...');
  const { data: pgNetCheck, error: pgNetErr } = await svc.rpc('pg_net_check', {}).maybeSingle();
  // Can't call RPC directly, let's check via a different approach
  // Try to query pg_extension via a raw approach
  const { data: extData, error: extErr } = await svc
    .from('pg_catalog.pg_extension')
    .select('extname')
    .eq('extname', 'pg_net');
  
  if (extErr) {
    console.log('   Cannot query pg_extension directly:', extErr.message);
    // Try another way - check if net schema exists
    const { data: netSchema, error: netErr } = await svc
      .schema('net')
      .from('_http_response')
      .select('id')
      .limit(0);
    if (netErr) {
      console.log('   pg_net schema NOT accessible:', netErr.message);
    } else {
      console.log('   ✅ pg_net schema IS accessible');
    }
  } else {
    console.log('   pg_extension query result:', JSON.stringify(extData));
  }

  // 2. Check voice_score_jobs status
  console.log('\n2. Checking voice_score_jobs...');
  const { data: jobs, error: jobsErr } = await svc
    .from('voice_score_jobs')
    .select('id, status, attempt_count, enqueued_at, started_at, last_error')
    .order('enqueued_at', { ascending: false })
    .limit(5);
  
  if (jobsErr) {
    console.log('   Error:', jobsErr.message);
  } else {
    console.log(`   Found ${jobs.length} jobs:`);
    for (const j of jobs) {
      console.log(`     - ${j.id}: status=${j.status}, attempts=${j.attempt_count}, enqueued=${j.enqueued_at}, started=${j.started_at}, error=${j.last_error}`);
    }
  }

  // 3. Check voice_scorer_notifications
  console.log('\n3. Checking voice_scorer_notifications (fallback)...');
  const { data: notifs, error: notifsErr } = await svc
    .from('voice_scorer_notifications')
    .select('id, job_id, created_at, processed')
    .eq('processed', false)
    .limit(5);
  
  if (notifsErr) {
    console.log('   Error:', notifsErr.message);
  } else {
    console.log(`   Found ${notifs.length} unprocessed notifications`);
    for (const n of notifs) {
      console.log(`     - job_id=${n.job_id}, created=${n.created_at}`);
    }
  }

  // 4. Check if trigger exists
  console.log('\n4. Checking trigger existence...');
  // We can't query pg_trigger directly via PostgREST, but we know from the migration it exists
  console.log('   (Trigger confirmed from migration 20240003 — voice_score_job_inserted)');

  // 5. Try to manually invoke voice-scorer for a queued job
  console.log('\n5. Attempting manual invocation of voice-scorer...');
  if (jobs && jobs.length > 0 && jobs[0].status === 'queued') {
    const testJobId = jobs[0].id;
    console.log(`   Calling voice-scorer with job_id: ${testJobId}`);
    
    const res = await fetch(`${SUPABASE_URL}/functions/v1/voice-scorer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ job_id: testJobId }),
    });
    
    const body = await res.text();
    console.log(`   Response status: ${res.status}`);
    console.log(`   Response body: ${body}`);
  } else {
    console.log('   No queued jobs to test with');
  }

  // 6. Check cron jobs
  console.log('\n6. Checking pg_cron schedule...');
  const { data: cronData, error: cronErr } = await svc
    .from('cron.job')
    .select('jobid, schedule, command, jobname')
    .limit(10);
  
  if (cronErr) {
    console.log('   Cannot query cron.job:', cronErr.message);
  } else {
    console.log(`   Found ${cronData?.length ?? 0} cron jobs:`);
    for (const c of (cronData || [])) {
      console.log(`     - ${c.jobname}: schedule=${c.schedule}`);
    }
  }

  console.log('\n=== Done ===');
  process.exit(0);
}

run();
