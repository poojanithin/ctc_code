const { createClient } = require('@supabase/supabase-js');

async function run() {
  const anon = createClient(
    'https://qddgfxilizyqlybxrlsy.supabase.co',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFkZGdmeGlsaXp5cWx5YnhybHN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzUxMzIsImV4cCI6MjA5MzIxMTEzMn0.N6wbdhd8N_Z-JXQsYJX2Wa4o2_EDPLVEE3TEc6gZpxE'
  );

  await anon.auth.signInWithPassword({ email: 'uvhireee@gmail.com', password: 'Agastya@1234' });

  // Get an unreviewed queue entry
  const { data: entry, error: fetchErr } = await anon
    .from('review_queue')
    .select('id, hirer_reviewed')
    .eq('hirer_reviewed', false)
    .limit(1)
    .single();

  console.log('Entry:', entry?.id?.slice(0, 8), 'reviewed:', entry?.hirer_reviewed, 'fetchErr:', fetchErr?.message);

  if (!entry) { console.log('No unreviewed entries'); process.exit(0); }

  // Try to update it
  const { data: updated, error: updateErr } = await anon
    .from('review_queue')
    .update({ hirer_reviewed: true, updated_at: new Date().toISOString() })
    .eq('id', entry.id)
    .select('id, hirer_reviewed');

  console.log('Updated:', updated, 'Error:', updateErr?.message);

  // Revert it back for testing
  if (updated && updated.length > 0) {
    await anon.from('review_queue').update({ hirer_reviewed: false }).eq('id', entry.id);
    console.log('✓ Reverted back to unreviewed');
  }

  process.exit(0);
}

run();
