/**
 * Seeds demo data for the candidate app so the user can take screenshots.
 * 
 * Creates:
 * - Complete candidate profile for poojanambiarkp@gmail.com
 * - 5 active roles to swipe on
 * - 1 existing match (Matches tab)
 * - 2 active applications (Applications tab)
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const CANDIDATE_EMAIL = 'poojanambiarkp@gmail.com';
const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

async function run() {
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // =========================================================================
  // 1. Find candidate auth user and candidate row
  // =========================================================================
  console.log('🔍 Finding candidate...');

  const { data: { users }, error: usersErr } = await svc.auth.admin.listUsers();
  if (usersErr) { console.error('Failed to list users:', usersErr.message); process.exit(1); }

  const authUser = users.find(u => u.email === CANDIDATE_EMAIL);
  if (!authUser) { console.error(`No auth user found for ${CANDIDATE_EMAIL}`); process.exit(1); }
  console.log(`  ✓ Auth user: ${authUser.id}`);

  const { data: candidate, error: candErr } = await svc.from('candidates')
    .select('id, first_name, profile_complete')
    .eq('auth_user_id', authUser.id)
    .single();
  if (candErr) { console.error('Failed to find candidate row:', candErr.message); process.exit(1); }
  console.log(`  ✓ Candidate row: ${candidate.id} (${candidate.first_name})`);

  const candidateId = candidate.id;

  // =========================================================================
  // 2. Ensure candidate has a complete profile
  // =========================================================================
  console.log('\n📝 Updating candidate profile...');

  const { error: updateErr } = await svc.from('candidates').update({
    first_name: 'Pooja',
    role_category: 'Engineering',
    skills: ['TypeScript', 'React', 'Node.js', 'Python', 'AWS'],
    secondary_skills: ['Docker', 'PostgreSQL', 'GraphQL'],
    years_experience: '3-5',
    work_preference: 'Remote',
    city: 'Dubai',
    country: 'UAE',
    profile_complete: true,
    is_active: true,
    extracted_projects: [
      { description: 'Built real-time collaboration platform handling 5k concurrent users', scale: '5k concurrent' },
      { description: 'Designed microservices architecture reducing deploy time by 70%', scale: '12 services' },
      { description: 'Led migration from monolith to event-driven system', scale: '3M events/day' },
    ],
  }).eq('id', candidateId);

  if (updateErr) { console.error('Failed to update candidate:', updateErr.message); process.exit(1); }
  console.log('  ✓ Profile updated (complete, active, skills + projects set)');

  // =========================================================================
  // 3. Create 5 active roles from the hirer
  // =========================================================================
  console.log('\n📋 Creating 5 active roles...');

  const now = Date.now();
  const fiveDays = 5 * 24 * 60 * 60 * 1000;

  const roleDefs = [
    {
      title: 'Senior Frontend Engineer',
      category: 'Engineering',
      week_one: 'Build the new dashboard UI with real-time data and ship to production.',
      required_skills: ['React', 'TypeScript', 'CSS'],
      experience_needed: '3-5',
      work_preference: 'Remote',
      city: 'Dubai',
      country: 'UAE',
      salary_min: 70000,
      salary_max: 110000,
      team_size: '6-15',
    },
    {
      title: 'Platform Engineer',
      category: 'Engineering',
      week_one: 'Set up CI/CD pipelines and improve infrastructure reliability.',
      required_skills: ['AWS', 'Terraform', 'Docker'],
      experience_needed: '3-5',
      work_preference: 'Remote',
      city: 'London',
      country: 'UK',
      salary_min: 90000,
      salary_max: 140000,
      team_size: '6-15',
    },
    {
      title: 'Full Stack Developer',
      category: 'Engineering',
      week_one: 'Ship a new feature end-to-end from API to UI in the first week.',
      required_skills: ['Node.js', 'React', 'PostgreSQL'],
      experience_needed: '3-5',
      work_preference: 'Hybrid',
      city: 'Dubai',
      country: 'UAE',
      salary_min: 60000,
      salary_max: 95000,
      team_size: '6-15',
    },
    {
      title: 'ML Engineer',
      category: 'Engineering',
      week_one: 'Deploy a model to production and set up monitoring dashboards.',
      required_skills: ['Python', 'TensorFlow', 'AWS'],
      experience_needed: '3-5',
      work_preference: 'Remote',
      city: 'Singapore',
      country: 'Singapore',
      salary_min: 80000,
      salary_max: 120000,
      team_size: '6-15',
    },
    {
      title: 'Backend Engineer',
      category: 'Engineering',
      week_one: 'Design and implement a new event-driven microservice.',
      required_skills: ['Go', 'Kafka', 'Kubernetes'],
      experience_needed: '3-5',
      work_preference: 'On-site',
      city: 'Dubai',
      country: 'UAE',
      salary_min: 85000,
      salary_max: 130000,
      team_size: '6-15',
    },
  ];

  const roleIds = [];

  for (const def of roleDefs) {
    const { data: role, error: roleErr } = await svc.from('roles').insert({
      hirer_id: HIRER_ID,
      ...def,
      is_active: true,
      posted_at: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(now + fiveDays).toISOString(),
      weight_domain_relevance: 35,
      weight_scale_match: 20,
      weight_skills_depth: 25,
      weight_seniority_signals: 12,
      weight_trajectory: 8,
      voice_question: 'Tell me about a challenging project you led.',
    }).select('id, title').single();

    if (roleErr) {
      console.error(`  ✗ Failed to create "${def.title}":`, roleErr.message);
      continue;
    }
    roleIds.push(role.id);
    console.log(`  ✓ ${role.title} (${def.work_preference}, ${def.city}, ${def.salary_min/1000}k-${def.salary_max/1000}k)`);
  }

  if (roleIds.length < 5) {
    console.error('\n⚠️  Not all roles were created. Continuing with what we have...');
  }

  // =========================================================================
  // 4. Create 1 existing match (Matches tab)
  // =========================================================================
  console.log('\n🤝 Creating match...');

  const matchRoleId = roleIds[0]; // Senior Frontend Engineer

  // Create the application (both sides said yes)
  const { data: matchApp, error: matchAppErr } = await svc.from('applications').insert({
    candidate_id: candidateId,
    role_id: matchRoleId,
    candidate_yes: true,
    hirer_yes: true,
    status: 'matched',
    matched: true,
    applied_at: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(),
    expires_at: new Date(now + fiveDays).toISOString(),
  }).select('id').single();

  if (matchAppErr) {
    console.error('  ✗ Failed to create match application:', matchAppErr.message);
  } else {
    // Create the match record
    const { data: match, error: matchErr } = await svc.from('matches').insert({
      application_id: matchApp.id,
      candidate_id: candidateId,
      role_id: matchRoleId,
      hirer_id: HIRER_ID,
      matched_at: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(),
      outreach_status: 'not_contacted',
    }).select('id').single();

    if (matchErr) {
      console.error('  ✗ Failed to create match:', matchErr.message);
    } else {
      console.log(`  ✓ Match created (Senior Frontend Engineer)`);

      // Create relay address
      const { error: relayErr } = await svc.from('match_relays').insert({
        match_id: match.id,
        relay_address: `match-${match.id}@mail.cutthecrap.io`,
        hirer_id: HIRER_ID,
        candidate_id: candidateId,
        expires_at: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
        is_active: true,
      });

      if (relayErr) {
        console.error('  ✗ Failed to create relay:', relayErr.message);
      } else {
        console.log(`  ✓ Relay address created`);
      }
    }
  }

  // =========================================================================
  // 5. Create 2 active applications (Applications tab)
  // =========================================================================
  console.log('\n📨 Creating active applications...');

  const appRoles = [
    { roleId: roleIds[1], title: 'Platform Engineer' },
    { roleId: roleIds[2], title: 'Full Stack Developer' },
  ];

  for (const { roleId, title } of appRoles) {
    const { error: appErr } = await svc.from('applications').insert({
      candidate_id: candidateId,
      role_id: roleId,
      candidate_yes: true,
      status: 'pending',
      applied_at: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(now + fiveDays).toISOString(),
    });

    if (appErr) {
      console.error(`  ✗ Failed to create application for "${title}":`, appErr.message);
    } else {
      console.log(`  ✓ Application: ${title} (pending, candidate_yes=true)`);
    }
  }

  // =========================================================================
  // Summary
  // =========================================================================
  console.log('\n' + '='.repeat(60));
  console.log('✅ Candidate demo data seeded!');
  console.log('='.repeat(60));
  console.log(`\n  Candidate: Pooja (${CANDIDATE_EMAIL})`);
  console.log(`  Roles created: ${roleIds.length}`);
  console.log(`  Swipeable roles: ${roleIds.length - 3} (2 remaining after match + 2 apps)`);
  console.log(`  Match: 1 (Senior Frontend Engineer)`);
  console.log(`  Applications: 2 (Platform Engineer, Full Stack Developer)`);
  console.log('\n  The candidate can now:');
  console.log('    • Swipe on ML Engineer and Backend Engineer');
  console.log('    • View match in Matches tab');
  console.log('    • View pending applications in Applications tab');

  process.exit(0);
}

run();
