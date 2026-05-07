/**
 * Seeds candidates who have already swiped right (candidate_yes = true)
 * and are in the review queue as unreviewed.
 * 
 * When the hirer shortlists one of these, hirer-decision will create a match
 * and the MatchMoment celebration should appear.
 */
const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  const hirerId = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

  // Get the active role
  const { data: role } = await svc.from('roles')
    .select('id, title')
    .eq('hirer_id', hirerId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (!role) {
    console.log('No active role found. Creating one...');
    const { data: newRole } = await svc.from('roles').insert({
      hirer_id: hirerId, title: 'Match Test Role', category: 'Engineering',
      week_one: 'Test the matching celebration flow.',
      required_skills: ['Node.js', 'TypeScript', 'PostgreSQL'],
      experience_needed: '3-5', work_preference: 'Remote', city: 'Dubai', country: 'UAE',
      salary_min: 60000, salary_max: 100000, team_size: '6-15', is_active: true,
      posted_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7*24*60*60*1000).toISOString(),
      weight_domain_relevance: 35, weight_scale_match: 20, weight_skills_depth: 25,
      weight_seniority_signals: 12, weight_trajectory: 8,
      voice_question: 'Tell me about a system you built.',
    }).select('id, title').single();
    if (!newRole) { console.error('Failed to create role'); process.exit(1); }
    console.log('Created role:', newRole.title);
  }

  const roleId = role?.id;
  console.log('Using role:', role?.title, '(' + roleId + ')');

  // Create 3 "match-ready" candidates (candidate_yes = true, unreviewed)
  const matchReadyCandidates = [
    { first_name: 'Zara', skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'AWS'], exp: '6-10', mcq: 92, voice: 88 },
    { first_name: 'Kai', skills: ['TypeScript', 'React', 'Node.js', 'GraphQL', 'Docker'], exp: '3-5', mcq: 88, voice: 85 },
    { first_name: 'Luna', skills: ['PostgreSQL', 'Python', 'Node.js', 'Kafka', 'Kubernetes'], exp: '6-10', mcq: 95, voice: 90 },
  ];

  for (let i = 0; i < matchReadyCandidates.length; i++) {
    const c = matchReadyCandidates[i];
    const email = `match-ready-${i+1}-${Date.now()}@test.cutthecrap.local`;

    // Create auth user
    const { data: authData, error: authErr } = await svc.auth.admin.createUser({
      email, password: 'TestPassword123!', email_confirm: true,
    });
    if (authErr) { console.error(`Auth error for ${c.first_name}:`, authErr.message); continue; }

    // Create candidate
    const { data: candidate, error: candErr } = await svc.from('candidates').insert({
      auth_user_id: authData.user.id, first_name: c.first_name, role_category: 'Engineering',
      years_experience: c.exp, skills: c.skills,
      what_you_want_next: 'Join a fast-growing team.',
      work_preference: 'Remote', city: 'Dubai', country: 'UAE',
      profile_complete: true, is_active: true,
      extracted_projects: [
        { description: `Built a high-performance ${c.skills[0]} service handling 100k req/s`, scale: '100k req/s' },
        { description: `Led migration of legacy system to ${c.skills[1]} stack`, scale: '5 teams' },
      ],
    }).select('id').single();
    if (candErr) { console.error(`Candidate error for ${c.first_name}:`, candErr.message); continue; }

    // Create identity
    await svc.from('candidate_identity').insert({
      candidate_id: candidate.id, last_name: c.first_name[0] + '.', contact_email: email,
    });

    // Create application WITH candidate_yes = true (they already swiped right!)
    const { data: app, error: appErr } = await svc.from('applications').insert({
      candidate_id: candidate.id, role_id: roleId,
      candidate_yes: true, // <-- KEY: candidate already said yes
      status: 'pending',
      applied_at: new Date(Date.now() - 1*24*60*60*1000).toISOString(),
      expires_at: new Date(Date.now() + 6*24*60*60*1000).toISOString(),
    }).select('id').single();
    if (appErr) { console.error(`App error for ${c.first_name}:`, appErr.message); continue; }

    // Create assessment
    await svc.from('assessments').upsert({
      candidate_id: candidate.id, role_id: roleId,
      mcq_score: c.mcq, voice_score: c.voice,
      mcq_completed_at: new Date(Date.now() - 12*60*60*1000).toISOString(),
      voice_summary: `Strong ${c.skills[0]} background. Clear communicator.`,
      raw_transcript: `I built a ${c.skills[0]} service that handles high throughput. The key challenge was maintaining consistency across distributed nodes while keeping latency under 10ms. We used ${c.skills[2]} for the data layer and ${c.skills[3]} for async processing.`,
      is_complete: true, is_valid: true, integrity_score: 'high_integrity',
    }, { onConflict: 'candidate_id,role_id' });

    // Create review queue entry (unreviewed — hirer hasn't seen them yet)
    await svc.from('review_queue').upsert({
      role_id: roleId, candidate_id: candidate.id, rank: i + 1,
      skills_overlap_count: c.skills.filter(s => ['Node.js', 'TypeScript', 'PostgreSQL'].includes(s)).length,
      mcq_score: c.mcq, voice_score: c.voice, profile_completeness: 0.95,
      cv_relevance_score: 0.85 + (i * 0.03),
      score_domain_relevance: 3, score_scale_match: 2, score_skills_depth: 3,
      score_seniority_signals: 2, score_trajectory: 2,
      last_active_at: new Date().toISOString(), hirer_reviewed: false,
    }, { onConflict: 'role_id,candidate_id' });

    console.log(`✓ ${c.first_name} — match-ready (candidate_yes=true, MCQ ${c.mcq}%, in queue rank ${i+1})`);
  }

  console.log('\n✅ Done! When you shortlist any of these candidates, a match will be created.');
  console.log('   The MatchMoment celebration should appear via realtime subscription.');
  process.exit(0);
}

run();
