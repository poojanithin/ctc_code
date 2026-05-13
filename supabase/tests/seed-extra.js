/**
 * Adds extra matches and roles to test scroll behavior.
 * Does NOT wipe existing data — just adds more.
 */
const { createClient } = require('@supabase/supabase-js');

const svc = createClient(
  'https://qddgfxilizyqlybxrlsy.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
);

const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

async function main() {
  console.log('Adding extra roles and matches for scroll testing...\n');

  // Get the first active role for matches
  const { data: activeRole } = await svc.from('roles').select('id').eq('hirer_id', HIRER_ID).eq('is_active', true).order('created_at', { ascending: false }).limit(1).single();
  const roleId = activeRole?.id;

  // =========================================================================
  // EXTRA ROLES (6 more — mix of active and archived)
  // =========================================================================
  console.log('📋 Adding extra roles...');

  const extraRoles = [
    { title: 'DevOps Engineer', category: 'Engineering', active: true, daysAgo: 1 },
    { title: 'Data Analyst', category: 'Engineering', active: true, daysAgo: 3 },
    { title: 'Mobile Developer', category: 'Engineering', active: true, daysAgo: 4 },
    { title: 'QA Engineer', category: 'Engineering', active: false, daysAgo: 15 },
    { title: 'Engineering Manager', category: 'Engineering', active: false, daysAgo: 20 },
    { title: 'Platform Engineer', category: 'Engineering', active: false, daysAgo: 25 },
  ];

  for (const r of extraRoles) {
    await svc.from('roles').insert({
      hirer_id: HIRER_ID, title: r.title, category: r.category,
      week_one: `Join the team and contribute to ${r.title.toLowerCase()} initiatives.`,
      required_skills: ['TypeScript', 'AWS', 'Docker'],
      experience_needed: '3-5', work_preference: 'Remote', city: 'Dubai', country: 'UAE',
      salary_min: 50000, salary_max: 90000, team_size: '6-15',
      is_active: r.active,
      posted_at: new Date(Date.now() - r.daysAgo * 24*60*60*1000).toISOString(),
      expires_at: r.active
        ? new Date(Date.now() + (7 - r.daysAgo) * 24*60*60*1000).toISOString()
        : new Date(Date.now() - (r.daysAgo - 7) * 24*60*60*1000).toISOString(),
      repost_count: r.active ? 0 : 1,
      weight_domain_relevance: 30, weight_scale_match: 20, weight_skills_depth: 25,
      weight_seniority_signals: 15, weight_trajectory: 10,
      voice_question: 'Tell me about a challenge you solved.',
      scoring_rubric: { seniority: 'mid', leadership: 'individual', trajectory: 'ic_lead', scale: 'growth' },
    });
    console.log(`  ✓ ${r.title} (${r.active ? 'active' : 'archived'})`);
  }

  // =========================================================================
  // EXTRA MATCHES (6 more)
  // =========================================================================
  console.log('\n🤝 Adding extra matches...');

  const matchNames = ['Liam', 'Fatima', 'Diego', 'Yuki', 'Amara', 'Viktor'];
  const statuses = ['not_contacted', 'not_contacted', 'outreach_sent', 'not_contacted', 'replied', 'not_contacted'];

  for (let i = 0; i < matchNames.length; i++) {
    const name = matchNames[i];
    const email = `extra-match-${name.toLowerCase()}-${Date.now()}@test.cutthecrapp.local`;

    const { data: auth } = await svc.auth.admin.createUser({ email, password: 'Demo123!', email_confirm: true });
    if (!auth?.user) continue;

    const { data: cand } = await svc.from('candidates').insert({
      auth_user_id: auth.user.id, first_name: name, role_category: 'Engineering',
      years_experience: '3-5', skills: ['TypeScript', 'React', 'Node.js'],
      what_you_want_next: 'Grow as an engineer.',
      work_preference: 'Remote', city: 'Dubai', country: 'UAE',
      profile_complete: true, is_active: true,
    }).select('id').single();
    if (!cand) continue;

    await svc.from('candidate_identity').insert({
      candidate_id: cand.id, last_name: name[0] + '.', contact_email: email,
    });

    const { data: app } = await svc.from('applications').insert({
      candidate_id: cand.id, role_id: roleId,
      candidate_yes: true, hirer_yes: true, status: 'matched', matched: true,
      applied_at: new Date(Date.now() - (i+5)*24*60*60*1000).toISOString(),
      expires_at: new Date(Date.now() + 2*24*60*60*1000).toISOString(),
    }).select('id').single();

    const status = statuses[i];
    const { data: match } = await svc.from('matches').insert({
      application_id: app.id, candidate_id: cand.id, role_id: roleId, hirer_id: HIRER_ID,
      matched_at: new Date(Date.now() - (i+2)*24*60*60*1000).toISOString(),
      outreach_status: status,
      ...(status === 'outreach_sent' ? { outreach_sent_at: new Date(Date.now() - 12*60*60*1000).toISOString() } : {}),
      ...(status === 'replied' ? { outreach_sent_at: new Date(Date.now() - 48*60*60*1000).toISOString(), replied_at: new Date(Date.now() - 6*60*60*1000).toISOString() } : {}),
    }).select('id').single();

    if (match) {
      await svc.from('match_relays').insert({
        match_id: match.id, relay_address: `match-${match.id}@cutthecrapp.me`,
        hirer_id: HIRER_ID, candidate_id: cand.id,
        expires_at: new Date(Date.now() + 30*24*60*60*1000).toISOString(),
      });
    }

    console.log(`  ✓ ${name} (${status})`);
  }

  console.log('\n✅ Done! Now you have 9 roles and 10 matches — enough to test scrolling.');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
