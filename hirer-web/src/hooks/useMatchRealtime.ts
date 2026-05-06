'use client';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase';

interface MatchEvent {
  id: string;
  candidate_id: string;
  role_id: string;
  hirer_id: string;
  matched_at: string;
}

export function useMatchRealtime(hirerId: string | null) {
  const [matchQueue, setMatchQueue] = useState<MatchEvent[]>([]);
  const [currentMatch, setCurrentMatch] = useState<MatchEvent | null>(null);
  const supabase = createClient();

  useEffect(() => {
    if (!hirerId) return;

    const channel = supabase
      .channel(`matches:${hirerId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'matches',
        filter: `hirer_id=eq.${hirerId}`,
      }, (payload) => {
        const matchId = payload.new.id;
        const seen = typeof window !== 'undefined' && localStorage.getItem(`match_seen_${matchId}`);
        if (!seen) {
          setMatchQueue(prev => [...prev, payload.new as MatchEvent]);
        }
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hirerId]);

  // Process queue: show one at a time
  useEffect(() => {
    if (!currentMatch && matchQueue.length > 0) {
      setCurrentMatch(matchQueue[0]);
      setMatchQueue(prev => prev.slice(1));
    }
  }, [currentMatch, matchQueue]);

  const dismissMatch = () => {
    if (currentMatch) {
      localStorage.setItem(`match_seen_${currentMatch.id}`, 'true');
      setCurrentMatch(null);
    }
  };

  return { currentMatch, dismissMatch };
}
