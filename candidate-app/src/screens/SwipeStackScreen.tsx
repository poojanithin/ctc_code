/**
 * SwipeStackScreen — Tinder-style role card swipe stack.
 * Requirements: 6.1–6.7, 6.9, 6.10, 28.1–28.3, 34.10
 *
 * Three actions:
 *   Apply (swipe right / ♥)       — creates application, triggers assessment
 *   Not interested (swipe left / ✕) — records permanent dismissal, never shown again
 *   Skip for now (swipe down / ↓)  — no DB record, card moves to end of local queue
 *
 * Uses react-native-deck-swiper for proper Tinder-like physics.
 * Single face card only — no flip, no back face, no tap to reveal.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Dimensions,
} from 'react-native';
import Swiper from 'react-native-deck-swiper';
import { supabase, edgeFunctionUrl } from '../lib/supabase';
import AssessmentFlowScreen from './AssessmentFlowScreen';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface RoleCard {
  id: string;
  title: string;
  category: string;
  work_preference: string;
  city: string;
  country: string;
  salary_min: number;
  salary_max: number;
  required_skills: string[];
  week_one: string;
  experience_needed: string;
  visa_sponsorship_available: boolean;
  relocation_support_available: boolean;
  match_pct: number;
  posted_at?: string;
  expires_at?: string;
}

type CardWithCity = RoleCard & { candidateCity: string };

interface Props {
  onSlotLimitReached?: () => void;
}

const parseEdgeError = async (res: Response, fallback: string) => {
  try {
    const data = await res.json() as { error?: string; message?: string };
    return data.error ?? data.message ?? fallback;
  } catch {
    return fallback;
  }
};

export default function SwipeStackScreen({ onSlotLimitReached }: Props): React.JSX.Element {
  const [roles, setRoles] = useState<CardWithCity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slotLimitMsg, setSlotLimitMsg] = useState<string | null>(null);
  const [assessmentRole, setAssessmentRole] = useState<{ id: string; title: string } | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const swiperRef = useRef<Swiper<CardWithCity> | null>(null);

  // Track which role IDs have been permanently dismissed (not interested)
  // so we can exclude them on re-fetch
  const dismissedIds = useRef<Set<string>>(new Set());
  // When true, we've just reordered the deck after a skip — remount the swiper
  const [swiperKey, setSwiperKey] = useState(0);

  const fetchRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); setLoading(false); return; }

      const { data: candidateData } = await supabase
        .from('candidates')
        .select('id, skills, city')
        .eq('auth_user_id', session.user.id)
        .single();

      const candidateSkills: string[] = (candidateData?.skills ?? []) as string[];
      const candidateCity: string = (candidateData?.city ?? '') as string;

      // Exclude roles already applied to (any direction recorded in DB)
      const { data: appliedData } = candidateData
        ? await supabase
            .from('applications')
            .select('role_id')
            .eq('candidate_id', candidateData.id)
        : { data: [] };

      const appliedRoleIds = new Set((appliedData ?? []).map((a: { role_id: string }) => a.role_id));

      let query = supabase
        .from('roles')
        .select('id,title,category,work_preference,city,country,salary_min,salary_max,required_skills,week_one,experience_needed,visa_sponsorship_available,relocation_support_available,posted_at,expires_at')
        .eq('is_active', true)
        .limit(30);

      const { data, error: dbErr } = await query;
      if (dbErr) {
        setError(`Failed to load roles: ${dbErr.message}`);
        setLoading(false);
        return;
      }

      const rolesWithMatch = ((data ?? []) as RoleCard[])
        // Exclude already applied and locally dismissed
        .filter(role => !appliedRoleIds.has(role.id) && !dismissedIds.current.has(role.id))
        .map((role) => {
          const requiredLower = role.required_skills.map(s => s.toLowerCase());
          const candidateLower = candidateSkills.map(s => s.toLowerCase());
          const overlap = requiredLower.filter(s => candidateLower.includes(s)).length;
          const match_pct = requiredLower.length > 0
            ? Math.round((overlap / requiredLower.length) * 100)
            : 0;
          return { ...role, match_pct, candidateCity };
        })
        .filter(role => role.match_pct >= 40);

      setRoles(rolesWithMatch);
      setCardIndex(0);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRoles(); }, [fetchRoles]);

  // Realtime: refetch when new roles are posted or roles expire
  useEffect(() => {
    const channel = supabase
      .channel('roles_realtime')
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'roles',
      }, () => { fetchRoles(); })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'roles',
      }, () => { fetchRoles(); })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchRoles]);

  // ---------------------------------------------------------------------------
  // Apply — swipe right
  // Records application, triggers assessment flow
  // ---------------------------------------------------------------------------
  const onSwipedRight = useCallback(async (index: number) => {
    const role = roles[index];
    if (!role) return;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ role_id: role.id, direction: 'yes' }),
      });

      if (res.status === 429) {
        setSlotLimitMsg('You have reached your 10 application limit. Withdraw one to apply here.');
        onSlotLimitReached?.();
        await fetchRoles();
        return;
      }

      if (!res.ok) {
        const msg = await parseEdgeError(res, 'Could not apply to this role. Please try again.');
        setSlotLimitMsg(msg);
        await fetchRoles();
        return;
      }
    } catch (err) {
      console.error('swipe-candidate (apply) error:', err);
      setSlotLimitMsg('Could not apply to this role. Please check your connection and try again.');
      await fetchRoles();
      return;
    }

    setAssessmentRole({ id: role.id, title: role.title });
  }, [roles, onSlotLimitReached, fetchRoles]);

  // ---------------------------------------------------------------------------
  // Not interested — swipe left
  // Records permanent dismissal in DB. Role never appears again.
  // No rejection language shown to candidate — Requirement 34.10
  // ---------------------------------------------------------------------------
  const onSwipedLeft = useCallback(async (index: number) => {
    const role = roles[index];
    if (!role) return;

    // Track locally so it's excluded on next fetch
    dismissedIds.current.add(role.id);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ role_id: role.id, direction: 'no' }),
      });

      if (!res.ok) {
        dismissedIds.current.delete(role.id);
        const msg = await parseEdgeError(res, 'Could not save that choice. Please try again.');
        setSlotLimitMsg(msg);
        await fetchRoles();
      }
    } catch (err) {
      console.error('swipe-candidate (not interested) error:', err);
      dismissedIds.current.delete(role.id);
      setSlotLimitMsg('Could not save that choice. Please check your connection and try again.');
      await fetchRoles();
    }
  }, [roles, fetchRoles]);

  // ---------------------------------------------------------------------------
  // Skip for now — swipe down
  // No DB record. Card moves to the end of the local queue.
  // We remount the swiper (via key change) so it re-renders from index 0
  // with the reordered array — avoids the empty-state bug.
  // ---------------------------------------------------------------------------
  const onSwipedBottom = useCallback((index: number) => {
    setRoles(prev => {
      if (prev.length <= 1) return prev; // nothing to reorder
      const next = [...prev];
      const [skipped] = next.splice(index, 1);
      next.push(skipped);
      return next;
    });
    // Reset to index 0 and remount the swiper so it shows the next card
    setCardIndex(0);
    setSwiperKey(k => k + 1);
  }, []);

  // All cards swiped — show empty state
  const onSwipedAll = useCallback(() => {
    setCardIndex(roles.length);
  }, [roles.length]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading roles" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityRole="alert">{error}</Text>
        <TouchableOpacity style={styles.retryBtn} onPress={fetchRoles} accessibilityRole="button" accessibilityLabel="Retry">
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (assessmentRole) {
    return (
      <AssessmentFlowScreen
        roleId={assessmentRole.id}
        onComplete={() => { setAssessmentRole(null); fetchRoles(); }}
      />
    );
  }

  if (roles.length === 0 || cardIndex >= roles.length) {
    return (
      <View style={styles.center}>
        <Text style={styles.emptyText}>You have seen everything available right now.</Text>
        <Text style={styles.emptySubtext}>New roles are coming. We will let you know.</Text>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={fetchRoles}
          accessibilityRole="button"
          accessibilityLabel="Refresh roles"
        >
          <Text style={styles.refreshBtnText}>Refresh</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const renderCard = (role: CardWithCity) => {
    if (!role) return <View />;

    const matchLabel = role.match_pct >= 70 ? '⚡ Strong Match'
      : role.match_pct >= 40 ? '~ Good Match'
      : '○ Possible Match';
    const matchBgColor = role.match_pct >= 70 ? '#dcfce7' : role.match_pct >= 40 ? '#fef3c7' : '#f3f4f6';
    const matchTextColor = role.match_pct >= 70 ? '#16a34a' : role.match_pct >= 40 ? '#92400e' : '#6b7280';

    return (
      <View style={styles.cardInner}>
        <View style={[styles.matchBadge, { backgroundColor: matchBgColor }]}>
          <Text style={[styles.matchBadgeText, { color: matchTextColor }]}>{matchLabel}</Text>
        </View>
        <Text style={styles.category}>{role.category}</Text>
        <Text style={styles.roleTitle}>{role.title}</Text>
        {role.posted_at && role.expires_at && (() => {
          const now = Date.now();
          const postedAt = new Date(role.posted_at!).getTime();
          const expiresAt = new Date(role.expires_at!).getTime();
          const hoursUntilExpiry = (expiresAt - now) / (60 * 60 * 1000);
          const daysSincePosted = (now - postedAt) / (24 * 60 * 60 * 1000);

          let label = '';
          if (hoursUntilExpiry > 0 && hoursUntilExpiry < 24) {
            label = 'Expires today';
          } else if (daysSincePosted < 1) {
            label = 'Posted today';
          } else {
            const days = Math.floor(daysSincePosted);
            label = `Posted ${days} day${days !== 1 ? 's' : ''} ago`;
          }

          const isExpiring = hoursUntilExpiry > 0 && hoursUntilExpiry < 24;
          return (
            <Text style={[styles.postingAge, isExpiring && styles.postingAgeExpiring]}>{label}</Text>
          );
        })()}
        <View style={styles.tagRow}>
          <Text style={styles.tag}>{role.experience_needed} yrs</Text>
          <Text style={styles.tag}>{role.work_preference}</Text>
          <Text style={styles.tag}>{role.city}, {role.country}</Text>
        </View>
        {role.work_preference !== 'Remote' && role.candidateCity.toLowerCase() !== role.city.toLowerCase() && (
          <View style={styles.relocationTag}>
            <Text style={styles.relocationTagText}>📦 Relocation required</Text>
          </View>
        )}
        <View style={styles.tagRow}>
          {role.visa_sponsorship_available && <Text style={[styles.tag, styles.tagGreen]}>✓ Visa sponsorship</Text>}
          {role.relocation_support_available && <Text style={[styles.tag, styles.tagGreen]}>✓ Relocation support</Text>}
        </View>
        <Text style={styles.salary}>£{role.salary_min.toLocaleString()} – £{role.salary_max.toLocaleString()}</Text>
        <Text style={styles.weekOneLabel}>Week one</Text>
        <Text style={styles.weekOne} numberOfLines={4}>{role.week_one}</Text>

        {/* Swipe hint */}
        <View style={styles.hintRow}>
          <Text style={styles.hint}>← Not interested</Text>
          {roles.length > 1 && <Text style={styles.hint}>↓ Later</Text>}
          <Text style={styles.hint}>Apply →</Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <Text style={styles.choosingLine}>You are choosing too.</Text>

      {slotLimitMsg ? (
        <View style={styles.slotBanner} accessibilityRole="alert">
          <Text style={styles.slotBannerText}>{slotLimitMsg}</Text>
          <TouchableOpacity onPress={() => setSlotLimitMsg(null)} accessibilityRole="button" accessibilityLabel="Dismiss">
            <Text style={styles.slotBannerDismiss}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Swiper
        key={swiperKey}
        ref={swiperRef}
        cards={roles}
        cardIndex={cardIndex}
        renderCard={renderCard}
        onSwipedRight={onSwipedRight}
        onSwipedLeft={onSwipedLeft}
        onSwipedBottom={roles.length > 1 ? onSwipedBottom : undefined}
        onSwipedAll={onSwipedAll}
        stackSize={3}
        stackSeparation={12}
        animateCardOpacity
        animateOverlayLabelsOpacity
        overlayLabels={{
          left: {
            title: 'NOT INTERESTED',
            style: {
              label: { color: '#dc2626', fontSize: 18, fontWeight: '800', borderWidth: 3, borderColor: '#dc2626', borderRadius: 8, padding: 8 },
              wrapper: { flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'flex-start', marginTop: 30, marginLeft: -30 },
            },
          },
          right: {
            title: 'APPLY',
            style: {
              label: { color: '#16a34a', fontSize: 18, fontWeight: '800', borderWidth: 3, borderColor: '#16a34a', borderRadius: 8, padding: 8 },
              wrapper: { flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', marginTop: 30, marginLeft: 30 },
            },
          },
          ...(roles.length > 1 ? {
            bottom: {
              title: 'LATER',
              style: {
                label: { color: '#6b7280', fontSize: 18, fontWeight: '800', borderWidth: 3, borderColor: '#6b7280', borderRadius: 8, padding: 8 },
                wrapper: { flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', marginBottom: 30 },
              },
            },
          } : {}),
        }}
        backgroundColor="transparent"
        cardStyle={styles.card}
        containerStyle={styles.swiperContainer}
        cardVerticalMargin={0}
        cardHorizontalMargin={16}
        useViewOverflow={false}
        swipeBackCard={false}
      />

      {/* Three action buttons — skip only shown when more than one card */}
      <View style={styles.actionRow}>
        {/* Not interested */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.noBtn]}
          onPress={() => swiperRef.current?.swipeLeft()}
          testID="swipe-dismiss-button"
          accessibilityRole="button"
          accessibilityLabel="Not interested in this role"
        >
          <Text style={styles.noBtnText}>✕</Text>
          <Text style={styles.btnLabel}>No</Text>
        </TouchableOpacity>

        {/* Skip for now — only when multiple cards */}
        {roles.length > 1 && (
          <TouchableOpacity
            style={[styles.actionBtn, styles.skipBtn]}
            onPress={() => swiperRef.current?.swipeBottom()}
            testID="swipe-skip-button"
            accessibilityRole="button"
            accessibilityLabel="Skip this role for now"
          >
            <Text style={styles.skipBtnText}>↓</Text>
            <Text style={styles.btnLabel}>Later</Text>
          </TouchableOpacity>
        )}

        {/* Apply */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.yesBtn]}
          onPress={() => swiperRef.current?.swipeRight()}
          testID="swipe-apply-button"
          accessibilityRole="button"
          accessibilityLabel="Apply to this role"
        >
          <Text style={styles.yesBtnText}>♥</Text>
          <Text style={styles.btnLabel}>Apply</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f9fafb', paddingTop: 24 },
  choosingLine: { fontSize: 12, color: '#9ca3af', letterSpacing: 0.5, marginBottom: 8, textAlign: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  swiperContainer: { flex: 1 },
  card: {
    borderRadius: 16,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 6,
    height: SCREEN_WIDTH * 1.35,
  },
  cardInner: { flex: 1, padding: 24 },
  matchBadge: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 12 },
  matchBadgeText: { fontSize: 13, fontWeight: '700' },
  category: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  postingAge: { fontSize: 11, color: '#6b7280', marginBottom: 4 },
  postingAgeExpiring: { color: '#dc2626', fontWeight: '600' },
  roleTitle: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 14 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  tag: { backgroundColor: '#f3f4f6', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, fontSize: 13, color: '#374151' },
  tagGreen: { backgroundColor: '#dcfce7', color: '#16a34a' },
  relocationTag: { backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 10, alignSelf: 'flex-start' },
  relocationTagText: { fontSize: 12, color: '#92400e', fontWeight: '600' },
  salary: { fontSize: 17, fontWeight: '700', color: '#111827', marginBottom: 18 },
  weekOneLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 21 },
  hintRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 12 },
  hint: { fontSize: 11, color: '#d1d5db' },
  // Action buttons
  actionRow: { flexDirection: 'row', gap: 20, justifyContent: 'center', paddingBottom: 24, paddingHorizontal: 16 },
  actionBtn: {
    width: 68, height: 68, borderRadius: 34,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1, shadowRadius: 4, elevation: 3,
  },
  noBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#fecaca' },
  skipBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#e5e7eb' },
  yesBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#bbf7d0' },
  noBtnText: { fontSize: 22, color: '#dc2626' },
  skipBtnText: { fontSize: 22, color: '#6b7280' },
  yesBtnText: { fontSize: 22, color: '#16a34a' },
  btnLabel: { fontSize: 10, color: '#9ca3af', marginTop: 1 },
  // Banners
  slotBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, marginHorizontal: 16, marginBottom: 8 },
  slotBannerText: { flex: 1, fontSize: 13, color: '#92400e', lineHeight: 18 },
  slotBannerDismiss: { fontSize: 16, color: '#92400e', marginLeft: 8 },
  // Empty state
  emptyText: { fontSize: 18, fontWeight: '600', color: '#111827', marginBottom: 8, textAlign: 'center' },
  emptySubtext: { fontSize: 14, color: '#6b7280', textAlign: 'center', marginBottom: 24 },
  refreshBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  refreshBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
