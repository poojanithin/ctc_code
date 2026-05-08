'use client';
/**
 * NotificationBell — in-app notification dropdown for hirers.
 *
 * Shows a bell icon with unread count badge. Click opens a dropdown
 * with recent notifications. Subscribes to realtime for live updates.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
}

interface Props {
  hirerId: string;
}

export default function NotificationBell({ hirerId }: Props) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Fetch notifications
  const fetchNotifications = useCallback(async () => {
    const { data } = await supabase
      .from('hirer_notifications')
      .select('id, type, title, body, read_at, created_at')
      .eq('hirer_id', hirerId)
      .order('created_at', { ascending: false })
      .limit(20);
    const items = (data ?? []) as Notification[];
    setNotifications(items);
    setUnreadCount(items.filter(n => !n.read_at).length);
  }, [hirerId]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  // Realtime subscription for new notifications
  useEffect(() => {
    if (!hirerId) return;
    const channel = supabase
      .channel(`notifications:${hirerId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'hirer_notifications',
        filter: `hirer_id=eq.${hirerId}`,
      }, (payload) => {
        const newNotif = payload.new as Notification;
        setNotifications(prev => [newNotif, ...prev].slice(0, 20));
        setUnreadCount(prev => prev + 1);
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [hirerId]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Mark all as read
  const markAllRead = async () => {
    const unreadIds = notifications.filter(n => !n.read_at).map(n => n.id);
    if (unreadIds.length === 0) return;
    await supabase
      .from('hirer_notifications')
      .update({ read_at: new Date().toISOString() })
      .in('id', unreadIds);
    setNotifications(prev => prev.map(n => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    setUnreadCount(0);
  };

  const iconForType = (type: string): string => {
    switch (type) {
      case 'match_created': return '🤝';
      case 'verdict_submitted': return '📋';
      case 'candidate_replied': return '💬';
      case 'role_expiring': return '⏰';
      case 'role_expired': return '📦';
      case 'outreach_sent': return '📧';
      default: return '🔔';
    }
  };

  const timeAgo = (dateStr: string): string => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(diff / 3600000);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(diff / 86400000);
    if (days < 7) return `${days}d ago`;
    return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setOpen(!open)}
        className="relative bg-transparent border-none cursor-pointer p-1.5 rounded-[var(--radius-md)] hover:bg-gray-100"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-gray-600">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 rounded-full flex items-center justify-center text-[10px] font-bold text-white px-1" style={{ background: '#EF4444' }}>
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 top-full mt-2 w-[340px] bg-white rounded-[var(--radius-lg)] shadow-lg overflow-hidden z-50"
          style={{ border: '0.5px solid var(--border)' }}
        >
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '0.5px solid var(--border)' }}>
            <span className="text-xs font-semibold text-gray-700">Notifications</span>
            {unreadCount > 0 && (
              <button
                onClick={markAllRead}
                className="text-[10px] bg-transparent border-none cursor-pointer p-0 font-medium"
                style={{ color: 'var(--teal)' }}
              >
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[360px] overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs text-gray-400 m-0">No notifications yet.</p>
              </div>
            ) : (
              notifications.map(n => (
                <div
                  key={n.id}
                  className="px-4 py-3 flex gap-3 items-start hover:bg-gray-50 transition-colors"
                  style={{
                    borderBottom: '0.5px solid var(--border)',
                    background: n.read_at ? 'white' : 'rgba(15,155,142,0.03)',
                  }}
                >
                  <span className="text-sm flex-shrink-0 mt-0.5">{iconForType(n.type)}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-gray-900 m-0 leading-snug">{n.title}</p>
                    {n.body && <p className="text-[11px] text-gray-500 m-0 mt-0.5 truncate">{n.body}</p>}
                    <p className="text-[10px] text-gray-400 m-0 mt-1">{timeAgo(n.created_at)}</p>
                  </div>
                  {!n.read_at && (
                    <span className="w-2 h-2 rounded-full flex-shrink-0 mt-1.5" style={{ background: 'var(--teal)' }} />
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
