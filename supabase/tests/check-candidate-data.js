const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  // Get the active role
  const { data: role } = await svc.from('roles')
    .select('id, title')
    .eq('hirer_id', '4e674385-8b85-4fbf-a02d-2850a1c16fff')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  console.log('Active role:', role?.title, '(' + role?.id + ')\n');

  // Get top 3 candidates with their projects and transcripts
  const { data: queue } = await svc.from('review_queue')
    .select('candidate_id, rank, mcq_score, score_domain_relevance')
    .eq('role_id', role.id)
    .eq('hirer_reviewed', false)
    .order('rank', { ascending: true })
    .limit(3);

  for (const entry of queue || []) {
    const { data: candidate } = await svc.from('candidates')
      .select('id, first_name, extracted_projects, skills')
      .eq('id', entry.candidate_id)
      .single();

    const { data: assessment } = await svc.from('assessments')
      .select('raw_transcript, voice_summary')
      .eq('candidate_id', entry.candidate_id)
      .eq('role_id', role.id)
      .single();

    console.log(`--- Candidate: ${candidate?.first_name} (rank ${entry.rank}) ---`);
    console.log('  extracted_projects:', JSON.stringify(candidate?.extracted_projects));
    console.log('  raw_transcript:', assessment?.raw_transcript ? assessment.raw_transcript.substring(0, 100) + '...' : 'NULL');
    console.log('  skills:', candidate?.skills);
    console.log('');
  }

  process.exit(0);
}

run();
