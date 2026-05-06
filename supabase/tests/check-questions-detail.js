const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  // Check questions table specifically
  const { data, error, count } = await svc.from('questions').select('*', { count: 'exact' });
  console.log('questions select result:');
  console.log('  data:', data);
  console.log('  error:', error);
  console.log('  count:', count);

  // Check what tables actually exist via information_schema
  const { data: tables, error: tablesErr } = await svc.rpc('exec_sql', { sql: "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name" });
  console.log('\nRPC result:', tables, tablesErr);

  // Try a raw query approach
  const { data: raw, error: rawErr } = await svc.from('question_bank').select('id', { count: 'exact', head: true });
  console.log('\nquestion_bank:', raw, 'count via head:', rawErr);

  process.exit(0);
}

run();
