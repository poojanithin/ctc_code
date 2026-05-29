export function normalizeWhatsappNumber(value: string): string | null {
  const compact = value.trim().replace(/[\s().-]/g, '');
  if (!compact) return null;

  const withPlus = compact.startsWith('00')
    ? `+${compact.slice(2)}`
    : compact.startsWith('+')
      ? compact
      : `+${compact}`;

  return /^\+[1-9]\d{7,14}$/.test(withPlus) ? withPlus : null;
}
