/**
 * CVOnboardingScreen — CV-driven profile onboarding.
 *
 * Flow:
 *   Step 1 (upload): Single CV upload button + "Fill manually instead" option
 *   Step 2 (review): Editable review of all extracted fields, grouped into
 *                    Personal / Professional / Links / Work history sections
 *                    with confirmation checkbox before submit
 *
 * Requirements: 24.1–24.10
 */
import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, ActivityIndicator, Alert, Platform,
  KeyboardAvoidingView,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

// ---------------------------------------------------------------------------
// Constants — must match profile-upsert validation
// ---------------------------------------------------------------------------
const ROLE_CATEGORIES = ['Engineering','Design','Product','Marketing','Operations','Finance','Other'] as const;
const YEARS_EXPERIENCE = ['0-2','3-5','6-10','10+'] as const;
const WORK_PREFERENCES = ['Remote','Hybrid','On-site'] as const;
const LOCATION_FLEXIBILITY = ['city_only','same_country','same_region','anywhere'] as const;
const MAX_PRIMARY_SKILLS = 5;
const MAX_SECONDARY_SKILLS = 8;
const MAX_IMPACT_EXAMPLES = 3;
const MAX_DOMAIN_EXPERIENCE = 5;

const WHAT_YOU_WANT_OPTIONS = [
  'New challenge','More seniority','Remote work','Better pay',
  'Career change','Startup','Scale-up','Enterprise','Work-life balance',
  'Technical depth','People management','International exposure',
];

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
  { value: '', label: 'Select scale' },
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

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface ExtractedProfile {
  first_name: string;
  last_name: string;
  contact_email: string;
  role_category: string;
  years_experience: string;
  skills: string[];
  secondary_skills: string[];
  what_you_want_next: string[];
  work_preference: string;
  city: string;
  country: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  portfolio_url: string;
  github_url: string;
  linkedin_url: string;
  extracted_projects: ImpactProject[];
  domain_experience: Array<{ domain: string; years: number }>;
  scale_experience: string;
  leadership_level: string;
  trajectory_level: string;
  extracted_experience_timeline: Array<{ domain: string; years: number }>;
}

interface ImpactProject {
  description: string;
  scale: string | null;
}

interface Props {
  onComplete: () => void;
  onFillManually: () => void;
}

type Step = 'upload' | 'processing' | 'review' | 'submitting';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function displayOption(value: string): string {
  const labelledOption = [
    ...DOMAIN_OPTIONS,
    ...SCALE_OPTIONS,
    ...LEADERSHIP_LEVEL_OPTIONS,
    ...TRAJECTORY_LEVEL_OPTIONS,
  ].find((option) => option.value === value);
  if (labelledOption) return labelledOption.label;

  switch (value) {
    case 'city_only': return 'Only my city';
    case 'same_country': return 'Same country';
    case 'same_region': return 'Same region';
    case 'anywhere': return 'Anywhere';
    default: return value;
  }
}

function normaliseScaleExperience(value: string | null | undefined): string | null {
  const text = (value ?? '').toLowerCase();
  if (!text) return null;
  if (text.includes('enterprise') || /[1-9]\d{3,}/.test(text)) return 'enterprise';
  if (text.includes('series b') || text.includes('series c') || /[1-9]\d{2}/.test(text)) return 'series_b';
  if (text.includes('series a') || text.includes('growth') || text.includes('startup') || /\d{2}/.test(text)) return 'growth';
  return 'early';
}

function syncPrimarySkillExperience(
  skills: string[],
  timeline: Array<{ domain: string; years: number }>
): Array<{ domain: string; years: number }> {
  return skills.slice(0, MAX_PRIMARY_SKILLS).map((skill) => {
    const existing = timeline.find((entry) => entry.domain.toLowerCase() === skill.toLowerCase());
    return { domain: skill, years: Number.isFinite(existing?.years) ? Number(existing?.years) : 0 };
  });
}

function getPrimarySkillYears(timeline: Array<{ domain: string; years: number }>, skill: string): number {
  return timeline.find((entry) => entry.domain.toLowerCase() === skill.toLowerCase())?.years ?? 0;
}

function Field({
  label, value, onChangeText, placeholder, keyboardType, hint, multiline, editable = true,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'email-address' | 'url';
  hint?: string;
  multiline?: boolean;
  editable?: boolean;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <TextInput
        style={[styles.input, !editable && styles.readOnlyInput, multiline && { height: 72, textAlignVertical: 'top' }]}
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        placeholder={placeholder ?? ''}
        placeholderTextColor="#9ca3af"
        keyboardType={keyboardType ?? 'default'}
        autoCapitalize={keyboardType === 'email-address' || keyboardType === 'url' ? 'none' : 'sentences'}
        multiline={multiline}
        accessibilityLabel={label}
      />
    </View>
  );
}

function SegmentedPicker({
  label, value, options, onSelect,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onSelect: (v: string) => void;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.segmentRow}>
        {options.map((opt) => (
          <TouchableOpacity
            key={opt}
            style={[styles.segment, value === opt && styles.segmentActive]}
            onPress={() => onSelect(opt)}
            accessibilityRole="radio"
            accessibilityLabel={opt}
            accessibilityState={{ selected: value === opt }}
          >
            <Text style={[styles.segmentText, value === opt && styles.segmentTextActive]}>
              {displayOption(opt)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function SkillSearchSection({
  label,
  selected,
  options,
  max,
  excluded = [],
  onAdd,
  onRemove,
  helper,
  required,
  testIDPrefix,
}: {
  label: string;
  selected: string[];
  options: string[];
  max: number;
  excluded?: string[];
  onAdd: (skill: string) => void;
  onRemove: (skill: string) => void;
  helper?: string;
  required?: boolean;
  testIDPrefix?: string;
}) {
  const [query, setQuery] = useState('');
  const selectedSet = new Set(selected);
  const excludedSet = new Set(excluded);
  const suggestions = query.trim()
    ? options
        .filter((skill) => skill.toLowerCase().includes(query.trim().toLowerCase()))
        .filter((skill) => !selectedSet.has(skill) && !excludedSet.has(skill))
        .slice(0, 8)
    : [];

  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}{required ? ' *' : ''} <Text style={styles.hint}>({selected.length}/{max})</Text></Text>
      {helper ? <Text style={styles.hint}>{helper}</Text> : null}
      <View style={styles.selectedSkillGrid}>
        {selected.map((skill) => (
          <TouchableOpacity
            key={skill}
            style={styles.selectedSkill}
            onPress={() => onRemove(skill)}
            testID={testIDPrefix ? `${testIDPrefix}-selected-${skill}` : undefined}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${skill}`}
          >
            <Text style={styles.selectedSkillText}>{skill}</Text>
            <Text style={styles.selectedSkillRemove}>×</Text>
          </TouchableOpacity>
        ))}
      </View>
      {selected.length < max ? (
        <>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            testID={testIDPrefix ? `${testIDPrefix}-search-input` : undefined}
            placeholder={`Search ${label.toLowerCase()}…`}
            placeholderTextColor="#9ca3af"
            accessibilityLabel={`Search ${label}`}
          />
          {suggestions.length > 0 ? (
            <View style={styles.skillDropdown}>
              {suggestions.map((skill) => (
                <TouchableOpacity
                  key={skill}
                  style={styles.skillDropdownItem}
                  onPress={() => {
                    onAdd(skill);
                    setQuery('');
                  }}
                  testID={testIDPrefix ? `${testIDPrefix}-suggestion-${skill}` : undefined}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${skill}`}
                >
                  <Text style={styles.skillDropdownItemText}>{skill}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : query.trim() ? (
            <Text style={styles.skillDropdownEmpty}>No matching canonical skills</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function TagSelect({
  label,
  selected,
  options,
  max,
  onToggle,
  required,
}: {
  label: string;
  selected: string[];
  options: string[];
  max: number;
  onToggle: (value: string) => void;
  required?: boolean;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}{required ? ' *' : ''} <Text style={styles.hint}>(max {max})</Text></Text>
      <View style={styles.tagGrid}>
        {options.map((option) => {
          const active = selected.includes(option);
          const disabled = !active && selected.length >= max;
          return (
            <TouchableOpacity
              key={option}
              style={[styles.tag, active && styles.tagActive, disabled && styles.tagDisabled]}
              onPress={() => !disabled && onToggle(option)}
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityLabel={option}
              accessibilityState={{ checked: active, disabled }}
            >
              <Text style={[styles.tagText, active && styles.tagTextActive]}>{option}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function ImpactExamplesEditor({
  projects,
  onChange,
  testIDPrefix = 'cv-impact',
}: {
  projects: ImpactProject[];
  onChange: (projects: ImpactProject[]) => void;
  testIDPrefix?: string;
}) {
  const updateProject = (index: number, patch: Partial<ImpactProject>) => {
    const next = [...projects];
    next[index] = { ...next[index], ...patch };
    onChange(next);
  };

  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>Impact examples <Text style={styles.hint}>(optional, up to 3)</Text></Text>
      <Text style={styles.hint}>Concrete examples hirers can scan. Avoid company names or sensitive details.</Text>
      {projects.map((project, index) => (
        <View key={index} style={styles.projectEditCard}>
          <TextInput
            style={[styles.input, { marginBottom: 6, minHeight: 72, textAlignVertical: 'top' }]}
            value={project.description}
            onChangeText={(value) => updateProject(index, { description: value })}
            testID={`${testIDPrefix}-description-${index + 1}`}
            placeholder="What did you build, improve, or ship?"
            placeholderTextColor="#9ca3af"
            multiline
            maxLength={200}
            accessibilityLabel={`Impact example ${index + 1} description`}
          />
          <TextInput
            style={styles.input}
            value={project.scale ?? ''}
            onChangeText={(value) => updateProject(index, { scale: value || null })}
            testID={`${testIDPrefix}-scale-${index + 1}`}
            placeholder="Scale or impact, optional"
            placeholderTextColor="#9ca3af"
            maxLength={50}
            accessibilityLabel={`Impact example ${index + 1} scale`}
          />
          <TouchableOpacity
            style={styles.removeProjectBtn}
            onPress={() => onChange(projects.filter((_, i) => i !== index))}
            testID={`${testIDPrefix}-remove-${index + 1}`}
            accessibilityRole="button"
            accessibilityLabel={`Remove impact example ${index + 1}`}
          >
            <Text style={styles.removeProjectText}>Remove</Text>
          </TouchableOpacity>
        </View>
      ))}
      {projects.length < MAX_IMPACT_EXAMPLES ? (
        <TouchableOpacity
          style={styles.addProjectBtn}
          onPress={() => onChange([...projects, { description: '', scale: null }])}
          testID={`${testIDPrefix}-add-button`}
          accessibilityRole="button"
          accessibilityLabel="Add impact example"
        >
          <Text style={styles.addProjectText}>Add impact example</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function CVOnboardingScreen({ onComplete, onFillManually }: Props): React.JSX.Element {
  const [step, setStep] = useState<Step>('upload');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [skillsDiscardedCount, setSkillsDiscardedCount] = useState(0);
  const [canonicalSkills, setCanonicalSkills] = useState<string[]>([]);

  // Fetch canonical skills on mount for the add-skill dropdown
  useEffect(() => {
    supabase.from('skills').select('name').order('name').then(({ data }) => {
      if (data) setCanonicalSkills(data.map((s: { name: string }) => s.name));
    });
  }, []);

  const [profile, setProfile] = useState<ExtractedProfile>({
    first_name: '', last_name: '', contact_email: '',
    role_category: '', years_experience: '', skills: [], secondary_skills: [],
    what_you_want_next: ['New challenge'],
    work_preference: '', city: '', country: '',
    location_flexibility: '', requires_visa_sponsorship: false,
    portfolio_url: '', github_url: '', linkedin_url: '',
    extracted_projects: [], domain_experience: [], scale_experience: '',
    leadership_level: 'individual', trajectory_level: 'ic_only',
    extracted_experience_timeline: [],
  });

  // ---------------------------------------------------------------------------
  // Step 1: Upload
  // ---------------------------------------------------------------------------
  const handleUpload = useCallback(async () => {
    setExtractError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];

      setStep('processing');

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setExtractError('Not authenticated. Please sign in again.');
        setStep('upload');
        return;
      }

      const formData = new FormData();
      formData.append('cv', { uri: asset.uri, name: asset.name, type: 'application/pdf' } as unknown as Blob);
      formData.append('mode', 'onboarding');

      const res = await fetch(edgeFunctionUrl('cv-extract'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      });

      const data = await res.json() as {
        extracted?: Record<string, unknown>;
        skills_discarded_count?: number;
        error?: string;
      };

      if (!res.ok || !data.extracted) {
        setExtractError(data.error ?? 'Could not extract data from CV. You can fill the form manually instead.');
        setStep('upload');
        return;
      }

      const ext = data.extracted;
      const discarded = data.skills_discarded_count ?? 0;

      // Map extracted fields to editable profile state
      setProfile({
        first_name: (ext.first_name as string) ?? '',
        last_name: (ext.last_name as string) ?? '',
        contact_email: session.user.email ?? (ext.contact_email as string) ?? '',
        role_category: (ext.role_category as string) ?? '',
        years_experience: (ext.years_experience as string) ?? '',
        skills: Array.isArray(ext.skills) ? (ext.skills as string[]).slice(0, MAX_PRIMARY_SKILLS) : [],
        secondary_skills: [],
        what_you_want_next: ['New challenge'],
        work_preference: (ext.work_preference as string) ?? '',
        city: (ext.city as string) ?? '',
        country: (ext.country as string) ?? '',
        location_flexibility: (ext.location_flexibility as string) ?? '',
        requires_visa_sponsorship: typeof ext.requires_visa_sponsorship === 'boolean'
          ? ext.requires_visa_sponsorship as boolean
          : false,
        portfolio_url: (ext.portfolio_url as string) ?? '',
        github_url: (ext.github_url as string) ?? '',
        linkedin_url: (ext.linkedin_url as string) ?? '',
        extracted_projects: Array.isArray(ext.projects)
          ? (ext.projects as ImpactProject[]).slice(0, MAX_IMPACT_EXAMPLES)
          : [],
        domain_experience: [],
        scale_experience: normaliseScaleExperience(ext.largest_scale as string | null | undefined) ?? '',
        leadership_level: 'individual',
        trajectory_level: 'ic_only',
        extracted_experience_timeline: Array.isArray(ext.experience_timeline) && Array.isArray(ext.skills)
          ? syncPrimarySkillExperience(
              (ext.skills as string[]).slice(0, MAX_PRIMARY_SKILLS),
              ext.experience_timeline as Array<{ domain: string; years: number }>
            )
          : [],
      });

      if (discarded > 0) {
        setSkillsDiscardedCount(discarded);
      }

      setConfirmed(false);
      setStep('review');
    } catch (err) {
      console.error('[CVOnboarding] Upload error:', err);
      setExtractError('Failed to process CV. Please try again or fill the form manually.');
      setStep('upload');
    }
  }, []);

  // ---------------------------------------------------------------------------
  // Step 2: Submit confirmed profile
  // ---------------------------------------------------------------------------
  const handleSubmit = useCallback(async () => {
    if (!confirmed) return;
    setSubmitError(null);
    setStep('submitting');

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setSubmitError('Not authenticated.'); setStep('review'); return; }

      const res = await fetch(edgeFunctionUrl('profile-upsert'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          first_name: profile.first_name.trim(),
          last_name: profile.last_name.trim(),
          contact_email: session.user.email || profile.contact_email.trim() || '',
          role_category: profile.role_category,
          years_experience: profile.years_experience,
          skills: profile.skills.filter(Boolean),
          secondary_skills: profile.secondary_skills.filter(Boolean),
          what_you_want_next: profile.what_you_want_next.join(', '),
          work_preference: profile.work_preference,
          city: profile.city.trim(),
          country: profile.country.trim(),
          location_flexibility: profile.location_flexibility,
          requires_visa_sponsorship: profile.requires_visa_sponsorship,
          category_fields: {},
          extracted_projects: profile.extracted_projects
            .map((project) => ({
              description: project.description.trim(),
              scale: project.scale?.trim() || null,
            }))
            .filter((project) => project.description.length > 0),
          portfolio_url: profile.portfolio_url.trim() || null,
          github_url: profile.github_url.trim() || null,
          linkedin_url: profile.linkedin_url.trim() || null,
          domain_experience: profile.domain_experience
            .filter((entry) => entry.domain && Number.isFinite(entry.years))
            .map((entry) => ({ domain: entry.domain, years: Math.max(0, entry.years) })),
          scale_experience: profile.scale_experience || null,
          leadership_level: profile.leadership_level,
          trajectory_level: profile.trajectory_level,
          extracted_experience_timeline: profile.extracted_experience_timeline.filter((entry) => entry.domain.trim() && entry.years > 0),
        }),
      });

      const data = await res.json() as { error?: string };
      if (!res.ok) {
        setSubmitError(data.error ?? 'Failed to save profile. Please check all required fields.');
        setStep('review');
        return;
      }

      onComplete();
    } catch {
      setSubmitError('Network error. Please try again.');
      setStep('review');
    }
  }, [profile, confirmed, onComplete]);

  // ---------------------------------------------------------------------------
  // Field helpers
  // ---------------------------------------------------------------------------
  const setField = useCallback(<K extends keyof ExtractedProfile>(key: K, value: ExtractedProfile[K]) => {
    setProfile((prev) => ({ ...prev, [key]: value }));
  }, []);

  const toggleNextPreference = useCallback((value: string) => {
    setProfile((prev) => {
      const exists = prev.what_you_want_next.includes(value);
      if (exists) {
        return { ...prev, what_you_want_next: prev.what_you_want_next.filter((item) => item !== value) };
      }
      if (prev.what_you_want_next.length >= 5) return prev;
      return { ...prev, what_you_want_next: [...prev.what_you_want_next, value] };
    });
  }, []);

  const addPrimarySkill = useCallback((skill: string) => {
    setProfile((prev) => {
      if (prev.skills.includes(skill) || prev.skills.length >= MAX_PRIMARY_SKILLS) return prev;
      const nextSkills = [...prev.skills, skill];
      return {
        ...prev,
        skills: nextSkills,
        extracted_experience_timeline: syncPrimarySkillExperience(nextSkills, prev.extracted_experience_timeline),
      };
    });
  }, []);

  const removePrimarySkill = useCallback((skill: string) => {
    setProfile((prev) => {
      const nextSkills = prev.skills.filter((item) => item !== skill);
      return {
        ...prev,
        skills: nextSkills,
        extracted_experience_timeline: syncPrimarySkillExperience(nextSkills, prev.extracted_experience_timeline),
      };
    });
  }, []);

  const updatePrimarySkillYears = useCallback((skill: string, years: number) => {
    setProfile((prev) => ({
      ...prev,
      extracted_experience_timeline: syncPrimarySkillExperience(prev.skills, prev.extracted_experience_timeline).map((entry) => (
        entry.domain.toLowerCase() === skill.toLowerCase()
          ? { ...entry, years: Math.max(0, years) }
          : entry
      )),
    }));
  }, []);

  const updateDomainExperience = useCallback((index: number, patch: Partial<{ domain: string; years: number }>) => {
    setProfile((prev) => {
      const domainExperience = [...prev.domain_experience];
      domainExperience[index] = { ...domainExperience[index], ...patch };
      return { ...prev, domain_experience: domainExperience };
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Render: Step 1 — Upload
  // ---------------------------------------------------------------------------
  if (step === 'upload') {
    return (
      <View style={styles.uploadContainer}>
        <Text style={styles.heading} accessibilityRole="header">Build your profile</Text>
        <Text style={styles.subheading}>Upload your CV and we'll fill in your profile automatically.</Text>

        {extractError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{extractError}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          style={styles.uploadBtn}
          onPress={handleUpload}
          testID="cv-upload-button"
          accessibilityRole="button"
          accessibilityLabel="Upload CV PDF"
        >
          <Text style={styles.uploadBtnIcon}>📄</Text>
          <Text style={styles.uploadBtnText}>Upload CV (PDF)</Text>
          <Text style={styles.uploadBtnHint}>Skills, experience and projects extracted automatically</Text>
        </TouchableOpacity>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>or</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Requirement 24.10 — fill manually option */}
        <TouchableOpacity
          style={styles.manualBtn}
          onPress={onFillManually}
          testID="cv-fill-manually-button"
          accessibilityRole="button"
          accessibilityLabel="Fill profile manually"
        >
          <Text style={styles.manualBtnText}>Fill manually instead</Text>
        </TouchableOpacity>

        <Text style={styles.privacyNote}>
          Your CV is used to build your profile and improve match quality. The raw CV is never shared with hirers. Only structured extracted data is shown — no company names, no university names, no employment gaps.
        </Text>
      </View>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Processing
  // ---------------------------------------------------------------------------
  if (step === 'processing') {
    return (
      <View style={styles.uploadContainer}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Extracting CV data" />
        <Text style={styles.processingText}>Reading your CV…</Text>
        <Text style={styles.processingSubtext}>Extracting skills, experience and projects</Text>
      </View>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Submitting
  // ---------------------------------------------------------------------------
  if (step === 'submitting') {
    return (
      <View style={styles.uploadContainer}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Saving profile" />
        <Text style={styles.processingText}>Saving your profile…</Text>
      </View>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Step 2 — Review and edit
  // ---------------------------------------------------------------------------
  const canSubmit = confirmed &&
    profile.first_name.trim() &&
    profile.last_name.trim() &&
    profile.role_category &&
    profile.years_experience &&
    profile.skills.filter(Boolean).length >= 1 &&
    profile.what_you_want_next.length >= 1 &&
    profile.work_preference &&
    profile.city.trim() &&
    profile.country.trim() &&
    profile.location_flexibility;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.reviewContainer} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading} accessibilityRole="header">Review your profile</Text>
        <Text style={styles.subheading}>Check and edit the profile before saving.</Text>

        {submitError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{submitError}</Text>
          </View>
        ) : null}

        {/* Section 1: Personal */}
        <Text style={styles.sectionLabel}>Personal</Text>
        <Field label="First name *" value={profile.first_name} onChangeText={(v) => setField('first_name', v)} placeholder="Your first name" />
        <Field label="Last name *" value={profile.last_name} onChangeText={(v) => setField('last_name', v)} placeholder="Your last name" hint="Only revealed to hirers after a mutual match" />
        <Field label="Contact email *" value={profile.contact_email} onChangeText={() => undefined} placeholder="your@email.com" keyboardType="email-address" hint="Only revealed to hirers after a mutual match" editable={false} />

        {/* Section 2: Professional */}
        <Text style={styles.sectionLabel}>Professional</Text>
        <SegmentedPicker label="Role category *" value={profile.role_category} options={ROLE_CATEGORIES} onSelect={(v) => setField('role_category', v)} />
        <SegmentedPicker label="Years of experience *" value={profile.years_experience} options={YEARS_EXPERIENCE} onSelect={(v) => setField('years_experience', v)} />

        {skillsDiscardedCount > 0 && (
          <View style={styles.skillsDiscardedNote}>
            <Text style={styles.skillsDiscardedText}>
              {skillsDiscardedCount} skill{skillsDiscardedCount > 1 ? 's' : ''} from your CV were not recognised and have been removed. You can add them manually below.
            </Text>
          </View>
        )}
        <SkillSearchSection
          label="Primary skills"
          selected={profile.skills}
          options={canonicalSkills}
          max={MAX_PRIMARY_SKILLS}
          excluded={profile.secondary_skills}
          onAdd={addPrimarySkill}
          onRemove={removePrimarySkill}
          helper="Add up to 5 skills you are strongest in."
          required
          testIDPrefix="cv-primary-skills"
        />

        {profile.skills.length > 0 ? (
          <View style={[styles.fieldGroup, styles.skillYearsSection]}>
            <Text style={styles.label}>Years by primary skill</Text>
            <Text style={styles.hint}>Estimate how long you have worked with each primary skill.</Text>
            {profile.skills.map((skill) => {
              const years = getPrimarySkillYears(profile.extracted_experience_timeline, skill);
              return (
                <View key={skill} style={styles.skillYearsRow}>
                  <View style={styles.skillYearsName}>
                    <Text style={styles.label}>Skill</Text>
                    <TextInput
                      style={[styles.input, styles.readOnlyInput]}
                      value={skill}
                      editable={false}
                      accessibilityLabel={`Skill ${skill}`}
                    />
                  </View>
                  <View style={styles.skillYearsValue}>
                    <Text style={styles.label}>Years</Text>
                    <TextInput
                      style={styles.input}
                      value={years > 0 ? String(years) : ''}
                      onChangeText={(value) => updatePrimarySkillYears(skill, Number.parseFloat(value) || 0)}
                      placeholder="0"
                      placeholderTextColor="#9ca3af"
                      keyboardType="numeric"
                      accessibilityLabel={`Years with ${skill}`}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        <SkillSearchSection
          label="Secondary skills"
          selected={profile.secondary_skills}
          options={canonicalSkills}
          max={MAX_SECONDARY_SKILLS}
          excluded={profile.skills}
          onAdd={(skill) => setField('secondary_skills', [...profile.secondary_skills, skill])}
          onRemove={(skill) => setField('secondary_skills', profile.secondary_skills.filter((s) => s !== skill))}
          helper="Optional. Add other skills you can use comfortably."
          testIDPrefix="cv-secondary-skills"
        />

        <TagSelect
          label="What you want next"
          selected={profile.what_you_want_next}
          options={WHAT_YOU_WANT_OPTIONS}
          max={5}
          onToggle={toggleNextPreference}
          required
        />

        <SegmentedPicker label="Work preference *" value={profile.work_preference} options={WORK_PREFERENCES} onSelect={(v) => setField('work_preference', v)} />
        <SegmentedPicker label="Location flexibility *" value={profile.location_flexibility} options={LOCATION_FLEXIBILITY} onSelect={(v) => setField('location_flexibility', v)} />
        <Field label="City *" value={profile.city} onChangeText={(v) => setField('city', v)} placeholder="e.g. London" />
        <Field label="Country *" value={profile.country} onChangeText={(v) => setField('country', v)} placeholder="e.g. United Arab Emirates" />
        <TouchableOpacity
          style={styles.visaRow}
          onPress={() => setField('requires_visa_sponsorship', !profile.requires_visa_sponsorship)}
          accessibilityRole="checkbox"
          accessibilityLabel="Requires visa sponsorship"
          accessibilityState={{ checked: profile.requires_visa_sponsorship }}
        >
          <View style={[styles.checkbox, profile.requires_visa_sponsorship && styles.checkboxChecked]}>
            {profile.requires_visa_sponsorship ? <Text style={styles.checkboxTick}>✓</Text> : null}
          </View>
          <Text style={styles.visaLabel}>I require visa sponsorship</Text>
        </TouchableOpacity>

        <Text style={styles.sectionLabel}>Work background</Text>
        <SegmentedPicker label="Scale" value={profile.scale_experience} options={SCALE_OPTIONS.map((item) => item.value)} onSelect={(v) => setField('scale_experience', v)} />
        <SegmentedPicker label="Leadership level" value={profile.leadership_level} options={LEADERSHIP_LEVEL_OPTIONS.map((item) => item.value)} onSelect={(v) => setField('leadership_level', v)} />
        <SegmentedPicker label="Career trajectory" value={profile.trajectory_level} options={TRAJECTORY_LEVEL_OPTIONS.map((item) => item.value)} onSelect={(v) => setField('trajectory_level', v)} />

        <View style={styles.domainSection}>
          <View style={styles.domainHeaderRow}>
            <View style={styles.domainHeaderText}>
              <Text style={styles.label}>Domain experience</Text>
              <Text style={styles.hint}>Industries or product domains where you have hands-on experience.</Text>
            </View>
            {profile.domain_experience.length < MAX_DOMAIN_EXPERIENCE ? (
              <TouchableOpacity
                style={styles.addDomainBtn}
                onPress={() => setField('domain_experience', [...profile.domain_experience, { domain: 'saas', years: 1 }])}
                accessibilityRole="button"
                accessibilityLabel="Add domain"
              >
                <Text style={styles.addDomainText}>Add domain</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {profile.domain_experience.map((entry, index) => (
            <View key={index} style={styles.domainRow}>
              <SegmentedPicker
                label={`Domain ${index + 1}`}
                value={entry.domain}
                options={DOMAIN_OPTIONS.map((item) => item.value)}
                onSelect={(value) => updateDomainExperience(index, { domain: value })}
              />
              <Field
                label="Years"
                value={entry.years > 0 ? String(entry.years) : ''}
                onChangeText={(value) => updateDomainExperience(index, { years: Number.parseFloat(value) || 0 })}
                placeholder="0"
              />
              <TouchableOpacity
                style={styles.removeProjectBtn}
                onPress={() => setField('domain_experience', profile.domain_experience.filter((_, entryIndex) => entryIndex !== index))}
                accessibilityRole="button"
                accessibilityLabel={`Remove domain ${index + 1}`}
              >
                <Text style={styles.removeProjectText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        <ImpactExamplesEditor
          projects={profile.extracted_projects}
          onChange={(projects) => setField('extracted_projects', projects)}
          testIDPrefix="cv-impact"
        />

        <Text style={styles.sectionLabel}>Links</Text>
        <Field label="Portfolio URL" value={profile.portfolio_url} onChangeText={(v) => setField('portfolio_url', v)} placeholder="https://yoursite.com" keyboardType="url" />
        <Field label="GitHub URL" value={profile.github_url} onChangeText={(v) => setField('github_url', v)} placeholder="https://github.com/you" keyboardType="url" />
        <Field label="LinkedIn URL" value={profile.linkedin_url} onChangeText={(v) => setField('linkedin_url', v)} placeholder="https://linkedin.com/in/you" keyboardType="url" />

        {/* Confirmation checkbox — Requirement 24.6 */}
        <TouchableOpacity
          style={styles.confirmRow}
          onPress={() => setConfirmed((v) => !v)}
          testID="cv-confirm-checkbox"
          accessibilityRole="checkbox"
          accessibilityLabel="I confirm this information is accurate and represents my actual experience"
          accessibilityState={{ checked: confirmed }}
        >
          <View style={[styles.checkbox, confirmed && styles.checkboxChecked]}>
            {confirmed ? <Text style={styles.checkboxTick}>✓</Text> : null}
          </View>
          <Text style={styles.confirmText}>
            I confirm this information is accurate and represents my actual experience.
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.submitBtn, canSubmit && styles.submitBtnActive, !canSubmit && styles.submitBtnDisabled]}
          onPress={handleSubmit}
          disabled={!canSubmit}
          testID="cv-save-profile-button"
          accessibilityRole="button"
          accessibilityLabel="Save profile"
          accessibilityState={{ disabled: !canSubmit }}
        >
          <Text style={styles.submitBtnText}>
            {!confirmed ? 'Tick the checkbox to save' : 'Save profile'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.reuploadBtn}
          onPress={() => { setStep('upload'); setExtractError(null); }}
          accessibilityRole="button"
          accessibilityLabel="Re-upload CV"
        >
          <Text style={styles.reuploadBtnText}>Re-upload CV</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const BRAND = '#111827';
const ACCENT = '#2563eb';

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#fff' },
  uploadContainer: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 32, paddingVertical: 48, backgroundColor: '#fff',
  },
  reviewContainer: { paddingHorizontal: 24, paddingTop: 56, paddingBottom: 48 },
  heading: { fontSize: 24, fontWeight: '700', color: BRAND, marginBottom: 8, textAlign: 'center' },
  subheading: { fontSize: 14, color: '#6b7280', marginBottom: 32, textAlign: 'center', lineHeight: 20 },
  // Upload step
  uploadBtn: {
    width: '100%', borderWidth: 2, borderColor: ACCENT, borderRadius: 12,
    borderStyle: 'dashed', padding: 28, alignItems: 'center', backgroundColor: '#eff6ff', marginBottom: 24,
  },
  uploadBtnIcon: { fontSize: 40, marginBottom: 8 },
  uploadBtnText: { fontSize: 17, fontWeight: '700', color: ACCENT, marginBottom: 4 },
  uploadBtnHint: { fontSize: 13, color: '#6b7280', textAlign: 'center' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', width: '100%', marginBottom: 20 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#e5e7eb' },
  dividerText: { fontSize: 13, color: '#9ca3af', marginHorizontal: 12 },
  manualBtn: { width: '100%', borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingVertical: 14, alignItems: 'center', marginBottom: 24 },
  manualBtnText: { fontSize: 15, fontWeight: '600', color: BRAND },
  privacyNote: { fontSize: 12, color: '#9ca3af', textAlign: 'center', lineHeight: 18 },
  errorBanner: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 8, padding: 12, marginBottom: 16, width: '100%' },
  errorBannerText: { color: '#dc2626', fontSize: 14 },
  // Processing
  processingText: { fontSize: 18, fontWeight: '600', color: BRAND, marginTop: 20, textAlign: 'center' },
  processingSubtext: { fontSize: 14, color: '#6b7280', marginTop: 8, textAlign: 'center' },
  // Review step
  sectionLabel: { fontSize: 16, fontWeight: '700', color: BRAND, marginTop: 24, marginBottom: 12, borderBottomWidth: 1, borderBottomColor: '#f3f4f6', paddingBottom: 8 },
  fieldGroup: { marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '500', color: BRAND, marginBottom: 4 },
  hint: { fontSize: 12, color: '#9ca3af', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: BRAND, backgroundColor: '#fff' },
  // Segmented picker
  segmentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  segment: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff' },
  segmentActive: { backgroundColor: ACCENT, borderColor: ACCENT },
  segmentText: { fontSize: 13, color: BRAND },
  segmentTextActive: { color: '#fff', fontWeight: '600' },
  tagGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff' },
  tagActive: { backgroundColor: ACCENT, borderColor: ACCENT },
  tagDisabled: { opacity: 0.4 },
  tagText: { fontSize: 13, color: BRAND },
  tagTextActive: { color: '#fff', fontWeight: '600' },
  visaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, paddingVertical: 4 },
  visaLabel: { fontSize: 14, color: BRAND, flex: 1 },
  // Skills
  skillRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 },
  skillInput: { flex: 1, marginBottom: 0 },
  removeSkillBtn: { padding: 8 },
  removeSkillBtnText: { fontSize: 14, color: '#dc2626' },
  addSkillBtn: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingVertical: 10, alignItems: 'center', borderStyle: 'dashed' },
  addSkillBtnText: { fontSize: 14, color: '#6b7280' },
  skillDropdown: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, backgroundColor: '#fff', marginTop: 4, maxHeight: 200, overflow: 'hidden' },
  skillDropdownItem: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  skillDropdownItemText: { fontSize: 14, color: '#111827' },
  skillDropdownEmpty: { padding: 12, fontSize: 13, color: '#9ca3af', textAlign: 'center' },
  selectedSkillGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  selectedSkill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#eff6ff', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  selectedSkillText: { fontSize: 13, color: '#1d4ed8', fontWeight: '600' },
  selectedSkillRemove: { fontSize: 14, color: '#1d4ed8', fontWeight: '700' },
  skillsDiscardedNote: { backgroundColor: '#fef3c7', borderRadius: 6, padding: 10, marginBottom: 10 },
  skillsDiscardedText: { fontSize: 13, color: '#92400e', lineHeight: 18 },
  skillYearsSection: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 12, backgroundColor: '#f9fafb' },
  skillYearsRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  skillYearsName: { flex: 1.4 },
  skillYearsValue: { flex: 0.8 },
  readOnlyInput: { backgroundColor: '#f3f4f6', color: '#4b5563' },
  domainSection: { marginBottom: 16 },
  domainHeaderRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8 },
  domainHeaderText: { flex: 1 },
  addDomainBtn: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#fff' },
  addDomainText: { fontSize: 13, color: BRAND, fontWeight: '600' },
  domainRow: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 10, marginBottom: 10, backgroundColor: '#fff' },
  // Projects
  projectEditCard: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 12, marginBottom: 8, backgroundColor: '#f9fafb' },
  projectCard: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 12, marginBottom: 8, backgroundColor: '#f9fafb' },
  projectDesc: { fontSize: 14, color: BRAND, marginBottom: 4 },
  projectScale: { fontSize: 12, color: ACCENT, fontWeight: '600' },
  removeProjectBtn: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 4 },
  removeProjectText: { fontSize: 13, color: '#dc2626', fontWeight: '600' },
  addProjectBtn: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, borderStyle: 'dashed', paddingVertical: 12, alignItems: 'center', marginTop: 8 },
  addProjectText: { fontSize: 14, color: '#6b7280', fontWeight: '600' },
  extractedScaleBox: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 8, padding: 12, backgroundColor: '#f9fafb', marginBottom: 12 },
  scaleExperienceText: { fontSize: 14, color: BRAND, lineHeight: 20 },
  // Timeline
  timelineRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  timelineDomain: { fontSize: 14, color: BRAND },
  timelineYears: { fontSize: 14, color: '#6b7280', fontWeight: '600' },
  // Confirmation
  confirmRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 24, marginBottom: 20, padding: 16, backgroundColor: '#f9fafb', borderRadius: 8, borderWidth: 1, borderColor: '#e5e7eb' },
  checkbox: { width: 22, height: 22, borderRadius: 4, borderWidth: 2, borderColor: '#d1d5db', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
  checkboxChecked: { backgroundColor: ACCENT, borderColor: ACCENT },
  checkboxTick: { color: '#fff', fontSize: 13, fontWeight: '700' },
  confirmText: { flex: 1, fontSize: 14, color: BRAND, lineHeight: 20 },
  // Submit
  submitBtn: { backgroundColor: '#d1d5db', borderRadius: 8, paddingVertical: 14, alignItems: 'center', marginBottom: 12 },
  submitBtnActive: { backgroundColor: ACCENT },
  submitBtnDisabled: { backgroundColor: '#d1d5db' },
  submitBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  reuploadBtn: { alignItems: 'center', paddingVertical: 12 },
  reuploadBtnText: { fontSize: 14, color: '#6b7280' },
});
