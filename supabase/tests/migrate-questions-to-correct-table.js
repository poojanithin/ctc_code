const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://qddgfxilizyqlybxrlsy.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NzYzNTEzMiwiZXhwIjoyMDkzMjExMTMyfQ.RSiH8MhJ0iA9txvxKHwDIPWTqtulElMQnHnCSY46Y_A';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function migrate() {
  console.log('Reading all rows from question_bank...');

  const { data: rows, error: fetchError } = await supabase
    .from('question_bank')
    .select('*');

  if (fetchError) {
    console.error('Error fetching from question_bank:', fetchError);
    process.exit(1);
  }

  console.log(`Found ${rows.length} rows in question_bank`);

  // Transform rows to match the questions table schema
  const transformed = rows.map((row) => ({
    text: row.question_text,
    tags: [row.tag],
    option_a: row.option_a,
    option_b: row.option_b,
    option_c: row.option_c,
    option_d: row.option_d,
    correct_answer: row.correct_answer,
    hirer_id: row.hirer_id, // 4e674385-8b85-4fbf-a02d-2850a1c16fff
    source: 'platform',
    status: 'active',
  }));

  console.log('Inserting into questions table...');

  const { data: inserted, error: insertError } = await supabase
    .from('questions')
    .insert(transformed)
    .select();

  if (insertError) {
    console.error('Error inserting into questions:', insertError);
    process.exit(1);
  }

  console.log(`Successfully migrated ${inserted.length} questions to the questions table.`);
}

migrate();
