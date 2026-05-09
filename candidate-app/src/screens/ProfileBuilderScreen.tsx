/**
 * ProfileBuilderScreen — structured profile form for candidates.
 * No free text, no demographic fields. Requirements: 2.1–2.8, 16.1
 */
import React, { useState, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, ActivityIndicator, Platform, KeyboardAvoidingView, Alert,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { supabase, edgeFunctionUrl } from '../lib/supabase';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const ROLE_CATEGORIES = ['Engineering','Design','Product','Marketing','Operations','Finance','Other'] as const;
type RoleCategory = typeof ROLE_CATEGORIES[number];

const YEARS_EXPERIENCE = ['0-2','3-5','6-10','10+'] as const;
const WORK_PREFERENCES = ['Remote','Hybrid','On-site'] as const;
const LOCATION_FLEXIBILITY = [
  'city_only',
  'same_country',
  'same_region',
  'anywhere',
] as const;

// ALL_SKILLS is now fetched from the skills table — see useEffect in ProfileBuilderScreen

const WHAT_YOU_WANT_OPTIONS = [
  'New challenge','More seniority','Remote work','Better pay',
  'Career change','Startup','Scale-up','Enterprise','Work-life balance',
  'Technical depth','People management','International exposure',
];

const CATEGORY_FIELDS: Record<RoleCategory, Array<{ key: string; label: string; options: string[] }>> = {
  Engineering: [
    { key: 'strongest_area', label: 'Strongest area', options: ['Frontend','Backend','Full-stack','Mobile','DevOps','Data','ML/AI'] },
    { key: 'primary_language', label: 'Primary language', options: ['TypeScript','Python','Go','Java','Rust','C++','Ruby','Other'] },
    { key: 'last_role_type', label: 'Last role type', options: ['IC','Tech Lead','Engineering Manager','Founder'] },
  ],
  Design: [
    { key: 'design_tools', label: 'Primary tool', options: ['Figma','Sketch','Adobe XD','Framer','Other'] },
    { key: 'specialisation', label: 'Specialisation', options: ['UX','UI','Product Design','Brand','Motion'] },
  ],
  Product: [
    { key: 'product_type', label: 'Product type', options: ['B2B','B2C','Platform','Internal Tools','Marketplace'] },
    { key: 'methodology', label: 'Methodology', options: ['Agile','Shape Up','Kanban','Scrum','Other'] },
  ],
  Marketing: [
    { key: 'channel_focus', label: 'Channel focus', options: ['Content','Paid','SEO','Social','Email','Brand','Other'] },
    { key: 'b2b_or_b2c', label: 'B2B or B2C', options: ['B2B','B2C','Both'] },
  ],
  Operations: [
    { key: 'ops_type', label: 'Ops type', options: ['Finance Ops','HR Ops','RevOps','General Ops','Legal Ops'] },
    { key: 'tools', label: 'Primary tools', options: ['Notion','Jira','Asana','Monday','Salesforce','Other'] },
  ],
  Finance: [
    { key: 'finance_type', label: 'Finance type', options: ['FP&A','Accounting','VC','PE','Corp Dev','Other'] },
    { key: 'stage_experience', label: 'Stage experience', options: ['Seed','Series A','Series B','Growth','Public'] },
  ],
  Other: [],
};

function displayOption(value: string): string {
  switch (value) {
    case 'city_only': return 'City only';
    case 'same_country': return 'Same country';
    case 'same_region': return 'Same region';
    case 'anywhere': return 'Anywhere';
    default: return value;
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface ProfileForm {
  first_name: string;
  last_name: string;
  contact_email: string;
  role_category: RoleCategory | '';
  years_experience: string;
  skills: string[];
  what_you_want_next: string[];
  work_preference: string;
  city: string;
  country: string;
  location_flexibility: string;
  requires_visa_sponsorship: boolean;
  category_fields: Record<string, string>;
  portfolio_url: string;
  github_url: string;
  linkedin_url: string;
}

type FormErrors = Partial<Record<keyof ProfileForm | 'general', string>>;

interface Props {
  onComplete?: () => void;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------
function DropdownField({
  label, value, options, onSelect, error, required,
}: {
  label: string; value: string; options: readonly string[] | string[];
  onSelect: (v: string) => void; error?: string; required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}{required ? ' *' : ''}</Text>
      <TouchableOpacity
        style={[styles.dropdown, error ? styles.inputError : null]}
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value || 'Select'}`}
        accessibilityHint={`Tap to ${open ? 'close' : 'open'} ${label} options`}
      >
        <Text style={value ? styles.dropdownValue : styles.dropdownPlaceholder}>
          {value ? displayOption(value) : `Select ${label.toLowerCase()}`}
        </Text>
        <Text style={styles.dropdownChevron}>{open ? '▲' : '▼'}</Text>
      </TouchableOpacity>
      {open && (
        <View style={styles.dropdownMenu}>
          {options.map((opt) => (
            <TouchableOpacity
              key={opt}
              style={[styles.dropdownItem, value === opt && styles.dropdownItemSelected]}
              onPress={() => { onSelect(opt); setOpen(false); }}
              accessibilityRole="menuitem"
              accessibilityLabel={opt}
              accessibilityState={{ selected: value === opt }}
            >
              <Text style={[styles.dropdownItemText, value === opt && styles.dropdownItemTextSelected]}>
                {displayOption(opt)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {error ? <Text style={styles.fieldError} accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}

function TagSelect({
  label, selected, options, onToggle, max, error, required, helperNote,
}: {
  label: string; selected: string[]; options: string[];
  onToggle: (v: string) => void; max: number; error?: string; required?: boolean;
  helperNote?: string;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}{required ? ' *' : ''} <Text style={styles.labelHint}>(max {max})</Text></Text>
      {helperNote ? <Text style={styles.labelHint}>{helperNote}</Text> : null}
      <View style={styles.tagGrid}>
        {options.map((opt) => {
          const active = selected.includes(opt);
          const disabled = !active && selected.length >= max;
          return (
            <TouchableOpacity
              key={opt}
              style={[styles.tag, active && styles.tagActive, disabled && styles.tagDisabled]}
              onPress={() => !disabled && onToggle(opt)}
              disabled={disabled}
              accessibilityRole="checkbox"
              accessibilityLabel={opt}
              accessibilityState={{ checked: active, disabled }}
            >
              <Text style={[styles.tagText, active && styles.tagTextActive]}>{opt}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {error ? <Text style={styles.fieldError} accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// ProfileBuilderScreen
// ---------------------------------------------------------------------------
export default function ProfileBuilderScreen({ onComplete }: Props): React.JSX.Element {
  const [form, setForm] = useState<ProfileForm>({
    first_name: '', last_name: '', contact_email: '',
    role_category: '', years_experience: '',
    skills: [], what_you_want_next: [], work_preference: '',
    city: '', country: '', location_flexibility: '', requires_visa_sponsorship: false,
    category_fields: {},
    portfolio_url: '', github_url: '', linkedin_url: '',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(false);
  const [allSkills, setAllSkills] = useState<string[]>([]);

  // CV extraction state — separate from the main form, never blocks submission
  const [cvUploading, setCvUploading] = useState(false);
  const [cvExtracted, setCvExtracted] = useState<{
    skills: string[];
    projects: Array<{ description: string; scale: string | null }>;
    experience_timeline: Array<{ domain: string; years: number }>;
    largest_scale: string | null;
    cv_version: number;
    cv_cooldown_until: string | null;
  } | null>(null);

  // Pre-fill contact email from auth session and load existing profile
  React.useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) return;

      // Fetch canonical skills from DB — Requirement 25.5
      const { data: skillRows } = await supabase
        .from('skills')
        .select('name')
        .order('name');
      if (skillRows) {
        setAllSkills(skillRows.map((s: { name: string }) => s.name));
      }

      // Load existing profile if it exists
      const { data: candidate } = await supabase
        .from('candidates')
        .select('first_name,role_category,years_experience,skills,what_you_want_next,work_preference,city,country,location_flexibility,requires_visa_sponsorship,category_fields,portfolio_url,github_url,linkedin_url')
        .eq('auth_user_id', session.user.id)
        .single();

      const { data: identity } = await supabase
        .from('candidate_identity')
        .select('last_name,contact_email')
        .eq('candidate_id', (await supabase.from('candidates').select('id').eq('auth_user_id', session.user.id).single()).data?.id ?? '')
        .single();

      setForm((prev) => ({
        ...prev,
        first_name: candidate?.first_name ?? prev.first_name,
        last_name: identity?.last_name ?? prev.last_name,
        contact_email: identity?.contact_email ?? session.user.email ?? prev.contact_email,
        role_category: (candidate?.role_category as RoleCategory) ?? prev.role_category,
        years_experience: candidate?.years_experience ?? prev.years_experience,
        skills: candidate?.skills ?? prev.skills,
        what_you_want_next: candidate?.what_you_want_next
          ? candidate.what_you_want_next.split(', ').filter(Boolean)
          : prev.what_you_want_next,
        work_preference: candidate?.work_preference ?? prev.work_preference,
        city: candidate?.city ?? prev.city,
        country: candidate?.country ?? prev.country,
        location_flexibility: candidate?.location_flexibility ?? prev.location_flexibility,
        requires_visa_sponsorship: candidate?.requires_visa_sponsorship ?? prev.requires_visa_sponsorship,
        category_fields: (candidate?.category_fields as Record<string, string>) ?? prev.category_fields,
        portfolio_url: candidate?.portfolio_url ?? prev.portfolio_url,
        github_url: candidate?.github_url ?? prev.github_url,
        linkedin_url: candidate?.linkedin_url ?? prev.linkedin_url,
      }));
    });
  }, []);

  const setField = useCallback(<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined, general: undefined }));
  }, []);

  const toggleTag = useCallback((key: 'skills' | 'what_you_want_next', value: string, max: number) => {
    setForm((prev) => {
      const arr = prev[key] as string[];
      const next = arr.includes(value)
        ? arr.filter((v) => v !== value)
        : arr.length < max ? [...arr, value] : arr;
      return { ...prev, [key]: next };
    });
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }, []);

  const setCategoryField = useCallback((key: string, value: string) => {
    setForm((prev) => ({ ...prev, category_fields: { ...prev.category_fields, [key]: value } }));
  }, []);

  const handleCategoryChange = useCallback((cat: RoleCategory) => {
    setField('role_category', cat);
    setForm((prev) => ({ ...prev, category_fields: {} }));
  }, [setField]);

  // ---------------------------------------------------------------------------
  // CV upload handler — Requirement 23.1, 23.2, 23.8
  // ---------------------------------------------------------------------------
  const handleCVUpload = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      console.log('[CV] Selected file:', asset.name, 'size:', asset.size);

      setCvUploading(true);
      setCvExtracted(null);

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { Alert.alert('Error', 'Not authenticated.'); setCvUploading(false); return; }

      const formData = new FormData();
      formData.append('cv', {
        uri: asset.uri,
        name: asset.name,
        type: 'application/pdf',
      } as unknown as Blob);

      console.log('[CV] Uploading to cv-extract...');
      const res = await fetch(edgeFunctionUrl('cv-extract'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: formData,
      });

      const data = await res.json() as {
        extracted?: {
          skills: string[];
          projects: Array<{ description: string; scale: string | null }>;
          experience_timeline: Array<{ domain: string; years: number }>;
          largest_scale: string | null;
        };
        cv_version?: number;
        cv_cooldown_until?: string | null;
        error?: string;
      };

      console.log('[CV] Response status:', res.status, '| keys:', Object.keys(data));

      if (!res.ok || !data.extracted) {
        Alert.alert('Extraction failed', data.error ?? 'Could not extract data from CV. Please try again.');
        return;
      }

      setCvExtracted({
        ...data.extracted,
        cv_version: data.cv_version ?? 1,
        cv_cooldown_until: data.cv_cooldown_until ?? null,
      });

      // Pre-populate skills from extracted data (up to 5, candidate can adjust)
      const extractedSkills = data.extracted.skills.slice(0, 5);
      if (extractedSkills.length > 0) {
        setForm((prev) => ({ ...prev, skills: extractedSkills }));
      }

      console.log('[CV] Extraction complete. Skills pre-populated:', extractedSkills);
    } catch (err) {
      console.error('[CV] Upload error:', err);
      Alert.alert('Error', 'Failed to process CV. Please try again.');
    } finally {
      setCvUploading(false);
    }
  }, []);

  function validate(): FormErrors {
    const e: FormErrors = {};
    if (!form.first_name.trim()) e.first_name = 'First name is required.';
    if (!form.last_name.trim()) e.last_name = 'Last name is required.';
    if (!form.contact_email.trim()) e.contact_email = 'Contact email is required.';
    if (!form.role_category) e.role_category = 'Role category is required.';
    if (!form.years_experience) e.years_experience = 'Years of experience is required.';
    if (form.skills.length === 0) e.skills = 'Select at least 1 skill.';
    if (form.what_you_want_next.length === 0) e.what_you_want_next = 'Select at least 1 preference.';
    if (!form.work_preference) e.work_preference = 'Work preference is required.';
    if (!form.city.trim()) e.city = 'City is required.';
    if (!form.country.trim()) e.country = 'Country is required.';
    if (!form.location_flexibility) e.location_flexibility = 'Location flexibility is required.';
    return e;
  }

  const handleSubmit = useCallback(async () => {
    const errs = validate();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }

    // Check for active applications — show mid-application notice (Requirement 31.7)
    const { data: { session: checkSession } } = await supabase.auth.getSession();
    if (checkSession) {
      const { data: candidateRow } = await supabase
        .from('candidates').select('id').eq('auth_user_id', checkSession.user.id).single();
      if (candidateRow) {
        const { count } = await supabase
          .from('applications').select('id', { count: 'exact', head: true })
          .eq('candidate_id', candidateRow.id).eq('status', 'pending');
        if ((count ?? 0) > 0) {
          Alert.alert(
            'Profile update',
            'Your profile has been updated. This will apply to new applications only. Your existing applications are unaffected.',
            [{ text: 'OK', onPress: () => doSubmit() }]
          );
          return;
        }
      }
    }
    doSubmit();
  }, [form, onComplete]);

  const doSubmit = useCallback(async () => {

    setLoading(true);
    setErrors({});
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setErrors({ general: 'Not authenticated.' }); return; }

      // Pre-fill contact_email from session if not set
      const contactEmail = form.contact_email.trim() || session.user.email || '';

      const res = await fetch(edgeFunctionUrl('profile-upsert'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          contact_email: contactEmail,
          role_category: form.role_category,
          years_experience: form.years_experience,
          skills: form.skills,
          what_you_want_next: form.what_you_want_next.join(', '),
          work_preference: form.work_preference,
          city: form.city.trim(),
          country: form.country.trim(),
          location_flexibility: form.location_flexibility,
          requires_visa_sponsorship: form.requires_visa_sponsorship,
          category_fields: form.category_fields,
          portfolio_url: form.portfolio_url.trim() || null,
          github_url: form.github_url.trim() || null,
          linkedin_url: form.linkedin_url.trim() || null,
        }),
      });

      const data = await res.json() as { error?: string; message?: string };
      if (!res.ok) {
        const errMsg = data.error ?? data.message ?? `Server error ${res.status}`;
        console.error('profile-upsert failed:', res.status, errMsg);
        setErrors({ general: errMsg });
        return;
      }
      onComplete?.();
    } catch {
      setErrors({ general: 'Network error. Please try again.' });
    } finally {
      setLoading(false);
    }
  }, [form, onComplete]);

  const catFields = form.role_category ? CATEGORY_FIELDS[form.role_category as RoleCategory] : [];

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading} accessibilityRole="header">Tell us who you actually are.</Text>
        <Text style={styles.subheading}>Not who you think they want to see.</Text>

        {/* Sign out link for users who landed here by mistake */}
        <TouchableOpacity
          onPress={async () => { await supabase.auth.signOut(); }}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          style={{ alignSelf: 'flex-end', marginBottom: 8 }}
        >
          <Text style={{ fontSize: 13, color: '#9ca3af' }}>Sign out</Text>
        </TouchableOpacity>

        {errors.general ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{errors.general}</Text>
          </View>
        ) : null}

        {/* First name */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>First name *</Text>
          <TextInput
            style={[styles.input, errors.first_name ? styles.inputError : null]}
            value={form.first_name}
            onChangeText={(v) => setField('first_name', v)}
            placeholder="Your first name"
            placeholderTextColor="#9ca3af"
            autoCapitalize="words"
            accessibilityLabel="First name"
          />
          {errors.first_name ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.first_name}</Text> : null}
        </View>

        {/* Last name — stored in candidate_identity, never shown to hirers until match */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Last name *</Text>
          <Text style={styles.labelHint}>Only revealed to hirers after a mutual match</Text>
          <TextInput
            style={[styles.input, errors.last_name ? styles.inputError : null]}
            value={form.last_name}
            onChangeText={(v) => setField('last_name', v)}
            placeholder="Your last name"
            placeholderTextColor="#9ca3af"
            autoCapitalize="words"
            accessibilityLabel="Last name"
          />
          {errors.last_name ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.last_name}</Text> : null}
        </View>

        {/* Contact email — stored in candidate_identity, never shown to hirers until match */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Contact email *</Text>
          <Text style={styles.labelHint}>Only revealed to hirers after a mutual match</Text>
          <TextInput
            style={[styles.input, errors.contact_email ? styles.inputError : null]}
            value={form.contact_email}
            onChangeText={(v) => setField('contact_email', v)}
            placeholder="your@email.com"
            placeholderTextColor="#9ca3af"
            autoCapitalize="none"
            keyboardType="email-address"
            accessibilityLabel="Contact email"
          />
          {errors.contact_email ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.contact_email}</Text> : null}
        </View>

        <DropdownField
          label="Role category" value={form.role_category}
          options={ROLE_CATEGORIES} onSelect={(v) => handleCategoryChange(v as RoleCategory)}
          error={errors.role_category} required
        />

        <DropdownField
          label="Years of experience" value={form.years_experience}
          options={YEARS_EXPERIENCE} onSelect={(v) => setField('years_experience', v)}
          error={errors.years_experience} required
        />

        {/* Category-specific fields */}
        {catFields.map((cf) => (
          <DropdownField
            key={cf.key}
            label={cf.label}
            value={form.category_fields[cf.key] ?? ''}
            options={cf.options}
            onSelect={(v) => setCategoryField(cf.key, v)}
          />
        ))}

        <TagSelect
          label="Top skills" selected={form.skills}
          options={allSkills} onToggle={(v) => toggleTag('skills', v, 5)}
          max={5} error={errors.skills} required
          helperNote="Pick what you are genuinely good at. Not what sounds impressive."
        />

        <TagSelect
          label="What you want next" selected={form.what_you_want_next}
          options={WHAT_YOU_WANT_OPTIONS} onToggle={(v) => toggleTag('what_you_want_next', v, 5)}
          max={5} error={errors.what_you_want_next} required
        />

        <DropdownField
          label="Work preference" value={form.work_preference}
          options={WORK_PREFERENCES} onSelect={(v) => setField('work_preference', v)}
          error={errors.work_preference} required
        />

        {/* City */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>City *</Text>
          <TextInput
            style={[styles.input, errors.city ? styles.inputError : null]}
            value={form.city}
            onChangeText={(v) => setField('city', v)}
            placeholder="e.g. London"
            placeholderTextColor="#9ca3af"
            autoCapitalize="words"
            accessibilityLabel="City"
          />
          {errors.city ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.city}</Text> : null}
        </View>

        {/* Country */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Country *</Text>
          <TextInput
            style={[styles.input, errors.country ? styles.inputError : null]}
            value={form.country}
            onChangeText={(v) => setField('country', v)}
            placeholder="e.g. United Arab Emirates"
            placeholderTextColor="#9ca3af"
            autoCapitalize="words"
            accessibilityLabel="Country"
          />
          {errors.country ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.country}</Text> : null}
        </View>

        <DropdownField
          label="Location flexibility" value={form.location_flexibility}
          options={LOCATION_FLEXIBILITY} onSelect={(v) => setField('location_flexibility', v)}
          error={errors.location_flexibility} required
        />

        <TouchableOpacity
          style={styles.checkboxRow}
          onPress={() => setField('requires_visa_sponsorship', !form.requires_visa_sponsorship)}
          accessibilityRole="checkbox"
          accessibilityLabel="Requires visa sponsorship"
          accessibilityState={{ checked: form.requires_visa_sponsorship }}
        >
          <View style={[styles.checkbox, form.requires_visa_sponsorship && styles.checkboxChecked]}>
            {form.requires_visa_sponsorship ? <Text style={styles.checkboxTick}>✓</Text> : null}
          </View>
          <Text style={styles.checkboxLabel}>I require visa sponsorship</Text>
        </TouchableOpacity>

        {/* Optional links */}
        <Text style={styles.sectionLabel}>Links (optional)</Text>
        {[
          { key: 'portfolio_url' as const, label: 'Portfolio URL', placeholder: 'https://yoursite.com' },
          { key: 'github_url' as const, label: 'GitHub URL', placeholder: 'https://github.com/you' },
          { key: 'linkedin_url' as const, label: 'LinkedIn URL', placeholder: 'https://linkedin.com/in/you' },
        ].map(({ key, label, placeholder }) => (
          <View key={key} style={styles.fieldGroup}>
            <Text style={styles.label}>{label}</Text>
            <TextInput
              style={styles.input}
              value={form[key]}
              onChangeText={(v) => setField(key, v)}
              placeholder={placeholder}
              placeholderTextColor="#9ca3af"
              autoCapitalize="none"
              keyboardType="url"
              accessibilityLabel={label}
            />
          </View>
        ))}

        {/* CV Upload — Requirement 23.1, 23.8 */}
        <View style={styles.cvSection}>
          <Text style={styles.sectionLabel}>Auto-fill from CV (optional)</Text>
          <Text style={styles.cvHint}>
            Upload a PDF and we'll extract your skills and projects. No CV is stored — only the extracted data.
          </Text>

          <TouchableOpacity
            style={[styles.cvUploadBtn, cvUploading && styles.buttonDisabled]}
            onPress={handleCVUpload}
            disabled={cvUploading}
            accessibilityRole="button"
            accessibilityLabel="Upload CV PDF"
            accessibilityState={{ disabled: cvUploading, busy: cvUploading }}
          >
            {cvUploading
              ? <><ActivityIndicator color={ACCENT} size="small" /><Text style={styles.cvUploadBtnText}>  Extracting…</Text></>
              : <Text style={styles.cvUploadBtnText}>📄  Upload CV (PDF)</Text>}
          </TouchableOpacity>

          {/* Extracted data preview — Requirement 23.8 */}
          {cvExtracted && (
            <View style={styles.cvPreview}>
              <Text style={styles.cvPreviewTitle}>✓ Extracted from CV — review and adjust above</Text>

              {cvExtracted.skills.length > 0 && (
                <View style={styles.cvPreviewSection}>
                  <Text style={styles.cvPreviewLabel}>Skills pre-filled</Text>
                  <Text style={styles.cvPreviewValue}>{cvExtracted.skills.join(', ')}</Text>
                </View>
              )}

              {cvExtracted.largest_scale && (
                <View style={styles.cvPreviewSection}>
                  <Text style={styles.cvPreviewLabel}>Largest system built</Text>
                  <Text style={styles.cvPreviewValue}>{cvExtracted.largest_scale}</Text>
                </View>
              )}

              {cvExtracted.projects.length > 0 && (
                <View style={styles.cvPreviewSection}>
                  <Text style={styles.cvPreviewLabel}>Projects ({cvExtracted.projects.length})</Text>
                  {cvExtracted.projects.slice(0, 3).map((p, i) => (
                    <Text key={i} style={styles.cvPreviewValue}>
                      • {p.description}{p.scale ? ` (${p.scale})` : ''}
                    </Text>
                  ))}
                </View>
              )}

              {cvExtracted.experience_timeline.length > 0 && (
                <View style={styles.cvPreviewSection}>
                  <Text style={styles.cvPreviewLabel}>Experience timeline</Text>
                  {cvExtracted.experience_timeline.map((e, i) => (
                    <Text key={i} style={styles.cvPreviewValue}>• {e.domain}: {e.years}y</Text>
                  ))}
                </View>
              )}

              {cvExtracted.cv_cooldown_until && (
                <Text style={styles.cvCooldownNote}>
                  Profile update cooldown active until {new Date(cvExtracted.cv_cooldown_until).toLocaleDateString()}.
                  You won't appear in new role queues until then.
                </Text>
              )}
            </View>
          )}
        </View>

        <TouchableOpacity
          style={[styles.submitButton, loading && styles.buttonDisabled]}
          onPress={handleSubmit}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Save profile"
          accessibilityState={{ disabled: loading, busy: loading }}
        >
          {loading
            ? <ActivityIndicator color="#fff" accessibilityLabel="Saving" />
            : <Text style={styles.submitButtonText}>Save Profile</Text>}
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
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 56, paddingBottom: 48 },
  heading: { fontSize: 24, fontWeight: '700', color: BRAND, marginBottom: 4 },
  subheading: { fontSize: 14, color: '#6b7280', marginBottom: 28 },
  sectionLabel: { fontSize: 16, fontWeight: '600', color: BRAND, marginTop: 8, marginBottom: 12 },
  fieldGroup: { marginBottom: 18 },
  label: { fontSize: 14, fontWeight: '500', color: BRAND, marginBottom: 4 },
  labelHint: { fontSize: 12, color: '#9ca3af', fontWeight: '400', marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: BRAND, backgroundColor: '#fff',
  },
  inputError: { borderColor: '#dc2626' },
  fieldError: { color: '#dc2626', fontSize: 13, marginTop: 4 },
  errorBanner: {
    backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca',
    borderRadius: 8, padding: 12, marginBottom: 16,
  },
  errorBannerText: { color: '#dc2626', fontSize: 14 },
  // Dropdown
  dropdown: {
    borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row',
    justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff',
  },
  dropdownValue: { fontSize: 16, color: BRAND },
  dropdownPlaceholder: { fontSize: 16, color: '#9ca3af' },
  dropdownChevron: { fontSize: 12, color: '#6b7280' },
  dropdownMenu: {
    borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8,
    marginTop: 4, backgroundColor: '#fff', overflow: 'hidden',
  },
  dropdownItem: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  dropdownItemSelected: { backgroundColor: '#eff6ff' },
  dropdownItemText: { fontSize: 15, color: BRAND },
  dropdownItemTextSelected: { color: ACCENT, fontWeight: '600' },
  // Tags
  tagGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
    borderWidth: 1, borderColor: '#d1d5db', backgroundColor: '#fff',
  },
  tagActive: { backgroundColor: ACCENT, borderColor: ACCENT },
  tagDisabled: { opacity: 0.4 },
  tagText: { fontSize: 13, color: BRAND },
  tagTextActive: { color: '#fff', fontWeight: '600' },
  checkboxRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginBottom: 18, paddingVertical: 4,
  },
  checkbox: {
    width: 22, height: 22, borderRadius: 4, borderWidth: 2,
    borderColor: '#d1d5db', alignItems: 'center', justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: ACCENT, borderColor: ACCENT },
  checkboxTick: { color: '#fff', fontSize: 13, fontWeight: '700' },
  checkboxLabel: { fontSize: 14, color: BRAND, flex: 1 },
  // Submit
  submitButton: {
    backgroundColor: BRAND, borderRadius: 8, paddingVertical: 14,
    alignItems: 'center', marginTop: 24, minHeight: 50, justifyContent: 'center',
  },
  submitButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  buttonDisabled: { opacity: 0.6 },
  // CV upload
  cvSection: { marginTop: 8, marginBottom: 8 },
  cvHint: { fontSize: 13, color: '#6b7280', marginBottom: 12, lineHeight: 18 },
  cvUploadBtn: {
    borderWidth: 1, borderColor: ACCENT, borderRadius: 8, borderStyle: 'dashed',
    paddingVertical: 14, alignItems: 'center', flexDirection: 'row',
    justifyContent: 'center', backgroundColor: '#eff6ff',
  },
  cvUploadBtnText: { fontSize: 15, fontWeight: '600', color: ACCENT },
  cvPreview: {
    marginTop: 16, borderWidth: 1, borderColor: '#d1fae5', borderRadius: 8,
    padding: 14, backgroundColor: '#f0fdf4',
  },
  cvPreviewTitle: { fontSize: 14, fontWeight: '600', color: '#16a34a', marginBottom: 12 },
  cvPreviewSection: { marginBottom: 10 },
  cvPreviewLabel: { fontSize: 12, fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  cvPreviewValue: { fontSize: 13, color: '#111827', lineHeight: 18 },
  cvCooldownNote: { fontSize: 12, color: '#92400e', backgroundColor: '#fef3c7', borderRadius: 6, padding: 8, marginTop: 8 },
});
