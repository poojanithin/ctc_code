'use client';

import { useState } from 'react';

interface QuestionPickerCustomFormProps {
  initialTags: string[];
  onSave: (question: {
    text: string;
    option_a: string;
    option_b: string;
    option_c: string;
    option_d: string;
    correct_answer: 'A' | 'B' | 'C' | 'D';
    tags: string[];
  }) => void;
  onCancel: () => void;
  saving?: boolean;
}

export default function QuestionPickerCustomForm({
  initialTags,
  onSave,
  onCancel,
  saving = false,
}: QuestionPickerCustomFormProps) {
  const [text, setText] = useState('');
  const [optionA, setOptionA] = useState('');
  const [optionB, setOptionB] = useState('');
  const [optionC, setOptionC] = useState('');
  const [optionD, setOptionD] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState<'A' | 'B' | 'C' | 'D'>('A');
  const [tags, setTags] = useState<string[]>(initialTags.length > 0 ? [initialTags[0]] : []);
  const [tagInput, setTagInput] = useState('');

  const isValid = text.trim() && optionA.trim() && optionB.trim() && optionC.trim() && optionD.trim() && tags.length > 0;

  const handleSubmit = () => {
    if (!isValid) return;
    onSave({
      text: text.trim(),
      option_a: optionA.trim(),
      option_b: optionB.trim(),
      option_c: optionC.trim(),
      option_d: optionD.trim(),
      correct_answer: correctAnswer,
      tags,
    });
  };

  const addTag = () => {
    const tag = tagInput.trim();
    if (tag && !tags.includes(tag)) {
      setTags([...tags, tag]);
      setTagInput('');
    }
  };

  const removeTag = (tag: string) => {
    setTags(tags.filter(t => t !== tag));
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-gray-200">
        <h3 className="text-base font-semibold text-gray-900 mb-1">Create custom question</h3>
        <p className="text-sm text-gray-500">This question will be saved to your question bank</p>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Question text *</label>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            rows={3}
            placeholder="Enter the question..."
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Option A *</label>
          <input
            value={optionA}
            onChange={(e) => setOptionA(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="Option A"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Option B *</label>
          <input
            value={optionB}
            onChange={(e) => setOptionB(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="Option B"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Option C *</label>
          <input
            value={optionC}
            onChange={(e) => setOptionC(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="Option C"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Option D *</label>
          <input
            value={optionD}
            onChange={(e) => setOptionD(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
            placeholder="Option D"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Correct answer *</label>
          <select
            value={correctAnswer}
            onChange={(e) => setCorrectAnswer(e.target.value as 'A' | 'B' | 'C' | 'D')}
            className="w-full border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
          >
            <option value="A">A</option>
            <option value="B">B</option>
            <option value="C">C</option>
            <option value="D">D</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Tags *</label>
          <div className="flex flex-wrap gap-2 mb-2">
            {tags.map(tag => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full"
                style={{
                  backgroundColor: 'var(--teal-light, #E6FAF5)',
                  color: 'var(--teal-dark, #0F766E)',
                }}
              >
                {tag}
                <button type="button" onClick={() => removeTag(tag)} className="text-current hover:opacity-70">×</button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
              className="flex-1 border border-gray-300 rounded-lg px-3.5 py-2 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
              placeholder="Add a tag..."
            />
            <button
              type="button"
              onClick={addTag}
              className="px-3 py-2 text-sm font-medium rounded-lg border border-gray-300 hover:bg-gray-50"
            >
              Add
            </button>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 rounded-lg px-4 py-2 text-sm font-medium"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!isValid || saving}
          className="rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-50 transition-colors"
          style={{
            backgroundColor: 'var(--teal, #14B8A6)',
            color: 'white',
          }}
        >
          {saving ? 'Saving...' : 'Save & Add to Role'}
        </button>
      </div>
    </div>
  );
}
