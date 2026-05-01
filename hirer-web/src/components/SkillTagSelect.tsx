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
  const supabase = createClient();

  useEffect(() => {
    supabase
      .from('skills')
      .select('name')
      .order('name')
      .then(({ data }) => {
        setAllSkills((data ?? []).map((s: { name: string }) => s.name));
        setLoading(false);
      });
  }, [supabase]);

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
    <div style={{ marginBottom: '18px' }}>
      <label style={s.label}>
        {label}{required ? ' *' : ''}{' '}
        <span style={s.hint}>max {max} · {selected.length}/{max} selected</span>
      </label>

      {/* Selected tags */}
      {selected.length > 0 && (
        <div style={s.selectedRow}>
          {selected.map((skill) => (
            <button
              key={skill}
              type="button"
              style={s.selectedTag}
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
        <div style={{ position: 'relative' }}>
          <input
            ref={inputRef}
            style={{ ...s.input, ...(error ? s.inputError : {}) }}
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
            <div style={s.dropdown} role="listbox" aria-label={`${label} suggestions`}>
              {filtered.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  style={s.dropdownItem}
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
                  style={{ ...s.dropdownItem, ...s.customItem }}
                  onMouseDown={() => handleAdd(search)}
                  role="option"
                  aria-selected={false}
                >
                  Add "{search.trim()}"
                </button>
              )}
              {filtered.length === 0 && !search.trim() && (
                <p style={s.emptyMsg}>Start typing to search skills</p>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p style={s.error} role="alert">{error}</p>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  label: { display: 'block', fontSize: '14px', fontWeight: 500, color: '#111827', marginBottom: '8px' },
  hint: { fontSize: '12px', color: '#9ca3af', fontWeight: 400 },
  selectedRow: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' },
  selectedTag: {
    display: 'inline-flex', alignItems: 'center', gap: '4px',
    backgroundColor: '#2563eb', color: '#fff', border: 'none',
    borderRadius: '20px', padding: '4px 12px', fontSize: '13px',
    fontWeight: 500, cursor: 'pointer',
  },
  input: {
    width: '100%', border: '1px solid #d1d5db', borderRadius: '8px',
    padding: '10px 14px', fontSize: '15px', color: '#111827',
    outline: 'none', boxSizing: 'border-box',
  },
  inputError: { borderColor: '#dc2626' },
  dropdown: {
    position: 'absolute', top: '100%', left: 0, right: 0,
    backgroundColor: '#fff', border: '1px solid #d1d5db',
    borderRadius: '8px', marginTop: '4px', zIndex: 50,
    maxHeight: '240px', overflowY: 'auto',
    boxShadow: '0 4px 16px rgba(0,0,0,0.1)',
  },
  dropdownItem: {
    display: 'block', width: '100%', textAlign: 'left',
    padding: '10px 14px', border: 'none', background: 'none',
    fontSize: '14px', color: '#111827', cursor: 'pointer',
    borderBottom: '1px solid #f3f4f6',
  },
  customItem: { color: '#2563eb', fontWeight: 500 },
  emptyMsg: { padding: '12px 14px', color: '#9ca3af', fontSize: '13px', margin: 0 },
  error: { color: '#dc2626', fontSize: '13px', marginTop: '4px' },
};
