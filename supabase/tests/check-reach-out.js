const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  // Simulate what the dashboard does: sign in as hirer, query matches, query relays
  const anon = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE'
  );

  await anon.auth.signInWithPassword({ email: 'uvhireee@gmail.com', password: 'Agastya@1234' });

  // 1. Query matches (same as dashboard)
  const { data: matches, error: matchErr } = await anon
    .from('matches')
    .select('id,matched_at,candidate_id,role_id,outreach_status,outreach_sent_at,replied_at')
    .eq('hirer_id', '4e674385-8b85-4fbf-a02d-2850a1c16fff')
    .is('anonymised_at', null)
    .order('matched_at', { ascending: false })
    .limit(5);

  console.log('Matches found:', matches?.length, 'Error:', matchErr?.message || 'none');

  if (!matches || matches.length === 0) {
    console.log('NO MATCHES FOUND - this is why Reach out is not showing');
    process.exit(0);
  }

  // 2. For each match, query relay
  for (const m of matches) {
    const { data: relay, error: relayErr } = await anon
      .from('match_relays')
      .select('relay_address')
      .eq('match_id', m.id)
      .eq('is_active', true)
      .maybeSingle();

    console.log(`  Match ${m.id.slice(0,8)}: outreach=${m.outreach_status}, relay=${relay?.relay_address || 'NULL'}, relayErr=${relayErr?.message || 'none'}`);
  }

  process.exit(0);
}

run();
