/**
 * Seeds 10 additional roles suitable for the candidate (Pooja — TypeScript, React, Node.js, Python, AWS, Docker, PostgreSQL, GraphQL).
 * Also links 5 questions from the platform questions table to each role via role_questions.
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';
const HIRER_ID = '4e674385-8b85-4fbf-a02d-2850a1c16fff';

const now = Date.now();
const sevenDays = 7 * 24 * 60 * 60 * 1000;

const roleDefs = [
  {
    title: 'Senior React Engineer',
    category: 'Engineering',
    week_one: 'Refactor the checkout flow to use server components and ship a 40% performance improvement.',
    required_skills: ['React', 'TypeScript', 'Node.js'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 75000,
    salary_max: 115000,
    team_size: '6-15',
    voice_question: 'Walk me through how you would debug a performance issue in a React app.',
  },
  {
    title: 'TypeScript API Developer',
    category: 'Engineering',
    week_one: 'Design and implement a new REST API module with full type safety and integration tests.',
    required_skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
    experience_needed: '3-5',
    work_preference: 'Hybrid',
    city: 'Abu Dhabi',
    country: 'UAE',
    salary_min: 65000,
    salary_max: 100000,
    team_size: '6-15',
    voice_question: 'How do you approach API versioning in a production system?',
  },
  {
    title: 'Cloud Infrastructure Engineer',
    category: 'Engineering',
    week_one: 'Audit current AWS setup, identify cost savings, and implement auto-scaling for peak traffic.',
    required_skills: ['AWS', 'Docker', 'TypeScript'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'London',
    country: 'UK',
    salary_min: 90000,
    salary_max: 135000,
    team_size: '16-50',
    voice_question: 'Describe a time you reduced cloud costs without sacrificing reliability.',
  },
  {
    title: 'Full Stack Product Engineer',
    category: 'Engineering',
    week_one: 'Own a feature end-to-end: design the schema, build the API, and ship the UI in one sprint.',
    required_skills: ['React', 'Node.js', 'PostgreSQL'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'Berlin',
    country: 'Germany',
    salary_min: 70000,
    salary_max: 110000,
    team_size: '6-15',
    voice_question: 'Tell me about a feature you shipped that you are most proud of.',
  },
  {
    title: 'GraphQL Platform Engineer',
    category: 'Engineering',
    week_one: 'Migrate three REST endpoints to a unified GraphQL schema with proper caching.',
    required_skills: ['GraphQL', 'TypeScript', 'Node.js'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 80000,
    salary_max: 120000,
    team_size: '6-15',
    voice_question: 'What are the tradeoffs between REST and GraphQL in your experience?',
  },
  {
    title: 'DevOps & Reliability Engineer',
    category: 'Engineering',
    week_one: 'Set up observability stack (metrics, logs, traces) and reduce mean time to recovery by 50%.',
    required_skills: ['Docker', 'AWS', 'Node.js'],
    experience_needed: '3-5',
    work_preference: 'Hybrid',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 85000,
    salary_max: 130000,
    team_size: '16-50',
    voice_question: 'How do you handle an incident when multiple services go down simultaneously?',
  },
  {
    title: 'Python Backend Engineer',
    category: 'Engineering',
    week_one: 'Build a data pipeline that processes 1M events/day with proper error handling and retries.',
    required_skills: ['Python', 'AWS', 'PostgreSQL'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'Riyadh',
    country: 'Saudi Arabia',
    salary_min: 80000,
    salary_max: 125000,
    team_size: '6-15',
    voice_question: 'How do you ensure data integrity in a distributed pipeline?',
  },
  {
    title: 'Frontend Architect',
    category: 'Engineering',
    week_one: 'Define the component library architecture and establish design system tokens with the team.',
    required_skills: ['React', 'TypeScript', 'CSS'],
    experience_needed: '6-10',
    work_preference: 'Remote',
    city: 'Singapore',
    country: 'Singapore',
    salary_min: 100000,
    salary_max: 150000,
    team_size: '16-50',
    voice_question: 'How do you balance developer experience with end-user performance?',
  },
  {
    title: 'Startup CTO (Technical Co-founder)',
    category: 'Engineering',
    week_one: 'Evaluate the existing codebase, set up CI/CD, and ship the first customer-facing fix.',
    required_skills: ['TypeScript', 'React', 'AWS', 'PostgreSQL'],
    experience_needed: '6-10',
    work_preference: 'Hybrid',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 120000,
    salary_max: 180000,
    team_size: '1-5',
    voice_question: 'How do you make build-vs-buy decisions in an early-stage startup?',
  },
  {
    title: 'AI/ML Integration Engineer',
    category: 'Engineering',
    week_one: 'Integrate an LLM-based feature into the product with proper prompt engineering and guardrails.',
    required_skills: ['Python', 'TypeScript', 'AWS'],
    experience_needed: '3-5',
    work_preference: 'Remote',
    city: 'Dubai',
    country: 'UAE',
    salary_min: 90000,
    salary_max: 140000,
    team_size: '6-15',
    voice_question: 'How do you evaluate whether an AI feature is actually solving the user problem?',
  },
];

const skillToTag = {
  'React': 'React',
  'TypeScript': 'TypeScript',
  'CSS': 'HTML/CSS',
  'JavaScript': 'JavaScript',
  'Node.js': 'Node.js',
  'PostgreSQL': 'SQL',
  'Python': 'Python',
  'AWS': 'AWS/Cloud',
  'Docker': 'Docker/DevOps',
  'GraphQL': 'GraphQL',
};

async function run() {
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // Fetch platform questions
  console.log('📚 Fetching platform questions...');
  const { data: platformQuestions, error: pqErr } = await svc.from('questions')
    .select('id, text, tags')
    .is('hirer_id', null)
    .eq('status', 'active');

  if (pqErr) { console.error('Failed:', pqErr.message); process.exit(1); }
  console.log(`  Found ${platformQuestions.length} platform questions`);

  // Group by tag
  const questionsByTag = {};
  for (const q of platformQuestions) {
    for (const tag of (q.tags || [])) {
      if (!questionsByTag[tag]) questionsByTag[tag] = [];
      questionsByTag[tag].push(q);
    }
  }

  // Track used question IDs globally to avoid duplicates across roles
  const globalUsedIds = new Set();

  console.log('\n📋 Creating 10 new roles with questions...\n');

  for (const def of roleDefs) {
    // Insert role
    const { data: role, error: roleErr } = await svc.from('roles').insert({
      hirer_id: HIRER_ID,
      ...def,
      is_active: true,
      posted_at: new Date(now - Math.floor(Math.random() * 3) * 24 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(now + sevenDays).toISOString(),
      weight_domain_relevance: 35,
      weight_scale_match: 20,
      weight_skills_depth: 25,
      weight_seniority_signals: 12,
      weight_trajectory: 8,
    }).select('id, title').single();

    if (roleErr) {
      console.error(`  ✗ Failed to create "${def.title}":`, roleErr.message);
      continue;
    }

    // Pick 5 questions based on required_skills
    const selectedQuestions = [];
    const usedIds = new Set();

    for (const skill of def.required_skills) {
      const tag = skillToTag[skill] || skill;
      const available = (questionsByTag[tag] || []).filter(q => !usedIds.has(q.id) && !globalUsedIds.has(q.id));
      const pick = available.slice(0, 2);
      for (const q of pick) {
        if (selectedQuestions.length >= 5) break;
        selectedQuestions.push(q);
        usedIds.add(q.id);
        globalUsedIds.add(q.id);
      }
      if (selectedQuestions.length >= 5) break;
    }

    // Fill remaining with general questions
    if (selectedQuestions.length < 5) {
      const fallbackTags = ['JavaScript', 'TypeScript', 'System Design', 'Data Structures'];
      for (const tag of fallbackTags) {
        const available = (questionsByTag[tag] || []).filter(q => !usedIds.has(q.id) && !globalUsedIds.has(q.id));
        for (const q of available) {
          if (selectedQuestions.length >= 5) break;
          selectedQuestions.push(q);
          usedIds.add(q.id);
          globalUsedIds.add(q.id);
        }
        if (selectedQuestions.length >= 5) break;
      }
    }

    // Link questions via role_questions
    if (selectedQuestions.length > 0) {
      const rows = selectedQuestions.map(q => ({ role_id: role.id, question_id: q.id }));
      const { error: rqErr } = await svc.from('role_questions').insert(rows);
      if (rqErr) {
        console.error(`  ✗ Failed to link questions for "${def.title}":`, rqErr.message);
      }
    }

    console.log(`  ✅ ${role.title} (${def.work_preference}, ${def.city}, ${def.salary_min/1000}k-${def.salary_max/1000}k) — ${selectedQuestions.length} questions`);
  }

  console.log('\n' + '='.repeat(60));
  console.log('✅ 10 new roles seeded with questions!');
  console.log('='.repeat(60));
  process.exit(0);
}

run();
