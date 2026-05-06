-- =============================================================================
-- E2E Test Seed Data for Hirer Web
--
-- Seeds candidate data, applications, assessments, review queue entries,
-- and matches so the hirer dashboard has real data to test against.
--
-- Prerequisites:
--   - The hirer (uvhireee@gmail.com) must already exist in auth.users and hirers table
--   - At least one active role must exist for that hirer
--
-- This script creates:
--   - 8 test candidates (auth users + candidate profiles)
--   - Applications for those candidates against the hirer's role
--   - Assessments with MCQ scores, voice summaries, transcripts
--   - Review queue entries with dimension scores
--   - 3 confirmed matches with relay addresses
--   - 1 expired role for repost testing
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Get the hirer ID and role ID (assumes hirer already exists)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_hirer_id UUID;
  v_role_id UUID;
  v_expired_role_id UUID;
  v_candidate_ids UUID[] := ARRAY[]::UUID[];
  v_app_ids UUID[] := ARRAY[]::UUID[];
  v_cid UUID;
  v_aid UUID;
  v_auth_id UUID;
  i INTEGER;
BEGIN

  -- Find the hirer
  SELECT id INTO v_hirer_id FROM hirers WHERE contact_email = 'uvhireee@gmail.com' LIMIT 1;
  IF v_hirer_id IS NULL THEN
    RAISE EXCEPTION 'Hirer not found. Please sign up first.';
  END IF;

  -- Find an active role for this hirer
  SELECT id INTO v_role_id FROM roles WHERE hirer_id = v_hirer_id AND is_active = true ORDER BY created_at DESC LIMIT 1;
  IF v_role_id IS NULL THEN
    -- Create a role if none exists
    INSERT INTO roles (
      hirer_id, title, category, week_one, required_skills, experience_needed,
      work_preference, city, country, salary_min, salary_max, team_size,
      is_active, posted_at, expires_at,
      weight_domain_relevance, weight_scale_match, weight_skills_depth,
      weight_seniority_signals, weight_trajectory, voice_question
    ) VALUES (
      v_hirer_id, 'Senior Backend Engineer', 'Engineering',
      'Ship a production API endpoint and review two PRs.',
      ARRAY['Node.js','TypeScript','PostgreSQL','Redis','Docker','AWS','GraphQL','Kafka'],
      '6-10', 'Remote', 'Dubai', 'UAE', 80000, 120000, '6-15',
      true, now(), now() + interval '7 days',
      35, 20, 25, 12, 8,
      'Walk me through the most complex distributed system you have built.'
    ) RETURNING id INTO v_role_id;
  END IF;

  -- Create an expired role for repost testing
  INSERT INTO roles (
    hirer_id, title, category, week_one, required_skills, experience_needed,
    work_preference, city, country, salary_min, salary_max, team_size,
    is_active, posted_at, expires_at, repost_count,
    weight_domain_relevance, weight_scale_match, weight_skills_depth,
    weight_seniority_signals, weight_trajectory, voice_question
  ) VALUES (
    v_hirer_id, 'Frontend Engineer (Expired)', 'Engineering',
    'Build the candidate-facing React Native app.',
    ARRAY['React','TypeScript','React Native','CSS','Jest'],
    '3-5', 'Hybrid', 'Dubai', 'UAE', 50000, 80000, '6-15',
    false, now() - interval '10 days', now() - interval '3 days', 1,
    25, 20, 35, 12, 8,
    'Describe a complex UI you built from scratch.'
  ) RETURNING id INTO v_expired_role_id;

  -- -------------------------------------------------------------------------
  -- 1. Create 8 test candidates
  -- -------------------------------------------------------------------------
  FOR i IN 1..8 LOOP
    -- Create auth user (using gen_random_uuid as auth_user_id placeholder)
    v_auth_id := gen_random_uuid();

    -- Insert into auth.users (minimal — just id and email)
    INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, instance_id, aud, role)
    VALUES (
      v_auth_id,
      'e2e-candidate-' || i || '@test.cutthecrap.local',
      crypt('TestPassword123!', gen_salt('bf')),
      now(),
      now(),
      now(),
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated'
    ) ON CONFLICT (id) DO NOTHING;

    -- Insert candidate profile
    INSERT INTO candidates (
      auth_user_id, first_name, role_category, years_experience, skills,
      what_you_want_next, work_preference, city, country, profile_complete, is_active
    ) VALUES (
      v_auth_id,
      CASE i
        WHEN 1 THEN 'Aisha'
        WHEN 2 THEN 'Raj'
        WHEN 3 THEN 'Sofia'
        WHEN 4 THEN 'Marcus'
        WHEN 5 THEN 'Yuki'
        WHEN 6 THEN 'Omar'
        WHEN 7 THEN 'Priya'
        WHEN 8 THEN 'Chen'
      END,
      'Engineering',
      CASE WHEN i <= 4 THEN '6-10' ELSE '3-5' END,
      CASE i
        WHEN 1 THEN ARRAY['Node.js','TypeScript','PostgreSQL','Redis','Docker']
        WHEN 2 THEN ARRAY['Python','Django','PostgreSQL','AWS','Terraform']
        WHEN 3 THEN ARRAY['Node.js','React','TypeScript','GraphQL','MongoDB']
        WHEN 4 THEN ARRAY['Java','Spring Boot','Kafka','PostgreSQL','Kubernetes']
        WHEN 5 THEN ARRAY['TypeScript','React','Next.js','Tailwind','Playwright']
        WHEN 6 THEN ARRAY['Go','gRPC','PostgreSQL','Docker','Prometheus']
        WHEN 7 THEN ARRAY['Node.js','TypeScript','AWS','DynamoDB','Serverless']
        WHEN 8 THEN ARRAY['Rust','PostgreSQL','Redis','Docker','Linux']
      END,
      'Build scalable systems at a fast-growing company.',
      CASE WHEN i % 3 = 0 THEN 'Hybrid' WHEN i % 3 = 1 THEN 'Remote' ELSE 'On-site' END,
      CASE WHEN i <= 4 THEN 'Dubai' ELSE 'London' END,
      CASE WHEN i <= 4 THEN 'UAE' ELSE 'UK' END,
      true,
      true
    ) RETURNING id INTO v_cid;

    v_candidate_ids := array_append(v_candidate_ids, v_cid);

    -- Insert candidate identity
    INSERT INTO candidate_identity (candidate_id, last_name, contact_email)
    VALUES (
      v_cid,
      CASE i
        WHEN 1 THEN 'K.'
        WHEN 2 THEN 'P.'
        WHEN 3 THEN 'M.'
        WHEN 4 THEN 'J.'
        WHEN 5 THEN 'T.'
        WHEN 6 THEN 'A.'
        WHEN 7 THEN 'S.'
        WHEN 8 THEN 'W.'
      END,
      'e2e-candidate-' || i || '@test.cutthecrap.local'
    );

    -- Create application (candidate swiped yes)
    INSERT INTO applications (
      candidate_id, role_id, candidate_yes, status, applied_at, expires_at
    ) VALUES (
      v_cid, v_role_id, true, 'pending', now() - interval '2 days', now() + interval '5 days'
    ) RETURNING id INTO v_aid;

    v_app_ids := array_append(v_app_ids, v_aid);

    -- Create assessment with scores
    INSERT INTO assessments (
      candidate_id, role_id, mcq_score, mcq_completed_at,
      voice_score, voice_summary, raw_transcript,
      is_complete, is_valid, integrity_score
    ) VALUES (
      v_cid, v_role_id,
      CASE i
        WHEN 1 THEN 85.00
        WHEN 2 THEN 70.00
        WHEN 3 THEN 90.00
        WHEN 4 THEN 75.00
        WHEN 5 THEN 80.00
        WHEN 6 THEN 65.00
        WHEN 7 THEN 95.00
        WHEN 8 THEN 60.00
      END,
      now() - interval '1 day',
      CASE i
        WHEN 1 THEN 82.00
        WHEN 2 THEN 75.00
        WHEN 3 THEN 88.00
        WHEN 4 THEN 70.00
        WHEN 5 THEN 78.00
        WHEN 6 THEN 72.00
        WHEN 7 THEN 91.00
        WHEN 8 THEN 68.00
      END,
      CASE i
        WHEN 1 THEN 'Strong systems thinking. Led a platform migration across six teams. Clear communication of trade-offs.'
        WHEN 2 THEN 'Good understanding of infrastructure. Described a CI/CD pipeline rebuild. Some filler words.'
        WHEN 3 THEN 'Excellent problem decomposition. Built a real-time collaboration feature. Very articulate.'
        WHEN 4 THEN 'Solid enterprise experience. Migrated a monolith to microservices. Methodical approach.'
        WHEN 5 THEN 'Strong frontend architecture skills. Built a design system from scratch. Good energy.'
        WHEN 6 THEN 'Deep systems knowledge. Optimized a high-throughput message queue. Concise answers.'
        WHEN 7 THEN 'Outstanding distributed systems background. Designed a multi-region failover system. Very clear.'
        WHEN 8 THEN 'Good low-level understanding. Built a custom database engine. Somewhat brief answers.'
      END,
      CASE i
        WHEN 1 THEN 'I led a migration of the entire platform across six teams. We decomposed it into phases, starting with the data layer. The key challenge was maintaining zero downtime while moving from a monolithic PostgreSQL instance to a sharded setup. We used change data capture to keep both systems in sync during the transition. It took about four months end to end.'
        WHEN 2 THEN 'So basically what happened was, um, we had this CI/CD pipeline that was really slow. Like, builds were taking 45 minutes. I rebuilt it using GitHub Actions with, you know, parallel jobs and caching. Got it down to about 8 minutes. The team was pretty happy about that.'
        WHEN 3 THEN 'The most interesting thing I built was a real-time collaborative editor. Think Google Docs but for code reviews. We used CRDTs for conflict resolution and WebSockets for the transport layer. The hardest part was handling offline mode — we needed to queue operations and replay them when connectivity returned.'
        WHEN 4 THEN 'At my previous company we had a monolithic Java application serving about 200 requests per second. I led the decomposition into 12 microservices. We used the strangler fig pattern, routing traffic gradually. Each service got its own database. We used Kafka for async communication between services.'
        WHEN 5 THEN 'I built our entire design system from scratch. Started with the token layer — colors, spacing, typography. Then built about 40 components in React with full accessibility support. We used Storybook for documentation and visual regression testing with Chromatic. The system now serves three product teams.'
        WHEN 6 THEN 'Optimized a message queue processing pipeline from 10k to 150k messages per second. The bottleneck was serialization. Switched from JSON to Protocol Buffers. Added connection pooling. Implemented batch processing with configurable flush intervals. Reduced p99 latency from 200ms to 12ms.'
        WHEN 7 THEN 'I designed and implemented a multi-region failover system for our payment processing platform. We needed sub-second failover with zero data loss. Used synchronous replication across three regions with a consensus-based leader election. The system has handled two real incidents with zero customer impact.'
        WHEN 8 THEN 'Built a custom embedded database engine in Rust. B-tree based storage with WAL for durability. Supports basic SQL queries. Handles about 50k reads per second on a single core. Wrote it as a learning project but it ended up being used in production for a caching layer.'
      END,
      true,
      true,
      CASE WHEN i <= 6 THEN 'high_integrity' ELSE 'medium_integrity' END
    );

    -- Create review queue entry with dimension scores
    INSERT INTO review_queue (
      role_id, candidate_id, rank, skills_overlap_count,
      mcq_score, voice_score, profile_completeness,
      score_domain_relevance, score_scale_match, score_skills_depth,
      score_seniority_signals, score_trajectory,
      last_active_at, hirer_reviewed
    ) VALUES (
      v_role_id, v_cid, i,
      CASE i
        WHEN 1 THEN 5
        WHEN 2 THEN 3
        WHEN 3 THEN 4
        WHEN 4 THEN 3
        WHEN 5 THEN 2
        WHEN 6 THEN 3
        WHEN 7 THEN 4
        WHEN 8 THEN 2
      END,
      CASE i WHEN 1 THEN 85 WHEN 2 THEN 70 WHEN 3 THEN 90 WHEN 4 THEN 75 WHEN 5 THEN 80 WHEN 6 THEN 65 WHEN 7 THEN 95 WHEN 8 THEN 60 END,
      CASE i WHEN 1 THEN 82 WHEN 2 THEN 75 WHEN 3 THEN 88 WHEN 4 THEN 70 WHEN 5 THEN 78 WHEN 6 THEN 72 WHEN 7 THEN 91 WHEN 8 THEN 68 END,
      0.85,
      -- Dimension scores (0-3 scale)
      CASE i WHEN 1 THEN 3 WHEN 2 THEN 2 WHEN 3 THEN 3 WHEN 4 THEN 2 WHEN 5 THEN 1 WHEN 6 THEN 2 WHEN 7 THEN 3 WHEN 8 THEN 1 END,
      CASE i WHEN 1 THEN 2 WHEN 2 THEN 2 WHEN 3 THEN 2 WHEN 4 THEN 3 WHEN 5 THEN 1 WHEN 6 THEN 3 WHEN 7 THEN 3 WHEN 8 THEN 2 END,
      CASE i WHEN 1 THEN 3 WHEN 2 THEN 2 WHEN 3 THEN 3 WHEN 4 THEN 2 WHEN 5 THEN 2 WHEN 6 THEN 2 WHEN 7 THEN 3 WHEN 8 THEN 2 END,
      CASE i WHEN 1 THEN 3 WHEN 2 THEN 2 WHEN 3 THEN 2 WHEN 4 THEN 3 WHEN 5 THEN 1 WHEN 6 THEN 2 WHEN 7 THEN 3 WHEN 8 THEN 1 END,
      CASE i WHEN 1 THEN 2 WHEN 2 THEN 3 WHEN 3 THEN 3 WHEN 4 THEN 2 WHEN 5 THEN 3 WHEN 6 THEN 2 WHEN 7 THEN 2 WHEN 8 THEN 2 END,
      now() - (i || ' hours')::interval,
      false
    );
  END LOOP;

  -- -------------------------------------------------------------------------
  -- 2. Create 3 confirmed matches (candidates 1, 3, 7 — top scorers)
  -- -------------------------------------------------------------------------
  -- Match candidate 1 (Aisha)
  UPDATE applications SET candidate_yes = true, hirer_yes = true, status = 'matched', matched = true
  WHERE id = v_app_ids[1];

  INSERT INTO matches (application_id, candidate_id, role_id, hirer_id, matched_at)
  VALUES (v_app_ids[1], v_candidate_ids[1], v_role_id, v_hirer_id, now() - interval '1 day');

  -- Match candidate 3 (Sofia)
  UPDATE applications SET candidate_yes = true, hirer_yes = true, status = 'matched', matched = true
  WHERE id = v_app_ids[3];

  INSERT INTO matches (application_id, candidate_id, role_id, hirer_id, matched_at)
  VALUES (v_app_ids[3], v_candidate_ids[3], v_role_id, v_hirer_id, now() - interval '12 hours');

  -- Match candidate 7 (Priya)
  UPDATE applications SET candidate_yes = true, hirer_yes = true, status = 'matched', matched = true
  WHERE id = v_app_ids[7];

  INSERT INTO matches (application_id, candidate_id, role_id, hirer_id, matched_at)
  VALUES (v_app_ids[7], v_candidate_ids[7], v_role_id, v_hirer_id, now() - interval '6 hours');

  -- Create relay addresses for the matches
  INSERT INTO match_relays (match_id, relay_address, hirer_id, candidate_id, expires_at)
  SELECT m.id, 'match-' || m.id || '@mail.cutthecrap.io', v_hirer_id, m.candidate_id, now() + interval '30 days'
  FROM matches m WHERE m.hirer_id = v_hirer_id AND m.role_id = v_role_id;

  -- Mark review queue entries as reviewed for matched candidates
  UPDATE review_queue SET hirer_reviewed = true
  WHERE role_id = v_role_id AND candidate_id IN (v_candidate_ids[1], v_candidate_ids[3], v_candidate_ids[7]);

  RAISE NOTICE 'Seed complete: 8 candidates, 8 applications, 8 assessments, 8 review queue entries, 3 matches, 1 expired role';
END $$;
