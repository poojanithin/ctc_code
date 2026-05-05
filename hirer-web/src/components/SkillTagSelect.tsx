'use client';
/**
 * SkillTagSelect — autocomplete tag input backed by the skills lookup table.
 *
 * - Fetches skills from DB on mount
 * - Filters by search term as user types
 * - Allows selecting up to `max` skills
 * - Allows adding custom skills not in the DB list
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

interface Props {
  label: string;
  selected: string[];
  onToggle: (skill: string) => void;
  max: number;
  error?: string;
  required?: boolean;
}

export default function SkillTagSelect({ label, selected, onToggle, max, error, required }: Props) {
  const [allSkills, setAllSkills] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase
      .from('skills')
      .select('name')
      .order('name')
      .then(({ data }) => {
        setAllSkills((data ?? []).map((s: { name: string }) => s.name));
        setLoading(false);
      });
  }, []);

  const filtered = allSkills.filter(
    (s) =>
      s.toLowerCase().includes(search.toLowerCase()) &&
      !selected.includes(s)
  ).slice(0, 20);

  const handleAdd = useCallback((skill: string) => {
    const trimmed = skill.trim();
    if (!trimmed || selected.length >= max) return;
    onToggle(trimmed);
    setSearch('');
    inputRef.current?.focus();
  }, [selected, max, onToggle]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered.length > 0) {
        handleAdd(filtered[0]);
      } else if (search.trim()) {
        handleAdd(search);
      }
    }
    if (e.key === 'Escape') setOpen(false);
  }, [filtered, search, handleAdd]);

  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-900 mb-2">
        {label}{required ? ' *' : ''}{' '}
        <span className="text-xs text-gray-400 font-normal">max {max} · {selected.length}/{max} selected</span>
      </label>

      {/* Selected tags */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {selected.map((skill) => (
            <button
              key={skill}
              type="button"
              className="inline-flex items-center gap-1 bg-blue-600 text-white border-none rounded-full px-3 py-1 text-[13px] font-medium cursor-pointer"
              onClick={() => onToggle(skill)}
              aria-label={`Remove ${skill}`}
            >
              {skill} ✕
            </button>
          ))}
        </div>
      )}

      {/* Search input */}
      {selected.length < max && (
        <div className="relative">
          <input
            ref={inputRef}
            className={`w-full border rounded-lg px-3.5 py-2.5 text-[15px] text-gray-900 outline-none box-border ${error ? 'border-red-600' : 'border-gray-300'}`}
            value={search}
            onChange={(e) => { setSearch(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={handleKeyDown}
            placeholder={loading ? 'Loading skills…' : 'Search or type a skill…'}
            disabled={loading}
            aria-label={`Search ${label}`}
            aria-expanded={open}
            aria-autocomplete="list"
          />

          {/* Dropdown */}
          {open && (search.length > 0 || filtered.length > 0) && (
            <div className="absolute top-full left-0 right-0 bg-white border border-gray-300 rounded-lg mt-1 z-50 max-h-60 overflow-y-auto shadow-lg" role="listbox" aria-label={`${label} suggestions`}>
              {filtered.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  className="block w-full text-left px-3.5 py-2.5 border-none bg-transparent text-sm text-gray-900 cursor-pointer border-b border-gray-100"
                  onMouseDown={() => handleAdd(skill)}
                  role="option"
                  aria-selected={false}
                >
                  {skill}
                </button>
              ))}
              {/* Allow adding custom skill not in list */}
              {search.trim() && !allSkills.includes(search.trim()) && (
                <button
                  type="button"
                  className="block w-full text-left px-3.5 py-2.5 border-none bg-transparent text-sm text-blue-600 font-medium cursor-pointer border-b border-gray-100"
                  onMouseDown={() => handleAdd(search)}
                  role="option"
                  aria-selected={false}
                >
                  Add &quot;{search.trim()}&quot;
                </button>
              )}
              {filtered.length === 0 && !search.trim() && (
                <p className="px-3.5 py-3 text-gray-400 text-[13px] m-0">Start typing to search skills</p>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="text-red-600 text-[13px] mt-1" role="alert">{error}</p>}
    </div>
  );
}
