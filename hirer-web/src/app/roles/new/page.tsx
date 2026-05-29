'use client';
/**
 * Role Posting page — structured form with platform-generated MCQ assessment.
 * Requirements: 10.1–10.5
 */
import { useEffect, useState, useCallback, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import { normalizeWhatsappNumber } from '@/lib/phone';
import { analytics } from '@/lib/analytics/client';
import { ANALYTICS_EVENTS } from '@/lib/analytics/events';
import SkillTagSelect from '@/components/SkillTagSelect';
import FilterSensitivity from '@/components/FilterSensitivity';

const supabase = createClient();

const CATEGORIES = ['Engineering','Design','Product','Marketing','Operations','Finance','Other'];
const EXPERIENCE_OPTIONS = ['0-2','3-5','6-10','10+'];
const WORK_PREFS = ['Remote','Hybrid','On-site'];
const TEAM_SIZES = ['1-5','6-15','16-50','51-200','200+'];
const CURRENCIES = ['AED', 'USD', 'GBP', 'EUR', 'PKR', 'SAR', 'QAR', 'INR', 'Other'];
type RankingPreset = 'default' | 'technical';
const RANKING_PRESET_OPTIONS: Array<{ value: RankingPreset; label: string; helper: string }> = [
  { value: 'default', label: 'Default', helper: 'Existing weighting for general roles.' },
  { value: 'technical', label: 'Technical', helper: 'More weight on MCQ and project evidence for engineering, data, and AI roles.' },
];
const WHO_CAN_APPLY_OPTIONS = [
  { value: 'local_only', label: 'Local only', desc: 'Same city as role' },
  { value: 'same_country', label: 'Same country only', desc: '' },
  { value: 'same_region', label: 'Same region', desc: 'MENA, South Asia, Europe etc' },
  { value: 'anyone', label: 'Anyone globally', desc: '' },
];
const MAX_DOMAIN_REQUIREMENTS = 5;
const DOMAIN_OPTIONS = [
  { value: 'fintech', label: 'Fintech' },
  { value: 'payments', label: 'Payments' },
  { value: 'banking', label: 'Banking' },
  { value: 'lending', label: 'Lending' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'healthtech', label: 'Healthtech' },
  { value: 'ecommerce', label: 'Ecommerce' },
  { value: 'logistics', label: 'Logistics' },
  { value: 'saas', label: 'SaaS' },
  { value: 'cybersecurity', label: 'Cybersecurity' },
  { value: 'ai_infrastructure', label: 'AI infrastructure' },
  { value: 'developer_tools', label: 'Developer tools' },
  { value: 'telecom', label: 'Telecom' },
  { value: 'government', label: 'Government' },
  { value: 'other', label: 'Other' },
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

function inferRankingPresetForCategory(category: string): RankingPreset {
  return ['engineering', 'data', 'ai', 'ai/ml', 'machine learning', 'data science'].includes(category.trim().toLowerCase())
    ? 'technical'
    : 'default';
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
    ranking_preset: 'default' as RankingPreset,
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
    domain_requirements: [] as Array<{ domain: string; priority: 'primary' | 'secondary'; required: boolean }>,
    private_job_context: '',
    similarity_threshold: 0.60,
  });

  const [voiceQuestion, setVoiceQuestion] = useState<VoiceQuestion | null>(null);
  const [weightOrder, setWeightOrder] = useState<WeightCriterion['key'][]>(PRESETS[0].order);
  const [formulaConfirmed, setFormulaConfirmed] = useState(false);
  const [matchingRequirements, setMatchingRequirements] = useState({
    leadership: 'individual',
    trajectory: 'ic_lead',
    scale: 'growth',
  });

  const [extracting, setExtracting] = useState(false);
  const [extractionDone, setExtractionDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [hirerHasWhatsapp, setHirerHasWhatsapp] = useState(true);
  const [shortlistWhatsapp, setShortlistWhatsapp] = useState('');

  useEffect(() => {
    analytics.capture(ANALYTICS_EVENTS.hirerRoleCreateStarted, {
      app_area: 'hirer',
      source_page: 'role_create',
    });
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: hirer } = await supabase
        .from('hirers')
        .select('whatsapp_number')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();
      if (!mounted) return;
      setHirerHasWhatsapp(Boolean((hirer as { whatsapp_number?: string | null } | null)?.whatsapp_number));
    })();
    return () => { mounted = false; };
  }, []);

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
        ...(extracted.category && !prev.category ? {
          category: extracted.category,
          ranking_preset: inferRankingPresetForCategory(extracted.category),
        } : {}),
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
        ...(extracted.nice_to_have_skills?.length && prev.nice_to_have_skills.length === 0 ? { nice_to_have_skills: extracted.nice_to_have_skills.slice(0, 8) } : {}),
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

    // Frontend validation: matching formula must be confirmed
    if (!formulaConfirmed) {
      setError('Please confirm the matching formula before posting.');
      return;
    }

    // Frontend validation: voice question is mandatory
    if (!voiceQuestion || !voiceQuestion.question_text.trim()) {
      setError('A voice question is required before posting.');
      return;
    }

    setSubmitting(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); return; }
      analytics.identifyUser(session.user.id, { user_type: 'hirer', app_area: 'hirer' });

      // Get hirer ID for question ownership
      const { data: hirerData } = await supabase
        .from('hirers')
        .select('id,whatsapp_number')
        .eq('auth_user_id', session.user.id)
        .single();

      if (!hirerData) { setError('Hirer account not found.'); return; }
      const hirerId = (hirerData as { id: string }).id;
      const existingWhatsapp = (hirerData as { whatsapp_number?: string | null }).whatsapp_number;
      const normalizedWhatsapp = shortlistWhatsapp.trim() ? normalizeWhatsappNumber(shortlistWhatsapp) : null;
      if (!existingWhatsapp && shortlistWhatsapp.trim() && !normalizedWhatsapp) {
        setError('Enter WhatsApp number with country code, for example +971XXXXXXXXX.');
        return;
      }
      if (!existingWhatsapp && normalizedWhatsapp) {
        await supabase
          .from('hirers')
          .update({ whatsapp_number: normalizedWhatsapp })
          .eq('id', hirerId);
      }

      // Build matching weights from rank order
      const weights = rankToWeights(weightOrder);
      const sharedStepProps = {
        hirer_id: hirerId,
        role_level: form.experience_needed,
        app_area: 'hirer',
        source_page: 'role_create',
      };
      analytics.capture(ANALYTICS_EVENTS.roleBasicsCompleted, { ...sharedStepProps, step_name: 'role_basics' });
      analytics.capture(ANALYTICS_EVENTS.roleWeekOneWorkCompleted, { ...sharedStepProps, step_name: 'week_one_work' });
      analytics.capture(ANALYTICS_EVENTS.rolePrivateContextCompleted, { ...sharedStepProps, step_name: 'private_context' });
      analytics.capture(ANALYTICS_EVENTS.roleQuestionSetupCompleted, { ...sharedStepProps, step_name: 'question_setup', question_count: 1 });
      analytics.capture(ANALYTICS_EVENTS.roleMatchingWeightsCompleted, { ...sharedStepProps, step_name: 'matching_weights' });
      analytics.capture(ANALYTICS_EVENTS.hirerRoleCreateStepCompleted, { ...sharedStepProps, step_name: 'submit' });

      const payload = {
        title: form.title,
        category: form.category,
        ranking_preset: form.ranking_preset,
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
        domain_requirements: form.domain_requirements,
        voice_question: voiceQuestion?.question_text?.trim() ?? '',
        ...(form.private_job_context.trim() ? { private_job_context: form.private_job_context } : {}),
        similarity_threshold: form.similarity_threshold,
        weight_domain_relevance: weights.domain_relevance,
        weight_scale_match: weights.scale_match,
        weight_skills_depth: weights.skills_depth,
        weight_seniority_signals: weights.seniority_signals,
        weight_trajectory: weights.trajectory,
        matching_formula_confirmed: formulaConfirmed,
        scale_requirement: matchingRequirements.scale,
        leadership_requirement: matchingRequirements.leadership,
        trajectory_requirement: matchingRequirements.trajectory === 'founder' ? 'founder_operator' : matchingRequirements.trajectory,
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
      const data = await res.json().catch(() => ({})) as { role_id?: string };
      analytics.capture(ANALYTICS_EVENTS.rolePublished, {
        ...sharedStepProps,
        role_id: data.role_id,
        step_name: 'published',
      });
      analytics.capture(ANALYTICS_EVENTS.hirerRoleCreated, {
        ...sharedStepProps,
        role_id: data.role_id,
        step_name: 'created',
      });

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

  const updateCategory = (category: string) => {
    setForm(prev => ({
      ...prev,
      category,
      ranking_preset: inferRankingPresetForCategory(category),
    }));
  };

  const updateDomainRequirement = (
    index: number,
    patch: Partial<{ domain: string; priority: 'primary' | 'secondary'; required: boolean }>
  ) => {
    setForm(prev => {
      const domainRequirements = [...prev.domain_requirements];
      domainRequirements[index] = { ...domainRequirements[index], ...patch };
      return { ...prev, domain_requirements: domainRequirements };
    });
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
      <div className="max-w-4xl mx-auto px-6 py-10 text-center">
        <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-6">Role posted successfully!</div>
        <h1 className="text-2xl font-bold text-gray-900 mb-4">Role posted!</h1>
        <p className="text-gray-600">Your role is now live and will expire in 7 days.</p>
        <a href="/dashboard" className="inline-block mt-6 bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold no-underline">Back to dashboard</a>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Post a new role</h1>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-4">
          {error}
        </div>
      )}

      {extractionDone && (
        <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 rounded-lg px-4 py-3 text-sm mb-4">
          Fields auto-filled from your JD. Review everything carefully before submitting.
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* ----------------------------------------------------------------- */}
        {/* JD Upload Zone */}
        {/* ----------------------------------------------------------------- */}
        <div className="border-2 border-dashed border-gray-300 rounded-xl p-6 text-center">
          {extracting ? (
            <div className="flex items-center justify-center gap-2">
              <svg className="animate-spin h-5 w-5 text-gray-900" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span className="text-gray-900 font-medium">Reading your JD...</span>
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
          <label htmlFor="role-title" className="block text-sm font-medium text-gray-700 mb-1.5">Role title *</label>
          <input
            id="role-title"
            type="text"
            required
            value={form.title}
            onChange={(e) => updateField('title', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="e.g. Senior Backend Engineer"
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Category */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-category" className="block text-sm font-medium text-gray-700 mb-1.5">Category *</label>
          <select
            id="role-category"
            required
            value={form.category}
            onChange={(e) => updateCategory(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select category</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Ranking preset */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="ranking-preset" className="block text-sm font-medium text-gray-700 mb-1.5">Ranking preset *</label>
          <select
            id="ranking-preset"
            required
            value={form.ranking_preset}
            onChange={(e) => updateField('ranking_preset', e.target.value as RankingPreset)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            {RANKING_PRESET_OPTIONS.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <p className="text-xs text-gray-500 mt-1">
            {RANKING_PRESET_OPTIONS.find(option => option.value === form.ranking_preset)?.helper}
          </p>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Week one */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-week-one" className="block text-sm font-medium text-gray-700 mb-1.5">
            What does week one look like? * <span className="text-gray-400">({form.week_one.length}/280)</span>
          </label>
          <textarea
            id="role-week-one"
            required
            maxLength={280}
            value={form.week_one}
            onChange={(e) => updateField('week_one', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={3}
            placeholder="Describe what the first week looks like for this hire..."
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Private job context */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Private job context * <span className="text-gray-400">(500–1000 chars, used for AI matching)</span>
          </label>
          <p className="text-xs text-gray-500 mb-2">Describe the role in detail — team dynamics, challenges, tech stack context, what success looks like. This is never shown to candidates but powers the AI matching.</p>
          <textarea
            value={form.private_job_context}
            onChange={(e) => updateField('private_job_context', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={5}
            required
            minLength={500}
            maxLength={1000}
            placeholder="Describe the role context in detail for AI matching (500-1000 chars)..."
          />
          <p className="text-xs text-gray-400 mt-1">{form.private_job_context.length}/1000</p>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Experience needed */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-experience" className="block text-sm font-medium text-gray-700 mb-1.5">Experience needed *</label>
          <select
            id="role-experience"
            required
            value={form.experience_needed}
            onChange={(e) => updateField('experience_needed', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select range</option>
            {EXPERIENCE_OPTIONS.map(o => <option key={o} value={o}>{o} years</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Work preference */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-work-pref" className="block text-sm font-medium text-gray-700 mb-1.5">Work preference *</label>
          <select
            id="role-work-pref"
            required
            value={form.work_preference}
            onChange={(e) => updateField('work_preference', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select preference</option>
            {WORK_PREFS.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* City */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-city" className="block text-sm font-medium text-gray-700 mb-1.5">City *</label>
          <input
            id="role-city"
            type="text"
            required
            value={form.city}
            onChange={(e) => updateField('city', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="e.g. Dubai"
          />
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Country */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-country" className="block text-sm font-medium text-gray-700 mb-1.5">Country *</label>
          <input
            id="role-country"
            type="text"
            required
            value={form.country}
            onChange={(e) => updateField('country', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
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
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Currency *</label>
          <select
            required
            value={form.currency}
            onChange={(e) => updateField('currency', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Salary range */}
        {/* ----------------------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="role-salary-min" className="block text-sm font-medium text-gray-700 mb-1.5">Salary min ({form.currency}) *</label>
            <input
              id="role-salary-min"
              type="number"
              required
              min={1}
              value={form.salary_min}
              onChange={(e) => updateField('salary_min', e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
              placeholder="e.g. 30000"
            />
          </div>
          <div>
            <label htmlFor="role-salary-max" className="block text-sm font-medium text-gray-700 mb-1.5">Salary max ({form.currency}) *</label>
            <input
              id="role-salary-max"
              type="number"
              required
              min={1}
              value={form.salary_max}
              onChange={(e) => updateField('salary_max', e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
              placeholder="e.g. 50000"
            />
          </div>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Team size */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label htmlFor="role-team-size" className="block text-sm font-medium text-gray-700 mb-1.5">Team size *</label>
          <select
            id="role-team-size"
            required
            value={form.team_size}
            onChange={(e) => updateField('team_size', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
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
          max={8}
        />

        {/* ----------------------------------------------------------------- */}
        {/* Domain requirements */}
        {/* ----------------------------------------------------------------- */}
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <label className="block text-lg font-semibold text-gray-900 mb-1">Relevant domains</label>
          <p className="text-xs text-gray-500 mb-3">
            Optional but recommended. These map directly to candidate domain experience and keep domain relevance deterministic.
          </p>
          <div className="space-y-3">
            {form.domain_requirements.map((entry, index) => (
              <div key={index} className="grid grid-cols-1 md:grid-cols-[1fr_160px_120px_auto] gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Domain</label>
                  <select
                    value={entry.domain}
                    onChange={(e) => updateDomainRequirement(index, { domain: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                  >
                    {DOMAIN_OPTIONS.map(domain => <option key={domain.value} value={domain.value}>{domain.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Priority</label>
                  <select
                    value={entry.priority}
                    onChange={(e) => updateDomainRequirement(index, { priority: e.target.value as 'primary' | 'secondary' })}
                    className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                  >
                    <option value="primary">Primary</option>
                    <option value="secondary">Secondary</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 pb-2">
                  <input
                    type="checkbox"
                    checked={entry.required}
                    onChange={(e) => updateDomainRequirement(index, { required: e.target.checked })}
                  />
                  <span className="text-sm text-gray-700">Required</span>
                </label>
                <button
                  type="button"
                  className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2.5 text-sm font-medium"
                  onClick={() => setForm(prev => ({ ...prev, domain_requirements: prev.domain_requirements.filter((_, entryIndex) => entryIndex !== index) }))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          {form.domain_requirements.length < MAX_DOMAIN_REQUIREMENTS && (
            <button
              type="button"
              className="mt-3 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2.5 text-sm font-medium"
              onClick={() => setForm(prev => ({
                ...prev,
                domain_requirements: [...prev.domain_requirements, { domain: 'saas', priority: prev.domain_requirements.length === 0 ? 'primary' : 'secondary', required: prev.domain_requirements.length === 0 }],
              }))}
            >
              Add domain
            </button>
          )}
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Voice Question section — MANDATORY */}
        {/* ----------------------------------------------------------------- */}
        <div>
          <label className="block text-lg font-semibold text-gray-900 mb-1">Voice Question</label>
          <p className="text-xs text-gray-500 mb-3">
            Write one question. Candidates record a 60-second voice response. You will read the transcript — not hear the audio.
          </p>
          <textarea
            value={voiceQuestion?.question_text ?? ''}
            onChange={(e) => {
              const text = e.target.value.slice(0, 150);
              setVoiceQuestion(text ? { question_text: text, tag: 'voice' } : null);
            }}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={3}
            placeholder="Enter your voice question..."
            maxLength={150}
          />
          <div className="flex justify-between items-center mt-1.5">
            <span className="text-xs text-gray-400">You will read the transcript — not hear the audio.</span>
            <span className={`text-xs font-medium ${(voiceQuestion?.question_text?.length ?? 0) >= 150 ? 'text-red-500' : (voiceQuestion?.question_text?.length ?? 0) >= 120 ? 'text-amber-600' : 'text-gray-400'}`}>
              {voiceQuestion?.question_text?.length ?? 0} / 150
            </span>
          </div>
          <div className="mt-3 bg-gray-50 rounded-lg p-3">
            <p className="text-[11px] uppercase tracking-wider text-gray-400 font-medium mb-2">Need inspiration? Try one of these:</p>
            <div className="space-y-1.5">
              <p className="text-xs text-gray-500 m-0 italic">"Walk me through the most complex system you've built."</p>
              <p className="text-xs text-gray-500 m-0 italic">"Describe a time your team disagreed on direction. What happened?"</p>
              <p className="text-xs text-gray-500 m-0 italic">"What's something you've changed your mind about in your field?"</p>
              <p className="text-xs text-gray-500 m-0 italic">"Tell me about a project that didn't go as planned. What did you do?"</p>
            </div>
          </div>
        </div>

        {/* ----------------------------------------------------------------- */}
        {/* Candidate filter sensitivity — Vector pre-filter threshold */}
        {/* ----------------------------------------------------------------- */}
        <FilterSensitivity value={form.similarity_threshold} onChange={(v) => updateField('similarity_threshold', v)} />

        {/* ----------------------------------------------------------------- */}
        {/* Matching Weights — Requirement 36 */}
        {/* ----------------------------------------------------------------- */}
        <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">Matching Formula</h2>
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
                className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2 text-sm font-medium"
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
                <div key={key}>
                  <div className="flex items-center gap-3 bg-gray-50 rounded-lg px-3 py-2 cursor-grab active:cursor-grabbing" draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(index)); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const from = parseInt(e.dataTransfer.getData('text/plain')); if (from !== index) { const newOrder = [...weightOrder]; const [moved] = newOrder.splice(from, 1); newOrder.splice(index, 0, moved); setWeightOrder(newOrder); setFormulaConfirmed(false); } }}>
                    <span className="text-base text-gray-300 select-none" title="Drag to reorder">⠿</span>
                    <span className="text-sm font-bold text-gray-400 w-5">{index + 1}</span>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-gray-900">{criterion.label}</p>
                      <p className="text-xs text-gray-400">{criterion.helper}</p>
                    </div>
                    <span className="text-[13px] font-medium text-gray-400 w-9 text-right">{RANK_WEIGHTS[index]}%</span>
                  </div>
                  {/* Rubric selector for scale_match */}
                  {key === 'scale_match' && (
                    <div className="ml-9 mt-1 mb-2">
                      <span className="text-[10px] uppercase tracking-wider text-gray-400 block mb-1">Ideal scale:</span>
                      <div className="flex gap-1">
                        {[
                          { value: 'early', label: 'Early stage' },
                          { value: 'growth', label: 'Growth / Series A' },
                          { value: 'series_b', label: 'Series B/C' },
                          { value: 'enterprise', label: 'Enterprise' },
                        ].map(opt => (
                          <button key={opt.value} type="button"
                            className="px-2.5 py-1 text-xs rounded-full border-none cursor-pointer"
                            style={{
                              background: matchingRequirements.scale === opt.value ? 'var(--teal)' : '#F3F4F6',
                              color: matchingRequirements.scale === opt.value ? 'white' : '#6B7280',
                            }}
                            onClick={() => setMatchingRequirements(prev => ({ ...prev, scale: opt.value }))}
                          >{opt.label}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* Rubric selector for trajectory */}
                  {key === 'trajectory' && (
                    <div className="ml-9 mt-1 mb-2">
                      <span className="text-[10px] uppercase tracking-wider text-gray-400 block mb-1">Ideal trajectory:</span>
                      <div className="flex gap-1">
                        {[
                          { value: 'ic_only', label: 'IC only' },
                          { value: 'ic_lead', label: 'IC → Lead' },
                          { value: 'ic_lead_head', label: 'IC → Lead → Head' },
                          { value: 'founder', label: 'Founder' },
                        ].map(opt => (
                          <button key={opt.value} type="button"
                            className="px-2.5 py-1 text-xs rounded-full border-none cursor-pointer"
                            style={{
                              background: matchingRequirements.trajectory === opt.value ? 'var(--teal)' : '#F3F4F6',
                              color: matchingRequirements.trajectory === opt.value ? 'white' : '#6B7280',
                            }}
                            onClick={() => setMatchingRequirements(prev => ({ ...prev, trajectory: opt.value }))}
                          >{opt.label}</button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Leadership requirement selector (separate — not in weight system yet) */}
          <div className="mb-4 bg-gray-50 rounded-lg px-3 py-3">
            <span className="text-[10px] uppercase tracking-wider text-gray-400 block mb-1">Leadership needed:</span>
            <div className="flex gap-1 flex-wrap">
              {[
                { value: 'individual', label: 'No people leadership' },
                { value: 'tech_lead', label: 'Tech lead / mentoring' },
                { value: 'manager', label: 'Manager 4+' },
                { value: 'senior_leader', label: 'Senior leader 8+' },
              ].map(opt => (
                <button key={opt.value} type="button"
                  className="px-2.5 py-1 text-xs rounded-full border-none cursor-pointer"
                  style={{
                    background: matchingRequirements.leadership === opt.value ? 'var(--teal)' : '#F3F4F6',
                    color: matchingRequirements.leadership === opt.value ? 'white' : '#6B7280',
                  }}
                  onClick={() => setMatchingRequirements(prev => ({ ...prev, leadership: opt.value }))}
                >{opt.label}</button>
              ))}
            </div>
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
        {!formulaConfirmed && (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
            Please confirm the matching formula above before posting.
          </p>
        )}
        {!hirerHasWhatsapp && (
          <div className="rounded-lg border border-teal-200 bg-teal-50 p-4">
            <label className="block text-sm font-semibold text-gray-900 mb-1">Where should we send your shortlist?</label>
            <input
              className="w-full rounded-lg border border-teal-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-teal-500"
              value={shortlistWhatsapp}
              onChange={(e) => setShortlistWhatsapp(e.target.value)}
              placeholder="+971XXXXXXXXX"
              type="tel"
              autoComplete="tel"
              aria-label="WhatsApp number for shortlist updates"
            />
            <p className="text-xs text-teal-800 m-0 mt-2">Optional. We use this only for candidate shortlist updates and one-time login links.</p>
          </div>
        )}
        <button
          type="submit"
          disabled={submitting || !formulaConfirmed || !voiceQuestion?.question_text?.trim()}
          className="w-full bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          {submitting ? 'Posting...' : 'Post Role'}
        </button>
      </form>

    </div>
  );
}
