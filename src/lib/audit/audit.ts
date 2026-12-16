import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { redactObject, safeErrorMessage } from '@/lib/security/redact';
import type { Json } from '@/types/shared';

export interface AuditLogEntry {
  actor?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  diff?: Json | null;
}

/**
 * Record an entry into the audit_log table.
 * Uses the service role client so that writes succeed regardless of RLS.
 */
export async function writeAuditLog(entry: AuditLogEntry): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from('audit_log').insert({
      actor: entry.actor ?? null,
      action: entry.action,
      entity: entry.entity,
      entity_id: entry.entityId ?? null,
      diff: entry.diff !== undefined && entry.diff !== null ? redactObject(entry.diff) : null
    });
  } catch (err) {
    // Non-blocking error logging for audit trail
    console.error('Failed to write audit log:', safeErrorMessage(err));
  }
}

