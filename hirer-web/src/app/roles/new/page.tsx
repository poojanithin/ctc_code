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
const CURRENCIES = ['AED', 'USD', 'GBP', 'EUR', 'PKR', 'SAR', 'QAR', 'INR', 'Other'];
const WHO_CAN_APPLY_OPTIONS = [
  { value: 'local_only', label: 'Local only', desc: 'Same city as role' },
  { value: 'same_country', label: 'Same country only', desc: '' },
  { value: 'same_region', label: 'Same region', desc: 'MENA, South Asia, Europe etc' },
  { value: 'anyone', label: 'Anyone globally', desc: '' },
];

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

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function NewRolePage() {
  const [form, setForm] = useState({
    title: '',
    category: '',
    week_one: '',
    experience_needed: '',
    work_preference: '',
    city: '',
    country: '',
    currency: 'AED',
    who_can_apply: 'anyone',
    visa_sponsorship_available: false,
    relocation_support_available: false,
    salary_min: '',
    salary_max: '',
    team_size: '',
    required_skills: [] as string[],
    nice_to_have_skills: [] as string[],
    private_job_context: '',
  });

  const [mcqQuestions, setMcqQuestions] = useState<MCQQuestion[]>([]);
  const [voiceQuestion, setVoiceQuestion] = useState<VoiceQuestion | null>(null);
  const [weightOrder, setWeightOrder] = useState<WeightCriterion['key'][]>(PRESETS[0].order);
  const [formulaConfirmed, setFormulaConfirmed] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [extractionDone, setExtractionDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // -------------------------------------------------------------------------
  // JD extraction handler
  // -------------------------------------------------------------------------
  const handleJdUpload = useCallback(async (file: File) => {
    if (file.type !== 'application/pdf') { setError('Only PDF files are accepted.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('File too large. Maximum 10MB.'); return; }

    setExtracting(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch(edgeFunctionUrl('jd-extract'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      });

      if (!res.ok) {
        setError('Could not extract from this PDF. Please fill in manually.');
        return;
      }

      const extracted = await res.json();

      // Only populate empty fields
      setForm(prev => ({
        ...prev,
        ...(extracted.role_title && !prev.title ? { title: extracted.role_title } : {}),
        ...(extracted.category && !prev.category ? { category: extracted.category } : {}),
        ...(extracted.week_one && !prev.week_one ? { week_one: extracted.week_one } : {}),
        ...(extracted.private_context && !prev.private_job_context ? { private_job_context: extracted.private_context } : {}),
        ...(extracted.experience_band && !prev.experience_needed ? { experience_needed: extracted.experience_band } : {}),
        ...(extracted.work_preference && !prev.work_preference ? { work_preference: extracted.work_preference } : {}),
        ...(extracted.city && !prev.city ? { city: extracted.city } : {}),
        ...(extracted.country && !prev.country ? { country: extracted.country } : {}),
        ...(extracted.currency && prev.currency === 'AED' ? { currency: extracted.currency } : {}),
        ...(extracted.who_can_apply && prev.who_can_apply === 'anyone' ? { who_can_apply: extracted.who_can_apply } : {}),
        ...(extracted.salary_min && !prev.salary_min ? { salary_min: String(extracted.salary_min) } : {}),
        ...(extracted.salary_max && !prev.salary_max ? { salary_max: String(extracted.salary_max) } : {}),
        ...(extracted.team_size && !prev.team_size ? { team_size: extracted.team_size } : {}),
        ...(extracted.visa_sponsorship === true ? { visa_sponsorship_available: true } : {}),
        ...(extracted.relocation_support === true ? { relocation_support_available: true } : {}),
        ...(extracted.required_skills?.length && prev.required_skills.length === 0 ? { required_skills: extracted.required_skills.slice(0, 8) } : {}),
        ...(extracted.nice_to_have_skills?.length && prev.nice_to_have_skills.length === 0 ? { nice_to_have_skills: extracted.nice_to_have_skills.slice(0, 4) } : {}),
      }));

      setExtractionDone(true);
    } catch {
      setError('Could not extract from this PDF. Please fill in manually.');
    } finally {
      setExtracting(false);
    }
  }, []);

  // -------------------------------------------------------------------------
  // Form submission
  // -------------------------------------------------------------------------
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); return; }

      // Build matching weights from rank order
      const weights = rankToWeights(weightOrder);

      const payload = {
        title: form.title,
        category: form.category,
        week_one: form.week_one,
        experience_needed: form.experience_needed,
        work_preference: form.work_preference,
        city: form.city,
        country: form.country,
        currency: form.currency,
        who_can_apply: form.who_can_apply,
        visa_sponsorship_available: form.visa_sponsorship_available,
        relocation_support_available: form.relocation_support_available,
        salary_min: Number(form.salary_min),
        salary_max: Number(form.salary_max),
        team_size: form.team_size,
        required_skills: form.required_skills,
        nice_to_have_skills: form.nice_to_have_skills,
        mcq_question_ids: mcqQuestions.filter(q => q.id).map(q => q.id!),
        ...(voiceQuestion ? { voice_question_id: (voiceQuestion as VoiceQuestion & { id?: string }).id } : {}),
        ...(form.private_job_context.trim() ? { private_job_context: form.private_job_context } : {}),
        weight_domain_relevance: weights.domain_relevance,
        weight_scale_match: weights.scale_match,
        weight_skills_depth: weights.skills_depth,
        weight_seniority_signals: weights.seniority_signals,
        weight_trajectory: weights.trajectory,
        matching_formula_confirmed: formulaConfirmed,
      };

      const res = await fetch(edgeFunctionUrl('role-post'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Failed to post role.');
        return;
      }

      setSuccess(true);
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  const updateField = (field: string, value: unknown) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  const moveWeight = (index: number, direction: 'up' | 'down') => {
    const newOrder = [...weightOrder];
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= newOrder.length) return;
    [newOrder[index], newOrder[swapIndex]] = [newOrder[swapIndex], newOrder[index]];
    setWeightOrder(newOrder);
    setFormulaConfirmed(false);
  };

  if (success) {
    return (
      <div className="max-w-2xl mx-auto p-8 text-center">
        <h1 className="text-2xl font-bold text-green-700 mb-4">Role posted!</h1>
        <p className="text-gray-600">Your role is now live and will expire in 7 days.</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-6">Post a new role</h1>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded mb-4">
          {error}
        </div>
      )}

      {extractionDone && (
        <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 px-4 py-3 rounded mb-4">
          Fields auto-filled from your JD. Review everything carefully before submitting.
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* ----------------------------------------------------------------- */}
        {/* JD Upload Zone */}
        {/* ----------------------------------------------------------------- */}
        <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
          {extracting ? (
            <div className="flex items-center justify-center gap-2">
              <svg className="animate-spin h-5 w-5 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span className="text-blue-600 font-medium">Reading your JD...</span>
            </div>
          ) : (
            <>
              <p className="text-gray-600 mb-2">Upload a Job Description (PDF) to auto-fill fields</p>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleJdUpload(file);
                }}
                className="text-sm"
              />
            </>
          )}
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Role title */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Role title *</label>
          <input
            type="text"
            required
            value={form.title}
            onChange={(e) => updateField('title', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
            placeholder="e.g. Senior Backend Engineer"
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Category */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Category *</label>
          <select
            required
            value={form.category}
            onChange={(e) => updateField('category', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
          >
            <option value="">Select category</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Week one */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            What does week one look like? * <span className="text-gray-400">({form.week_one.length}/280)</span>
          </label>
          <textarea
            required
            maxLength={280}
            value={form.week_one}
            onChange={(e) => updateField('week_one', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
            rows={3}
            placeholder="Describe what the first week looks like for this hire..."
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Private job context */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Private job context <span className="text-gray-400">(500–1000 chars, optional)</span>
          </label>
          <textarea
            value={form.private_job_context}
            onChange={(e) => updateField('private_job_context', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
            rows={4}
            placeholder="Internal context for AI matching — not shown to candidates..."
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Experience needed */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Experience needed *</label>
          <select
            required
            value={form.experience_needed}
            onChange={(e) => updateField('experience_needed', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
          >
            <option value="">Select range</option>
            {EXPERIENCE_OPTIONS.map(o => <option key={o} value={o}>{o} years</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Work preference */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Work preference *</label>
          <select
            required
            value={form.work_preference}
            onChange={(e) => updateField('work_preference', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
          >
            <option value="">Select preference</option>
            {WORK_PREFS.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* City */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">City *</label>
          <input
            type="text"
            required
            value={form.city}
            onChange={(e) => updateField('city', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
            placeholder="e.g. Dubai"
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Country */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Country *</label>
          <input
            type="text"
            required
            value={form.country}
            onChange={(e) => updateField('country', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
            placeholder="e.g. United Arab Emirates"
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Who can apply */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">Who can apply *</label>
          <div className="space-y-2">
            {WHO_CAN_APPLY_OPTIONS.map(opt => (
              <label key={opt.value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="who_can_apply"
                  value={opt.value}
                  checked={form.who_can_apply === opt.value}
                  onChange={(e) => updateField('who_can_apply', e.target.value)}
                />
                <span className="text-sm">{opt.label}</span>
                {opt.desc && <span className="text-xs text-gray-400">— {opt.desc}</span>}
              </label>
            ))}
          </div>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Currency */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Currency *</label>
          <select
            required
            value={form.currency}
            onChange={(e) => updateField('currency', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
          >
            {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Salary range */}
        {/* ----------------------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Salary min ({form.currency}) *</label>
            <input
              type="number"
              required
              min={1}
              value={form.salary_min}
              onChange={(e) => updateField('salary_min', e.target.value)}
              className="w-full border border-gray-300 rounded px-3 py-2"
              placeholder="e.g. 30000"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Salary max ({form.currency}) *</label>
            <input
              type="number"
              required
              min={1}
              value={form.salary_max}
              onChange={(e) => updateField('salary_max', e.target.value)}
              className="w-full border border-gray-300 rounded px-3 py-2"
              placeholder="e.g. 50000"
            />
          </div>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Team size */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Team size *</label>
          <select
            required
            value={form.team_size}
            onChange={(e) => updateField('team_size', e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2"
          >
            <option value="">Select team size</option>
            {TEAM_SIZES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Visa sponsorship */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.visa_sponsorship_available}
              onChange={(e) => updateField('visa_sponsorship_available', e.target.checked)}
            />
            <span className="text-sm font-medium text-gray-700">We can sponsor visas for this role</span>
          </label>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Relocation support */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.relocation_support_available}
              onChange={(e) => updateField('relocation_support_available', e.target.checked)}
            />
            <span className="text-sm font-medium text-gray-700">We offer relocation support for this role</span>
          </label>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Required skills */}
        {/* ----------------------------------------------------------------- */}
        <SkillTagSelect
          label="Required skills"
          selected={form.required_skills}
          onToggle={(skill: string) => {
            setForm(prev => ({
              ...prev,
              required_skills: prev.required_skills.includes(skill)
                ? prev.required_skills.filter(s => s !== skill)
                : [...prev.required_skills, skill],
            }));
          }}
          max={8}
          required
        />

        {/* ----------------------------------------------------------------- */}
        {/* Nice to have skills */}
        {/* ----------------------------------------------------------------- */}
        <SkillTagSelect
          label="Nice to have skills"
          selected={form.nice_to_have_skills}
          onToggle={(skill: string) => {
            setForm(prev => ({
              ...prev,
              nice_to_have_skills: prev.nice_to_have_skills.includes(skill)
                ? prev.nice_to_have_skills.filter(s => s !== skill)
                : [...prev.nice_to_have_skills, skill],
            }));
          }}
          max={4}
        />

        {/* ----------------------------------------------------------------- */}
        {/* MCQ Questions section */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">MCQ Questions * (minimum 3)</label>
          <p className="text-xs text-gray-500 mb-2">
            Add questions from your question bank or create new ones.
          </p>
          {mcqQuestions.map((q, i) => (
            <div key={i} className="border border-gray-200 rounded p-3 mb-2">
              <p className="text-sm font-medium">{q.question_text}</p>
              <p className="text-xs text-gray-400">Tag: {q.tag}</p>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setMcqQuestions([...mcqQuestions, { question_text: '', option_a: '', option_b: '', option_c: '', option_d: '', correct_answer: 'A', tag: '' }])}
            className="text-sm text-blue-600 hover:underline"
          >
            + Add MCQ question
          </button>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Voice Question section */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">Voice Question (optional)</label>
          {voiceQuestion ? (
            <div className="border border-gray-200 rounded p-3">
              <p className="text-sm">{voiceQuestion.question_text}</p>
              <button
                type="button"
                onClick={() => setVoiceQuestion(null)}
                className="text-xs text-red-500 mt-1"
              >
                Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setVoiceQuestion({ question_text: '', tag: '' })}
              className="text-sm text-blue-600 hover:underline"
            >
              + Add voice question
            </button>
          )}
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Matching Weights — Requirement 36 */}
        {/* ----------------------------------------------------------------- */}
        <div className="border border-gray-200 rounded-lg p-4">
          <h2 className="text-lg font-semibold mb-2">Matching Formula</h2>
          <p className="text-sm text-gray-500 mb-4">
            Drag to reorder priorities. The top criterion gets the highest weight.
          </p>

          {/* Presets */}
          <div className="flex gap-2 mb-4 flex-wrap">
            {PRESETS.map(preset => (
              <button
                key={preset.name}
                type="button"
                onClick={() => { setWeightOrder(preset.order); setFormulaConfirmed(false); }}
                className="text-xs border border-gray-300 rounded px-2 py-1 hover:bg-gray-50"
              >
                {preset.name}
              </button>
            ))}
          </div>

          {/* Weight list */}
          <div className="space-y-2 mb-4">
            {weightOrder.map((key, index) => {
              const criterion = CRITERIA.find(c => c.key === key)!;
              return (
                <div key={key} className="flex items-center gap-3 bg-gray-50 rounded px-3 py-2">
                  <span className="text-sm font-bold text-gray-400 w-6">{index + 1}</span>
                  <div className="flex-1">
                    <p className="text-sm font-medium">{criterion.label}</p>
                    <p className="text-xs text-gray-400">{criterion.helper}</p>
                  </div>
                  <span className="text-sm font-semibold text-blue-600">{RANK_WEIGHTS[index]}%</span>
                  <div className="flex flex-col gap-0.5">
                    <button type="button" onClick={() => moveWeight(index, 'up')} disabled={index === 0} className="text-xs disabled:opacity-30">▲</button>
                    <button type="button" onClick={() => moveWeight(index, 'down')} disabled={index === weightOrder.length - 1} className="text-xs disabled:opacity-30">▼</button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Formula confirmation */}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={formulaConfirmed}
              onChange={(e) => setFormulaConfirmed(e.target.checked)}
            />
            <span className="text-sm text-gray-700">I confirm this matching formula is correct</span>
          </label>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Submit */}
        {/* ----------------------------------------------------------------- */}
        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-blue-600 text-white font-medium py-3 rounded hover:bg-blue-700 disabled:opacity-50"
        >
          {submitting ? 'Posting...' : 'Post Role'}
        </button>
      </form>
    </div>
  );
}
