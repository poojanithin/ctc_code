'use client';

import { useState, useEffect, useCallback } from 'react';
import { edgeFunctionUrl } from '@/lib/supabase';
import QuestionPickerTagSelector from './QuestionPickerTagSelector';
import QuestionPickerList, { Question } from './QuestionPickerList';
import QuestionPickerCustomForm from './QuestionPickerCustomForm';

interface QuestionPickerProps {
  open: boolean;
  onClose: () => void;
  onAdd: (questions: Question[]) => void;
  initialTags: string[];
  alreadySelected: string[];
  hirerId: string;
}

type PickerState = 'tags' | 'list' | 'custom';

export default function QuestionPicker({
  open,
  onClose,
  onAdd,
  initialTags,
  alreadySelected,
  hirerId,
}: QuestionPickerProps) {
  const [state, setState] = useState<PickerState>('tags');
  const [selectedTags, setSelectedTags] = useState<string[]>(initialTags);
  const [customQuestions, setCustomQuestions] = useState<Question[]>([]);
  const [platformQuestions, setPlatformQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset state when panel opens
  useEffect(() => {
    if (open) {
      setState('tags');
      setSelectedTags(initialTags);
      setCustomQuestions([]);
      setPlatformQuestions([]);
    }
  }, [open, initialTags]);

  const fetchQuestions = useCallback(async (tags: string[]) => {
    if (tags.length === 0) return;
    setLoading(true);
    try {
      const { createClient } = await import('@/lib/supabase');
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const params = new URLSearchParams({
        tags: tags.join(','),
        hirer_id: hirerId,
      });

      const res = await fetch(`${edgeFunctionUrl('questions')}?${params}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (res.ok) {
        const data = await res.json();
        setCustomQuestions(data.custom || []);
        setPlatformQuestions(data.platform || []);
      }
    } catch (err) {
      console.error('Failed to fetch questions:', err);
    } finally {
      setLoading(false);
    }
  }, [hirerId]);

  const handleBrowse = () => {
    fetchQuestions(selectedTags);
    setState('list');
  };

  const handleAddSelected = (questions: Question[]) => {
    onAdd(questions);
    onClose();
  };

  const handleSaveCustom = async (question: {
    text: string;
    option_a: string;
    option_b: string;
    option_c: string;
    option_d: string;
    correct_answer: 'A' | 'B' | 'C' | 'D';
    tags: string[];
  }) => {
    setSaving(true);
    try {
      const { createClient } = await import('@/lib/supabase');
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(edgeFunctionUrl('questions'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(question),
      });

      if (res.ok) {
        const saved = await res.json();
        // Add the saved question directly to the role
        const newQuestion: Question = {
          id: saved.id,
          text: saved.text,
          option_a: saved.option_a,
          option_b: saved.option_b,
          option_c: saved.option_c,
          option_d: saved.option_d,
          correct_answer: saved.correct_answer,
          tags: saved.tags,
          source: 'hirer_custom',
          status: saved.status,
        };
        onAdd([newQuestion]);
        onClose();
      }
    } catch (err) {
      console.error('Failed to save custom question:', err);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 bg-black/40 z-40"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <div
        className="fixed top-0 right-0 bottom-0 w-[480px] max-w-full bg-white shadow-2xl z-50 flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="Question picker"
      >
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 text-gray-400 hover:text-gray-900 z-10"
          aria-label="Close"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M15 5L5 15M5 5l10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>

        {/* Loading overlay */}
        {loading && (
          <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-20">
            <div className="flex items-center gap-2">
              <svg className="animate-spin h-5 w-5 text-gray-900" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span className="text-sm text-gray-600">Loading questions...</span>
            </div>
          </div>
        )}

        {/* Content based on state */}
        {state === 'tags' && (
          <QuestionPickerTagSelector
            suggestedTags={initialTags}
            selectedTags={selectedTags}
            onTagsChange={setSelectedTags}
            onBrowse={handleBrowse}
            questionCount={customQuestions.length + platformQuestions.length}
          />
        )}

        {state === 'list' && (
          <QuestionPickerList
            customQuestions={customQuestions}
            platformQuestions={platformQuestions}
            alreadySelected={alreadySelected}
            onAddSelected={handleAddSelected}
            onBack={() => setState('tags')}
            onCreateCustom={() => setState('custom')}
          />
        )}

        {state === 'custom' && (
          <QuestionPickerCustomForm
            initialTags={selectedTags}
            onSave={handleSaveCustom}
            onCancel={() => setState('list')}
            saving={saving}
          />
        )}
      </div>
    </>
  );
}
