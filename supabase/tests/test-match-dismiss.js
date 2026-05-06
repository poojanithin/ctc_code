const { createClient } = require('@supabase/supabase-js');

async function run() {
  const anon = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE'
  );

  const { data } = await anon.auth.signInWithPassword({ email: 'uvhireee@gmail.com', password: 'Agastya@1234' });
  const token = data.session.access_token;

  // Get a match to test with
  const { data: matches } = await anon.from('matches').select('id').is('anonymised_at', null).limit(1);
  if (!matches || matches.length === 0) { console.log('No matches to dismiss'); process.exit(0); }

  console.log('Testing match-dismiss with match:', matches[0].id.slice(0, 8));

  const res = await fetch('https://qddgfxilizyqlybxrlsy.supabase.co/functions/v1/match-dismiss', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token,
      'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE',
    },
    body: JSON.stringify({ match_id: matches[0].id }),
  });

  console.log('Status:', res.status);
  console.log('Body:', await res.text());
  process.exit(0);
}

run();
