'use client';

import { useState, useMemo } from 'react';

interface QuestionPickerTagSelectorProps {
  suggestedTags: string[];
  selectedTags: string[];
  onTagsChange: (tags: string[]) => void;
  onBrowse: () => void;
  questionCount: number;
}

const ALL_TAGS = [
  'Node.js', 'TypeScript', 'PostgreSQL', 'System Design', 'React',
  'Python', 'Leadership', 'Product Management', 'AWS', 'Data Analysis',
  'JavaScript', 'Go', 'Rust', 'Docker', 'Kubernetes', 'GraphQL',
  'Machine Learning', 'DevOps', 'Security', 'Communication',
];

export default function QuestionPickerTagSelector({
  suggestedTags,
  selectedTags,
  onTagsChange,
  onBrowse,
  questionCount,
}: QuestionPickerTagSelectorProps) {
  const [search, setSearch] = useState('');

  const filteredTags = useMemo(() => {
    const query = search.toLowerCase().trim();
    if (!query) return ALL_TAGS;
    return ALL_TAGS.filter(tag => tag.toLowerCase().includes(query));
  }, [search]);

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      onTagsChange(selectedTags.filter(t => t !== tag));
    } else {
      onTagsChange([...selectedTags, tag]);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-gray-200">
        <h3 className="text-base font-semibold text-gray-900 mb-1">Select topics</h3>
        <p className="text-sm text-gray-500">Choose tags to find relevant questions</p>
      </div>

      <div className="px-6 py-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search tags..."
          className="w-full border border-gray-300 rounded-lg px-3.5 py-2 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
        />
      </div>

      {/* Suggested tags */}
      {suggestedTags.length > 0 && !search && (
        <div className="px-6 pb-3">
          <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-2">Suggested from role skills</p>
          <div className="flex flex-wrap gap-2">
            {suggestedTags.map(tag => (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                className="px-3 py-1.5 text-xs font-medium rounded-full transition-colors"
                style={{
                  backgroundColor: selectedTags.includes(tag) ? 'var(--teal-light, #E6FAF5)' : '#F3F4F6',
                  color: selectedTags.includes(tag) ? 'var(--teal-dark, #0F766E)' : '#6B7280',
                  border: selectedTags.includes(tag) ? '1px solid var(--teal, #14B8A6)' : '1px solid transparent',
                }}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* All tags */}
      <div className="flex-1 overflow-y-auto px-6 pb-4">
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-2">All topics</p>
        <div className="flex flex-wrap gap-2">
          {filteredTags.map(tag => (
            <button
              key={tag}
              type="button"
              onClick={() => toggleTag(tag)}
              className="px-3 py-1.5 text-xs font-medium rounded-full transition-colors"
              style={{
                backgroundColor: selectedTags.includes(tag) ? 'var(--teal-light, #E6FAF5)' : '#F3F4F6',
                color: selectedTags.includes(tag) ? 'var(--teal-dark, #0F766E)' : '#6B7280',
                border: selectedTags.includes(tag) ? '1px solid var(--teal, #14B8A6)' : '1px solid transparent',
              }}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* Browse button */}
      <div className="px-6 py-4 border-t border-gray-200">
        <button
          type="button"
          onClick={onBrowse}
          disabled={selectedTags.length === 0}
          className="w-full rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-50 transition-colors"
          style={{
            backgroundColor: selectedTags.length > 0 ? 'var(--teal, #14B8A6)' : '#E5E7EB',
            color: selectedTags.length > 0 ? 'white' : '#9CA3AF',
          }}
        >
          Browse questions {questionCount > 0 ? `(${questionCount})` : ''}
        </button>
      </div>
    </div>
  );
}
