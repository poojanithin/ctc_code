/**
 * SwipeStackScreen — Tinder-style role card swipe stack.
 * Requirements: 6.1–6.7, 6.9, 6.10, 28.1–28.3
 *
 * Single face card only — no flip, no back face, no tap to reveal.
 * Displays: match label, role category, role title, experience needed,
 *           work preference, city, salary range, week one description.
 * Does NOT display: required skills, team size, company name, private context.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  Animated, PanResponder, Dimensions,
} from 'react-native';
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

  const position = useRef(new Animated.ValueXY()).current;
  const rotate = position.x.interpolate({ inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH], outputRange: ['-15deg', '0deg', '15deg'] });
  const yesOpacity = position.x.interpolate({ inputRange: [0, SCREEN_WIDTH * 0.3], outputRange: [0, 1], extrapolate: 'clamp' });
  const noOpacity = position.x.interpolate({ inputRange: [-SCREEN_WIDTH * 0.3, 0], outputRange: [1, 0], extrapolate: 'clamp' });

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

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, gesture) => {
        position.setValue({ x: gesture.dx, y: gesture.dy });
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dx > SWIPE_THRESHOLD) {
          swipeCard('yes');
        } else if (gesture.dx < -SWIPE_THRESHOLD) {
          swipeCard('no');
        } else {
          Animated.spring(position, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
        }
      },
    })
  ).current;

  const swipeCard = useCallback(async (direction: 'yes' | 'no') => {
    if (swiping || roles.length === 0) return;
    setSwiping(true);
    const role = roles[0];
    const toX = direction === 'yes' ? SCREEN_WIDTH * 1.5 : -SCREEN_WIDTH * 1.5;

    Animated.timing(position, { toValue: { x: toX, y: 0 }, duration: 250, useNativeDriver: false }).start(async () => {
      position.setValue({ x: 0, y: 0 });

      if (direction === 'yes') {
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
              setRoles((prev) => prev.slice(1));
              setSwiping(false);
              onSlotLimitReached?.();
              return;
            }
          }
        } catch (err) {
          console.error('swipe-candidate error:', err);
        }
        setRoles((prev) => prev.slice(1));
        setSwiping(false);
        setAssessmentRole({ id: role.id, title: role.title });
        return;
      }

      setRoles((prev) => prev.slice(1));
      setSwiping(false);
    });
  }, [roles, swiping, position, onSlotLimitReached]);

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

  if (roles.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.emptyText}>You have seen everything available right now.</Text>
        <Text style={styles.emptySubtext}>New roles are coming. We will let you know.</Text>
        <TouchableOpacity
          style={styles.updateProfileBtn}
          onPress={() => {/* navigate to settings/profile — handled by parent tab */}}
          accessibilityRole="button"
          accessibilityLabel="Update my profile"
        >
          <Text style={styles.updateProfileBtnText}>Update my profile</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const role = roles[0];

  // Match label — derived from match_pct, never shows the number
  const matchLabel = role.match_pct >= 70 ? '⚡ Strong Match'
    : role.match_pct >= 40 ? '~ Good Match'
    : '○ Possible Match';
  const matchBgColor = role.match_pct >= 70 ? '#dcfce7' : role.match_pct >= 40 ? '#fef3c7' : '#f3f4f6';
  const matchTextColor = role.match_pct >= 70 ? '#16a34a' : role.match_pct >= 40 ? '#92400e' : '#6b7280';

  return (
    <View style={styles.container}>
      {/* "You are choosing too" — Requirement 34.10 */}
      <Text style={styles.choosingLine}>You are choosing too.</Text>

      {slotLimitMsg ? (
        <View style={styles.slotBanner} accessibilityRole="alert">
          <Text style={styles.slotBannerText}>{slotLimitMsg}</Text>
          <TouchableOpacity onPress={() => setSlotLimitMsg(null)} accessibilityRole="button" accessibilityLabel="Dismiss">
            <Text style={styles.slotBannerDismiss}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Single face card — no flip, no tap to reveal — Requirement 28.1 */}
      <Animated.View
        style={[styles.card, { transform: [{ translateX: position.x }, { translateY: position.y }, { rotate }] }]}
        {...panResponder.panHandlers}
        accessibilityRole="button"
        accessibilityLabel={`${matchLabel} — ${role.title}. Swipe right to apply, left to skip.`}
      >
        {/* YES / NO overlays */}
        <Animated.View style={[styles.overlay, styles.yesOverlay, { opacity: yesOpacity }]}>
          <Text style={styles.overlayText}>YES</Text>
        </Animated.View>
        <Animated.View style={[styles.overlay, styles.noOverlay, { opacity: noOpacity }]}>
          <Text style={styles.overlayText}>SKIP</Text>
        </Animated.View>

        <View style={styles.cardInner}>
          {/* Match label — most prominent element — Requirement 28.2 */}
          <View style={[styles.matchBadge, { backgroundColor: matchBgColor }]}>
            <Text style={[styles.matchBadgeText, { color: matchTextColor }]}>{matchLabel}</Text>
          </View>

          {/* Role category */}
          <Text style={styles.category}>{role.category}</Text>

          {/* Role title */}
          <Text style={styles.roleTitle}>{role.title}</Text>

          {/* Experience · Work preference · City, Country */}
          <View style={styles.tagRow}>
            <Text style={styles.tag}>{role.experience_needed} yrs</Text>
            <Text style={styles.tag}>{role.work_preference}</Text>
            <Text style={styles.tag}>{role.city}, {role.country}</Text>
          </View>

          {/* Relocation required — Requirement 32.6 */}
          {role.work_preference !== 'Remote' && role.candidateCity.toLowerCase() !== role.city.toLowerCase() && (
            <View style={styles.relocationTag}>
              <Text style={styles.relocationTagText}>📦 Relocation required</Text>
            </View>
          )}

          {/* Visa & relocation info — Requirement 32.7 */}
          <View style={styles.tagRow}>
            {role.visa_sponsorship_available && (
              <Text style={[styles.tag, styles.tagGreen]}>✓ Visa sponsorship</Text>
            )}
            {role.relocation_support_available && (
              <Text style={[styles.tag, styles.tagGreen]}>✓ Relocation support</Text>
            )}
          </View>

          {/* Salary range — always visible — Requirement 28.2 */}
          <Text style={styles.salary}>£{role.salary_min.toLocaleString()} – £{role.salary_max.toLocaleString()}</Text>

          {/* Week one — role flavour, not requirements — Requirement 28.2 */}
          <Text style={styles.weekOneLabel}>Week one</Text>
          <Text style={styles.weekOne} numberOfLines={5}>{role.week_one}</Text>
        </View>
      </Animated.View>

      {/* Action buttons — swipe right = yes, swipe left = no */}
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.noBtn]}
          onPress={() => swipeCard('no')}
          accessibilityRole="button"
          accessibilityLabel="Skip this role"
        >
          <Text style={styles.noBtnText}>✕</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, styles.yesBtn]}
          onPress={() => swipeCard('yes')}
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
  container: { flex: 1, backgroundColor: '#f9fafb', alignItems: 'center', paddingTop: 24 },
  choosingLine: { fontSize: 12, color: '#9ca3af', letterSpacing: 0.5, marginBottom: 8, textAlign: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: {
    width: SCREEN_WIDTH - 32, height: 500, borderRadius: 16,
    backgroundColor: '#fff', shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12, shadowRadius: 12, elevation: 6, marginTop: 8,
  },
  cardInner: { flex: 1, padding: 24 },
  overlay: {
    position: 'absolute', top: 24, borderWidth: 3, borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 6, zIndex: 10,
  },
  yesOverlay: { right: 24, borderColor: '#16a34a' },
  noOverlay: { left: 24, borderColor: '#dc2626' },
  overlayText: { fontSize: 22, fontWeight: '800', color: '#111827' },
  matchBadge: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 12 },
  matchBadgeText: { fontSize: 13, fontWeight: '700' },
  category: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  roleTitle: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 14 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  tag: {
    backgroundColor: '#f3f4f6', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4,
    fontSize: 13, color: '#374151',
  },
  tagGreen: { backgroundColor: '#dcfce7', color: '#16a34a' },
  relocationTag: { backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 10, alignSelf: 'flex-start' },
  relocationTagText: { fontSize: 12, color: '#92400e', fontWeight: '600' },
  salary: { fontSize: 17, fontWeight: '700', color: '#111827', marginBottom: 18 },
  weekOneLabel: { fontSize: 11, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 21 },
  actionRow: { flexDirection: 'row', gap: 32, marginTop: 24 },
  actionBtn: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 3 },
  noBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#fecaca' },
  yesBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#bbf7d0' },
  noBtnText: { fontSize: 24, color: '#dc2626' },
  yesBtnText: { fontSize: 24, color: '#16a34a' },
  slotBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#fef3c7', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10,
    marginHorizontal: 16, marginBottom: 8, width: SCREEN_WIDTH - 32,
  },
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
