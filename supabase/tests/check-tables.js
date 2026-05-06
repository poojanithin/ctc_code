const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  const tables = [
    'candidates', 'candidate_identity', 'hirers', 'roles',
    'question_bank', 'questions', 'role_questions',
    'voice_questions', 'role_voice_questions', 'voice_score_jobs',
    'applications', 'assessments', 'matches', 'match_relays',
    'review_queue', 'audit_logs', 'push_tokens',
    'match_share_groups', 'match_share_links', 'match_share_verdicts',
  ];

  console.log('Checking tables in remote Supabase...\n');
  for (const t of tables) {
    const { count, error } = await svc.from(t).select('*', { count: 'exact', head: true });
    if (error && error.message.includes('Could not find')) {
      console.log('  ✗ ' + t + ' — MISSING');
    } else if (error) {
      console.log('  ? ' + t + ' — ' + error.message);
    } else {
      console.log('  ✓ ' + t + ' (' + count + ' rows)');
    }
  }
  process.exit(0);
}

run();
