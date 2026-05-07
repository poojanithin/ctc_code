const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  // Enable realtime on tables by adding them to the supabase_realtime publication
  const tables = ['review_queue', 'roles', 'matches'];

  for (const table of tables) {
    const { error } = await svc.rpc('', {}).catch(() => ({}));
    // Use raw SQL via the REST API — add table to realtime publication
    const res = await fetch('https://qddgfxilizyqlybxrlsy.supabase.co/rest/v1/rpc/exec_sql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A',
        'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A',
      },
      body: JSON.stringify({ sql: `ALTER PUBLICATION supabase_realtime ADD TABLE ${table};` }),
    });
    console.log(`${table}: ${res.status}`);
  }

  // Alternative: use the supabase-js query to run raw SQL
  // This won't work via REST, need to use the SQL editor approach
  // Let's try via the pg_net extension or direct query
  console.log('\nNote: If the above returned 404, run this SQL in your Supabase dashboard:');
  console.log('');
  console.log('ALTER PUBLICATION supabase_realtime ADD TABLE review_queue;');
  console.log('ALTER PUBLICATION supabase_realtime ADD TABLE roles;');
  console.log('ALTER PUBLICATION supabase_realtime ADD TABLE matches;');

  process.exit(0);
}

run();
