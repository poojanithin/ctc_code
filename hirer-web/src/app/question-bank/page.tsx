'use client';
/**
 * Question Bank page — table view with filter/search, create/edit/delete.
 * Requirements: 11.1, 11.2, 11.5, 11.6
 */
import { useState, useEffect, useCallback, FormEvent } from 'react';
import { createClient } from '@/lib/supabase';

interface Question {
  id: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: string;
  tag: string;
  _roles_count?: number;
}

type Mode = 'list' | 'create' | 'edit';

const BLANK: Omit<Question, 'id' | '_roles_count'> = { question_text: '', option_a: '', option_b: '', option_c: '', option_d: '', correct_answer: 'A', tag: '' };

export default function QuestionBankPage() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('list');
  const [editing, setEditing] = useState<Question | null>(null);
  const [form, setForm] = useState({ ...BLANK });
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const supabase = createClient();

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }
      const { data: hirerData } = await supabase.from('hirers').select('id').eq('auth_user_id', session.user.id).single();
      if (!hirerData) return;

      const { data, error: dbErr } = await supabase
        .from('question_bank')
        .select('id,question_text,option_a,option_b,option_c,option_d,correct_answer,tag')
        .eq('hirer_id', hirerData.id)
        .order('created_at', { ascending: false });

      if (dbErr) { setError('Failed to load questions.'); return; }

      // Count roles using each question
      const enriched = await Promise.all((data ?? []).map(async (q) => {
        const { count } = await supabase.from('role_questions').select('role_id', { count: 'exact', head: true }).eq('question_id', q.id);
        return { ...q, _roles_count: count ?? 0 };
      }));
      setQuestions(enriched as Question[]);
    } catch {
      setError('Network error.');
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => { fetchQuestions(); }, [fetchQuestions]);

  const handleSave = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: hirerData } = await supabase.from('hirers').select('id').eq('auth_user_id', session.user.id).single();
      if (!hirerData) return;

      if (mode === 'create') {
        const { error: insertErr } = await supabase.from('question_bank').insert({ ...form, hirer_id: hirerData.id });
        if (insertErr) { setError(insertErr.message); return; }
      } else if (mode === 'edit' && editing) {
        const { error: updateErr } = await supabase.from('question_bank').update({ ...form }).eq('id', editing.id);
        if (updateErr) { setError(updateErr.message); return; }
      }
      setMode('list');
      setEditing(null);
      setForm({ ...BLANK });
      await fetchQuestions();
    } finally {
      setSaving(false);
    }
  }, [mode, form, editing, supabase, fetchQuestions]);

  const handleDelete = useCallback(async (q: Question) => {
    // Requirement 11.5 — warn if attached to active role
    if ((q._roles_count ?? 0) > 0) {
      if (!confirm(`This question is used in ${q._roles_count} active role(s). Delete anyway?`)) return;
    }
    const { error: delErr } = await supabase.from('question_bank').delete().eq('id', q.id);
    if (delErr) { setError(delErr.message); return; }
    await fetchQuestions();
  }, [supabase, fetchQuestions]);

  const allTags = Array.from(new Set(questions.map((q) => q.tag).filter(Boolean)));
  const filtered = questions.filter((q) => {
    const matchesSearch = !search || q.question_text.toLowerCase().includes(search.toLowerCase());
    const matchesTag = !tagFilter || q.tag === tagFilter;
    return matchesSearch && matchesTag;
  });

  if (mode !== 'list') {
    return (
      <main style={styles.page}>
        <button style={styles.backBtn} onClick={() => { setMode('list'); setEditing(null); setForm({ ...BLANK }); }}>← Back</button>
        <h1 style={styles.heading}>{mode === 'create' ? 'New question' : 'Edit question'}</h1>
        <form onSubmit={handleSave} style={styles.form}>
          {error && <p style={styles.error} role="alert">{error}</p>}
          {[
            { key: 'question_text', label: 'Question text *' },
            { key: 'option_a', label: 'Option A *' },
            { key: 'option_b', label: 'Option B *' },
            { key: 'option_c', label: 'Option C *' },
            { key: 'option_d', label: 'Option D *' },
            { key: 'tag', label: 'Tag *' },
          ].map(({ key, label }) => (
            <label key={key} style={styles.label}>{label}
              <input style={styles.input} value={(form as Record<string, string>)[key]} onChange={(e) => setForm((p) => ({ ...p, [key]: e.target.value }))} required />
            </label>
          ))}
          <label style={styles.label}>Correct answer *
            <select style={styles.input} value={form.correct_answer} onChange={(e) => setForm((p) => ({ ...p, correct_answer: e.target.value }))} required>
              {['A','B','C','D'].map((o) => <option key={o}>{o}</option>)}
            </select>
          </label>
          <button type="submit" style={styles.primaryBtn} disabled={saving} aria-busy={saving}>{saving ? 'Saving…' : 'Save question'}</button>
        </form>
      </main>
    );
  }

  return (
    <main style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.heading}>Question bank</h1>
        <button style={styles.primaryBtn} onClick={() => { setForm({ ...BLANK }); setMode('create'); }}>+ New question</button>
      </div>

      {/* Filter/search — Requirement 11.6 */}
      <div style={styles.filterRow}>
        <input style={{ ...styles.input, maxWidth: '280px' }} placeholder="Search questions…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search questions" />
        <select style={{ ...styles.input, maxWidth: '180px' }} value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} aria-label="Filter by tag">
          <option value="">All tags</option>
          {allTags.map((t) => <option key={t}>{t}</option>)}
        </select>
      </div>

      {loading ? <p>Loading…</p> : error ? <p style={{ color: '#dc2626' }} role="alert">{error}</p> : (
        <div style={styles.table}>
          <div style={styles.tableHeader}>
            <span style={styles.colWide}>Question</span>
            <span style={styles.colSm}>Tag</span>
            <span style={styles.colSm}>Roles using</span>
            <span style={styles.colSm}>Actions</span>
          </div>
          {filtered.length === 0 ? (
            <div style={{ padding: '24px', color: '#6b7280', textAlign: 'center' }}>No questions found.</div>
          ) : filtered.map((q) => (
            <div key={q.id} style={styles.tableRow}>
              <span style={styles.colWide}>{q.question_text}</span>
              <span style={styles.colSm}><span style={styles.tagBadge}>{q.tag}</span></span>
              <span style={styles.colSm}>{q._roles_count}</span>
              <span style={{ ...styles.colSm, display: 'flex', gap: '8px' }}>
                <button style={styles.actionBtn} onClick={() => { setEditing(q); setForm({ question_text: q.question_text, option_a: q.option_a, option_b: q.option_b, option_c: q.option_c, option_d: q.option_d, correct_answer: q.correct_answer, tag: q.tag }); setMode('edit'); }} aria-label={`Edit ${q.question_text}`}>Edit</button>
                <button style={{ ...styles.actionBtn, ...styles.deleteBtn }} onClick={() => handleDelete(q)} aria-label={`Delete ${q.question_text}`}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: '900px', margin: '0 auto', padding: '48px 24px' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' },
  heading: { fontSize: '28px', fontWeight: 700, color: '#111827', margin: 0 },
  filterRow: { display: 'flex', gap: '12px', marginBottom: '20px' },
  form: { display: 'flex', flexDirection: 'column', maxWidth: '560px' },
  label: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px', fontSize: '14px', fontWeight: 500, color: '#111827' },
  input: { border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px', color: '#111827', outline: 'none' },
  error: { color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' },
  primaryBtn: { backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '10px 20px', fontSize: '14px', fontWeight: 600, cursor: 'pointer' },
  backBtn: { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: '14px', marginBottom: '20px', padding: 0 },
  table: { border: '1px solid #e5e7eb', borderRadius: '12px', overflow: 'hidden' },
  tableHeader: { display: 'grid', gridTemplateColumns: '3fr 1fr 1fr 1.5fr', padding: '12px 20px', backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb', fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  tableRow: { display: 'grid', gridTemplateColumns: '3fr 1fr 1fr 1.5fr', padding: '14px 20px', borderBottom: '1px solid #f3f4f6', alignItems: 'center', fontSize: '14px', color: '#111827' },
  colWide: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  colSm: { fontSize: '14px', color: '#374151' },
  tagBadge: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: '20px', padding: '2px 10px', fontSize: '12px', fontWeight: 600 },
  actionBtn: { border: '1px solid #d1d5db', borderRadius: '6px', padding: '5px 10px', fontSize: '13px', cursor: 'pointer', backgroundColor: '#fff' },
  deleteBtn: { borderColor: '#fecaca', color: '#dc2626' },
};
