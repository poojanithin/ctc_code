/**
 * audit-logger — shared utility for all edge functions
 *
 * Provides a typed AuditLogEntry interface and helpers for writing structured
 * audit log entries to the audit_logs table.
 *
 * Requirements: 21.1, 21.2, 21.3, 16.5
 *
 * Design contract:
 *   - expires_at is always set to timestamp + 90 days (Requirement 21.2)
 *   - Errors are logged to console but never thrown (non-fatal)
 *   - The service-role client must be passed in by the caller (no env coupling here)
 */

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Structured audit log entry.
 * Matches the audit_logs table schema and the AuditLogEntry interface in design.md.
 *
 * Requirements: 21.1, 21.3
 */
export interface AuditLogEntry {
  /** ISO 8601 timestamp of when the action occurred. */
  timestamp: string;
  /** UUID of the user (candidate or hirer) who performed the action. */
  actor_id: string;
  /** Human-readable action identifier, e.g. "candidate_swipe_yes". */
  action_type: string;
  /** UUID of the primary entity the action targeted (role_id, application_id, etc.). */
  target_entity_id: string;
  /** Arbitrary structured metadata about the action. */
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Core utility
// ---------------------------------------------------------------------------

/**
 * Append a structured entry to the audit_logs table.
 *
 * Computes expires_at = entry.timestamp + 90 days (Requirement 21.2).
 * Errors are logged to console but do not throw — audit logging is non-fatal
 * and must never abort the primary operation.
 *
 * @param serviceClient  A Supabase client initialised with the service-role key
 *                       (bypasses RLS on audit_logs).
 * @param entry          The audit log entry to persist.
 */
export async function appendAuditLog(
  // Accept any SupabaseClient — avoids coupling to a specific factory function
  serviceClient: SupabaseClient,
  entry: AuditLogEntry
): Promise<void> {
  const timestamp = new Date(entry.timestamp);
  const expiresAt = new Date(timestamp);
  expiresAt.setDate(expiresAt.getDate() + 90);

  const { error } = await serviceClient.from("audit_logs").insert({
    timestamp: entry.timestamp,
    actor_id: entry.actor_id,
    action_type: entry.action_type,
    target_entity_id: entry.target_entity_id,
    metadata: entry.metadata,
    expires_at: expiresAt.toISOString(),
  });

  if (error) {
    // Non-fatal: log to console but do not abort the calling operation.
    console.error(
      `audit_logs insert failed [${entry.action_type}]:`,
      error.message
    );
  }
}

// ---------------------------------------------------------------------------
// Convenience helper
// ---------------------------------------------------------------------------

/**
 * Create an AuditLogEntry with the current timestamp.
 *
 * Saves callers from constructing the timestamp manually.
 * Generates a decision_id in format `ctc_ev_{uuid}` for every audit entry.
 *
 * @param actorId        UUID of the user performing the action.
 * @param actionType     Action identifier, e.g. "candidate_swipe_yes".
 * @param targetEntityId UUID of the primary entity being acted on.
 * @param metadata       Arbitrary structured context for the action.
 * @returns              A fully populated AuditLogEntry ready to pass to appendAuditLog.
 */
export function createAuditEntry(
  actorId: string,
  actionType: string,
  targetEntityId: string,
  metadata: Record<string, unknown>
): AuditLogEntry {
  const decisionId = `ctc_ev_${crypto.randomUUID()}`;
  return {
    timestamp: new Date().toISOString(),
    actor_id: actorId,
    action_type: actionType,
    target_entity_id: targetEntityId,
    metadata: {
      ...metadata,
      decision_id: decisionId,
    },
  };
}
