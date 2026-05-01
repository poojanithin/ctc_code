/**
 * security-headers — shared HTTPS/HSTS and security response headers.
 *
 * All edge functions should include these headers on every response.
 * Requirements: 18.2, 18.4, 23.3
 */

/**
 * Returns security headers to include on every response.
 * - Strict-Transport-Security enforces HTTPS (Requirement 23.3)
 * - X-Content-Type-Options prevents MIME sniffing
 * - X-Frame-Options prevents clickjacking
 * - Content-Security-Policy restricts resource loading
 */
export function securityHeaders(): Record<string, string> {
  return {
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
}

/**
 * Merge security headers into an existing headers object.
 */
export function withSecurityHeaders(
  headers: Record<string, string> = {},
): Record<string, string> {
  return { ...headers, ...securityHeaders() };
}

/**
 * Build a JSON response with security headers applied.
 */
export function secureJsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...securityHeaders(),
    },
  });
}
