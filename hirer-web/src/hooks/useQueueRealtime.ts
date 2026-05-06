'use client';
import { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase';

/**
 * Subscribes to realtime changes on the review_queue for a specific role.
 * Calls onNewCandidate when a new row is inserted (candidate entered the queue).
 * Calls onQueueChange when any row is updated or deleted.
 */
export function useQueueRealtime(
  roleId: string | null,
  { onNewCandidate, onQueueChange }: {
    onNewCandidate?: () => void;
    onQueueChange?: () => void;
  }
) {
  const supabase = createClient();
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    if (!roleId) return;

    // Clean up previous channel
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    const channel = supabase
      .channel(`review_queue:${roleId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'review_queue',
        filter: `role_id=eq.${roleId}`,
      }, () => {
        onNewCandidate?.();
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'review_queue',
        filter: `role_id=eq.${roleId}`,
      }, () => {
        onQueueChange?.();
      })
      .on('postgres_changes', {
        event: 'DELETE',
        schema: 'public',
        table: 'review_queue',
        filter: `role_id=eq.${roleId}`,
      }, () => {
        onQueueChange?.();
      })
      .subscribe();

    channelRef.current = channel;

    return () => {
      supabase.removeChannel(channel);
      channelRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleId]);
}
