/**
 * SwipeStackScreen — Tinder-style role card swipe stack.
 * Requirements: 6.1–6.7, 6.9, 6.10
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
  team_size: string;
  work_preference: string;
  city: string;
  salary_min: number;
  salary_max: number;
  required_skills: string[];
  week_one: string;
  experience_needed: string;
  match_pct: number; // computed from candidate skills overlap
}

interface Props {
  onSlotLimitReached?: () => void;
}

export default function SwipeStackScreen({ onSlotLimitReached }: Props): React.JSX.Element {
  const [roles, setRoles] = useState<RoleCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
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

      // Get candidate ID and skills
      const { data: candidateData } = await supabase
        .from('candidates')
        .select('id, skills')
        .eq('auth_user_id', session.user.id)
        .single();

      const candidateSkills: string[] = (candidateData?.skills ?? []) as string[];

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
        .select('id,title,team_size,work_preference,city,salary_min,salary_max,required_skills,week_one,experience_needed')
        .eq('is_active', true)
        .limit(20);

      // Exclude already-applied roles
      if (appliedRoleIds.length > 0) {
        query = query.not('id', 'in', `(${appliedRoleIds.join(',')})`);
      }

      const { data, error: dbErr } = await query;
      if (dbErr) { 
        console.error('roles fetch error:', dbErr.message, dbErr.code, dbErr.details);
        setError(`Failed to load roles: ${dbErr.message}`); 
        setLoading(false); 
        return; 
      }

      // Compute match percentage for each role based on skills overlap
      const rolesWithMatch = ((data ?? []) as RoleCard[]).map((role) => {
        const requiredLower = role.required_skills.map(s => s.toLowerCase());
        const candidateLower = candidateSkills.map(s => s.toLowerCase());
        const overlap = requiredLower.filter(s => candidateLower.includes(s)).length;
        const match_pct = requiredLower.length > 0
          ? Math.round((overlap / requiredLower.length) * 100)
          : 0;
        return { ...role, match_pct };
      });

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
      setFlipped(false);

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
        // Always navigate to MCQ after a yes swipe (application recorded or already exists)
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

  // Show assessment flow after applying (MCQ → Voice)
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
        <Text style={styles.emptyText}>No more roles right now.</Text>
        <Text style={styles.emptySubtext}>Check back later for new matches.</Text>
      </View>
    );
  }

  const role = roles[0];

  return (
    <View style={styles.container}>
      {slotLimitMsg ? (
        <View style={styles.slotBanner} accessibilityRole="alert">
          <Text style={styles.slotBannerText}>{slotLimitMsg}</Text>
          <TouchableOpacity onPress={() => setSlotLimitMsg(null)} accessibilityRole="button" accessibilityLabel="Dismiss">
            <Text style={styles.slotBannerDismiss}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Card stack — Requirement 6.9 physics-based animation */}
      <Animated.View
        style={[styles.card, { transform: [{ translateX: position.x }, { translateY: position.y }, { rotate }] }]}
        {...panResponder.panHandlers}
        accessibilityRole="button"
        accessibilityLabel={`Role card: ${role.title}. Swipe right to apply, left to skip.`}
        accessibilityHint="Tap to see more details"
      >
        {/* YES / NO overlays */}
        <Animated.View style={[styles.overlay, styles.yesOverlay, { opacity: yesOpacity }]}>
          <Text style={styles.overlayText}>YES</Text>
        </Animated.View>
        <Animated.View style={[styles.overlay, styles.noOverlay, { opacity: noOpacity }]}>
          <Text style={styles.overlayText}>SKIP</Text>
        </Animated.View>

        {!flipped ? (
          // Front — Requirement 6.1 (no company name — Requirement 6.2)
          <TouchableOpacity style={styles.cardInner} onPress={() => setFlipped(true)} activeOpacity={0.95}
            accessibilityRole="button" accessibilityLabel="Tap to see more details">
            {/* Match percentage badge */}
            <View style={[styles.matchBadge, {
              backgroundColor: role.match_pct >= 70 ? '#dcfce7' : role.match_pct >= 40 ? '#fef3c7' : '#f3f4f6'
            }]}>
              <Text style={[styles.matchBadgeText, {
                color: role.match_pct >= 70 ? '#16a34a' : role.match_pct >= 40 ? '#92400e' : '#6b7280'
              }]}>
                {role.match_pct >= 70 ? '⚡ Strong match' : role.match_pct >= 40 ? '~ Good match' : '○ Possible match'} · {role.match_pct}%
              </Text>
            </View>
            <Text style={styles.roleTitle}>{role.title}</Text>
            <View style={styles.tagRow}>
              <Text style={styles.tag}>{role.work_preference}</Text>
              <Text style={styles.tag}>{role.city}</Text>
              <Text style={styles.tag}>{role.team_size} people</Text>
            </View>
            <Text style={styles.salary}>£{role.salary_min.toLocaleString()} – £{role.salary_max.toLocaleString()}</Text>
            <Text style={styles.sectionLabel}>Required skills</Text>
            <View style={styles.skillsRow}>
              {role.required_skills.slice(0, 5).map((s) => (
                <Text key={s} style={styles.skillTag}>{s}</Text>
              ))}
            </View>
            <Text style={styles.sectionLabel}>Week one</Text>
            <Text style={styles.weekOne} numberOfLines={4}>{role.week_one}</Text>
            <Text style={styles.flipHint}>Tap for more ›</Text>
          </TouchableOpacity>
        ) : (
          // Back — additional details
          <TouchableOpacity style={styles.cardInner} onPress={() => setFlipped(false)} activeOpacity={0.95}
            accessibilityRole="button" accessibilityLabel="Tap to go back">
            <Text style={styles.roleTitle}>{role.title}</Text>
            <Text style={styles.detailRow}>Experience: {role.experience_needed}</Text>
            <Text style={styles.detailRow}>Team size: {role.team_size}</Text>
            <Text style={styles.sectionLabel}>Full week one</Text>
            <Text style={styles.weekOne}>{role.week_one}</Text>
            <Text style={styles.flipHint}>‹ Tap to go back</Text>
          </TouchableOpacity>
        )}
      </Animated.View>

      {/* Action buttons */}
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: {
    width: SCREEN_WIDTH - 32, height: 480, borderRadius: 16,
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
  roleTitle: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 12 },
  matchBadge: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 10 },
  matchBadgeText: { fontSize: 12, fontWeight: '700' },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  tag: {
    backgroundColor: '#f3f4f6', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4,
    fontSize: 13, color: '#374151',
  },
  salary: { fontSize: 16, fontWeight: '600', color: '#111827', marginBottom: 16 },
  sectionLabel: { fontSize: 12, fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  skillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 16 },
  skillTag: {
    backgroundColor: '#eff6ff', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4,
    fontSize: 13, color: '#1d4ed8',
  },
  weekOne: { fontSize: 14, color: '#374151', lineHeight: 20, marginBottom: 12 },
  flipHint: { fontSize: 13, color: '#9ca3af', textAlign: 'right', marginTop: 'auto' },
  detailRow: { fontSize: 15, color: '#374151', marginBottom: 8 },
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
  emptyText: { fontSize: 18, fontWeight: '600', color: '#111827', marginBottom: 8 },
  emptySubtext: { fontSize: 14, color: '#6b7280' },
  errorText: { fontSize: 15, color: '#dc2626', textAlign: 'center', marginBottom: 16 },
  retryBtn: { backgroundColor: '#111827', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 24 },
  retryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
