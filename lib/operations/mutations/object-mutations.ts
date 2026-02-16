// ============================================================================
// lib/operations/mutations/object-mutations.ts — Object Graph Mutations v1.0
// ============================================================================
// Atomic mutations on the `objects` table.
// Every mutation:
//   1. Executes the SQL change
//   2. Returns the previous state (for undo)
//   3. Returns graph events (for real-time SSE)
//   4. Sets metadata.objectId (for indexing)
// ============================================================================

import { v4 as uuidv4 } from 'uuid';
import type {
  Operation,
  OperationResult,
  GraphEvent,
  ObjectCreatePayload,
  ObjectUpdatePayload,
  ObjectDeletePayload,
  ObjectRestorePayload,
  ObjectMergePayload,
  ObjectSplitPayload,
  ObjectRetypePayload,
} from '../types';

// ---------------------------------------------------------------------------
// Router — Dispatches to the right handler
// ---------------------------------------------------------------------------

export async function executeObjectMutation(
  db: any,
  operation: Operation
): Promise<OperationResult> {
  const kind = operation.kind;
  const payload = operation.payload as any;

  switch (kind) {
    case 'object:create':
      return createObject(db, operation, payload);
    case 'object:update':
      return updateObject(db, operation, payload);
    case 'object:delete':
      return deleteObject(db, operation, payload);
    case 'object:restore':
      return restoreObject(db, operation, payload);
    case 'object:merge':
      return mergeObjects(db, operation, payload);
    case 'object:split':
      return splitObject(db, operation, payload);
    case 'object:retype':
      return retypeObject(db, operation, payload);
    default:
      return {
        operationId: operation.id,
        success: false,
        error: `Unknown object mutation: ${kind}`,
        errorCode: 'INTERNAL_ERROR',
        events: [],
        durationMs: 0,
      };
  }
}

// ---------------------------------------------------------------------------
// CREATE
// ---------------------------------------------------------------------------

async function createObject(
  db: any,
  operation: Operation,
  payload: ObjectCreatePayload
): Promise<OperationResult> {
  const objectId = uuidv4();
  const now = new Date().toISOString();

  try {
    // Insert object
    if (db.from) {
      // Supabase
      const { error } = await db.from('objects').insert({
        id: objectId,
        user_id: operation.userId,
        name: payload.name.trim(),
        type_id: payload.typeId,
        confidence: 1.0, // user-created = full confidence
        metadata: payload.coordinates
          ? { coordinates: payload.coordinates }
          : {},
        created_by: operation.userId,
        last_modified_by: operation.userId,
        last_modified_at: now,
      });
      if (error) throw new Error(error.message);
    } else {
      await db.query(
        `INSERT INTO objects (id, user_id, name, type_id, confidence, metadata, created_by, last_modified_by, last_modified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          objectId, operation.userId, payload.name.trim(), payload.typeId,
          1.0, JSON.stringify(payload.coordinates ? { coordinates: payload.coordinates } : {}),
          operation.userId, operation.userId, now,
        ]
      );
    }

    // Insert properties if provided
    if (payload.properties && Object.keys(payload.properties).length > 0) {
      const propRows = Object.entries(payload.properties).map(([key, value]) => ({
        id: uuidv4(),
        object_id: objectId,
        user_id: operation.userId,
        key,
        value: JSON.stringify(value),
        source: 'manual',
      }));

      if (db.from) {
        await db.from('object_properties').insert(propRows);
      } else {
        for (const row of propRows) {
          await db.query(
            `INSERT INTO object_properties (id, object_id, user_id, key, value, source)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [row.id, row.object_id, row.user_id, row.key, row.value, row.source]
          );
        }
      }
    }

    // Insert tags if provided
    if (payload.tags && payload.tags.length > 0) {
      const tagRows = payload.tags.map((tag) => ({
        id: uuidv4(),
        object_id: objectId,
        user_id: operation.userId,
        tag,
      }));

      if (db.from) {
        await db.from('object_tags').insert(tagRows);
      } else {
        for (const row of tagRows) {
          await db.query(
            `INSERT INTO object_tags (id, object_id, user_id, tag) VALUES ($1, $2, $3, $4)`,
            [row.id, row.object_id, row.user_id, row.tag]
          );
        }
      }
    }

    // Create initial links if provided
    if (payload.initialLinks && payload.initialLinks.length > 0) {
      for (const link of payload.initialLinks) {
        const linkId = uuidv4();
        const [src, tgt] = link.direction === 'outgoing'
          ? [objectId, link.targetId]
          : [link.targetId, objectId];

        if (db.from) {
          await db.from('object_links').insert({
            id: linkId,
            user_id: operation.userId,
            source_object_id: src,
            target_object_id: tgt,
            link_type_id: link.linkTypeId || null,
            label: link.label || null,
            confidence: 1.0,
          });
        } else {
          await db.query(
            `INSERT INTO object_links (id, user_id, source_object_id, target_object_id, link_type_id, label, confidence)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [linkId, operation.userId, src, tgt, link.linkTypeId || null, link.label || null, 1.0]
          );
        }
      }
    }

    // Record graph event
    const graphEventId = uuidv4();
    if (db.from) {
      await db.from('graph_events').insert({
        id: graphEventId,
        user_id: operation.userId,
        event_type: 'entity.created',
        object_id: objectId,
        data: { name: payload.name, typeId: payload.typeId, source: 'user' },
      });
    } else {
      await db.query(
        `INSERT INTO graph_events (id, user_id, event_type, object_id, data)
         VALUES ($1, $2, $3, $4, $5)`,
        [graphEventId, operation.userId, 'entity.created', objectId,
         JSON.stringify({ name: payload.name, typeId: payload.typeId, source: 'user' })]
      );
    }

    // Set metadata for indexing
    operation.metadata.objectId = objectId;
    operation.metadata.objectType = payload.typeId;

    const events: GraphEvent[] = [{
      type: 'entity:created',
      objectId,
      data: {
        name: payload.name,
        typeId: payload.typeId,
        properties: payload.properties || {},
        coordinates: payload.coordinates,
        createdBy: 'user',
      },
      timestamp: now,
    }];

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, name: payload.name, typeId: payload.typeId },
      events,
      undoData: { objectId }, // undo = delete this object
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to create object',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// UPDATE
// ---------------------------------------------------------------------------

async function updateObject(
  db: any,
  operation: Operation,
  payload: ObjectUpdatePayload
): Promise<OperationResult> {
  const { objectId, updates } = payload;
  const now = new Date().toISOString();

  try {
    // Fetch current state for undo
    let currentState: any;
    if (db.from) {
      const { data, error } = await db
        .from('objects')
        .select('*')
        .eq('id', objectId)
        .eq('user_id', operation.userId)
        .is('deleted_at', null)
        .single();
      if (error || !data) throw new Error(error?.message || 'Object not found');
      currentState = data;
    } else {
      const result = await db.query(
        `SELECT * FROM objects WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
        [objectId, operation.userId]
      );
      if (result.rows.length === 0) throw new Error('Object not found');
      currentState = result.rows[0];
    }

    // Build update fields
    const updateFields: Record<string, any> = {
      last_modified_by: operation.userId,
      last_modified_at: now,
    };
    if (updates.name !== undefined) updateFields.name = updates.name.trim();
    if (updates.coordinates !== undefined) {
      const currentMeta = currentState.metadata || {};
      updateFields.metadata = { ...currentMeta, coordinates: updates.coordinates };
    }
    if (updates.metadata !== undefined) {
      updateFields.metadata = { ...(currentState.metadata || {}), ...updates.metadata };
    }

    // Execute update
    if (db.from) {
      const { error } = await db
        .from('objects')
        .update(updateFields)
        .eq('id', objectId)
        .eq('user_id', operation.userId);
      if (error) throw new Error(error.message);
    } else {
      const setClauses = Object.entries(updateFields)
        .map(([key, _], i) => `${key} = $${i + 3}`)
        .join(', ');
      const values = Object.values(updateFields).map((v) =>
        typeof v === 'object' && v !== null ? JSON.stringify(v) : v
      );
      await db.query(
        `UPDATE objects SET ${setClauses} WHERE id = $1 AND user_id = $2`,
        [objectId, operation.userId, ...values]
      );
    }

    operation.metadata.objectId = objectId;

    const events: GraphEvent[] = [{
      type: 'entity:updated',
      objectId,
      data: { updates, previousName: currentState.name },
      timestamp: now,
    }];

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, ...updateFields },
      events,
      undoData: {
        objectId,
        updates: {
          name: currentState.name,
          metadata: currentState.metadata,
        },
      },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update object',
      errorCode: err instanceof Error && err.message === 'Object not found' ? 'NOT_FOUND' : 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// DELETE (soft)
// ---------------------------------------------------------------------------

async function deleteObject(
  db: any,
  operation: Operation,
  payload: ObjectDeletePayload
): Promise<OperationResult> {
  const { objectId } = payload;
  const now = new Date().toISOString();

  try {
    // Fetch current state for undo
    let currentState: any;
    if (db.from) {
      const { data, error } = await db
        .from('objects')
        .select('*')
        .eq('id', objectId)
        .eq('user_id', operation.userId)
        .is('deleted_at', null)
        .single();
      if (error || !data) throw new Error('Object not found');
      currentState = data;
    } else {
      const result = await db.query(
        `SELECT * FROM objects WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
        [objectId, operation.userId]
      );
      if (result.rows.length === 0) throw new Error('Object not found');
      currentState = result.rows[0];
    }

    // Soft delete
    if (db.from) {
      await db.from('objects').update({
        deleted_at: now,
        deleted_by: operation.userId,
      }).eq('id', objectId);
    } else {
      await db.query(
        `UPDATE objects SET deleted_at = $3, deleted_by = $4 WHERE id = $1 AND user_id = $2`,
        [objectId, operation.userId, now, operation.userId]
      );
    }

    operation.metadata.objectId = objectId;
    operation.metadata.objectType = currentState.type_id;

    const events: GraphEvent[] = [{
      type: 'entity:deleted',
      objectId,
      data: {
        name: currentState.name,
        typeId: currentState.type_id,
        reason: payload.reason || 'user_deleted',
      },
      timestamp: now,
    }];

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, deleted: true },
      events,
      undoData: { objectId }, // undo = restore
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to delete object',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// RESTORE
// ---------------------------------------------------------------------------

async function restoreObject(
  db: any,
  operation: Operation,
  payload: ObjectRestorePayload
): Promise<OperationResult> {
  const { objectId } = payload;
  const now = new Date().toISOString();

  try {
    if (db.from) {
      const { error } = await db.from('objects').update({
        deleted_at: null,
        deleted_by: null,
        last_modified_by: operation.userId,
        last_modified_at: now,
      }).eq('id', objectId).eq('user_id', operation.userId);
      if (error) throw new Error(error.message);
    } else {
      await db.query(
        `UPDATE objects SET deleted_at = NULL, deleted_by = NULL,
         last_modified_by = $3, last_modified_at = $4
         WHERE id = $1 AND user_id = $2`,
        [objectId, operation.userId, operation.userId, now]
      );
    }

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, restored: true },
      events: [{
        type: 'entity:restored',
        objectId,
        data: {},
        timestamp: now,
      }],
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to restore object',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// MERGE — Combine duplicate objects
// ---------------------------------------------------------------------------

async function mergeObjects(
  db: any,
  operation: Operation,
  payload: ObjectMergePayload
): Promise<OperationResult> {
  const { primaryId, mergeIds } = payload;
  const now = new Date().toISOString();
  const events: GraphEvent[] = [];

  try {
    // For each merged object: transfer links + properties → primary, then soft delete
    for (const mergeId of mergeIds) {
      // Transfer outgoing links
      if (db.from) {
        await db.from('object_links')
          .update({ source_object_id: primaryId })
          .eq('source_object_id', mergeId)
          .eq('user_id', operation.userId);

        // Transfer incoming links
        await db.from('object_links')
          .update({ target_object_id: primaryId })
          .eq('target_object_id', mergeId)
          .eq('user_id', operation.userId);

        // Transfer properties (skip duplicates)
        const { data: mergeProps } = await db.from('object_properties')
          .select('key, value')
          .eq('object_id', mergeId);
        const { data: primaryProps } = await db.from('object_properties')
          .select('key')
          .eq('object_id', primaryId);

        const existingKeys = new Set((primaryProps || []).map((p: any) => p.key));
        const newProps = (mergeProps || []).filter((p: any) => !existingKeys.has(p.key));

        for (const prop of newProps) {
          await db.from('object_properties').insert({
            id: uuidv4(),
            object_id: primaryId,
            user_id: operation.userId,
            key: prop.key,
            value: prop.value,
            source: 'merged',
          });
        }

        // Soft delete merged object
        await db.from('objects').update({
          deleted_at: now,
          deleted_by: operation.userId,
          metadata: { merged_into: primaryId },
        }).eq('id', mergeId);
      } else {
        // Direct pg queries for the same operations
        await db.query(
          `UPDATE object_links SET source_object_id = $1 WHERE source_object_id = $2 AND user_id = $3`,
          [primaryId, mergeId, operation.userId]
        );
        await db.query(
          `UPDATE object_links SET target_object_id = $1 WHERE target_object_id = $2 AND user_id = $3`,
          [primaryId, mergeId, operation.userId]
        );

        // Transfer non-duplicate properties
        await db.query(
          `INSERT INTO object_properties (id, object_id, user_id, key, value, source)
           SELECT gen_random_uuid(), $1, $3, op.key, op.value, 'merged'
           FROM object_properties op
           WHERE op.object_id = $2
             AND op.key NOT IN (SELECT key FROM object_properties WHERE object_id = $1)`,
          [primaryId, mergeId, operation.userId]
        );

        await db.query(
          `UPDATE objects SET deleted_at = $3, deleted_by = $4, metadata = jsonb_set(COALESCE(metadata, '{}'), '{merged_into}', $5::jsonb)
           WHERE id = $1 AND user_id = $2`,
          [mergeId, operation.userId, now, operation.userId, JSON.stringify(primaryId)]
        );
      }

      events.push({
        type: 'entity:merged',
        objectId: primaryId,
        data: { mergedId: mergeId },
        timestamp: now,
      });
    }

    // Remove any self-referencing links that may have resulted from the merge
    if (db.from) {
      await db.from('object_links')
        .delete()
        .eq('source_object_id', primaryId)
        .eq('target_object_id', primaryId);
    } else {
      await db.query(
        `DELETE FROM object_links WHERE source_object_id = $1 AND target_object_id = $1`,
        [primaryId]
      );
    }

    operation.metadata.objectId = primaryId;

    return {
      operationId: operation.id,
      success: true,
      data: { primaryId, mergedCount: mergeIds.length },
      events,
      undoData: { primaryId, mergeIds }, // complex undo — would need to restore all
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to merge objects',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// SPLIT — Divide one object into two
// ---------------------------------------------------------------------------

async function splitObject(
  db: any,
  operation: Operation,
  payload: ObjectSplitPayload
): Promise<OperationResult> {
  const { objectId, splitProperties, splitLinkIds, newName, newTypeId } = payload;
  const now = new Date().toISOString();
  const newObjectId = uuidv4();

  try {
    // Get current object to copy base info
    let currentObj: any;
    if (db.from) {
      const { data } = await db.from('objects')
        .select('*')
        .eq('id', objectId)
        .single();
      currentObj = data;
    } else {
      const res = await db.query(`SELECT * FROM objects WHERE id = $1`, [objectId]);
      currentObj = res.rows[0];
    }
    if (!currentObj) throw new Error('Object not found');

    // Create new object
    if (db.from) {
      await db.from('objects').insert({
        id: newObjectId,
        user_id: operation.userId,
        name: newName.trim(),
        type_id: newTypeId || currentObj.type_id,
        confidence: 1.0,
        metadata: {},
        created_by: operation.userId,
        last_modified_by: operation.userId,
        last_modified_at: now,
      });
    } else {
      await db.query(
        `INSERT INTO objects (id, user_id, name, type_id, confidence, metadata, created_by, last_modified_by, last_modified_at)
         VALUES ($1, $2, $3, $4, 1.0, '{}', $5, $6, $7)`,
        [newObjectId, operation.userId, newName.trim(), newTypeId || currentObj.type_id,
         operation.userId, operation.userId, now]
      );
    }

    // Move specified properties to new object
    if (db.from) {
      await db.from('object_properties')
        .update({ object_id: newObjectId })
        .eq('object_id', objectId)
        .in('key', splitProperties);
    } else {
      await db.query(
        `UPDATE object_properties SET object_id = $1 WHERE object_id = $2 AND key = ANY($3)`,
        [newObjectId, objectId, splitProperties]
      );
    }

    // Move specified links to new object
    if (splitLinkIds && splitLinkIds.length > 0) {
      if (db.from) {
        // Outgoing links
        await db.from('object_links')
          .update({ source_object_id: newObjectId })
          .eq('source_object_id', objectId)
          .in('id', splitLinkIds);
        // Incoming links
        await db.from('object_links')
          .update({ target_object_id: newObjectId })
          .eq('target_object_id', objectId)
          .in('id', splitLinkIds);
      } else {
        await db.query(
          `UPDATE object_links SET source_object_id = $1 WHERE source_object_id = $2 AND id = ANY($3)`,
          [newObjectId, objectId, splitLinkIds]
        );
        await db.query(
          `UPDATE object_links SET target_object_id = $1 WHERE target_object_id = $2 AND id = ANY($3)`,
          [newObjectId, objectId, splitLinkIds]
        );
      }
    }

    // Create a link between original and new object
    const splitLinkId = uuidv4();
    if (db.from) {
      await db.from('object_links').insert({
        id: splitLinkId,
        user_id: operation.userId,
        source_object_id: objectId,
        target_object_id: newObjectId,
        label: 'split_from',
        confidence: 1.0,
      });
    } else {
      await db.query(
        `INSERT INTO object_links (id, user_id, source_object_id, target_object_id, label, confidence)
         VALUES ($1, $2, $3, $4, 'split_from', 1.0)`,
        [splitLinkId, operation.userId, objectId, newObjectId]
      );
    }

    operation.metadata.objectId = objectId;
    operation.metadata.relatedObjectIds = [newObjectId];

    return {
      operationId: operation.id,
      success: true,
      data: { originalId: objectId, newObjectId, newName },
      events: [
        {
          type: 'entity:created',
          objectId: newObjectId,
          data: { name: newName, splitFrom: objectId, createdBy: 'user' },
          timestamp: now,
        },
        {
          type: 'entity:updated',
          objectId,
          data: { splitTo: newObjectId, removedProperties: splitProperties },
          timestamp: now,
        },
      ],
      undoData: { originalId: objectId, newObjectId, splitProperties, splitLinkIds },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to split object',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// RETYPE — Change ontology type
// ---------------------------------------------------------------------------

async function retypeObject(
  db: any,
  operation: Operation,
  payload: ObjectRetypePayload
): Promise<OperationResult> {
  const { objectId, newTypeId, propertyMapping } = payload;
  const now = new Date().toISOString();

  try {
    // Get current type for undo
    let currentTypeId: string;
    if (db.from) {
      const { data } = await db.from('objects')
        .select('type_id')
        .eq('id', objectId)
        .eq('user_id', operation.userId)
        .single();
      if (!data) throw new Error('Object not found');
      currentTypeId = data.type_id;
    } else {
      const res = await db.query(
        `SELECT type_id FROM objects WHERE id = $1 AND user_id = $2`,
        [objectId, operation.userId]
      );
      if (res.rows.length === 0) throw new Error('Object not found');
      currentTypeId = res.rows[0].type_id;
    }

    // Update type
    if (db.from) {
      await db.from('objects').update({
        type_id: newTypeId,
        last_modified_by: operation.userId,
        last_modified_at: now,
      }).eq('id', objectId);
    } else {
      await db.query(
        `UPDATE objects SET type_id = $3, last_modified_by = $4, last_modified_at = $5
         WHERE id = $1 AND user_id = $2`,
        [objectId, operation.userId, newTypeId, operation.userId, now]
      );
    }

    // Remap properties if mapping provided
    if (propertyMapping && Object.keys(propertyMapping).length > 0) {
      for (const [oldKey, newKey] of Object.entries(propertyMapping)) {
        if (db.from) {
          await db.from('object_properties')
            .update({ key: newKey })
            .eq('object_id', objectId)
            .eq('key', oldKey);
        } else {
          await db.query(
            `UPDATE object_properties SET key = $3 WHERE object_id = $1 AND key = $2`,
            [objectId, oldKey, newKey]
          );
        }
      }
    }

    operation.metadata.objectId = objectId;
    operation.metadata.objectType = newTypeId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, previousTypeId: currentTypeId, newTypeId },
      events: [{
        type: 'entity:updated',
        objectId,
        data: { previousTypeId: currentTypeId, newTypeId, retyped: true },
        timestamp: now,
      }],
      undoData: { objectId, newTypeId: currentTypeId, propertyMapping: invertMapping(propertyMapping) },
      durationMs: 0,
    };
  } catch (err) {
    return {
      operationId: operation.id,
      success: false,
      error: err instanceof Error ? err.message : 'Failed to retype object',
      errorCode: 'INTERNAL_ERROR',
      events: [],
      durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function invertMapping(mapping?: Record<string, string>): Record<string, string> | undefined {
  if (!mapping) return undefined;
  const inverted: Record<string, string> = {};
  for (const [k, v] of Object.entries(mapping)) {
    inverted[v] = k;
  }
  return inverted;
}