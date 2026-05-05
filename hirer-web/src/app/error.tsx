'use client';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: '32px', fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Something went wrong</h2>
      <p style={{ fontSize: '15px', color: '#6b7280', marginBottom: '24px', textAlign: 'center' }}>
        An unexpected error occurred. Please try again.
      </p>
      <button
        onClick={reset}
        style={{ backgroundColor: '#111827', color: '#fff', border: 'none', borderRadius: '8px', padding: '12px 24px', fontSize: '15px', fontWeight: 600, cursor: 'pointer' }}
      >
        Try again
      </button>
    </div>
  );
}
