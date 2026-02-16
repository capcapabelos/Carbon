// ============================================================================
// lib/operations/mutations/link-mutations.ts — v1.1
// ============================================================================
// v1.1 FIXES:
//   ✅ Real DB columns: relationship (not label), strength (not confidence)
//   ✅ Removed link_type_id (doesn't exist)
//   ✅ Added temporal columns: first_seen_at, last_seen_at, valid_from, system_from, is_current
//   ✅ Every Supabase call checks { error }
//   ✅ strength is integer (1-10), not float 0-1
// ============================================================================

import { v4 as uuidv4 } from 'uuid';
import type { Operation, OperationResult, GraphEvent } from '../types';

export async function executeLinkMutation(
  db: any,
  operation: Operation
): Promise<OperationResult> {
  const kind = operation.kind;
  const payload = operation.payload as any;

  switch (kind) {
    case 'link:create': return createLink(db, operation, payload);
    case 'link:update': return updateLink(db, operation, payload);
    case 'link:delete': return deleteLink(db, operation, payload);
    case 'link:reverse': return reverseLink(db, operation, payload);
    default:
      return {
        operationId: operation.id, success: false,
        error: `Unknown link mutation: ${kind}`, errorCode: 'INTERNAL_ERROR',
        events: [], durationMs: 0,
      };
  }
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
function throwIfError(result: { error: any }, context: string) {
  if (result.error) {
    console.error(`[link-mutations] ${context}:`, result.error);
    throw new Error(`${context}: ${result.error.message || JSON.stringify(result.error)}`);
  }
}

// ---------------------------------------------------------------------------
// CREATE LINK
// ---------------------------------------------------------------------------

async function createLink(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const linkId = uuidv4();
  const now = new Date().toISOString();

  // Normalize payload — frontend may send label or relationship
  const relationship = payload.label || payload.relationship || 'related_to';
  // strength is integer 1-10; confidence is float 0-1 — normalize
  let strength = payload.strength ?? (payload.confidence != null ? Math.round(payload.confidence * 10) : 5);
  strength = Math.max(1, Math.min(10, Math.round(strength)));

  try {
    // Verify both objects exist and belong to user
    if (db.from) {
      const res = await db.from('objects')
        .select('id, name')
        .in('id', [payload.sourceId, payload.targetId])
        .eq('user_id', operation.userId)
        .is('deleted_at', null);
      throwIfError(res, 'SELECT objects for link verification');
      if (!res.data || res.data.length < 2) {
        const foundIds = (res.data || []).map((o: any) => o.id);
        const missing = [payload.sourceId, payload.targetId].filter(id => !foundIds.includes(id));
        throw new Error(`One or both objects not found. Missing: ${missing.join(', ')}`);
      }
    } else {
      const res = await db.query(
        `SELECT id, name FROM objects WHERE id = ANY($1) AND user_id = $2 AND deleted_at IS NULL`,
        [[payload.sourceId, payload.targetId], operation.userId]
      );
      if (res.rows.length < 2) throw new Error('One or both objects not found');
    }

    // Check for duplicate link
    if (db.from) {
      const dupRes = await db.from('object_links')
        .select('id')
        .eq('source_object_id', payload.sourceId)
        .eq('target_object_id', payload.targetId)
        .eq('user_id', operation.userId)
        .eq('is_current', true)
        .limit(1);
      throwIfError(dupRes, 'SELECT duplicate link check');
      if (dupRes.data && dupRes.data.length > 0 && !payload.allowDuplicate) {
        throw new Error('Link already exists between these objects');
      }
    }

    // Insert the link with real column names
    if (db.from) {
      const res = await db.from('object_links').insert({
        id: linkId,
        user_id: operation.userId,
        source_object_id: payload.sourceId,
        target_object_id: payload.targetId,
        relationship,
        strength,
        metadata: payload.properties || {},
        first_seen_at: now,
        last_seen_at: now,
        valid_from: now,
        system_from: now,
        is_current: true,
        lifecycle_status: 'active',
      });
      throwIfError(res, 'INSERT link');
    } else {
      await db.query(
        `INSERT INTO object_links (id, user_id, source_object_id, target_object_id, relationship, strength, metadata, first_seen_at, last_seen_at, valid_from, system_from, is_current, lifecycle_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8, $8, true, 'active')`,
        [linkId, operation.userId, payload.sourceId, payload.targetId, relationship, strength, JSON.stringify(payload.properties || {}), now]
      );
    }

    // Record graph event
    const evRes = await db.from('graph_events').insert({
      id: uuidv4(),
      user_id: operation.userId,
      event_type: 'link.created',
      object_id: payload.sourceId,
      data: { linkId, sourceId: payload.sourceId, targetId: payload.targetId, relationship, source: 'user' },
    });
    if (evRes.error) console.error('[link:create] graph_event warning:', evRes.error.message);

    operation.metadata.objectId = payload.sourceId;
    operation.metadata.relatedObjectIds = [payload.targetId];

    return {
      operationId: operation.id,
      success: true,
      data: { linkId, sourceId: payload.sourceId, targetId: payload.targetId, relationship },
      events: [{
        type: 'link:created',
        objectId: payload.sourceId,
        linkId,
        data: { sourceId: payload.sourceId, targetId: payload.targetId, relationship, createdBy: 'user' },
        timestamp: now,
      }],
      undoData: { linkId },
      durationMs: 0,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to create link';
    console.error('[link:create] FAILED:', errMsg);
    return {
      operationId: operation.id, success: false, error: errMsg,
      errorCode: errMsg.includes('already exists') ? 'ALREADY_EXISTS' : 'INTERNAL_ERROR',
      events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// UPDATE LINK
// ---------------------------------------------------------------------------

async function updateLink(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { linkId, updates } = payload;
  const now = new Date().toISOString();

  try {
    let current: any;
    if (db.from) {
      const res = await db.from('object_links')
        .select('*')
        .eq('id', linkId)
        .eq('user_id', operation.userId)
        .single();
      if (res.error || !res.data) throw new Error('Link not found');
      current = res.data;
    } else {
      const res = await db.query(
        `SELECT * FROM object_links WHERE id = $1 AND user_id = $2`, [linkId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Link not found');
      current = res.rows[0];
    }

    // Build update with real column names
    const updateFields: Record<string, any> = { last_seen_at: now };
    if (updates.label !== undefined || updates.relationship !== undefined) {
      updateFields.relationship = updates.label || updates.relationship;
    }
    if (updates.strength !== undefined) {
      updateFields.strength = Math.max(1, Math.min(10, Math.round(updates.strength)));
    }
    if (updates.confidence !== undefined) {
      updateFields.strength = Math.max(1, Math.min(10, Math.round(updates.confidence * 10)));
    }
    if (updates.properties !== undefined) {
      updateFields.metadata = { ...(current.metadata || {}), ...updates.properties };
    }

    if (db.from) {
      const res = await db.from('object_links').update(updateFields).eq('id', linkId);
      throwIfError(res, 'UPDATE link');
    } else {
      const setClauses = Object.entries(updateFields)
        .map(([key, _], i) => `${key} = $${i + 3}`)
        .join(', ');
      const values = Object.values(updateFields).map(v =>
        typeof v === 'object' && v !== null ? JSON.stringify(v) : v
      );
      await db.query(
        `UPDATE object_links SET ${setClauses} WHERE id = $1 AND user_id = $2`,
        [linkId, operation.userId, ...values]
      );
    }

    operation.metadata.objectId = current.source_object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { linkId, ...updateFields },
      events: [{
        type: 'link:updated',
        objectId: current.source_object_id,
        linkId,
        data: { updates, previousRelationship: current.relationship },
        timestamp: now,
      }],
      undoData: {
        linkId,
        updates: {
          relationship: current.relationship,
          strength: current.strength,
          properties: current.metadata,
        },
      },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[link:update] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to update link',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// DELETE LINK (soft-delete via is_current = false)
// ---------------------------------------------------------------------------

async function deleteLink(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { linkId } = payload;
  const now = new Date().toISOString();

  try {
    let current: any;
    if (db.from) {
      const res = await db.from('object_links')
        .select('*')
        .eq('id', linkId)
        .eq('user_id', operation.userId)
        .single();
      if (res.error || !res.data) throw new Error('Link not found');
      current = res.data;
    } else {
      const res = await db.query(
        `SELECT * FROM object_links WHERE id = $1 AND user_id = $2`, [linkId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Link not found');
      current = res.rows[0];
    }

    // Soft delete: mark as not current
    if (db.from) {
      const res = await db.from('object_links')
        .update({ is_current: false, valid_to: now, lifecycle_status: 'deleted' })
        .eq('id', linkId);
      throwIfError(res, 'SOFT DELETE link');
    } else {
      await db.query(
        `UPDATE object_links SET is_current = false, valid_to = $2, lifecycle_status = 'deleted' WHERE id = $1`,
        [linkId, now]
      );
    }

    // Record graph event
    const evRes = await db.from('graph_events').insert({
      id: uuidv4(),
      user_id: operation.userId,
      event_type: 'link.deleted',
      object_id: current.source_object_id,
      data: { linkId, sourceId: current.source_object_id, targetId: current.target_object_id, relationship: current.relationship },
    });
    if (evRes.error) console.error('[link:delete] graph_event warning:', evRes.error.message);

    operation.metadata.objectId = current.source_object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { linkId, deleted: true },
      events: [{
        type: 'link:deleted',
        objectId: current.source_object_id,
        linkId,
        data: { sourceId: current.source_object_id, targetId: current.target_object_id, relationship: current.relationship },
        timestamp: now,
      }],
      undoData: {
        sourceId: current.source_object_id,
        targetId: current.target_object_id,
        relationship: current.relationship,
        strength: current.strength,
        properties: current.metadata,
      },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[link:delete] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to delete link',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// REVERSE LINK — Flip source ↔ target
// ---------------------------------------------------------------------------

async function reverseLink(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { linkId } = payload;
  const now = new Date().toISOString();

  try {
    let current: any;
    if (db.from) {
      const res = await db.from('object_links')
        .select('*')
        .eq('id', linkId)
        .eq('user_id', operation.userId)
        .single();
      if (res.error || !res.data) throw new Error('Link not found');
      current = res.data;
    } else {
      const res = await db.query(
        `SELECT * FROM object_links WHERE id = $1 AND user_id = $2`, [linkId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Link not found');
      current = res.rows[0];
    }

    if (db.from) {
      const res = await db.from('object_links').update({
        source_object_id: current.target_object_id,
        target_object_id: current.source_object_id,
        last_seen_at: now,
      }).eq('id', linkId);
      throwIfError(res, 'REVERSE link');
    } else {
      await db.query(
        `UPDATE object_links SET source_object_id = $3, target_object_id = $4, last_seen_at = $5 WHERE id = $1 AND user_id = $2`,
        [linkId, operation.userId, current.target_object_id, current.source_object_id, now]
      );
    }

    operation.metadata.objectId = current.source_object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { linkId, newSourceId: current.target_object_id, newTargetId: current.source_object_id },
      events: [{
        type: 'link:reversed',
        objectId: current.source_object_id,
        linkId,
        data: { previousSourceId: current.source_object_id, previousTargetId: current.target_object_id },
        timestamp: now,
      }],
      undoData: { linkId },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[link:reverse] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to reverse link',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}