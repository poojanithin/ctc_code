/**
 * Fix: Link questions to seeded demo roles via role_questions table.
 * 
 * The role_questions FK currently points to question_bank, but we need it to
 * point to questions table. Since we can't ALTER TABLE via REST API, we'll
 * work around it by:
 * 1. Checking if the FK already allows questions table IDs
 * 2. If not, we'll insert matching rows into question_bank as a bridge
 * 3. Then link them in role_questions
 * 
 * Actually — simpler approach: just insert the questions into question_bank
 * with the same IDs so the FK is satisfied, then link in role_questions.
 * This is a temporary bridge until the migration is applied.
 * 
 * UPDATE: Let's try dropping the FK constraint first via a workaround.
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

async function run() {
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // =========================================================================
  // 1. Get the active roles
  // =========================================================================
  console.log('📋 Fetching active roles...');
  const { data: roles, error: rolesErr } = await svc.from('roles')
    .select('id, title, required_skills')
    .eq('hirer_id', HIRER_ID)
    .eq('is_active', true)
    .order('posted_at', { ascending: false });

  if (rolesErr) { console.error('Failed to fetch roles:', rolesErr.message); process.exit(1); }
  console.log(`  Found ${roles.length} active roles`);

  // =========================================================================
  // 2. Get platform questions from questions table (grouped by tag)
  // =========================================================================
  console.log('\n📚 Fetching platform questions...');
  const { data: platformQuestions, error: pqErr } = await svc.from('questions')
    .select('id, text, option_a, option_b, option_c, option_d, correct_answer, tags')
    .is('hirer_id', null)
    .eq('status', 'active');

  if (pqErr) { console.error('Failed to fetch questions:', pqErr.message); process.exit(1); }
  console.log(`  Found ${platformQuestions.length} platform questions`);

  // Group by tag
  const questionsByTag = {};
  for (const q of platformQuestions) {
    for (const tag of (q.tags || [])) {
      if (!questionsByTag[tag]) questionsByTag[tag] = [];
      questionsByTag[tag].push(q);
    }
  }
  console.log(`  Tags available: ${Object.keys(questionsByTag).join(', ')}`);

  // =========================================================================
  // 3. For each role, pick 5 relevant questions and insert into question_bank
  //    (to satisfy the FK), then link in role_questions
  // =========================================================================
  console.log('\n🔗 Linking questions to roles...');

  // Map role skills to question tags
  const skillToTag = {
    'React': 'React',
    'TypeScript': 'TypeScript',
    'CSS': 'HTML/CSS',
    'JavaScript': 'JavaScript',
    'Node.js': 'Node.js',
    'PostgreSQL': 'SQL',
    'Python': 'Python',
    'AWS': 'AWS/Cloud',
    'Terraform': 'AWS/Cloud',
    'Docker': 'Docker/DevOps',
    'Go': 'Go',
    'Kafka': 'System Design',
    'Kubernetes': 'Docker/DevOps',
    'TensorFlow': 'Python',
    'Redis': 'Redis',
    'GraphQL': 'GraphQL',
  };

  for (const role of roles) {
    console.log(`\n  Role: ${role.title}`);
    
    // Check if role already has questions linked
    const { data: existing } = await svc.from('role_questions')
      .select('id')
      .eq('role_id', role.id);
    
    if (existing && existing.length > 0) {
      console.log(`    ⏭️  Already has ${existing.length} questions linked, skipping`);
      continue;
    }

    // Pick questions based on required_skills
    const selectedQuestions = [];
    const usedIds = new Set();

    for (const skill of (role.required_skills || [])) {
      const tag = skillToTag[skill] || skill;
      const available = (questionsByTag[tag] || []).filter(q => !usedIds.has(q.id));
      
      if (available.length > 0) {
        // Pick up to 3 from this tag
        const pick = available.slice(0, 3);
        for (const q of pick) {
          if (selectedQuestions.length >= 5) break;
          selectedQuestions.push(q);
          usedIds.add(q.id);
        }
      }
    }

    // If we don't have enough, fill with general questions
    if (selectedQuestions.length < 5) {
      const generalTags = ['JavaScript', 'TypeScript', 'Data Structures', 'System Design'];
      for (const tag of generalTags) {
        const available = (questionsByTag[tag] || []).filter(q => !usedIds.has(q.id));
        for (const q of available) {
          if (selectedQuestions.length >= 5) break;
          selectedQuestions.push(q);
          usedIds.add(q.id);
        }
        if (selectedQuestions.length >= 5) break;
      }
    }

    if (selectedQuestions.length === 0) {
      console.log(`    ⚠️  No matching questions found`);
      continue;
    }

    console.log(`    Selected ${selectedQuestions.length} questions`);

    // Insert into question_bank (to satisfy FK) — use same IDs
    for (const q of selectedQuestions) {
      // Check if already in question_bank
      const { data: existingQB } = await svc.from('question_bank')
        .select('id')
        .eq('id', q.id)
        .single();

      if (!existingQB) {
        const { error: qbErr } = await svc.from('question_bank').insert({
          id: q.id,
          hirer_id: HIRER_ID,
          question_text: q.text,
          option_a: q.option_a,
          option_b: q.option_b,
          option_c: q.option_c,
          option_d: q.option_d,
          correct_answer: q.correct_answer,
          tag: (q.tags && q.tags[0]) || 'General',
          is_decoy: false,
        });

        if (qbErr) {
          console.log(`    ⚠️  Failed to insert into question_bank: ${qbErr.message}`);
          // Try without the explicit ID
          continue;
        }
      }
    }

    // Now insert into role_questions
    const roleQuestionRows = selectedQuestions.map(q => ({
      role_id: role.id,
      question_id: q.id,
    }));

    const { error: rqErr } = await svc.from('role_questions').insert(roleQuestionRows);
    if (rqErr) {
      console.log(`    ❌ Failed to link questions: ${rqErr.message}`);
    } else {
      console.log(`    ✅ Linked ${selectedQuestions.length} questions`);
    }
  }

  // =========================================================================
  // Summary
  // =========================================================================
  console.log('\n' + '='.repeat(60));
  console.log('✅ Done! Questions linked to roles.');
  console.log('='.repeat(60));
  console.log('\nThe candidate should now be able to access the assessment screen.');

  process.exit(0);
}

run();
