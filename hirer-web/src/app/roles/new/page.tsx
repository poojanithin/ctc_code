'use client';
/**
 * Role Posting page — structured form, MCQ attachment, no free text.
 * Requirements: 10.1–10.5
 */
import { useState, useCallback, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import SkillTagSelect from '@/components/SkillTagSelect';

const supabase = createClient();

const CATEGORIES = ['Engineering','Design','Product','Marketing','Operations','Finance','Other'];
const EXPERIENCE_OPTIONS = ['0-2','3-5','6-10','10+'];
const WORK_PREFS = ['Remote','Hybrid','On-site'];
const TEAM_SIZES = ['1-5','6-15','16-50','51-200','200+'];

// ---------------------------------------------------------------------------
// Matching weight configuration — Requirement 36
// ---------------------------------------------------------------------------
const RANK_WEIGHTS = [35, 25, 20, 12, 8] as const;

interface WeightCriterion {
  key: 'domain_relevance' | 'scale_match' | 'skills_depth' | 'seniority_signals' | 'trajectory';
  label: string;
  helper: string;
}

const CRITERIA: WeightCriterion[] = [
  { key: 'domain_relevance', label: 'Domain Relevance', helper: 'Have they worked in a similar industry or problem space?' },
  { key: 'scale_match', label: 'Scale Match', helper: 'Have they worked at similar scale to what you need?' },
  { key: 'skills_depth', label: 'Skills Depth', helper: 'Can you see evidence of required skills in their actual work?' },
  { key: 'seniority_signals', label: 'Seniority Signals', helper: 'Do they show ownership, leadership, and decision making?' },
  { key: 'trajectory', label: 'Trajectory', helper: 'Is their career moving toward this kind of role?' },
];

function rankToWeights(order: WeightCriterion['key'][]): Record<WeightCriterion['key'], number> {
  const weights: Record<string, number> = {};
  order.forEach((key, index) => { weights[key] = RANK_WEIGHTS[index]; });
  return weights as Record<WeightCriterion['key'], number>;
}

const PRESETS = [
  { name: 'Experienced specialist', description: 'For senior hires where deep domain knowledge matters most.', order: ['domain_relevance', 'skills_depth', 'scale_match', 'seniority_signals', 'trajectory'] as WeightCriterion['key'][] },
  { name: 'High potential fast learner', description: 'For roles where trajectory and adaptability matter more than experience.', order: ['trajectory', 'skills_depth', 'domain_relevance', 'scale_match', 'seniority_signals'] as WeightCriterion['key'][] },
  { name: 'Scale and execution', description: 'For fast scaling companies where operating at scale is critical.', order: ['scale_match', 'skills_depth', 'seniority_signals', 'domain_relevance', 'trajectory'] as WeightCriterion['key'][] },
];

interface MCQQuestion {
  id?: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: 'A' | 'B' | 'C' | 'D';
  tag: string;
}

interface VoiceQuestion {
  question_text: string;
  tag: string;
}

export default function NewRolePage() {
  const [form, setForm] = useState({
    title: '', category: '', week_one: '', experience_needed: '',
    work_preference: '', city: '', salary_min: '', salary_max: '', team_size: '',
    required_skills: [] as string[], nice_to_have_skills: [] as string[],
    private_job_context: '',
  });
  const [questions, setQuestions] = useState<MCQQuestion[]>([]);
  const [newQ, setNewQ] = useState<MCQQuestion>({ question_text: '', option_a: '', option_b: '', option_c: '', option_d: '', correct_answer: 'A', tag: '' });
  const [voiceQuestion, setVoiceQuestion] = useState<VoiceQuestion>({ question_text: '', tag: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  // Matching weight configuration state — Requirement 36
  const [criteriaOrder, setCriteriaOrder] = useState<WeightCriterion['key'][]>(
    CRITERIA.map(c => c.key)
  );
  const [formulaConfirmed, setFormulaConfirmed] = useState(false);

  const toggleSkill = useCallback((arr: 'required_skills' | 'nice_to_have_skills', skill: string, max: number) => {
    setForm((prev) => {
      const current = prev[arr];
      const next = current.includes(skill) ? current.filter((s) => s !== skill) : current.length < max ? [...current, skill] : current;
      return { ...prev, [arr]: next };
    });
  }, []);

  const addQuestion = useCallback(() => {
    if (!newQ.question_text || !newQ.option_a || !newQ.option_b || !newQ.option_c || !newQ.option_d || !newQ.tag) {
      setError('Fill in all question fields before adding.');
      return;
    }
    setQuestions((prev) => [...prev, { ...newQ }]);
    setNewQ({ question_text: '', option_a: '', option_b: '', option_c: '', option_d: '', correct_answer: 'A', tag: '' });
    setError(null);
  }, [newQ]);

  const handleSubmit = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    // Requirement 10.4 — minimum 3 MCQ questions
    if (questions.length < 3) {
      setError('You must attach at least 3 MCQ questions before posting a role.');
      return;
    }
    if (!form.salary_min || !form.salary_max) {
      setError('Salary minimum and maximum are required.');
      return;
    }
    // Voice question is required — candidates need it for the voice assessment
    if (!voiceQuestion.question_text.trim() || !voiceQuestion.tag.trim()) {
      setError('A voice question is required. Candidates will record a response to it during their assessment.');
      return;
    }
    // Matching formula confirmation — Requirement 36.4
    if (!formulaConfirmed) {
      setError('You must review and confirm the matching formula before posting.');
      return;
    }

    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      // Step 1: Save any new MCQ questions to the question bank first,
      // then collect their IDs to pass to role-post
      const mcqQuestionIds: string[] = [];

      for (const q of questions) {
        if (q.id) {
          // Already saved in question bank
          mcqQuestionIds.push(q.id);
        } else {
          // New question — save to question bank via edge function
          const qRes = await fetch(`${edgeFunctionUrl('question-bank')}/mcq`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({
              question_text: q.question_text,
              option_a: q.option_a,
              option_b: q.option_b,
              option_c: q.option_c,
              option_d: q.option_d,
              correct_answer: q.correct_answer,
              tag: q.tag,
            }),
          });
          const qData = await qRes.json() as { question_id?: string; id?: string; error?: string };
          if (!qRes.ok) {
            setError(qData.error ?? 'Failed to save question to bank.');
            return;
          }
          const savedId = qData.question_id ?? qData.id;
          if (!savedId) {
            setError('Failed to get question ID after saving.');
            return;
          }
          mcqQuestionIds.push(savedId);
        }
      }

      // Step 2: Save the voice question to the question bank
      const vqRes = await fetch(`${edgeFunctionUrl('question-bank')}/voice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          question_text: voiceQuestion.question_text.trim(),
          tag: voiceQuestion.tag.trim(),
        }),
      });
      const vqData = await vqRes.json() as { question_id?: string; id?: string; error?: string };
      if (!vqRes.ok) {
        setError(vqData.error ?? 'Failed to save voice question.');
        return;
      }
      const voiceQuestionId = vqData.question_id ?? vqData.id;
      if (!voiceQuestionId) {
        setError('Failed to get voice question ID after saving.');
        return;
      }

      // Step 3: Post the role with MCQ and voice question IDs
      const weights = rankToWeights(criteriaOrder);
      const res = await fetch(edgeFunctionUrl('role-post'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          ...form,
          salary_min: parseInt(form.salary_min, 10),
          salary_max: parseInt(form.salary_max, 10),
          mcq_question_ids: mcqQuestionIds,
          voice_question_id: voiceQuestionId,
          weight_domain_relevance: weights.domain_relevance,
          weight_scale_match: weights.scale_match,
          weight_skills_depth: weights.skills_depth,
          weight_seniority_signals: weights.seniority_signals,
          weight_trajectory: weights.trajectory,
          matching_formula_confirmed: formulaConfirmed,
        }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) { setError(data.error ?? 'Failed to post role.'); return; }
      setSuccess(true);
      setTimeout(() => { window.location.href = '/dashboard'; }, 1500);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [form, questions, voiceQuestion, formulaConfirmed]);

  if (success) return <div style={styles.center}><p style={{ color: '#16a34a', fontSize: '18px', fontWeight: 600 }}>✓ Role posted! Redirecting…</p></div>;

  return (
    <main style={styles.page}>
      <h1 style={styles.heading}>Post a role</h1>
      <p style={styles.subheading}>Structured fields only — no free text descriptions.</p>

      <form onSubmit={handleSubmit} style={styles.form}>
        {error && <p style={styles.error} role="alert">{error}</p>}

        <Field label="Role title *"><input style={styles.input} value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} required /></Field>
        <Field label="Category *"><select style={styles.input} value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} required><option value="">Select</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>

        <Field label={`Week one (max 280 chars) * — ${form.week_one.length}/280`}>
          <textarea style={{ ...styles.input, height: '80px', resize: 'vertical' }} value={form.week_one} maxLength={280}
            onChange={(e) => setForm((p) => ({ ...p, week_one: e.target.value }))} required />
        </Field>

        <Field label={`Private role context — ${form.private_job_context.length}/1000 chars`}>
          <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 6px' }}>
            Never shown to candidates — used only for matching. Describe the ideal candidate, technical environment, seniority signals, and what good looks like in this role.
          </p>
          <textarea
            style={{ ...styles.input, height: '120px', resize: 'vertical', borderColor: '#f59e0b', backgroundColor: '#fffbeb' }}
            value={form.private_job_context}
            maxLength={1000}
            placeholder="e.g. We need someone who has built distributed systems at scale, not just used cloud services. Ideal candidate has led a team through a major incident and improved the system afterwards. We value depth over breadth..."
            onChange={(e) => setForm((p) => ({ ...p, private_job_context: e.target.value }))}
          />
          {form.private_job_context.length > 0 && form.private_job_context.length < 500 && (
            <p style={{ fontSize: '12px', color: '#dc2626', margin: '4px 0 0' }}>
              Minimum 500 characters if provided ({500 - form.private_job_context.length} more needed)
            </p>
          )}
        </Field>

        <Field label="Experience needed *"><select style={styles.input} value={form.experience_needed} onChange={(e) => setForm((p) => ({ ...p, experience_needed: e.target.value }))} required><option value="">Select</option>{EXPERIENCE_OPTIONS.map((o) => <option key={o}>{o}</option>)}</select></Field>

        {/* Matching weight configuration — Requirement 36 */}
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>What matters most for this role?</h2>
          <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '12px' }}>
            Rank from most to least important. This determines how candidates are scored and ranked for you.
          </p>

          {/* Presets */}
          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                style={{ padding: '6px 12px', borderRadius: '20px', border: '1px solid #d1d5db', fontSize: '12px', cursor: 'pointer', backgroundColor: '#fff' }}
                onClick={() => { setCriteriaOrder([...preset.order]); setFormulaConfirmed(false); }}
                title={preset.description}
              >
                {preset.name}
              </button>
            ))}
          </div>

          {/* Drag-to-rank list (up/down buttons) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {criteriaOrder.map((key, idx) => {
              const criterion = CRITERIA.find(c => c.key === key)!;
              const weight = RANK_WEIGHTS[idx];
              return (
                <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px', border: '1px solid #e5e7eb', borderRadius: '8px', backgroundColor: '#f9fafb' }}>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: '#6b7280', minWidth: '20px' }}>{idx + 1}</span>
                  <div style={{ flex: 1 }}>
                    <span style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>{criterion.label}</span>
                    <span style={{ fontSize: '12px', color: '#9ca3af', marginLeft: '8px' }}>{criterion.helper}</span>
                  </div>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#2563eb', minWidth: '40px', textAlign: 'right' }}>{weight}pts</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <button type="button" disabled={idx === 0} style={{ border: 'none', background: 'none', cursor: idx === 0 ? 'not-allowed' : 'pointer', opacity: idx === 0 ? 0.3 : 1, fontSize: '14px' }}
                      onClick={() => { const newOrder = [...criteriaOrder]; [newOrder[idx - 1], newOrder[idx]] = [newOrder[idx], newOrder[idx - 1]]; setCriteriaOrder(newOrder); setFormulaConfirmed(false); }}
                      aria-label={`Move ${criterion.label} up`}>▲</button>
                    <button type="button" disabled={idx === 4} style={{ border: 'none', background: 'none', cursor: idx === 4 ? 'not-allowed' : 'pointer', opacity: idx === 4 ? 0.3 : 1, fontSize: '14px' }}
                      onClick={() => { const newOrder = [...criteriaOrder]; [newOrder[idx], newOrder[idx + 1]] = [newOrder[idx + 1], newOrder[idx]]; setCriteriaOrder(newOrder); setFormulaConfirmed(false); }}
                      aria-label={`Move ${criterion.label} down`}>▼</button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live preview */}
          <p style={{ fontSize: '13px', color: '#374151', marginTop: '12px', fontStyle: 'italic' }}>
            Candidates who match on <strong>{CRITERIA.find(c => c.key === criteriaOrder[0])?.label}</strong> and <strong>{CRITERIA.find(c => c.key === criteriaOrder[1])?.label}</strong> will rank highest for this role.
          </p>
        </section>

        {/* Formula confirmation — Requirement 36.4 */}
        <section style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '20px', marginBottom: '24px', backgroundColor: '#f9fafb' }}>
          <p style={{ fontSize: '14px', fontWeight: 600, color: '#111827', marginBottom: '12px' }}>Matching formula summary</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '16px' }}>
            {criteriaOrder.map((key, idx) => {
              const criterion = CRITERIA.find(c => c.key === key)!;
              return (
                <span key={key} style={{ fontSize: '13px', color: '#374151' }}>
                  {criterion.label}: <strong>{RANK_WEIGHTS[idx]} points</strong>
                  {idx === 0 ? ' (most important)' : idx === 4 ? ' (least important)' : ''}
                </span>
              );
            })}
          </div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={formulaConfirmed}
              onChange={(e) => setFormulaConfirmed(e.target.checked)}
              style={{ marginTop: '3px' }}
            />
            <span style={{ fontSize: '13px', color: '#374151', lineHeight: '1.5' }}>
              I have reviewed the matching criteria and weights for this role. I understand candidates will be ranked based on these priorities.
            </span>
          </label>
        </section>
        <Field label="Work preference *"><select style={styles.input} value={form.work_preference} onChange={(e) => setForm((p) => ({ ...p, work_preference: e.target.value }))} required><option value="">Select</option>{WORK_PREFS.map((o) => <option key={o}>{o}</option>)}</select></Field>
        <Field label="City *"><input style={styles.input} value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} required /></Field>

        <div style={styles.row}>
          <Field label="Salary min (£) *"><input style={styles.input} type="number" value={form.salary_min} onChange={(e) => setForm((p) => ({ ...p, salary_min: e.target.value }))} required min={0} /></Field>
          <Field label="Salary max (£) *"><input style={styles.input} type="number" value={form.salary_max} onChange={(e) => setForm((p) => ({ ...p, salary_max: e.target.value }))} required min={0} /></Field>
        </div>

        <Field label="Team size *"><select style={styles.input} value={form.team_size} onChange={(e) => setForm((p) => ({ ...p, team_size: e.target.value }))} required><option value="">Select</option>{TEAM_SIZES.map((o) => <option key={o}>{o}</option>)}</select></Field>

        <SkillTagSelect
          label="Required skills"
          selected={form.required_skills}
          onToggle={(s) => toggleSkill('required_skills', s, 8)}
          max={8}
          error={form.required_skills.length === 0 ? undefined : undefined}
          required
        />

        <SkillTagSelect
          label="Nice-to-have skills"
          selected={form.nice_to_have_skills}
          onToggle={(s) => toggleSkill('nice_to_have_skills', s, 4)}
          max={4}
        />

        {/* MCQ questions — Requirement 10.4 */}
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>MCQ questions <span style={{ color: questions.length >= 3 ? '#16a34a' : '#dc2626' }}>({questions.length}/3 minimum)</span></h2>

          {questions.map((q, i) => (
            <div key={i} style={styles.questionCard}>
              <p style={styles.questionText}>{i + 1}. {q.question_text}</p>
              <p style={styles.questionMeta}>A: {q.option_a} · B: {q.option_b} · C: {q.option_c} · D: {q.option_d} · Correct: {q.correct_answer} · Tag: {q.tag}</p>
              <button type="button" style={styles.removeBtn} onClick={() => setQuestions((prev) => prev.filter((_, j) => j !== i))} aria-label={`Remove question ${i + 1}`}>Remove</button>
            </div>
          ))}

          <div style={styles.newQuestionForm}>
            <h3 style={styles.subHeading}>Add a question</h3>
            <Field label="Question text *"><input style={styles.input} value={newQ.question_text} onChange={(e) => setNewQ((p) => ({ ...p, question_text: e.target.value }))} /></Field>
            <div style={styles.row}>
              <Field label="Option A *"><input style={styles.input} value={newQ.option_a} onChange={(e) => setNewQ((p) => ({ ...p, option_a: e.target.value }))} /></Field>
              <Field label="Option B *"><input style={styles.input} value={newQ.option_b} onChange={(e) => setNewQ((p) => ({ ...p, option_b: e.target.value }))} /></Field>
            </div>
            <div style={styles.row}>
              <Field label="Option C *"><input style={styles.input} value={newQ.option_c} onChange={(e) => setNewQ((p) => ({ ...p, option_c: e.target.value }))} /></Field>
              <Field label="Option D *"><input style={styles.input} value={newQ.option_d} onChange={(e) => setNewQ((p) => ({ ...p, option_d: e.target.value }))} /></Field>
            </div>
            <div style={styles.row}>
              <Field label="Correct answer *">
                <select style={styles.input} value={newQ.correct_answer} onChange={(e) => setNewQ((p) => ({ ...p, correct_answer: e.target.value as 'A'|'B'|'C'|'D' }))}>
                  {['A','B','C','D'].map((o) => <option key={o}>{o}</option>)}
                </select>
              </Field>
              <Field label="Tag *"><input style={styles.input} value={newQ.tag} onChange={(e) => setNewQ((p) => ({ ...p, tag: e.target.value }))} placeholder="e.g. TypeScript" /></Field>
            </div>
            <button type="button" style={styles.addQBtn} onClick={addQuestion}>+ Add question</button>
          </div>
        </section>

        {/* Voice question — Requirement 4.1 */}
        <section style={styles.section}>
          <h2 style={styles.sectionHeading}>
            Voice question{' '}
            <span style={{ color: voiceQuestion.question_text.trim() ? '#16a34a' : '#dc2626' }}>
              ({voiceQuestion.question_text.trim() ? '✓ set' : 'required'})
            </span>
          </h2>
          <p style={styles.voiceHint}>
            Candidates will record a 60-second voice response to this question. Write one clear, open-ended question.
          </p>
          <div style={styles.newQuestionForm}>
            <Field label="Question text *">
              <input
                style={styles.input}
                value={voiceQuestion.question_text}
                onChange={(e) => { setVoiceQuestion((p) => ({ ...p, question_text: e.target.value })); }}
                placeholder="e.g. Tell us about a technical challenge you solved and how you approached it."
                aria-required="true"
              />
            </Field>
            <Field label="Tag *">
              <input
                style={styles.input}
                value={voiceQuestion.tag}
                onChange={(e) => { setVoiceQuestion((p) => ({ ...p, tag: e.target.value })); }}
                placeholder="e.g. Problem Solving"
                aria-required="true"
              />
            </Field>
          </div>
        </section>

        <button type="submit" style={styles.submitBtn} disabled={loading} aria-busy={loading}>
          {loading ? 'Posting…' : 'Post role'}
        </button>
      </form>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '18px', fontSize: '14px', fontWeight: 500, color: '#111827' }}>{label}{children}</label>;
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: '720px', margin: '0 auto', padding: '48px 24px' },
  center: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' },
  heading: { fontSize: '28px', fontWeight: 700, color: '#111827', marginBottom: '4px' },
  subheading: { fontSize: '14px', color: '#6b7280', marginBottom: '32px' },
  form: { display: 'flex', flexDirection: 'column' },
  error: { color: '#dc2626', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '14px' },
  input: { border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 14px', fontSize: '15px', color: '#111827', outline: 'none', width: '100%', boxSizing: 'border-box' },
  row: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' },
  tagGrid: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  tag: { padding: '6px 12px', borderRadius: '20px', border: '1px solid #d1d5db', cursor: 'pointer', fontSize: '13px', backgroundColor: '#fff', color: '#111827' },
  tagActive: { backgroundColor: '#2563eb', borderColor: '#2563eb', color: '#fff', fontWeight: 600 },
  tagDisabled: { opacity: 0.4, cursor: 'not-allowed' },
  section: { borderTop: '1px solid #e5e7eb', paddingTop: '24px', marginTop: '8px', marginBottom: '24px' },
  sectionHeading: { fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '16px' },
  subHeading: { fontSize: '15px', fontWeight: 600, color: '#374151', marginBottom: '12px' },
  questionCard: { border: '1px solid #e5e7eb', borderRadius: '8px', padding: '14px', marginBottom: '10px', backgroundColor: '#f9fafb' },
  questionText: { fontSize: '14px', fontWeight: 600, color: '#111827', margin: '0 0 4px' },
  questionMeta: { fontSize: '12px', color: '#6b7280', margin: '0 0 8px' },
  removeBtn: { fontSize: '12px', color: '#dc2626', border: 'none', background: 'none', cursor: 'pointer', padding: 0 },
  newQuestionForm: { border: '1px dashed #d1d5db', borderRadius: '8px', padding: '20px', marginTop: '12px' },
  addQBtn: { backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 16px', fontSize: '14px', cursor: 'pointer', fontWeight: 500 },
  submitBtn: { backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '14px', fontSize: '16px', fontWeight: 600, cursor: 'pointer', marginTop: '8px' },
  voiceHint: { fontSize: '13px', color: '#6b7280', marginBottom: '12px', lineHeight: '1.5' },
};
