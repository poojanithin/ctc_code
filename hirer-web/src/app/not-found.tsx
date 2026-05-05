export default function NotFound() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: '32px', fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Page not found</h2>
      <p style={{ fontSize: '15px', color: '#6b7280', marginBottom: '24px' }}>
        The page you are looking for does not exist.
      </p>
      <a href="/dashboard" style={{ backgroundColor: '#111827', color: '#fff', borderRadius: '8px', padding: '12px 24px', fontSize: '15px', fontWeight: 600, textDecoration: 'none' }}>
        Go to dashboard
      </a>
    </div>
  );
}
