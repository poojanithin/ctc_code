const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  const roleId = '8e567304-1ded-44e5-92d2-73b21610ff76';

  // All review queue entries
  const { data: queue } = await svc.from('review_queue')
    .select('candidate_id, rank, hirer_reviewed')
    .eq('role_id', roleId)
    .order('rank', { ascending: true });

  console.log('Review queue entries:', queue?.length);
  for (const q of queue || []) {
    const { data: c } = await svc.from('candidates').select('first_name, extracted_projects').eq('id', q.candidate_id).single();
    const { data: a } = await svc.from('assessments').select('raw_transcript').eq('candidate_id', q.candidate_id).eq('role_id', roleId).single();
    console.log(`  Rank ${q.rank}: ${c?.first_name} | reviewed: ${q.hirer_reviewed} | projects: ${(c?.extracted_projects || []).length} | transcript: ${a?.raw_transcript ? 'YES (' + a.raw_transcript.length + ' chars)' : 'NULL'}`);
  }

  // Check assessments directly
  console.log('\nAll assessments for this role:');
  const { data: assessments, count } = await svc.from('assessments')
    .select('candidate_id, raw_transcript, mcq_score', { count: 'exact' })
    .eq('role_id', roleId);
  console.log('  Count:', count);
  for (const a of assessments || []) {
    const { data: c } = await svc.from('candidates').select('first_name').eq('id', a.candidate_id).single();
    console.log(`  ${c?.first_name}: mcq=${a.mcq_score} transcript=${a.raw_transcript ? 'YES' : 'NULL'}`);
  }

  process.exit(0);
}

run();
