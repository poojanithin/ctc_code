'use client';
/**
 * Candidate Review page — single card, keyboard navigation, no identity shown.
 * Requirements: 12.1–12.7
 */
import { useState, useEffect, useCallback } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

interface ReviewCandidate {
  queue_id: string;
  candidate_id: string;
  application_id: string;
  skills_overlap_count: number;
  skills: string[];
  years_experience: string;
  city: string;
  work_preference: string;
  mcq_score: number | null;
  voice_summary: string | null;
  voice_score: number | null;
  profile_completeness: number | null;
  extracted_projects: Array<{ description: string; scale: string | null }>;
  extracted_scale: string | null;
  integrity_score: string | null; // Requirement 33.13
  // CV relevance criterion scores — Requirement 36.12
  cv_relevance_score: number | null;
  score_domain_relevance: number | null;
  score_scale_match: number | null;
  score_skills_depth: number | null;
  score_seniority_signals: number | null;
  score_trajectory: number | null;
}

/**
 * Compute an overall match score (0–100%) from the ranking components
 * stored in review_queue. Mirrors the matching engine's weighted formula.
 *
 * weights: skills 35%, mcq 25%, voice 20%, profile 10%, (selectivity+recency 10% — not available here, default 0.5)
 */
function computeMatchScore(candidate: ReviewCandidate, maxSkillsOverlap = 8): number {
  const skillsNorm = Math.min(candidate.skills_overlap_count / maxSkillsOverlap, 1);
  const mcqNorm = candidate.mcq_score != null ? candidate.mcq_score / 100 : 0;
  const voiceNorm = candidate.voice_score != null ? candidate.voice_score / 10 : 0;
  const profileNorm = candidate.profile_completeness ?? 0;
  const defaultNorm = 0.5; // selectivity + recency default

  const score =
    skillsNorm * 0.35 +
    mcqNorm * 0.25 +
    voiceNorm * 0.20 +
    profileNorm * 0.10 +
    defaultNorm * 0.10;

  return Math.round(score * 100);
}

function matchScoreColor(score: number): string {
  if (score >= 70) return '#16a34a';
  if (score >= 45) return '#f59e0b';
  return '#dc2626';
}

// Background match label — Requirement 36.12
function getBackgroundMatchLabel(cvRelevanceScore: number | null): { label: string; color: string; bg: string } {
  const score = cvRelevanceScore ?? 0.5;
  if (score >= 0.7) return { label: 'Strong background match', color: '#16a34a', bg: '#dcfce7' };
  if (score >= 0.4) return { label: 'Relevant background', color: '#92400e', bg: '#fef3c7' };
  return { label: 'Limited background match', color: '#dc2626', bg: '#fef2f2' };
}

// Top two contributing criteria — Requirement 36.12
const CRITERION_LABELS: Record<string, string> = {
  domain_relevance: 'Domain Relevance',
  scale_match: 'Scale Match',
  skills_depth: 'Skills Depth',
  seniority_signals: 'Seniority Signals',
  trajectory: 'Trajectory',
};

function getTopTwoCriteria(candidate: ReviewCandidate): Array<{ label: string; dots: string }> {
  const scores = [
    { key: 'domain_relevance', score: candidate.score_domain_relevance ?? 0 },
    { key: 'scale_match', score: candidate.score_scale_match ?? 0 },
    { key: 'skills_depth', score: candidate.score_skills_depth ?? 0 },
    { key: 'seniority_signals', score: candidate.score_seniority_signals ?? 0 },
    { key: 'trajectory', score: candidate.score_trajectory ?? 0 },
  ];
  // Sort by score descending
  scores.sort((a, b) => b.score - a.score);
  return scores.slice(0, 2).filter(s => s.score > 0).map(s => ({
    label: CRITERION_LABELS[s.key] ?? s.key,
    // 0 = no dots, 1 = ●●, 2 = ●●● (trajectory max is 1, so 1 = ●●)
    dots: s.key === 'trajectory' ? (s.score >= 1 ? '●●' : '') : (s.score >= 2 ? '●●●' : s.score >= 1 ? '●●' : ''),
  }));
}

interface Props {
  params: { roleId: string };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function CandidateReviewPage({ params }: Props) {
  const { roleId } = params;

  if (!UUID_REGEX.test(roleId)) {
    return <div style={styles.center}><p>Invalid role ID.</p></div>;
  }

  const [queue, setQueue] = useState<ReviewCandidate[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [reviewedToday, setReviewedToday] = useState(0);
  const [roleSkills, setRoleSkills] = useState<{ required: string[]; niceToHave: string[] }>({ required: [], niceToHave: [] });
  const supabase = createClient();

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { window.location.href = '/auth'; return; }

      // Fetch role skills alongside the queue — needed for skills breakdown display
      const { data: roleData } = await supabase
        .from('roles')
        .select('required_skills,nice_to_have_skills')
        .eq('id', roleId)
        .single();

      if (roleData) {
        setRoleSkills({
          required: (roleData.required_skills ?? []) as string[],
          niceToHave: (roleData.nice_to_have_skills ?? []) as string[],
        });
      }

      // Fetch review queue for this role (unreviewed candidates)
      const { data: queueData, error: qErr } = await supabase
        .from('review_queue')
        .select('id,candidate_id,skills_overlap_count,mcq_score,voice_score,profile_completeness,cv_relevance_score,score_domain_relevance,score_scale_match,score_skills_depth,score_seniority_signals,score_trajectory')
        .eq('role_id', roleId)
        .eq('hirer_reviewed', false)
        .order('rank', { ascending: true })
        .limit(30);

      if (qErr) { setError('Failed to load candidates.'); return; }

      // Enrich with candidate profile data (no identity fields — Req 12.2)
      const enriched = await Promise.all((queueData ?? []).map(async (entry) => {
        const [{ data: candidate }, { data: assessment }, { data: application }] = await Promise.all([
          supabase.from('candidates').select('skills,years_experience,city,work_preference,extracted_projects,extracted_scale').eq('id', entry.candidate_id).single(),
          supabase.from('assessments').select('voice_summary,integrity_score').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
          supabase.from('applications').select('id').eq('candidate_id', entry.candidate_id).eq('role_id', roleId).single(),
        ]);
        return {
          queue_id: entry.id,
          candidate_id: entry.candidate_id,
          application_id: application?.id ?? '',
          skills_overlap_count: entry.skills_overlap_count,
          skills: (candidate?.skills ?? []) as string[],
          years_experience: candidate?.years_experience ?? '',
          city: candidate?.city ?? '',
          work_preference: candidate?.work_preference ?? '',
          mcq_score: entry.mcq_score,
          voice_summary: assessment?.voice_summary ?? null,
          voice_score: entry.voice_score,
          profile_completeness: entry.profile_completeness,
          extracted_projects: (candidate?.extracted_projects ?? []) as Array<{ description: string; scale: string | null }>,
          extracted_scale: candidate?.extracted_scale ?? null,
          integrity_score: (assessment as { integrity_score?: string | null } | null)?.integrity_score ?? null,
          cv_relevance_score: (entry as { cv_relevance_score?: number | null }).cv_relevance_score ?? null,
          score_domain_relevance: (entry as { score_domain_relevance?: number | null }).score_domain_relevance ?? null,
          score_scale_match: (entry as { score_scale_match?: number | null }).score_scale_match ?? null,
          score_skills_depth: (entry as { score_skills_depth?: number | null }).score_skills_depth ?? null,
          score_seniority_signals: (entry as { score_seniority_signals?: number | null }).score_seniority_signals ?? null,
          score_trajectory: (entry as { score_trajectory?: number | null }).score_trajectory ?? null,
        } as ReviewCandidate;
      }));

      setQueue(enriched);
      setIndex(0);

      // Count reviewed today
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const { count } = await supabase
        .from('review_queue')
        .select('id', { count: 'exact', head: true })
        .eq('role_id', roleId)
        .eq('hirer_reviewed', true)
        .gte('updated_at', today.toISOString());
      setReviewedToday(count ?? 0);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [roleId, supabase]);

  useEffect(() => { fetchQueue(); }, [fetchQueue]);

  // Keyboard navigation — Req 12.3, 12.4
  const decide = useCallback(async (decision: 'yes' | 'no') => {
    const candidate = queue[index];
    if (!candidate || deciding) return;
    setDeciding(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      // Mark as reviewed in queue
      await supabase.from('review_queue').update({ hirer_reviewed: true, updated_at: new Date().toISOString() }).eq('id', candidate.queue_id);

      // Record hirer decision
      if (candidate.application_id) {
        await fetch(edgeFunctionUrl('hirer-decision'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ application_id: candidate.application_id, decision }),
        });
      }

      setReviewedToday((n) => n + 1);
      setIndex((i) => i + 1);
    } catch { /* non-fatal */ } finally {
      setDeciding(false);
    }
  }, [queue, index, deciding, supabase]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') decide('yes');
      if (e.key === 'ArrowLeft') decide('no');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [decide]);

  if (loading) return <div style={styles.center}><p>Loading candidates…</p></div>;
  if (error) return <div style={styles.center}><p style={{ color: '#dc2626' }} role="alert">{error}</p><button onClick={fetchQueue}>Retry</button></div>;

  const candidate = queue[index];

  return (
    <main style={styles.page}>
      {/* Reviewed today counter — Req 12.5 */}
      <div style={styles.topBar}>
        <a href={`/dashboard`} style={styles.backLink}>← Dashboard</a>
        <span style={styles.reviewedCounter} aria-label={`${reviewedToday} reviewed today`}>
          {reviewedToday} reviewed today
        </span>
      </div>

      {/* Req 12.6 — empty state */}
      {!candidate ? (
        <div style={styles.center}>
          <p style={styles.emptyText}>You've reviewed all candidates for this role.</p>
        </div>
      ) : (
        <>
          {/* Bias-free policy note — Requirement 30 */}
          <div style={styles.policyNote} role="note">
            <span style={styles.policyNoteText}>
              🔒 Raw CVs are never shared. You see structured extracted data only — no company names, no university names, no employment gaps.
            </span>
          </div>
          <div style={styles.card} role="region" aria-label="Candidate card">
            {/* Overall match score */}
            <div style={styles.matchRow}>
              <span style={styles.matchLabel}>Match score</span>
              <div style={styles.matchScoreRight}>
                <span style={{ ...styles.matchScoreBadge, backgroundColor: matchScoreColor(computeMatchScore(candidate, roleSkills.required.length || 8)) }}>
                  {computeMatchScore(candidate, roleSkills.required.length || 8)}%
                </span>
                <span style={styles.matchBreakdown}>
                  {(() => {
                    const candidateSkillsLower = candidate.skills.map(s => s.toLowerCase());
                    const reqMatches = roleSkills.required.filter(s => candidateSkillsLower.includes(s.toLowerCase())).length;
                    const niceMatches = roleSkills.niceToHave.filter(s => candidateSkillsLower.includes(s.toLowerCase())).length;
                    const reqPart = `${reqMatches}/${roleSkills.required.length} required`;
                    const nicePart = roleSkills.niceToHave.length > 0 ? ` · ${niceMatches}/${roleSkills.niceToHave.length} preferred` : '';
                    return `${reqPart}${nicePart} · MCQ ${candidate.mcq_score != null ? `${Math.round(candidate.mcq_score)}%` : '—'} · Voice ${candidate.voice_score != null ? `${candidate.voice_score}/10` : '—'}`;
                  })()}
                </span>
              </div>
            </div>

            {/* Top 5 skills — Req 12.1, no name/photo/demographics — Req 12.2 */}
            <div style={styles.section}>
              <p style={styles.sectionLabel}>Top skills</p>
              <div style={styles.skillsRow}>
                {candidate.skills.slice(0, 5).map((s) => (
                  <span key={s} style={styles.skillTag}>{s}</span>
                ))}
              </div>
            </div>

            {/* Background match label and top criteria — Requirement 36.12 */}
            {candidate.cv_relevance_score !== null && (
              <div style={{ marginBottom: '16px' }}>
                <span style={{
                  display: 'inline-block', borderRadius: '20px', padding: '4px 12px',
                  fontSize: '13px', fontWeight: 600,
                  backgroundColor: getBackgroundMatchLabel(candidate.cv_relevance_score).bg,
                  color: getBackgroundMatchLabel(candidate.cv_relevance_score).color,
                }}>
                  {getBackgroundMatchLabel(candidate.cv_relevance_score).label}
                </span>
                {getTopTwoCriteria(candidate).length > 0 && (
                  <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '6px' }}>
                    Matched on: {getTopTwoCriteria(candidate).map(c => `${c.label} ${c.dots}`).join(' · ')}
                  </p>
                )}
              </div>
            )}

            <div style={styles.metaGrid}>
              <div style={styles.metaItem}><span style={styles.metaLabel}>Experience</span><span style={styles.metaValue}>{candidate.years_experience} yrs</span></div>
              <div style={styles.metaItem}><span style={styles.metaLabel}>City</span><span style={styles.metaValue}>{candidate.city}</span></div>
              <div style={styles.metaItem}><span style={styles.metaLabel}>Work pref</span><span style={styles.metaValue}>{candidate.work_preference}</span></div>
              <div style={styles.metaItem}>
                <span style={styles.metaLabel}>MCQ score</span>
                <span style={styles.metaValue}>{candidate.mcq_score != null ? `${candidate.mcq_score}%` : '—'}</span>
              </div>
            </div>

            {candidate.voice_summary && (
              <div style={styles.section}>
                <p style={styles.sectionLabel}>Voice AI summary</p>
                <p style={styles.voiceSummary}>{candidate.voice_summary}</p>
              </div>
            )}

            {/* Project highlights — Requirement 23.10, no company names */}
            {candidate.extracted_scale && (
              <div style={styles.section}>
                <p style={styles.sectionLabel}>Largest system built</p>
                <p style={styles.voiceSummary}>{candidate.extracted_scale}</p>
              </div>
            )}

            {candidate.extracted_projects.length > 0 && (
              <div style={styles.section}>
                <p style={styles.sectionLabel}>Project highlights</p>
                {candidate.extracted_projects.slice(0, 3).map((p, i) => (
                  <div key={i} style={styles.projectRow}>
                    <span style={styles.projectDesc}>{p.description}</span>
                    {p.scale && <span style={styles.projectScale}>{p.scale}</span>}
                  </div>
                ))}
              </div>
            )}

            {/* Integrity score — Requirement 33.13 */}
            {candidate.integrity_score && (
              <div style={styles.section}>
                <p style={styles.sectionLabel}>Assessment integrity</p>
                <span style={{
                  display: 'inline-block',
                  borderRadius: '20px',
                  padding: '4px 12px',
                  fontSize: '13px',
                  fontWeight: 600,
                  backgroundColor: candidate.integrity_score === 'high_integrity' ? '#dcfce7'
                    : candidate.integrity_score === 'medium_integrity' ? '#fef3c7'
                    : '#fef2f2',
                  color: candidate.integrity_score === 'high_integrity' ? '#16a34a'
                    : candidate.integrity_score === 'medium_integrity' ? '#92400e'
                    : '#dc2626',
                }}>
                  {candidate.integrity_score === 'high_integrity' ? '✓ High Integrity'
                    : candidate.integrity_score === 'medium_integrity' ? '~ Medium Integrity'
                    : '⚠ Review Recommended'}
                </span>
                <p style={{ fontSize: '11px', color: '#9ca3af', margin: '6px 0 0' }}>
                  Integrity is informational only. Never auto-disqualifies. The hirer decides.
                </p>
              </div>
            )}
          </div>

          {/* Action buttons + keyboard hint */}
          <div style={styles.actions}>
            <button
              style={{ ...styles.actionBtn, ...styles.noBtn }}
              onClick={() => decide('no')}
              disabled={deciding}
              aria-label="Skip candidate (left arrow)"
            >
              ✕ Skip
            </button>
            <button
              style={{ ...styles.actionBtn, ...styles.yesBtn }}
              onClick={() => decide('yes')}
              disabled={deciding}
              aria-label="Yes to candidate (right arrow)"
            >
              ✓ Yes
            </button>
          </div>
          <p style={styles.keyboardHint}>← / → arrow keys to navigate</p>

          <p style={styles.progress}>{index + 1} of {queue.length} candidates</p>
        </>
      )}
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: '640px', margin: '0 auto', padding: '32px 24px', minHeight: '100vh' },
  center: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '16px' },
  topBar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' },
  backLink: { color: '#6b7280', textDecoration: 'none', fontSize: '14px' },
  reviewedCounter: { fontSize: '14px', color: '#6b7280', fontWeight: 500 },
  card: {
    backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '16px',
    padding: '28px', boxShadow: '0 4px 16px rgba(0,0,0,0.06)', marginBottom: '24px',
  },
  matchRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #f3f4f6' },
  matchLabel: { fontSize: '13px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  matchValue: { fontSize: '15px', fontWeight: 700, color: '#2563eb' },
  matchScoreRight: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' },
  matchScoreBadge: { color: '#fff', fontWeight: 700, fontSize: '20px', borderRadius: '8px', padding: '2px 12px' },
  matchBreakdown: { fontSize: '12px', color: '#9ca3af' },
  section: { marginBottom: '20px' },
  sectionLabel: { fontSize: '12px', fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px', margin: '0 0 8px' },
  skillsRow: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  skillTag: { backgroundColor: '#eff6ff', color: '#1d4ed8', borderRadius: '20px', padding: '4px 12px', fontSize: '13px', fontWeight: 500 },
  metaGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' },
  metaItem: { display: 'flex', flexDirection: 'column', gap: '2px' },
  metaLabel: { fontSize: '11px', fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em' },
  metaValue: { fontSize: '15px', color: '#111827', fontWeight: 500 },
  voiceSummary: { fontSize: '14px', color: '#374151', lineHeight: '1.6', margin: 0 },
  projectRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '6px' },
  projectDesc: { fontSize: '13px', color: '#374151', flex: 1 },
  projectScale: { fontSize: '12px', color: '#2563eb', fontWeight: 600, whiteSpace: 'nowrap' as const, backgroundColor: '#eff6ff', borderRadius: '20px', padding: '2px 8px' },
  actions: { display: 'flex', justifyContent: 'center', gap: '24px', marginBottom: '12px' },
  actionBtn: { padding: '14px 36px', borderRadius: '50px', fontSize: '16px', fontWeight: 600, cursor: 'pointer', border: 'none', minWidth: '120px' },
  noBtn: { backgroundColor: '#fef2f2', color: '#dc2626', border: '2px solid #fecaca' },
  yesBtn: { backgroundColor: '#f0fdf4', color: '#16a34a', border: '2px solid #bbf7d0' },
  keyboardHint: { textAlign: 'center', fontSize: '12px', color: '#9ca3af', margin: '0 0 16px' },
  progress: { textAlign: 'center', fontSize: '13px', color: '#6b7280' },
  emptyText: { fontSize: '18px', fontWeight: 600, color: '#111827', textAlign: 'center' },
  policyNote: { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px' },
  policyNoteText: { fontSize: '13px', color: '#15803d' },
};
