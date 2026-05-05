/**
 * Structured logger for edge functions.
 * Provides consistent log format with severity levels, request context,
 * and function name. Outputs JSON to console for Supabase log ingestion.
 *
 * Usage:
 *   const log = createLogger('matching-engine');
 *   log.info('Processing candidate', { candidateId, roleId });
 *   log.error('Failed to fetch role', { roleId, error: err.message });
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  function_name: string;
  message: string;
  timestamp: string;
  request_id?: string;
  metadata?: Record<string, unknown>;
}

export interface Logger {
  debug(message: string, metadata?: Record<string, unknown>): void;
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
  withRequestId(requestId: string): Logger;
}

function formatEntry(entry: LogEntry): string {
  return JSON.stringify(entry);
}

export function createLogger(functionName: string, requestId?: string): Logger {
  function log(level: LogLevel, message: string, metadata?: Record<string, unknown>): void {
    const entry: LogEntry = {
      level,
      function_name: functionName,
      message,
      timestamp: new Date().toISOString(),
      ...(requestId ? { request_id: requestId } : {}),
      ...(metadata ? { metadata } : {}),
    };

    const formatted = formatEntry(entry);

    switch (level) {
      case 'debug':
        console.debug(formatted);
        break;
      case 'info':
        console.info(formatted);
        break;
      case 'warn':
        console.warn(formatted);
        break;
      case 'error':
        console.error(formatted);
        break;
    }
  }

  return {
    debug: (msg, meta) => log('debug', msg, meta),
    info: (msg, meta) => log('info', msg, meta),
    warn: (msg, meta) => log('warn', msg, meta),
    error: (msg, meta) => log('error', msg, meta),
    withRequestId: (rid: string) => createLogger(functionName, rid),
  };
}

/**
 * Generate a short request ID for correlating logs within a single request.
 * Format: 8-char hex string (sufficient for log correlation within a function invocation).
 */
export function generateRequestId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}
