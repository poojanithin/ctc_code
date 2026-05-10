/**
 * CORS configuration — restrict to known domains in production.
 */
const ALLOWED_ORIGINS = [
  'https://cutthecrapp.me',
  'https://www.cutthecrapp.me',
  'https://app.cutthecrapp.me',
  'http://localhost:3000',  // dev
  'http://localhost:8081',  // expo dev
];

export function getCorsHeaders(requestOrigin?: string | null): Record<string, string> {
  const origin = requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin)
    ? requestOrigin
    : ALLOWED_ORIGINS[0];
  
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  };
}
