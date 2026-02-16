// ============================================================================
// lib/operations/mutations/annotation-mutations.ts — Annotation Mutations v1.0
// ============================================================================

import { v4 as uuidv4 } from 'uuid';
import type { Operation, OperationResult, GraphEvent } from '../types';

export async function executeAnnotationMutation(
  db: any,
  operation: Operation
): Promise<OperationResult> {
  const kind = operation.kind;
  const payload = operation.payload as any;

  switch (kind) {
    case 'annotation:create': return createAnnotation(db, operation, payload);
    case 'annotation:update': return updateAnnotation(db, operation, payload);
    case 'annotation:delete': return deleteAnnotation(db, operation, payload);
    case 'annotation:resolve': return resolveAnnotation(db, operation, payload);
    default:
      return {
        operationId: operation.id, success: false,
        error: `Unknown annotation mutation: ${kind}`, errorCode: 'INTERNAL_ERROR',
        events: [], durationMs: 0,
      };
  }
}

// ---------------------------------------------------------------------------
// CREATE ANNOTATION
// ---------------------------------------------------------------------------

async function createAnnotation(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const annotationId = uuidv4();
  const now = new Date().toISOString();

  try {
    const row = {
      id: annotationId,
      user_id: operation.userId,
      object_id: payload.objectId,
      kind: payload.kind, // 'note' | 'comment' | 'correction' | 'flag' | 'question'
      content: payload.content.trim(),
      metadata: JSON.stringify({
        targetProperty: payload.targetProperty || null,
        suggestedValue: payload.suggestedValue ?? null,
        priority: payload.priority || null,
      }),
      resolved: false,
    };

    if (db.from) {
      const { error } = await db.from('annotations').insert({
        ...row,
        metadata: {
          targetProperty: payload.targetProperty || null,
          suggestedValue: payload.suggestedValue ?? null,
          priority: payload.priority || null,
        },
      });
      if (error) throw new Error(error.message);
    } else {
      await db.query(
        `INSERT INTO annotations (id, user_id, object_id, kind, content, metadata, resolved)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, row.user_id, row.object_id, row.kind, row.content, row.metadata, row.resolved]
      );
    }

    // If this is a correction with a suggested value, also record a graph event
    const eventType = payload.kind === 'correction' ? 'annotation:created' : 'annotation:created';

    if (db.from) {
      await db.from('graph_events').insert({
        id: uuidv4(),
        user_id: operation.userId,
        event_type: `annotation.${payload.kind}`,
        object_id: payload.objectId,
        data: {
          annotationId,
          kind: payload.kind,
          targetProperty: payload.targetProperty,
          source: 'user',
        },
      });
    } else {
      await db.query(
        `INSERT INTO graph_events (id, user_id, event_type, object_id, data) VALUES ($1,$2,$3,$4,$5)`,
        [uuidv4(), operation.userId, `annotation.${payload.kind}`, payload.objectId,
         JSON.stringify({ annotationId, kind: payload.kind, targetProperty: payload.targetProperty, source: 'user' })]
      );
    }

    operation.metadata.objectId = payload.objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { annotationId, objectId: payload.objectId, kind: payload.kind },
      events: [{
        type: 'annotation:created',
        objectId: payload.objectId,
        data: {
          annotationId,
          kind: payload.kind,
          content: payload.content.trim().substring(0, 100), // truncate for SSE
          targetProperty: payload.targetProperty,
          priority: payload.priority,
        },
        timestamp: now,
      }],
      undoData: { annotationId },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to create annotation',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// UPDATE ANNOTATION
// ---------------------------------------------------------------------------

async function updateAnnotation(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { annotationId, content } = payload;
  const now = new Date().toISOString();

  try {
    let previous: any;
    if (db.from) {
      const { data, error } = await db.from('annotations')
        .select('*')
        .eq('id', annotationId)
        .eq('user_id', operation.userId)
        .single();
      if (error || !data) throw new Error('Annotation not found');
      previous = data;

      await db.from('annotations').update({
        content: content.trim(),
        updated_at: now,
      }).eq('id', annotationId);
    } else {
      const res = await db.query(
        `SELECT * FROM annotations WHERE id = $1 AND user_id = $2`, [annotationId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Annotation not found');
      previous = res.rows[0];

      await db.query(
        `UPDATE annotations SET content = $2, updated_at = $3 WHERE id = $1`,
        [annotationId, content.trim(), now]
      );
    }

    operation.metadata.objectId = previous.object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { annotationId, content: content.trim() },
      events: [],
      undoData: { annotationId, content: previous.content },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to update annotation',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// DELETE ANNOTATION
// ---------------------------------------------------------------------------

async function deleteAnnotation(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { annotationId } = payload;

  try {
    let previous: any;
    if (db.from) {
      const { data } = await db.from('annotations')
        .select('*')
        .eq('id', annotationId)
        .eq('user_id', operation.userId)
        .single();
      if (!data) throw new Error('Annotation not found');
      previous = data;

      await db.from('annotations').delete().eq('id', annotationId);
    } else {
      const res = await db.query(
        `SELECT * FROM annotations WHERE id = $1 AND user_id = $2`, [annotationId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Annotation not found');
      previous = res.rows[0];

      await db.query(`DELETE FROM annotations WHERE id = $1`, [annotationId]);
    }

    operation.metadata.objectId = previous.object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { annotationId, deleted: true },
      events: [],
      undoData: {
        objectId: previous.object_id,
        kind: previous.kind,
        content: previous.content,
        metadata: previous.metadata,
      },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to delete annotation',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// RESOLVE ANNOTATION (mark correction as applied/rejected)
// ---------------------------------------------------------------------------

async function resolveAnnotation(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { annotationId, applied, resolution } = payload;
  const now = new Date().toISOString();

  try {
    let annotation: any;
    if (db.from) {
      const { data, error } = await db.from('annotations')
        .select('*')
        .eq('id', annotationId)
        .eq('user_id', operation.userId)
        .single();
      if (error || !data) throw new Error('Annotation not found');
      annotation = data;

      await db.from('annotations').update({
        resolved: true,
        metadata: {
          ...(annotation.metadata || {}),
          resolved_at: now,
          applied,
          resolution: resolution || null,
        },
        updated_at: now,
      }).eq('id', annotationId);
    } else {
      const res = await db.query(
        `SELECT * FROM annotations WHERE id = $1 AND user_id = $2`, [annotationId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Annotation not found');
      annotation = res.rows[0];

      const meta = typeof annotation.metadata === 'string'
        ? JSON.parse(annotation.metadata)
        : (annotation.metadata || {});
      const newMeta = { ...meta, resolved_at: now, applied, resolution: resolution || null };

      await db.query(
        `UPDATE annotations SET resolved = true, metadata = $2, updated_at = $3 WHERE id = $1`,
        [annotationId, JSON.stringify(newMeta), now]
      );
    }

    // If it's a correction that was applied, this is a very valuable feedback signal
    // (handled by signal-generator.ts via the graph event)
    if (db.from) {
      await db.from('graph_events').insert({
        id: uuidv4(),
        user_id: operation.userId,
        event_type: 'annotation.resolved',
        object_id: annotation.object_id,
        data: {
          annotationId,
          kind: annotation.kind,
          applied,
          targetProperty: annotation.metadata?.targetProperty,
        },
      });
    } else {
      const meta = typeof annotation.metadata === 'string'
        ? JSON.parse(annotation.metadata)
        : (annotation.metadata || {});
      await db.query(
        `INSERT INTO graph_events (id, user_id, event_type, object_id, data) VALUES ($1,$2,$3,$4,$5)`,
        [uuidv4(), operation.userId, 'annotation.resolved', annotation.object_id,
         JSON.stringify({ annotationId, kind: annotation.kind, applied, targetProperty: meta.targetProperty })]
      );
    }

    operation.metadata.objectId = annotation.object_id;

    return {
      operationId: operation.id,
      success: true,
      data: { annotationId, resolved: true, applied },
      events: [{
        type: 'annotation:resolved',
        objectId: annotation.object_id,
        data: { annotationId, kind: annotation.kind, applied },
        timestamp: now,
      }],
      undoData: { annotationId, resolved: false },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to resolve annotation',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}