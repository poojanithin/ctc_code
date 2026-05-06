'use client';
/**
 * Question Bank page — table view with filter/search, create/edit/delete.
 * Requirements: 11.1, 11.2, 11.5, 11.6
 */
import { useState, useEffect, useCallback, FormEvent } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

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
  }, []);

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
  }, [mode, form, editing, fetchQuestions]);

  const handleDelete = useCallback(async (q: Question) => {
    // Requirement 11.5 — warn if attached to active role
    if ((q._roles_count ?? 0) > 0) {
      if (!confirm(`This question is used in ${q._roles_count} active role(s). Delete anyway?`)) return;
    }
    const { error: delErr } = await supabase.from('question_bank').delete().eq('id', q.id);
    if (delErr) { setError(delErr.message); return; }
    await fetchQuestions();
  }, [fetchQuestions]);

  const allTags = Array.from(new Set(questions.map((q) => q.tag).filter(Boolean)));
  const filtered = questions.filter((q) => {
    const matchesSearch = !search || q.question_text.toLowerCase().includes(search.toLowerCase());
    const matchesTag = !tagFilter || q.tag === tagFilter;
    return matchesSearch && matchesTag;
  });

  if (mode !== 'list') {
    return (
      <main className="max-w-4xl mx-auto px-6 py-10">
        <button className="bg-transparent border-none text-gray-500 cursor-pointer text-sm mb-5 p-0 hover:underline" onClick={() => { setMode('list'); setEditing(null); setForm({ ...BLANK }); }}>← Back</button>
        <h1 className="text-2xl font-bold text-gray-900 m-0">{mode === 'create' ? 'New question' : 'Edit question'}</h1>
        <form onSubmit={handleSave} className="flex flex-col max-w-[560px]">
          {error && <p className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-4" role="alert">{error}</p>}
          {[
            { key: 'question_text', label: 'Question text *' },
            { key: 'option_a', label: 'Option A *' },
            { key: 'option_b', label: 'Option B *' },
            { key: 'option_c', label: 'Option C *' },
            { key: 'option_d', label: 'Option D *' },
            { key: 'tag', label: 'Tag *' },
          ].map(({ key, label }) => (
            <label key={key} className="block text-sm font-medium text-gray-700 mb-1.5">{label}
              <input className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 mt-1.5 mb-4" value={(form as Record<string, string>)[key]} onChange={(e) => setForm((p) => ({ ...p, [key]: e.target.value }))} required />
            </label>
          ))}
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Correct answer *
            <select className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 mt-1.5 mb-4" value={form.correct_answer} onChange={(e) => setForm((p) => ({ ...p, correct_answer: e.target.value }))} required>
              {['A','B','C','D'].map((o) => <option key={o}>{o}</option>)}
            </select>
          </label>
          <button type="submit" className="bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold cursor-pointer" disabled={saving} aria-busy={saving}>{saving ? 'Saving…' : 'Save question'}</button>
        </form>
      </main>
    );
  }

  return (
    <main className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-900 m-0">Question bank</h1>
        <button className="bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold cursor-pointer" onClick={() => { setForm({ ...BLANK }); setMode('create'); }}>+ New question</button>
      </div>

      {/* Filter/search — Requirement 11.6 */}
      <div className="flex gap-3 mb-5">
        <input className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 max-w-[280px]" placeholder="Search questions…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search questions" />
        <select className="border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 max-w-[180px]" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} aria-label="Filter by tag">
          <option value="">All tags</option>
          {allTags.map((t) => <option key={t}>{t}</option>)}
        </select>
      </div>

      {loading ? <p>Loading…</p> : error ? <p className="text-red-600" role="alert">{error}</p> : (
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <div className="grid grid-cols-[3fr_1fr_1fr_1.5fr] px-5 py-3 bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-500 uppercase tracking-wide">
            <span>Question</span>
            <span>Tag</span>
            <span>Roles using</span>
            <span>Actions</span>
          </div>
          {filtered.length === 0 ? (
            <div className="p-6 text-gray-500 text-center">No questions found.</div>
          ) : filtered.map((q) => (
            <div key={q.id} className="grid grid-cols-[3fr_1fr_1fr_1.5fr] px-5 py-3.5 border-b border-gray-100 items-center text-sm text-gray-900">
              <span className="overflow-hidden text-ellipsis whitespace-nowrap">{q.question_text}</span>
              <span className="text-sm text-gray-700"><span className="bg-blue-50 text-blue-700 rounded-full px-2.5 py-0.5 text-xs font-semibold">{q.tag}</span></span>
              <span className="text-sm text-gray-700">{q._roles_count}</span>
              <span className="text-sm text-gray-700 flex gap-2">
                <button className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2 text-sm font-medium cursor-pointer" onClick={() => { setEditing(q); setForm({ question_text: q.question_text, option_a: q.option_a, option_b: q.option_b, option_c: q.option_c, option_d: q.option_d, correct_answer: q.correct_answer, tag: q.tag }); setMode('edit'); }} aria-label={`Edit ${q.question_text}`}>Edit</button>
                <button className="bg-white text-red-600 border border-red-200 hover:bg-red-50 rounded-lg px-4 py-2 text-sm font-medium cursor-pointer" onClick={() => handleDelete(q)} aria-label={`Delete ${q.question_text}`}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
