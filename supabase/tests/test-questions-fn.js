const { createClient } = require('@supabase/supabase-js');

async function run() {
  const supabase = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE'
  );

  const { data, error } = await supabase.auth.signInWithPassword({
    email: 'uvhireee@gmail.com',
    password: 'Agastya@1234',
  });
  if (error) { console.log('Login failed:', error.message); process.exit(1); }

  const token = data.session.access_token;
  console.log('Logged in, calling questions edge function...');

  const res = await fetch('https://qddgfxilizyqlybxrlsy.supabase.co/functions/v1/questions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token,
      'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE',
    },
    body: JSON.stringify({
      text: 'What is the time complexity of binary search?',
      option_a: 'O(n)',
      option_b: 'O(log n)',
      option_c: 'O(n log n)',
      option_d: 'O(1)',
      correct_answer: 'B',
      tags: ['Algorithms'],
    }),
  });

  console.log('Status:', res.status);
  const body = await res.text();
  console.log('Body:', body);
  process.exit(0);
}

run();
