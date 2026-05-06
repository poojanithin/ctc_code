const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  // Try inserting directly into questions table
  const { data, error } = await svc.from('questions').insert({
    text: 'Direct insert test: What is 2+2?',
    option_a: '3',
    option_b: '4',
    option_c: '5',
    option_d: '6',
    correct_answer: 'B',
    tags: ['Math'],
    source: 'hirer_custom',
    hirer_id: '4e674385-8b85-4fbf-a02d-2850a1c16fff',
    status: 'pending_review',
  }).select('*').single();

  console.log('Data:', JSON.stringify(data, null, 2));
  console.log('Error:', JSON.stringify(error, null, 2));
  process.exit(0);
}

run();
