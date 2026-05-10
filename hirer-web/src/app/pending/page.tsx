'use client';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

export default function PendingPage() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg-tertiary)' }}>
      <div className="bg-white rounded-[var(--radius-lg)] p-10 max-w-md text-center" style={{ border: '0.5px solid var(--border)' }}>
        <div className="w-14 h-14 rounded-full mx-auto mb-4 flex items-center justify-center" style={{ background: '#F0F9FF' }}>
          <span className="text-2xl">⏳</span>
        </div>
        <h1 className="font-syne text-xl font-extrabold m-0 mb-2">Account under review</h1>
        <p className="text-sm text-gray-600 m-0 mb-4 leading-relaxed">
          Thanks for signing up! We review new accounts to ensure quality for both hirers and candidates. You&apos;ll receive an email once your account is activated — usually within 24 hours.
        </p>
        <p className="text-xs text-gray-400 m-0 mb-6">
          Have an invite link? <a href="/auth" className="underline" style={{ color: 'var(--teal)' }}>Sign up with it</a> for instant access.
        </p>
        <button
          onClick={async () => { await supabase.auth.signOut(); window.location.href = '/auth'; }}
          className="text-xs text-gray-400 bg-transparent border-none cursor-pointer hover:text-gray-600"
        >
          Log out
        </button>
      </div>
    </div>
  );
}
