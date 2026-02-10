// lib/pipeline/9-orchestration/access-control.ts
/**
 * L9: Purpose-Based Access Control
 * 
 * Controls WHO can see WHAT data and WHO can trigger WHAT actions.
 * 
 * In a Palantir-style system, not all users should see all objects.
 * Access is based on PURPOSE, not just role:
 * - "I need access to customer data TO resolve a support ticket"
 * - "I need access to financial data TO prepare the quarterly report"
 * 
 * For now (single-user system), this layer defines the framework
 * and enforces basic rules. When StorelyAI goes multi-user/team,
 * this becomes the security backbone.
 * 
 * Current enforcement:
 * - user_id isolation (already in all queries)
 * - Action authorization (can this user trigger this workflow?)
 * - Data sensitivity tagging (mark objects as sensitive)
 * - Audit trail (who accessed what, when)
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface AccessPolicy {
  user_id: string;
  resource_type: 'object' | 'pattern' | 'workflow' | 'signal';
  resource_id: string;
  permission: 'view' | 'edit' | 'execute' | 'admin';
  purpose?: string;
  granted_at: string;
  expires_at?: string;
}

export interface AuditEntry {
  user_id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details?: Record<string, any>;
  timestamp: string;
}

// ============================================================================
// ACCESS CHECKS
// ============================================================================

/**
 * Check if a user can access a specific resource.
 * For now: simple user_id check. Future: purpose-based policies.
 */
export async function canAccess(
  userId: string,
  resourceType: string,
  resourceId: string,
  permission: string = 'view',
): Promise<boolean> {
  // Current implementation: user_id isolation
  // Every table has user_id — this is enforced at query level
  const TABLE_MAP: Record<string, string> = {
    object: 'objects',
    pattern: 'patterns',
    workflow: 'proposed_workflows',
    signal: 'data_signals',
  };

  const table = TABLE_MAP[resourceType];
  if (!table) return false;

  const { data } = await supabaseAdmin
    .from(table)
    .select('id')
    .eq('id', resourceId)
    .eq('user_id', userId)
    .single();

  return !!data;
}

/**
 * Check if a user can execute a workflow.
 */
export async function canExecuteWorkflow(
  userId: string,
  workflowId: string,
): Promise<{ allowed: boolean; reason?: string }> {
  const { data: wf } = await supabaseAdmin
    .from('proposed_workflows')
    .select('id, user_id, status')
    .eq('id', workflowId)
    .single();

  if (!wf) return { allowed: false, reason: 'Workflow not found' };
  if (wf.user_id !== userId) return { allowed: false, reason: 'Not owner' };
  if (wf.status === 'executed') return { allowed: false, reason: 'Already executed' };

  return { allowed: true };
}

// ============================================================================
// SENSITIVITY TAGGING
// ============================================================================

/**
 * Mark an object as containing sensitive data.
 * Sensitive objects require extra audit logging when accessed.
 */
export async function markSensitive(
  objectId: string,
  sensitivityLevel: 'internal' | 'confidential' | 'restricted',
): Promise<void> {
  await supabaseAdmin
    .from('object_tags')
    .upsert({
      object_id: objectId,
      tag: `sensitivity:${sensitivityLevel}`,
      category: 'security',
      confidence: 1.0,
      source: 'user',
    }, { onConflict: 'object_id,tag' });
}

/**
 * Check if an object is marked as sensitive.
 */
export async function isSensitive(objectId: string): Promise<boolean> {
  const { count } = await supabaseAdmin
    .from('object_tags')
    .select('id', { count: 'exact', head: true })
    .eq('object_id', objectId)
    .eq('category', 'security')
    .ilike('tag', 'sensitivity:%');

  return (count || 0) > 0;
}

// ============================================================================
// AUDIT TRAIL
// ============================================================================

/**
 * Log an access or action for audit purposes.
 */
export async function logAudit(entry: AuditEntry): Promise<void> {
  // For now: log to object_timeline as a system event
  // Future: dedicated audit_log table
  if (entry.resource_type === 'object') {
    await supabaseAdmin.from('object_timeline').insert({
      user_id: entry.user_id,
      object_id: entry.resource_id,
      event_type: `audit:${entry.action}`,
      event_summary: `User ${entry.action} on ${entry.resource_type}`,
      occurred_at: entry.timestamp,
      metadata: entry.details || {},
    });
  }
}

/**
 * Get audit trail for an object.
 */
export async function getAuditTrail(
  objectId: string,
  limit: number = 50,
): Promise<AuditEntry[]> {
  const { data } = await supabaseAdmin
    .from('object_timeline')
    .select('user_id, event_type, event_summary, occurred_at, metadata')
    .eq('object_id', objectId)
    .ilike('event_type', 'audit:%')
    .order('occurred_at', { ascending: false })
    .limit(limit);

  return (data || []).map(e => ({
    user_id: e.user_id,
    action: e.event_type.replace('audit:', ''),
    resource_type: 'object',
    resource_id: objectId,
    details: e.metadata,
    timestamp: e.occurred_at,
  }));
}