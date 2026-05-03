/**
 * SwipeStackScreen — Tinder-style role card swipe stack.
 * Requirements: 6.1–6.7, 6.9, 6.10, 28.1–28.3, 34.10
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
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.35;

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
}

interface Props {
  onSlotLimitReached?: () => void;
}

export default function SwipeStackScreen({ onSlotLimitReached }: Props): React.JSX.Element {
  const [roles, setRoles] = useState<(RoleCard & { candidateCity: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slotLimitMsg, setSlotLimitMsg] = useState<string | null>(null);
  const [swiping, setSwiping] = useState(false);
  const [assessmentRole, setAssessmentRole] = useState<{ id: string; title: string } | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const swiperRef = useRef<Swiper<RoleCard & { candidateCity: string }> | null>(null);

  const fetchRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Not authenticated.'); setLoading(false); return; }

      // Get candidate ID, skills, and city for relocation check
      const { data: candidateData } = await supabase
        .from('candidates')
        .select('id, skills, city')
        .eq('auth_user_id', session.user.id)
        .single();

      const candidateSkills: string[] = (candidateData?.skills ?? []) as string[];
      const candidateCity: string = (candidateData?.city ?? '') as string;

      // Get roles already applied to (exclude from swipe stack)
      const { data: appliedData } = candidateData
        ? await supabase
            .from('applications')
            .select('role_id')
            .eq('candidate_id', candidateData.id)
        : { data: [] };

      const appliedRoleIds = (appliedData ?? []).map((a: { role_id: string }) => a.role_id);

      let query = supabase
        .from('roles')
        .select('id,title,category,work_preference,city,country,salary_min,salary_max,required_skills,week_one,experience_needed,visa_sponsorship_available,relocation_support_available')
        .eq('is_active', true)
        .limit(20);

      if (appliedRoleIds.length > 0) {
        query = query.not('id', 'in', `(${appliedRoleIds.join(',')})`);
      }

      const { data, error: dbErr } = await query;
      if (dbErr) {
        console.error('roles fetch error:', dbErr.message);
        setError(`Failed to load roles: ${dbErr.message}`);
        setLoading(false);
        return;
      }

      // Compute match percentage — filter out roles below 40% (Requirement 31.5)
      const rolesWithMatch = ((data ?? []) as RoleCard[]).map((role) => {
        const requiredLower = role.required_skills.map(s => s.toLowerCase());
        const candidateLower = candidateSkills.map(s => s.toLowerCase());
        const overlap = requiredLower.filter(s => candidateLower.includes(s)).length;
        const match_pct = requiredLower.length > 0
          ? Math.round((overlap / requiredLower.length) * 100)
          : 0;
        return { ...role, match_pct, candidateCity };
      }).filter(role => role.match_pct >= 40);

      setRoles(rolesWithMatch);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRoles(); }, [fetchRoles]);

  // Swipe right = yes — Requirement 6.3
  const onSwipedRight = useCallback(async (index: number) => {
    const role = roles[index];
    if (!role) return;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const res = await fetch(edgeFunctionUrl('swipe-candidate'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ role_id: role.id, direction: 'yes' }),
        });
        console.log('swipe-candidate response:', res.status);
        if (res.status === 429) {
          setSlotLimitMsg('Application limit reached. Withdraw an application to apply to new roles.');
          onSlotLimitReached?.();
          return;
        }
      }
    } catch (err) {
      console.error('swipe-candidate error:', err);
    }
    setAssessmentRole({ id: role.id, title: role.title });
  }, [roles, onSlotLimitReached]);

  // Swipe left = no — silent removal, no rejection language — Requirement 34.10
  const onSwipedLeft = useCallback((_index: number) => {
    // Silent removal — no language of rejection
  }, []);

  // All cards swiped
  const onSwipedAll = useCallback(() => {
    setCardIndex(roles.length);
  }, [roles.length]);

  if (loading) {
    return <View style={styles.center}><ActivityIndicator size="large" color="#111827" accessibilityLabel="Loading roles" /></View>;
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
          style={styles.updateProfileBtn}
          onPress={() => {}}
          accessibilityRole="button"
          accessibilityLabel="Update my profile"
        >
          <Text style={styles.updateProfileBtnText}>Update my profile</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Render a single card
  const renderCard = (role: RoleCard & { candidateCity: string }) => {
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
        ref={swiperRef}
        cards={roles}
        cardIndex={cardIndex}
        renderCard={renderCard}
        onSwipedRight={onSwipedRight}
        onSwipedLeft={onSwipedLeft}
        onSwipedAll={onSwipedAll}
        stackSize={3}
        stackSeparation={12}
        animateCardOpacity
        animateOverlayLabelsOpacity
        overlayLabels={{
          left: {
            title: 'SKIP',
            style: { label: { color: '#dc2626', fontSize: 24, fontWeight: '800', borderWidth: 3, borderColor: '#dc2626', borderRadius: 8, padding: 8 }, wrapper: { flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'flex-start', marginTop: 30, marginLeft: -30 } },
          },
          right: {
            title: 'YES',
            style: { label: { color: '#16a34a', fontSize: 24, fontWeight: '800', borderWidth: 3, borderColor: '#16a34a', borderRadius: 8, padding: 8 }, wrapper: { flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', marginTop: 30, marginLeft: 30 } },
          },
        }}
        backgroundColor="transparent"
        cardStyle={styles.card}
        containerStyle={styles.swiperContainer}
        cardVerticalMargin={0}
        cardHorizontalMargin={16}
        useViewOverflow={false}
      />

      {/* Action buttons */}
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.noBtn]}
          onPress={() => swiperRef.current?.swipeLeft()}
          accessibilityRole="button"
          accessibilityLabel="Skip this role"
        >
          <Text style={styles.noBtnText}>✕</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, styles.yesBtn]}
          onPress={() => swiperRef.current?.swipeRight()}
          accessibilityRole="button"
          accessibilityLabel="Apply to this role"
        >
          <Text style={styles.yesBtnText}>♥</Text>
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
    height: SCREEN_WIDTH * 1.3,
  },
  cardInner: { flex: 1, padding: 24 },
  matchBadge: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 12 },
  matchBadgeText: { fontSize: 13, fontWeight: '700' },
  category: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  roleTitle: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 14 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  tag: { backgroundColor: '#f3f4f6', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, fontSize: 13, color: '#374151' },
  tagGreen: { backgroundColor: '#dcfce7', color: '#16a34a' },
  relocationTag: { backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 10, alignSelf: 'flex-start' },
  relocationTagText: { fontSize: 12, color: '#92400e', fontWeight: '600' },
  salary: { fontSize: 17, fontWeight: '700', color: '#111827', marginBottom: 18 },
  weekOneLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 21 },
  actionRow: { flexDirection: 'row', gap: 32, justifyContent: 'center', paddingBottom: 24 },
  actionBtn: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 3 },
  noBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#fecaca' },
  yesBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#bbf7d0' },
  noBtnText: { fontSize: 24, color: '#dc2626' },
  yesBtnText: { fontSize: 24, color: '#16a34a' },
  slotBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, marginHorizontal: 16, marginBottom: 8 },
  slotBannerText: { flex: 1, fontSize: 13, color: '#92400e', lineHeight: 18 },
  slotBannerDismiss: { fontSize: 16, color: '#92400e', marginLeft: 8 },
  emptyText: { fontSize: 18, fontWeight: '600', color: '#111827', marginBottom: 8, textAlign: 'center' },
  emptySubtext: { fontSize: 14, color: '#6b7280', textAlign: 'center', marginBottom: 24 },
  updateProfileBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  updateProfileBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
