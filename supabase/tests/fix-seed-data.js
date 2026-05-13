const { createClient } = require('@supabase/supabase-js');

async function run() {
  const svc = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A'
  );

  const roleId = '8e567304-1ded-44e5-92d2-73b21610ff76';

  // Get all candidates in the queue
  const { data: queue } = await svc.from('review_queue')
    .select('candidate_id, rank')
    .eq('role_id', roleId)
    .order('rank', { ascending: true });

  const projects = [
    [{ description: 'Built distributed payment system processing 40k transactions per minute across 3 regions', scale: '40k TPS' }, { description: 'Led migration to microservices across six teams, zero downtime over 8 months', scale: '6 teams' }, { description: 'Designed event-driven architecture handling 2M daily events with exactly-once delivery', scale: '2M events/day' }],
    [{ description: 'Rebuilt CI/CD pipeline reducing build times from 45 minutes to 8 minutes', scale: null }, { description: 'Implemented infrastructure-as-code for 200+ AWS resources using Terraform', scale: '200+ resources' }],
    [{ description: 'Built real-time collaborative code review tool using CRDTs and WebSockets', scale: '500 concurrent users' }, { description: 'Designed GraphQL federation layer unifying 8 microservice APIs', scale: '8 services' }, { description: 'Created offline-first mobile sync engine with conflict resolution', scale: null }],
    [{ description: 'Decomposed monolithic Java application into 12 microservices using strangler fig pattern', scale: '12 services' }, { description: 'Built Kafka-based event streaming platform processing 500k messages per second', scale: '500k msg/s' }],
    [{ description: 'Built design system with 40 accessible React components used by 3 product teams', scale: '40 components' }, { description: 'Implemented visual regression testing pipeline catching 95% of UI bugs before production', scale: null }],
    [{ description: 'Optimized message queue pipeline from 10k to 150k messages per second', scale: '150k msg/s' }, { description: 'Built custom Prometheus exporter monitoring 2000+ metrics across 50 services', scale: '50 services' }, { description: 'Designed zero-downtime deployment system for gRPC services', scale: null }],
    [{ description: 'Designed multi-region failover system for payment processing with sub-second recovery', scale: '3 regions' }, { description: 'Built serverless data pipeline processing 10TB daily with automatic scaling', scale: '10TB/day' }, { description: 'Implemented distributed rate limiter handling 1M requests per second', scale: '1M req/s' }],
    [{ description: 'Built custom embedded database engine in Rust with B-tree storage and WAL', scale: '50k reads/s' }, { description: 'Implemented lock-free concurrent data structures for high-throughput caching layer', scale: null }],
  ];

  const transcripts = [
    'I led a migration of the entire platform across six teams. We decomposed it into phases, starting with the data layer. The key challenge was maintaining zero downtime while moving from a monolithic PostgreSQL instance to a sharded setup. We used change data capture to keep both systems in sync during the transition. It took about four months end to end.',
    'So basically what happened was, um, we had this CI/CD pipeline that was really slow. Like, builds were taking 45 minutes. I rebuilt it using GitHub Actions with, you know, parallel jobs and caching. Got it down to about 8 minutes. The team was pretty happy about that.',
    'The most interesting thing I built was a real-time collaborative editor. Think Google Docs but for code reviews. We used CRDTs for conflict resolution and WebSockets for the transport layer. The hardest part was handling offline mode — we needed to queue operations and replay them when connectivity returned.',
    'At my previous company we had a monolithic Java application serving about 200 requests per second. I led the decomposition into 12 microservices. We used the strangler fig pattern, routing traffic gradually. Each service got its own database. We used Kafka for async communication between services.',
    'I built our entire design system from scratch. Started with the token layer — colors, spacing, typography. Then built about 40 components in React with full accessibility support. We used Storybook for documentation and visual regression testing with Chromatic. The system now serves three product teams.',
    'Optimized a message queue processing pipeline from 10k to 150k messages per second. The bottleneck was serialization. Switched from JSON to Protocol Buffers. Added connection pooling. Implemented batch processing with configurable flush intervals. Reduced p99 latency from 200ms to 12ms.',
    'I designed and implemented a multi-region failover system for our payment processing platform. We needed sub-second failover with zero data loss. Used synchronous replication across three regions with a consensus-based leader election. The system has handled two real incidents with zero customer impact.',
    'Built a custom embedded database engine in Rust. B-tree based storage with WAL for durability. Supports basic SQL queries. Handles about 50k reads per second on a single core. Wrote it as a learning project but it ended up being used in production for a caching layer.',
  ];

  const voiceSummaries = [
    'Strong systems thinking. Led a platform migration across six teams. Clear communication of trade-offs.',
    'Good infrastructure understanding. Rebuilt CI/CD pipeline. Some filler words.',
    'Excellent problem decomposition. Built real-time collaboration feature. Very articulate.',
    'Solid enterprise experience. Migrated monolith to microservices. Methodical approach.',
    'Strong frontend architecture. Built design system from scratch. Good energy.',
    'Deep systems knowledge. Optimized high-throughput message queue. Concise answers.',
    'Outstanding distributed systems. Designed multi-region failover. Very clear.',
    'Good low-level understanding. Built custom database engine. Somewhat brief.',
  ];

  const mcqScores = [85, 70, 90, 75, 80, 65, 95, 60];

  for (let i = 0; i < (queue || []).length; i++) {
    const entry = queue[i];

    // Update extracted_projects on the candidate
    const { error: projErr } = await svc.from('candidates')
      .update({ extracted_projects: projects[i] })
      .eq('id', entry.candidate_id);
    if (projErr) console.log(`  Projects update error for rank ${entry.rank}:`, projErr.message);

    // Upsert assessment with transcript
    const { error: assErr } = await svc.from('assessments').upsert({
      candidate_id: entry.candidate_id,
      role_id: roleId,
      mcq_score: mcqScores[i],
      mcq_completed_at: new Date(Date.now() - 24*60*60*1000).toISOString(),
      voice_score: mcqScores[i] - 3,
      voice_summary: voiceSummaries[i],
      raw_transcript: transcripts[i],
      is_complete: true,
      is_valid: true,
      integrity_score: i <= 5 ? 'high_integrity' : 'medium_integrity',
    }, { onConflict: 'candidate_id,role_id' });
    if (assErr) console.log(`  Assessment upsert error for rank ${entry.rank}:`, assErr.message);

    console.log(`✓ Rank ${entry.rank}: projects=${projects[i].length}, transcript=${transcripts[i].length} chars`);
  }

  // Reset candidates at ranks 2,4,5,6,8 to unreviewed (keep 1,3,7 as matched/reviewed)
  const unreviewed = (queue || []).filter(q => [2, 4, 5, 6, 8].includes(q.rank));
  for (const q of unreviewed) {
    await svc.from('review_queue').update({ hirer_reviewed: false }).eq('candidate_id', q.candidate_id).eq('role_id', roleId);
  }
  console.log(`\n✓ Set ${unreviewed.length} candidates to unreviewed`);

  console.log('\n✅ Seed data fixed!');
  process.exit(0);
}

run();
