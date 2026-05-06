'use client';

import { useState, useEffect } from 'react';
import { createClient, edgeFunctionUrl } from '@/lib/supabase';

interface Question {
  id: string;
  text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: 'A' | 'B' | 'C' | 'D';
  tags: string[];
  source: 'platform' | 'hirer_custom';
  status: string;
  usage_count: number;
  created_at: string;
}

const STATUS_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  active: { label: 'Active', color: '#065F46', bg: '#D1FAE5' },
  pending_review: { label: 'Pending Review', color: '#92400E', bg: '#FEF3C7' },
  approved: { label: 'Approved', color: '#065F46', bg: '#D1FAE5' },
  rejected: { label: 'Rejected', color: '#991B1B', bg: '#FEE2E2' },
};

export default function MyQuestionsPage() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const supabase = createClient();

  useEffect(() => {
    fetchQuestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchQuestions = async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setError('Not authenticated.');
        return;
      }

      const { data: hirerData } = await supabase
        .from('hirers')
        .select('id')
        .eq('auth_user_id', session.user.id)
        .single();

      if (!hirerData) {
        setError('Hirer account not found.');
        return;
      }

      const params = new URLSearchParams({ hirer_id: hirerData.id });
      const res = await fetch(`${edgeFunctionUrl('questions')}/mine?${params}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setQuestions(data);
      } else {
        setError('Failed to load questions.');
      }
    } catch {
      setError('Something went wrong.');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this question?')) return;

    setDeleting(id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(`${edgeFunctionUrl('questions')}/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        setQuestions(questions.filter(q => q.id !== id));
      }
    } catch {
      // Silently fail
    } finally {
      setDeleting(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-10">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">My Questions</h1>
        <div className="flex items-center gap-2">
          <svg className="animate-spin h-5 w-5 text-gray-900" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="text-gray-600">Loading questions...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-900">My Questions</h1>
        <span className="text-sm text-gray-500">{questions.length} question{questions.length !== 1 ? 's' : ''}</span>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm mb-4">
          {error}
        </div>
      )}

      {questions.length === 0 && !error && (
        <div className="text-center py-12">
          <p className="text-gray-500 mb-2">You haven&apos;t created any custom questions yet.</p>
          <p className="text-sm text-gray-400">Custom questions created during role posting will appear here.</p>
        </div>
      )}

      <div className="space-y-3">
        {questions.map(q => {
          const statusInfo = STATUS_LABELS[q.status] || STATUS_LABELS.active;
          return (
            <div key={q.id} className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm">
              <div className="flex justify-between items-start gap-4">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 mb-2">{q.text}</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    {q.tags.map(tag => (
                      <span key={tag} className="inline-block bg-blue-50 text-blue-700 rounded-full px-2.5 py-0.5 text-xs font-semibold">
                        {tag}
                      </span>
                    ))}
                    <span
                      className="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold"
                      style={{ backgroundColor: statusInfo.bg, color: statusInfo.color }}
                    >
                      {statusInfo.label}
                    </span>
                    {q.usage_count > 0 && (
                      <span className="text-xs text-gray-400">Used {q.usage_count}×</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(q.id)}
                  disabled={deleting === q.id}
                  className="bg-white text-red-600 border border-red-200 hover:bg-red-50 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  {deleting === q.id ? '...' : 'Delete'}
                </button>
              </div>

              {/* Options preview */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(['A', 'B', 'C', 'D'] as const).map(letter => {
                  const optionKey = `option_${letter.toLowerCase()}` as keyof Question;
                  const isCorrect = q.correct_answer === letter;
                  return (
                    <div
                      key={letter}
                      className="text-xs px-2.5 py-1.5 rounded-md"
                      style={{
                        backgroundColor: isCorrect ? '#D1FAE5' : '#F9FAFB',
                        color: isCorrect ? '#065F46' : '#6B7280',
                      }}
                    >
                      <span className="font-semibold">{letter}.</span> {q[optionKey] as string}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
