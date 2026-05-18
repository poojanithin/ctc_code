'use client';
/**
 * Edit Role page — load existing role data, allow edits, save changes.
 * Mirrors the structure of /roles/new but pre-fills from existing role.
 */
import { useState, useEffect, useCallback, FormEvent } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';
import SkillTagSelect from '@/components/SkillTagSelect';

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
const SCALE_OPTIONS = [
  { value: 'early', label: 'Early stage' },
  { value: 'growth', label: 'Growth / Series A' },
  { value: 'series_b', label: 'Series B/C' },
  { value: 'enterprise', label: 'Enterprise' },
];
const LEADERSHIP_LEVEL_OPTIONS = [
  { value: 'individual', label: 'Individual contributor' },
  { value: 'tech_lead', label: 'Tech lead / mentoring' },
  { value: 'manager', label: 'Manager' },
  { value: 'senior_leader', label: 'Senior leader' },
];
const TRAJECTORY_LEVEL_OPTIONS = [
  { value: 'ic_only', label: 'IC only' },
  { value: 'ic_lead', label: 'IC to lead' },
  { value: 'ic_lead_head', label: 'IC to lead/head' },
  { value: 'founder_operator', label: 'Founder/operator' },
];

interface Props {
  params: { roleId: string };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inferRankingPresetForCategory(category: string): RankingPreset {
  return ['engineering', 'data', 'ai', 'ai/ml', 'machine learning', 'data science'].includes(category.trim().toLowerCase())
    ? 'technical'
    : 'default';
}

export default function EditRolePage({ params }: Props) {
  const { roleId } = params;

  if (!UUID_REGEX.test(roleId)) {
    return <div className="max-w-4xl mx-auto px-6 py-10"><p className="text-red-600">Invalid role ID.</p></div>;
  }

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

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
    scale_requirement: 'growth',
    leadership_requirement: 'individual',
    trajectory_requirement: 'ic_lead',
    private_job_context: '',
  });

  // Load existing role data
  const loadRole = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      const { data: role, error: roleErr } = await supabase
        .from('roles')
        .select('title,category,ranking_preset,week_one,experience_needed,work_preference,city,country,currency,who_can_apply,visa_sponsorship_available,relocation_support_available,salary_min,salary_max,team_size,required_skills,nice_to_have_skills,domain_requirements,scale_requirement,leadership_requirement,trajectory_requirement,private_job_context')
        .eq('id', roleId)
        .single();

      if (roleErr || !role) {
        setError('Role not found.');
        return;
      }

      setForm({
        title: role.title ?? '',
        category: role.category ?? '',
        ranking_preset: ((role.ranking_preset as RankingPreset | null) ?? inferRankingPresetForCategory(role.category ?? '')),
        week_one: role.week_one ?? '',
        experience_needed: role.experience_needed ?? '',
        work_preference: role.work_preference ?? '',
        city: role.city ?? '',
        country: role.country ?? '',
        currency: role.currency ?? 'AED',
        who_can_apply: role.who_can_apply ?? 'anyone',
        visa_sponsorship_available: role.visa_sponsorship_available ?? false,
        relocation_support_available: role.relocation_support_available ?? false,
        salary_min: role.salary_min != null ? String(role.salary_min) : '',
        salary_max: role.salary_max != null ? String(role.salary_max) : '',
        team_size: role.team_size ?? '',
        required_skills: (role.required_skills ?? []) as string[],
        nice_to_have_skills: (role.nice_to_have_skills ?? []) as string[],
        domain_requirements: (role.domain_requirements ?? []) as Array<{ domain: string; priority: 'primary' | 'secondary'; required: boolean }>,
        scale_requirement: role.scale_requirement ?? 'growth',
        leadership_requirement: role.leadership_requirement ?? 'individual',
        trajectory_requirement: role.trajectory_requirement ?? 'ic_lead',
        private_job_context: role.private_job_context ?? '',
      });
    } catch {
      setError('Failed to load role.');
    } finally {
      setLoading(false);
    }
  }, [roleId]);

  useEffect(() => { loadRole(); }, [loadRole]);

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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); return; }

      const updatePayload = {
        role_id: roleId,
        title: form.title.trim(),
        category: form.category,
        ranking_preset: form.ranking_preset,
        week_one: form.week_one.trim(),
        experience_needed: form.experience_needed,
        work_preference: form.work_preference,
        city: form.city.trim(),
        country: form.country.trim(),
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
        scale_requirement: form.scale_requirement,
        leadership_requirement: form.leadership_requirement,
        trajectory_requirement: form.trajectory_requirement,
        private_job_context: form.private_job_context.trim(),
      };

      const response = await fetch(edgeFunctionUrl('role-update'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(updatePayload),
      });

      const body = await response.json().catch(() => ({})) as { error?: string; details?: string };
      if (!response.ok) {
        setError(body.details ? `${body.error ?? 'Failed to save role.'} ${body.details}` : body.error ?? 'Failed to save role.');
        return;
      }

      setSuccess(true);
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="max-w-4xl mx-auto px-6 py-10"><p>Loading...</p></div>;
  }

  if (success) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-10 text-center">
        <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm mb-6">Changes saved and matching refreshed.</div>
        <a href="/dashboard" className="inline-block bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold no-underline">Back to dashboard</a>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Edit role</h1>
        <a href="/dashboard" className="text-gray-500 hover:text-gray-700 text-sm no-underline">← Back to dashboard</a>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-4">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Role title */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Role title *</label>
          <input
            type="text"
            required
            value={form.title}
            onChange={(e) => updateField('title', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          />
        </div>

        {/* Category */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Category *</label>
          <select
            required
            value={form.category}
            onChange={(e) => updateCategory(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select category</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        {/* Ranking preset */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Ranking preset *</label>
          <select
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

        {/* Week one */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            What does week one look like? * <span className="text-gray-400">({form.week_one.length}/280)</span>
          </label>
          <textarea
            required
            maxLength={280}
            value={form.week_one}
            onChange={(e) => updateField('week_one', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={3}
          />
        </div>

        {/* Private job context */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Private job context * <span className="text-gray-400">({form.private_job_context.length}/1000, minimum 500)</span>
          </label>
          <textarea
            required
            minLength={500}
            maxLength={1000}
            value={form.private_job_context}
            onChange={(e) => updateField('private_job_context', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={4}
            placeholder="Internal context for AI matching - not shown to candidates..."
          />
        </div>

        {/* Experience needed */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Experience needed *</label>
          <select
            required
            value={form.experience_needed}
            onChange={(e) => updateField('experience_needed', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select range</option>
            {EXPERIENCE_OPTIONS.map(o => <option key={o} value={o}>{o} years</option>)}
          </select>
        </div>

        {/* Work preference */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Work preference *</label>
          <select
            required
            value={form.work_preference}
            onChange={(e) => updateField('work_preference', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select preference</option>
            {WORK_PREFS.map(w => <option key={w} value={w}>{w}</option>)}
          </select>
        </div>

        {/* City */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">City *</label>
          <input
            type="text"
            required
            value={form.city}
            onChange={(e) => updateField('city', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          />
        </div>

        {/* Country */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Country *</label>
          <input
            type="text"
            required
            value={form.country}
            onChange={(e) => updateField('country', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          />
        </div>

        {/* Who can apply */}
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
                {opt.desc && <span className="text-xs text-gray-400">- {opt.desc}</span>}
              </label>
            ))}
          </div>
        </div>

        {/* Currency */}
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

        {/* Salary range */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Salary min ({form.currency}) *</label>
            <input
              type="number"
              required
              min={1}
              value={form.salary_min}
              onChange={(e) => updateField('salary_min', e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Salary max ({form.currency}) *</label>
            <input
              type="number"
              required
              min={1}
              value={form.salary_max}
              onChange={(e) => updateField('salary_max', e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            />
          </div>
        </div>

        {/* Team size */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Team size *</label>
          <select
            required
            value={form.team_size}
            onChange={(e) => updateField('team_size', e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="">Select team size</option>
            {TEAM_SIZES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>

        {/* Visa sponsorship */}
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

        {/* Relocation support */}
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

        {/* Required skills */}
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

        {/* Nice to have skills */}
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

        {/* Structured matching requirements */}
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <label className="block text-lg font-semibold text-gray-900 mb-1">Structured matching requirements</label>
          <p className="text-xs text-gray-500 mb-3">These fields map directly to candidate profile fields and refresh unmatched review-queue ranking after save.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Scale requirement</label>
              <select value={form.scale_requirement} onChange={(e) => updateField('scale_requirement', e.target.value)} className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900">
                {SCALE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Leadership requirement</label>
              <select value={form.leadership_requirement} onChange={(e) => updateField('leadership_requirement', e.target.value)} className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900">
                {LEADERSHIP_LEVEL_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Trajectory requirement</label>
              <select value={form.trajectory_requirement} onChange={(e) => updateField('trajectory_requirement', e.target.value)} className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900">
                {TRAJECTORY_LEVEL_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            {form.domain_requirements.map((entry, index) => (
              <div key={index} className="grid grid-cols-1 md:grid-cols-[1fr_160px_120px_auto] gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Domain</label>
                  <select value={entry.domain} onChange={(e) => updateDomainRequirement(index, { domain: e.target.value })} className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900">
                    {DOMAIN_OPTIONS.map(domain => <option key={domain.value} value={domain.value}>{domain.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Priority</label>
                  <select value={entry.priority} onChange={(e) => updateDomainRequirement(index, { priority: e.target.value as 'primary' | 'secondary' })} className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900">
                    <option value="primary">Primary</option>
                    <option value="secondary">Secondary</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 pb-2">
                  <input type="checkbox" checked={entry.required} onChange={(e) => updateDomainRequirement(index, { required: e.target.checked })} />
                  <span className="text-sm text-gray-700">Required</span>
                </label>
                <button type="button" className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2.5 text-sm font-medium" onClick={() => setForm(prev => ({ ...prev, domain_requirements: prev.domain_requirements.filter((_, entryIndex) => entryIndex !== index) }))}>Remove</button>
              </div>
            ))}
          </div>
          {form.domain_requirements.length < MAX_DOMAIN_REQUIREMENTS && (
            <button type="button" className="mt-3 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2.5 text-sm font-medium" onClick={() => setForm(prev => ({ ...prev, domain_requirements: [...prev.domain_requirements, { domain: 'saas', priority: prev.domain_requirements.length === 0 ? 'primary' : 'secondary', required: prev.domain_requirements.length === 0 }] }))}>
              Add domain
            </button>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="bg-gray-900 text-white hover:bg-gray-800 rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
          <a
            href="/dashboard"
            className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-5 py-2.5 text-sm font-medium no-underline"
          >
            Go back
          </a>
        </div>
      </form>
    </div>
  );
}
