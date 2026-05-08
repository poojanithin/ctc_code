/**
 * Demo Seed Script
 * 
 * Creates a complete demo scenario for the hirer web app.
 * Wipes existing data for the hirer, then seeds fresh demo data.
 * 
 * KEEPS: uvhireee@gmail.com auth user + hirers row
 * WIPES: all roles, candidates, applications, assessments, review_queue, matches, match_relays
 */
const { createClient } = require('@supabase/supabase-js');

const svc = createClient(
  'https://qddgfxilizyqlybxrlsy.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
);

const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

async function wipeData() {
  console.log('🧹 Wiping existing data...');
  // Order matters due to FK constraints
  await svc.from('review_otps').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('match_share_verdicts').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('match_share_links').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('match_share_groups').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('match_relays').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('matches').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('review_queue').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('assessments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('applications').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await svc.from('role_questions').delete().neq('role_id', '00000000-0000-0000-0000-000000000000');
  await svc.from('roles').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  // Delete test candidate auth users (keep the hirer)
  const { data: testUsers } = await svc.auth.admin.listUsers({ perPage: 200 });
  for (const u of (testUsers?.users ?? [])) {
    if (u.email && u.email !== 'uvhireee@gmail.com') {
      await svc.from('candidate_identity').delete().eq('contact_email', u.email);
      await svc.from('candidates').delete().eq('auth_user_id', u.id);
      await svc.auth.admin.deleteUser(u.id);
    }
  }
  console.log('  ✓ Wiped');
}

async function createCandidate(i, data) {
  const email = `demo-${data.name.toLowerCase()}-${Date.now()}@test.cutthecrapp.local`;
  const { data: auth } = await svc.auth.admin.createUser({ email, password: 'Demo123!', email_confirm: true });
  if (!auth?.user) { console.error(`  ✗ Auth failed for ${data.name}`); return null; }

  const { data: cand } = await svc.from('candidates').insert({
    auth_user_id: auth.user.id, first_name: data.name, role_category: 'Engineering',
    years_experience: data.exp, skills: data.skills,
    what_you_want_next: 'Build impactful products at scale.',
    work_preference: data.workPref || 'Remote', city: data.city || 'Dubai', country: data.country || 'UAE',
    profile_complete: true, is_active: true,
    extracted_projects: data.projects,
  }).select('id').single();
  if (!cand) { console.error(`  ✗ Candidate failed for ${data.name}`); return null; }

  await svc.from('candidate_identity').insert({
    candidate_id: cand.id, last_name: data.name[0] + '.', contact_email: email,
  });

  return cand.id;
}

async function main() {
  await wipeData();

  console.log('\n🌱 Seeding demo data...');

  // =========================================================================
  // ROLES
  // =========================================================================
  console.log('\n📋 Creating roles...');

  const { data: role1 } = await svc.from('roles').insert({
    hirer_id: HIRER_ID, title: 'Senior Backend Engineer', category: 'Engineering',
    week_one: 'Ship a production API endpoint, review 2 PRs, and pair with the team lead on architecture.',
    required_skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Docker', 'AWS'],
    nice_to_have_skills: ['Kafka', 'GraphQL', 'Kubernetes'],
    experience_needed: '6-10', work_preference: 'Remote', city: 'Dubai', country: 'UAE',
    salary_min: 80000, salary_max: 130000, team_size: '6-15', is_active: true,
    posted_at: new Date(Date.now() - 2*24*60*60*1000).toISOString(),
    expires_at: new Date(Date.now() + 5*24*60*60*1000).toISOString(),
    weight_domain_relevance: 35, weight_scale_match: 20, weight_skills_depth: 25,
    weight_seniority_signals: 12, weight_trajectory: 8,
    voice_question: 'Walk me through the most complex distributed system you have built.',
    scoring_rubric: { seniority: 'senior', leadership: 'tech_lead', trajectory: 'ic_lead', scale: 'growth' },
  }).select('id').single();
  console.log('  ✓ Senior Backend Engineer (active, 5 days left)');

  const { data: role2 } = await svc.from('roles').insert({
    hirer_id: HIRER_ID, title: 'Product Designer', category: 'Design',
    week_one: 'Audit the current candidate onboarding flow and propose 3 improvements.',
    required_skills: ['Figma', 'User Research', 'Prototyping', 'Design Systems'],
    experience_needed: '3-5', work_preference: 'Hybrid', city: 'Dubai', country: 'UAE',
    salary_min: 50000, salary_max: 80000, team_size: '1-5', is_active: true,
    posted_at: new Date(Date.now() - 6*24*60*60*1000).toISOString(),
    expires_at: new Date(Date.now() + 18*60*60*1000).toISOString(), // < 24h = urgent
    weight_domain_relevance: 30, weight_scale_match: 15, weight_skills_depth: 30,
    weight_seniority_signals: 15, weight_trajectory: 10,
    voice_question: 'Describe a time you redesigned a flow that improved conversion.',
    scoring_rubric: { seniority: 'mid', leadership: 'individual', trajectory: 'ic_lead', scale: 'growth' },
  }).select('id').single();
  console.log('  ✓ Product Designer (active, < 24h = urgent, shows Repost)');

  const { data: role3 } = await svc.from('roles').insert({
    hirer_id: HIRER_ID, title: 'Frontend Engineer', category: 'Engineering',
    week_one: 'Build the candidate-facing swipe stack component in React Native.',
    required_skills: ['React', 'TypeScript', 'React Native', 'CSS', 'Jest'],
    experience_needed: '3-5', work_preference: 'Remote', city: 'London', country: 'UK',
    salary_min: 55000, salary_max: 85000, team_size: '6-15', is_active: false,
    posted_at: new Date(Date.now() - 12*24*60*60*1000).toISOString(),
    expires_at: new Date(Date.now() - 5*24*60*60*1000).toISOString(),
    repost_count: 1,
    weight_domain_relevance: 25, weight_scale_match: 20, weight_skills_depth: 35,
    weight_seniority_signals: 12, weight_trajectory: 8,
    voice_question: 'Describe a complex UI you built from scratch.',
    scoring_rubric: { seniority: 'mid', leadership: 'individual', trajectory: 'ic_lead', scale: 'early' },
  }).select('id').single();
  console.log('  ✓ Frontend Engineer (archived, repost_count=1)');

  const roleId = role1.id;

  // =========================================================================
  // CANDIDATES FOR REVIEW QUEUE (Role 1)
  // =========================================================================
  console.log('\n👥 Creating candidates for review queue...');

  const candidates = [
    { name: 'Zara', exp: '6-10', skills: ['Node.js','TypeScript','PostgreSQL','Redis','Docker'], matchReady: true, cvScore: 0.91,
      projects: [{ description: 'Built distributed payment system processing 40k transactions per minute across 3 regions', scale: '40k TPS' }, { description: 'Led platform migration to microservices across six teams with zero downtime', scale: '6 teams' }, { description: 'Designed event-driven architecture handling 2M daily events', scale: '2M events/day' }],
      transcript: 'I led a migration of the entire platform across six teams. We decomposed it into phases, starting with the data layer. The key challenge was maintaining zero downtime while moving from a monolithic PostgreSQL instance to a sharded setup. We used change data capture to keep both systems in sync during the transition. It took about four months end to end.',
      scores: { domain: 3, scale: 2, skills: 3, seniority: 3, trajectory: 2 } },
    { name: 'Kai', exp: '3-5', skills: ['TypeScript','React','Node.js','GraphQL','Docker'], matchReady: true, cvScore: 0.87,
      projects: [{ description: 'Built real-time collaborative code review tool using CRDTs and WebSockets', scale: '500 concurrent users' }, { description: 'Designed GraphQL federation layer unifying 8 microservice APIs', scale: '8 services' }],
      transcript: 'The most interesting thing I built was a real-time collaborative editor. Think Google Docs but for code reviews. We used CRDTs for conflict resolution and WebSockets for the transport layer. The hardest part was handling offline mode.',
      scores: { domain: 3, scale: 2, skills: 3, seniority: 2, trajectory: 3 } },
    { name: 'Arjun', exp: '6-10', skills: ['Python','Django','PostgreSQL','AWS','Terraform'], cvScore: 0.82,
      projects: [{ description: 'Rebuilt CI/CD pipeline reducing build times from 45 to 8 minutes', scale: null }, { description: 'Implemented infrastructure-as-code for 200+ AWS resources', scale: '200+ resources' }, { description: 'Built automated canary deployment system', scale: '50 services' }],
      transcript: 'So basically we had this CI/CD pipeline that was really slow. Builds were taking 45 minutes. I rebuilt it using GitHub Actions with parallel jobs and caching. Got it down to about 8 minutes. The team was pretty happy about that.',
      scores: { domain: 2, scale: 2, skills: 2, seniority: 2, trajectory: 3 } },
    { name: 'Mia', exp: '3-5', skills: ['Node.js','React','TypeScript','MongoDB','Express'], cvScore: 0.78,
      projects: [{ description: 'Built full-stack e-commerce platform serving 10k daily users', scale: '10k DAU' }, { description: 'Implemented real-time inventory sync across 3 warehouses', scale: null }],
      transcript: 'I built our entire e-commerce platform from scratch. Started with the API layer in Node.js, then the React frontend. The trickiest part was real-time inventory — we needed to sync across three warehouses without overselling.',
      scores: { domain: 2, scale: 1, skills: 2, seniority: 1, trajectory: 2 } },
    { name: 'Ravi', exp: '6-10', skills: ['Java','Spring Boot','Kafka','PostgreSQL','Kubernetes'], cvScore: 0.74,
      projects: [{ description: 'Decomposed monolithic Java application into 12 microservices using strangler fig pattern', scale: '12 services' }],
      transcript: 'At my previous company we had a monolithic Java application serving about 200 requests per second. I led the decomposition into 12 microservices. We used the strangler fig pattern, routing traffic gradually.',
      scores: { domain: 2, scale: 3, skills: 2, seniority: 3, trajectory: 2 } },
    { name: 'Elena', exp: '6-10', skills: ['Node.js','TypeScript','AWS','DynamoDB','Serverless'], matchReady: true, cvScore: 0.70,
      projects: [{ description: 'Designed multi-region failover system for payment processing', scale: '3 regions' }, { description: 'Built serverless data pipeline processing 10TB daily', scale: '10TB/day' }, { description: 'Implemented distributed rate limiter handling 1M req/s', scale: '1M req/s' }],
      transcript: 'I designed and implemented a multi-region failover system for our payment processing platform. We needed sub-second failover with zero data loss. Used synchronous replication across three regions with consensus-based leader election.',
      scores: { domain: 3, scale: 3, skills: 3, seniority: 3, trajectory: 2 } },
    { name: 'James', exp: '0-2', skills: ['JavaScript','React','Node.js','CSS','HTML'], cvScore: 0.65,
      projects: [{ description: 'Built personal portfolio site with blog using Next.js', scale: null }],
      transcript: 'I built my portfolio site using Next.js and deployed it on Vercel. I also contributed to an open source React component library — fixed some accessibility issues and added dark mode support.',
      scores: { domain: 1, scale: 1, skills: 1, seniority: 1, trajectory: 2 } },
    { name: 'Noor', exp: '3-5', skills: ['Go','gRPC','PostgreSQL','Docker','Prometheus'], cvScore: 0.60,
      projects: [{ description: 'Optimized message queue pipeline from 10k to 150k msg/s', scale: '150k msg/s' }, { description: 'Built custom Prometheus exporter for 2000+ metrics', scale: '50 services' }],
      transcript: 'Optimized a message queue processing pipeline from 10k to 150k messages per second. The bottleneck was serialization. Switched from JSON to Protocol Buffers. Added connection pooling. Reduced p99 latency from 200ms to 12ms.',
      scores: { domain: 2, scale: 3, skills: 2, seniority: 2, trajectory: 2 } },
  ];

  const candidateIds = [];
  const appIds = [];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const candId = await createCandidate(i, c);
    if (!candId) continue;
    candidateIds.push(candId);

    // Application
    const { data: app } = await svc.from('applications').insert({
      candidate_id: candId, role_id: roleId,
      candidate_yes: c.matchReady ? true : true, // all swiped yes
      status: 'pending',
      applied_at: new Date(Date.now() - (i+1)*6*60*60*1000).toISOString(),
      expires_at: new Date(Date.now() + 5*24*60*60*1000).toISOString(),
    }).select('id').single();
    appIds.push(app?.id);

    // Assessment
    await svc.from('assessments').insert({
      candidate_id: candId, role_id: roleId,
      mcq_score: 95 - i*5, voice_score: 90 - i*3,
      mcq_completed_at: new Date(Date.now() - 24*60*60*1000).toISOString(),
      voice_summary: `${c.name}: ${c.transcript.slice(0, 60)}...`,
      raw_transcript: c.transcript,
      is_complete: true, is_valid: true, integrity_score: 'high_integrity',
      tab_flag_count: i === 7 ? 2 : 0, speed_flagged: i === 6, screenshot_attempts: 0,
    });

    // Review queue
    await svc.from('review_queue').insert({
      role_id: roleId, candidate_id: candId, rank: i + 1,
      skills_overlap_count: c.skills.filter(s => ['Node.js','TypeScript','PostgreSQL','Redis','Docker','AWS'].includes(s)).length,
      mcq_score: 95 - i*5, voice_score: 90 - i*3, profile_completeness: 0.90,
      cv_relevance_score: c.cvScore,
      score_domain_relevance: c.scores.domain, score_scale_match: c.scores.scale,
      score_skills_depth: c.scores.skills, score_seniority_signals: c.scores.seniority,
      score_trajectory: c.scores.trajectory,
      last_active_at: new Date(Date.now() - i*60*60*1000).toISOString(),
      hirer_reviewed: false,
    });

    console.log(`  ✓ ${c.name} (${Math.round(c.cvScore*100)}% match, ${c.matchReady ? 'MATCH-READY' : 'review only'})`);
  }

  // =========================================================================
  // EXISTING MATCHES (for matches panel)
  // =========================================================================
  console.log('\n🤝 Creating existing matches...');

  const matchCandidates = [
    { name: 'Aisha', status: 'not_contacted', exp: '6-10', skills: ['Node.js','TypeScript','PostgreSQL'], cvScore: 0.88 },
    { name: 'Sofia', status: 'outreach_sent', exp: '6-10', skills: ['React','TypeScript','GraphQL'], cvScore: 0.84 },
    { name: 'Priya', status: 'replied', exp: '3-5', skills: ['Node.js','AWS','DynamoDB'], cvScore: 0.79 },
    { name: 'Marcus', status: 'not_contacted', exp: '6-10', skills: ['Java','Kafka','PostgreSQL'], cvScore: 0.76 },
  ];

  for (const mc of matchCandidates) {
    const candId = await createCandidate(0, {
      ...mc, projects: [{ description: 'Built production systems at scale', scale: null }],
      city: 'Dubai', country: 'UAE', workPref: 'Remote',
    });
    if (!candId) continue;

    const { data: app } = await svc.from('applications').insert({
      candidate_id: candId, role_id: roleId,
      candidate_yes: true, hirer_yes: true, status: 'matched', matched: true,
      applied_at: new Date(Date.now() - 5*24*60*60*1000).toISOString(),
      expires_at: new Date(Date.now() + 2*24*60*60*1000).toISOString(),
    }).select('id').single();

    // Create review_queue entry with cv_relevance_score (for match % display)
    await svc.from('review_queue').upsert({
      role_id: roleId, candidate_id: candId, rank: 99,
      skills_overlap_count: mc.skills.filter(s => ['Node.js','TypeScript','PostgreSQL','Redis','Docker','AWS'].includes(s)).length,
      mcq_score: 85, voice_score: 80, profile_completeness: 0.90,
      cv_relevance_score: mc.cvScore,
      score_domain_relevance: 3, score_scale_match: 2, score_skills_depth: 2,
      score_seniority_signals: 2, score_trajectory: 2,
      last_active_at: new Date().toISOString(), hirer_reviewed: true,
    }, { onConflict: 'role_id,candidate_id' });

    const { data: match } = await svc.from('matches').insert({
      application_id: app.id, candidate_id: candId, role_id: roleId, hirer_id: HIRER_ID,
      matched_at: new Date(Date.now() - (matchCandidates.indexOf(mc)+1)*12*60*60*1000).toISOString(),
      outreach_status: mc.status,
      ...(mc.status === 'outreach_sent' ? { outreach_sent_at: new Date(Date.now() - 6*60*60*1000).toISOString() } : {}),
      ...(mc.status === 'replied' ? { outreach_sent_at: new Date(Date.now() - 24*60*60*1000).toISOString(), replied_at: new Date(Date.now() - 2*60*60*1000).toISOString() } : {}),
    }).select('id').single();

    // Create relay
    if (match) {
      await svc.from('match_relays').insert({
        match_id: match.id, relay_address: `match-${match.id}@cutthecrapp.me`,
        hirer_id: HIRER_ID, candidate_id: candId,
        expires_at: new Date(Date.now() + 30*24*60*60*1000).toISOString(),
      });
    }

    console.log(`  ✓ ${mc.name} (${mc.status}, ${Math.round(mc.cvScore*100)}% match)`);
  }

  // =========================================================================
  // REVIEW SHARE + VERDICTS (for verdict slide-over demo)
  // =========================================================================
  console.log('\n📋 Creating review share with verdicts...');

  // Get the first two match IDs for the share
  const { data: allMatches } = await svc.from('matches')
    .select('id')
    .eq('hirer_id', HIRER_ID)
    .eq('role_id', roleId)
    .limit(4);

  const shareMatchIds = (allMatches ?? []).map(m => m.id);

  if (shareMatchIds.length >= 2) {
    const expiresAt = new Date(Date.now() + 7*24*60*60*1000).toISOString();

    // Create share group
    const { data: shareGroup } = await svc.from('match_share_groups').insert({
      hirer_id: HIRER_ID,
      role_id: roleId,
      match_ids: shareMatchIds,
      note: 'Please review these candidates before our sync on Friday',
      expiry_days: 7,
      expires_at: expiresAt,
    }).select('id').single();

    if (shareGroup) {
      // Create a verified share link (for the reviewer demo flow)
      const { data: verifiedLink } = await svc.from('match_share_links').insert({
        group_id: shareGroup.id,
        token: 'demo-review-token-verified-abc',
        reviewer_email: 'techlead@company.com',
        verified_at: new Date().toISOString(),
      }).select('id').single();

      // Create an unverified share link (for showing OTP screen)
      await svc.from('match_share_links').insert({
        group_id: shareGroup.id,
        token: 'demo-review-token-unverified-xyz',
        reviewer_email: 'techlead@company.com',
      });

      // Add verdicts from the "tech lead" reviewer
      if (verifiedLink && shareMatchIds.length >= 2) {
        await svc.from('match_share_verdicts').insert([
          {
            share_link_id: verifiedLink.id,
            match_id: shareMatchIds[0],
            verdict: 'recommend',
            note: 'Strong systems thinker. The payment system project shows exactly the kind of distributed systems experience we need. Would pair well with the infra team.',
            reviewer_email: 'techlead@company.com',
          },
          {
            share_link_id: verifiedLink.id,
            match_id: shareMatchIds[1],
            verdict: 'pass',
            note: 'Good skills but concerned about the scale mismatch — they have only worked at startups with fewer than 100 users. Not enough for what we need right now.',
            reviewer_email: 'techlead@company.com',
          },
        ]);

        // Add a second reviewer's verdicts (CTO)
        const { data: ctoLink } = await svc.from('match_share_links').insert({
          group_id: shareGroup.id,
          token: 'demo-review-token-cto-def',
          reviewer_email: 'cto@company.com',
          verified_at: new Date(Date.now() - 12*60*60*1000).toISOString(),
        }).select('id').single();

        if (ctoLink) {
          await svc.from('match_share_verdicts').insert([
            {
              share_link_id: ctoLink.id,
              match_id: shareMatchIds[0],
              verdict: 'recommend',
              note: 'Agree with the tech lead. This person has built exactly what we need. Fast-track.',
              reviewer_email: 'cto@company.com',
            },
            {
              share_link_id: ctoLink.id,
              match_id: shareMatchIds[1],
              verdict: null,
              note: 'On the fence. The GraphQL federation work is impressive but I want to see more backend depth.',
              reviewer_email: 'cto@company.com',
            },
          ]);
        }
      }

      console.log('  ✓ Share group with 2 reviewer verdicts (tech lead + CTO)');
      console.log('  ✓ Verified review token: demo-review-token-verified-abc');
      console.log('  ✓ Unverified review token: demo-review-token-unverified-xyz');
    }
  }

  console.log('\n✅ Demo seed complete!');
  console.log('   - 3 roles (active + urgent + archived)');
  console.log('   - 8 candidates in review queue (3 match-ready)');
  console.log('   - 4 existing matches (not_contacted, outreach_sent, replied, not_contacted)');
  console.log('   - Review share with verdicts from 2 reviewers');
  console.log('   - Review tokens for demo (verified + unverified)');
  console.log('\n   Login as uvhireee@gmail.com to see the full demo.');
  console.log('   Review page: /review/demo-review-token-verified-abc');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
