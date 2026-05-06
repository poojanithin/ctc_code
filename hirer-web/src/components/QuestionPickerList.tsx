'use client';

import { useState, useMemo } from 'react';

export interface Question {
  id: string;
  text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: 'A' | 'B' | 'C' | 'D';
  tags: string[];
  source: 'platform' | 'hirer_custom';
  status?: string;
  usage_count?: number;
}

interface QuestionPickerListProps {
  customQuestions: Question[];
  platformQuestions: Question[];
  alreadySelected: string[];
  onAddSelected: (questions: Question[]) => void;
  onBack: () => void;
  onCreateCustom: () => void;
}

export default function QuestionPickerList({
  customQuestions,
  platformQuestions,
  alreadySelected,
  onAddSelected,
  onBack,
  onCreateCustom,
}: QuestionPickerListProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');

  const filteredCustom = useMemo(() => {
    const query = search.toLowerCase().trim();
    if (!query) return customQuestions;
    return customQuestions.filter(q => q.text.toLowerCase().includes(query));
  }, [customQuestions, search]);

  const filteredPlatform = useMemo(() => {
    const query = search.toLowerCase().trim();
    if (!query) return platformQuestions;
    return platformQuestions.filter(q => q.text.toLowerCase().includes(query));
  }, [platformQuestions, search]);

  const toggleQuestion = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelected(next);
  };

  const handleAdd = () => {
    const allQuestions = [...customQuestions, ...platformQuestions];
    const selectedQuestions = allQuestions.filter(q => selected.has(q.id));
    onAddSelected(selectedQuestions);
  };

  const renderQuestion = (q: Question) => {
    const isAlreadyAdded = alreadySelected.includes(q.id);
    const isChecked = selected.has(q.id);

    return (
      <label
        key={q.id}
        className="flex items-start gap-3 p-3 rounded-lg hover:bg-gray-50 cursor-pointer transition-colors"
        style={{
          opacity: isAlreadyAdded ? 0.5 : 1,
          pointerEvents: isAlreadyAdded ? 'none' : 'auto',
        }}
      >
        <input
          type="checkbox"
          checked={isChecked}
          disabled={isAlreadyAdded}
          onChange={() => toggleQuestion(q.id)}
          className="mt-0.5 h-4 w-4 rounded border-gray-300"
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-gray-900 leading-snug">{q.text}</p>
          <div className="flex items-center gap-2 mt-1">
            {q.tags.map(tag => (
              <span key={tag} className="inline-block bg-blue-50 text-blue-700 rounded-full px-2 py-0.5 text-[10px] font-semibold">
                {tag}
              </span>
            ))}
            {isAlreadyAdded && (
              <span className="text-[10px] text-gray-400">Already added</span>
            )}
          </div>
        </div>
      </label>
    );
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-6 py-4 border-b border-gray-200 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="text-gray-500 hover:text-gray-900 text-sm"
          aria-label="Back to tags"
        >
          ← Back
        </button>
        <h3 className="text-base font-semibold text-gray-900">Select questions</h3>
      </div>

      {/* Search */}
      <div className="px-6 py-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search questions..."
          className="w-full border border-gray-300 rounded-lg px-3.5 py-2 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
        />
      </div>

      {/* Question list */}
      <div className="flex-1 overflow-y-auto px-6 pb-4">
        {/* Custom questions */}
        {filteredCustom.length > 0 && (
          <div className="mb-4">
            <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-2">Your questions</p>
            <div className="space-y-1">
              {filteredCustom.map(renderQuestion)}
            </div>
          </div>
        )}

        {/* Platform questions */}
        {filteredPlatform.length > 0 && (
          <div>
            <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-2">CutTheCrap question bank</p>
            <div className="space-y-1">
              {filteredPlatform.map(renderQuestion)}
            </div>
          </div>
        )}

        {filteredCustom.length === 0 && filteredPlatform.length === 0 && (
          <div className="text-center py-8">
            <p className="text-sm text-gray-500">No questions found for the selected tags.</p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCreateCustom}
          className="text-sm font-medium hover:underline"
          style={{ color: 'var(--teal, #14B8A6)' }}
        >
          + Create custom question
        </button>
        <button
          type="button"
          onClick={handleAdd}
          disabled={selected.size === 0}
          className="rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-50 transition-colors"
          style={{
            backgroundColor: selected.size > 0 ? 'var(--teal, #14B8A6)' : '#E5E7EB',
            color: selected.size > 0 ? 'white' : '#9CA3AF',
          }}
        >
          Add selected ({selected.size})
        </button>
      </div>
    </div>
  );
}
