/**
 * E2E Test Data Seeder
 *
 * Run with: npx ts-node --esm supabase/seed/run-seed.ts
 * Or: npx tsx supabase/seed/run-seed.ts
 *
 * Seeds candidate data, applications, assessments, review queue entries,
 * and matches so the hirer dashboard has real data to test against.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CANDIDATES = [
  { first_name: 'Aisha', skills: ['Node.js','TypeScript','PostgreSQL','Redis','Docker'], exp: '6-10', city: 'Dubai', country: 'UAE', mcq: 85, voice: 82, domain: 3, scale: 2, skills_d: 3, seniority: 3, trajectory: 2 },
  { first_name: 'Raj', skills: ['Python','Django','PostgreSQL','AWS','Terraform'], exp: '6-10', city: 'Dubai', country: 'UAE', mcq: 70, voice: 75, domain: 2, scale: 2, skills_d: 2, seniority: 2, trajectory: 3 },
  { first_name: 'Sofia', skills: ['Node.js','React','TypeScript','GraphQL','MongoDB'], exp: '6-10', city: 'Dubai', country: 'UAE', mcq: 90, voice: 88, domain: 3, scale: 2, skills_d: 3, seniority: 2, trajectory: 3 },
  { first_name: 'Marcus', skills: ['Java','Spring Boot','Kafka','PostgreSQL','Kubernetes'], exp: '6-10', city: 'Dubai', country: 'UAE', mcq: 75, voice: 70, domain: 2, scale: 3, skills_d: 2, seniority: 3, trajectory: 2 },
  { first_name: 'Yuki', skills: ['TypeScript','React','Next.js','Tailwind','Playwright'], exp: '3-5', city: 'London', country: 'UK', mcq: 80, voice: 78, domain: 1, scale: 1, skills_d: 2, seniority: 1, trajectory: 3 },
  { first_name: 'Omar', skills: ['Go','gRPC','PostgreSQL','Docker','Prometheus'], exp: '3-5', city: 'London', country: 'UK', mcq: 65, voice: 72, domain: 2, scale: 3, skills_d: 2, seniority: 2, trajectory: 2 },
  { first_name: 'Priya', skills: ['Node.js','TypeScript','AWS','DynamoDB','Serverless'], exp: '3-5', city: 'London', country: 'UK', mcq: 95, voice: 91, domain: 3, scale: 3, skills_d: 3, seniority: 3, trajectory: 2 },
  { first_name: 'Chen', skills: ['Rust','PostgreSQL','Redis','Docker','Linux'], exp: '3-5', city: 'London', country: 'UK', mcq: 60, voice: 68, domain: 1, scale: 2, skills_d: 2, seniority: 1, trajectory: 2 },
];

const VOICE_SUMMARIES = [
  'Strong systems thinking. Led a platform migration across six teams. Clear communication of trade-offs.',
  'Good understanding of infrastructure. Described a CI/CD pipeline rebuild. Some filler words.',
  'Excellent problem decomposition. Built a real-time collaboration feature. Very articulate.',
  'Solid enterprise experience. Migrated a monolith to microservices. Methodical approach.',
  'Strong frontend architecture skills. Built a design system from scratch. Good energy.',
  'Deep systems knowledge. Optimized a high-throughput message queue. Concise answers.',
  'Outstanding distributed systems background. Designed a multi-region failover system. Very clear.',
  'Good low-level understanding. Built a custom database engine. Somewhat brief answers.',
];

const VOICE_TRANSCRIPTS = [
  'I led a migration of the entire platform across six teams. We decomposed it into phases, starting with the data layer. The key challenge was maintaining zero downtime while moving from a monolithic PostgreSQL instance to a sharded setup. We used change data capture to keep both systems in sync during the transition. It took about four months end to end.',
  'So basically what happened was, um, we had this CI/CD pipeline that was really slow. Like, builds were taking 45 minutes. I rebuilt it using GitHub Actions with, you know, parallel jobs and caching. Got it down to about 8 minutes. The team was pretty happy about that.',
  'The most interesting thing I built was a real-time collaborative editor. Think Google Docs but for code reviews. We used CRDTs for conflict resolution and WebSockets for the transport layer. The hardest part was handling offline mode — we needed to queue operations and replay them when connectivity returned.',
  'At my previous company we had a monolithic Java application serving about 200 requests per second. I led the decomposition into 12 microservices. We used the strangler fig pattern, routing traffic gradually. Each service got its own database. We used Kafka for async communication between services.',
  'I built our entire design system from scratch. Started with the token layer — colors, spacing, typography. Then built about 40 components in React with full accessibility support. We used Storybook for documentation and visual regression testing with Chromatic.',
  'Optimized a message queue processing pipeline from 10k to 150k messages per second. The bottleneck was serialization. Switched from JSON to Protocol Buffers. Added connection pooling. Implemented batch processing with configurable flush intervals. Reduced p99 latency from 200ms to 12ms.',
  'I designed and implemented a multi-region failover system for our payment processing platform. We needed sub-second failover with zero data loss. Used synchronous replication across three regions with a consensus-based leader election. The system has handled two real incidents with zero customer impact.',
  'Built a custom embedded database engine in Rust. B-tree based storage with WAL for durability. Supports basic SQL queries. Handles about 50k reads per second on a single core.',
];

async function main() {
  console.log('🌱 Starting E2E seed...');

  // 1. Find the hirer
  const { data: hirer, error: hirerErr } = await supabase
    .from('hirers')
    .select('id, company_name')
    .eq('contact_email', 'uvhireee@gmail.com')
    .single();

  if (hirerErr || !hirer) {
    console.error('❌ Hirer not found:', hirerErr?.message);
    process.exit(1);
  }
  console.log(`✓ Found hirer: ${hirer.company_name} (${hirer.id})`);

  // 2. Find or create an active role
  let { data: role } = await supabase
    .from('roles')
    .select('id, title')
    .eq('hirer_id', hirer.id)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (!role) {
    const { data: newRole, error: roleErr } = await supabase.from('roles').insert({
      hirer_id: hirer.id,
      title: 'Senior Backend Engineer',
      category: 'Engineering',
      week_one: 'Ship a production API endpoint and review two PRs.',
      required_skills: ['Node.js','TypeScript','PostgreSQL','Redis','Docker','AWS','GraphQL','Kafka'],
      experience_needed: '6-10',
      work_preference: 'Remote',
      city: 'Dubai',
      country: 'UAE',
      salary_min: 80000,
      salary_max: 120000,
      team_size: '6-15',
      is_active: true,
      posted_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      weight_domain_relevance: 35,
      weight_scale_match: 20,
      weight_skills_depth: 25,
      weight_seniority_signals: 12,
      weight_trajectory: 8,
      voice_question: 'Walk me through the most complex distributed system you have built.',
    }).select('id, title').single();
    if (roleErr) { console.error('❌ Failed to create role:', roleErr.message); process.exit(1); }
    role = newRole!;
  }
  console.log(`✓ Using role: ${role.title} (${role.id})`);

  // 3. Create an expired role for repost testing
  const { data: expiredRole } = await supabase.from('roles').insert({
    hirer_id: hirer.id,
    title: 'Frontend Engineer (Expired - E2E)',
    category: 'Engineering',
    week_one: 'Build the candidate-facing React Native app.',
    required_skills: ['React','TypeScript','React Native','CSS','Jest'],
    experience_needed: '3-5',
    work_preference: 'Hybrid',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 50000,
    salary_max: 80000,
    team_size: '6-15',
    is_active: false,
    posted_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    repost_count: 1,
    weight_domain_relevance: 25,
    weight_scale_match: 20,
    weight_skills_depth: 35,
    weight_seniority_signals: 12,
    weight_trajectory: 8,
    voice_question: 'Describe a complex UI you built from scratch.',
  }).select('id').single();
  console.log(`✓ Created expired role for repost testing`);

  // 4. Create candidates
  const candidateIds: string[] = [];
  const appIds: string[] = [];

  for (let i = 0; i < CANDIDATES.length; i++) {
    const c = CANDIDATES[i];

    // Create auth user
    const email = `e2e-candidate-${i + 1}-${Date.now()}@test.cutthecrap.local`;
    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email,
      password: 'TestPassword123!',
      email_confirm: true,
    });
    if (authErr) { console.error(`❌ Failed to create auth user ${i + 1}:`, authErr.message); continue; }

    // Create candidate profile
    const { data: candidate, error: candErr } = await supabase.from('candidates').insert({
      auth_user_id: authData.user.id,
      first_name: c.first_name,
      role_category: 'Engineering',
      years_experience: c.exp,
      skills: c.skills,
      what_you_want_next: 'Build scalable systems at a fast-growing company.',
      work_preference: i % 3 === 0 ? 'Hybrid' : i % 3 === 1 ? 'Remote' : 'On-site',
      city: c.city,
      country: c.country,
      profile_complete: true,
      is_active: true,
    }).select('id').single();

    if (candErr) { console.error(`❌ Failed to create candidate ${c.first_name}:`, candErr.message); continue; }
    candidateIds.push(candidate!.id);

    // Create identity
    await supabase.from('candidate_identity').insert({
      candidate_id: candidate!.id,
      last_name: c.first_name[0] + '.',
      contact_email: email,
    });

    // Create application
    const { data: app, error: appErr } = await supabase.from('applications').insert({
      candidate_id: candidate!.id,
      role_id: role.id,
      candidate_yes: true,
      status: 'pending',
      applied_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    }).select('id').single();

    if (appErr) { console.error(`❌ Failed to create application for ${c.first_name}:`, appErr.message); continue; }
    appIds.push(app!.id);

    // Create assessment
    await supabase.from('assessments').insert({
      candidate_id: candidate!.id,
      role_id: role.id,
      mcq_score: c.mcq,
      mcq_completed_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      voice_score: c.voice,
      voice_summary: VOICE_SUMMARIES[i],
      raw_transcript: VOICE_TRANSCRIPTS[i],
      is_complete: true,
      is_valid: true,
      integrity_score: i <= 5 ? 'high_integrity' : 'medium_integrity',
    });

    // Create review queue entry
    await supabase.from('review_queue').insert({
      role_id: role.id,
      candidate_id: candidate!.id,
      rank: i + 1,
      skills_overlap_count: c.skills.filter(s => ['Node.js','TypeScript','PostgreSQL','Redis','Docker','AWS','GraphQL','Kafka'].includes(s)).length,
      mcq_score: c.mcq,
      voice_score: c.voice,
      profile_completeness: 0.85,
      score_domain_relevance: c.domain,
      score_scale_match: c.scale,
      score_skills_depth: c.skills_d,
      score_seniority_signals: c.seniority,
      score_trajectory: c.trajectory,
      last_active_at: new Date(Date.now() - i * 60 * 60 * 1000).toISOString(),
      hirer_reviewed: false,
    });

    console.log(`  ✓ Candidate ${i + 1}: ${c.first_name} (MCQ: ${c.mcq}%, Voice: ${c.voice})`);
  }

  // 5. Create 3 matches (candidates 0, 2, 6 — Aisha, Sofia, Priya)
  const matchIndices = [0, 2, 6];
  for (const idx of matchIndices) {
    if (!candidateIds[idx] || !appIds[idx]) continue;

    // Update application to matched
    await supabase.from('applications').update({
      candidate_yes: true,
      hirer_yes: true,
      status: 'matched',
      matched: true,
    }).eq('id', appIds[idx]);

    // Create match
    const { data: match } = await supabase.from('matches').insert({
      application_id: appIds[idx],
      candidate_id: candidateIds[idx],
      role_id: role.id,
      hirer_id: hirer.id,
      matched_at: new Date(Date.now() - (3 - matchIndices.indexOf(idx)) * 6 * 60 * 60 * 1000).toISOString(),
    }).select('id').single();

    if (match) {
      // Create relay address
      await supabase.from('match_relays').insert({
        match_id: match.id,
        relay_address: `match-${match.id}@mail.cutthecrap.io`,
        hirer_id: hirer.id,
        candidate_id: candidateIds[idx],
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      });

      // Mark as reviewed in queue
      await supabase.from('review_queue').update({ hirer_reviewed: true })
        .eq('role_id', role.id)
        .eq('candidate_id', candidateIds[idx]);
    }
  }

  console.log(`\n✅ Seed complete!`);
  console.log(`   - 8 candidates with assessments and review queue entries`);
  console.log(`   - 3 confirmed matches with relay addresses`);
  console.log(`   - 1 expired role for repost testing`);
  console.log(`   - 5 unreviewed candidates in the review queue`);
}

main().catch(console.error);
