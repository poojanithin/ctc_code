'use client';

interface FilterSensitivityProps {
  value: number;
  onChange: (value: number) => void;
}

const OPTIONS = [
  { value: 0.50, label: 'Broad', description: 'A wider candidate pool. Good for roles where you want to discover unexpected profiles or are open to adjacent experience.' },
  { value: 0.60, label: 'Balanced', description: 'Candidates with a reasonable profile match enter your queue. Recommended for most roles.' },
  { value: 0.75, label: 'Focused', description: 'Only closely matching candidates enter your queue. Best for highly specific technical roles where exact experience is essential.' },
];

export default function FilterSensitivity({ value, onChange }: FilterSensitivityProps) {
  // Find the closest matching option
  const selectedOption = OPTIONS.reduce((prev, curr) =>
    Math.abs(curr.value - value) < Math.abs(prev.value - value) ? curr : prev
  );

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900 mb-4">Minimum match % to enter your queue</h2>

      {/* Segmented selector */}
      <div className="grid grid-cols-3 gap-0 border rounded-lg overflow-hidden" style={{ borderColor: 'var(--border, #E5E7EB)' }}>
        {OPTIONS.map((option) => {
          const isSelected = option.value === selectedOption.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className="px-4 py-4 transition-colors text-center flex flex-col items-center gap-0.5"
              style={{
                backgroundColor: isSelected ? 'var(--teal-light, #E6FAF5)' : '#FFFFFF',
                borderColor: isSelected ? 'var(--teal, #14B8A6)' : 'var(--border, #E5E7EB)',
                color: isSelected ? 'var(--teal-dark, #0F766E)' : '#6B7280',
                borderWidth: isSelected ? '2px' : '1px',
                borderStyle: 'solid',
                borderRadius: 'var(--radius-md, 0.5rem)',
                margin: '4px',
              }}
              aria-pressed={isSelected}
            >
              <span className="text-base font-bold">{Math.round(option.value * 100)}%</span>
              <span className="text-xs font-medium">{option.label}</span>
            </button>
          );
        })}
      </div>

      {/* Description */}
      <p className="text-sm text-gray-600 mt-4 min-h-[40px]">
        {selectedOption.description}
      </p>
    </div>
  );
}
