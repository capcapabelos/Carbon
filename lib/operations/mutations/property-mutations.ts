// ============================================================================
// lib/operations/mutations/property-mutations.ts — v1.2
// ============================================================================
// v1.2 FIXES:
//   ✅ All queries use real DB columns: property_name, property_value
//   ✅ Removed user_id from INSERT (column doesn't exist in object_properties)
//   ✅ Added confidence, valid_from, observed_at, system_from defaults
//   ✅ EVERY Supabase call now checks { error } return (was silently failing!)
//   ✅ Console.error logging for debugging failed operations
// ============================================================================

import { v4 as uuidv4 } from 'uuid';
import type { Operation, OperationResult, GraphEvent } from '../types';

export async function executePropertyMutation(
  db: any,
  operation: Operation
): Promise<OperationResult> {
  const kind = operation.kind;
  const payload = operation.payload as any;

  switch (kind) {
    case 'property:set': return setProperty(db, operation, payload);
    case 'property:update': return updateProperty(db, operation, payload);
    case 'property:delete': return deleteProperty(db, operation, payload);
    case 'property:bulk_set': return bulkSetProperties(db, operation, payload);
    case 'tag:add': return addTag(db, operation, payload);
    case 'tag:remove': return removeTag(db, operation, payload);
    default:
      return {
        operationId: operation.id, success: false,
        error: `Unknown property mutation: ${kind}`, errorCode: 'INTERNAL_ERROR',
        events: [], durationMs: 0,
      };
  }
}

// ---------------------------------------------------------------------------
// Helper: check Supabase result and throw on error
// ---------------------------------------------------------------------------
function throwIfError(result: { error: any }, context: string) {
  if (result.error) {
    console.error(`[property-mutations] ${context}:`, result.error);
    throw new Error(`${context}: ${result.error.message || JSON.stringify(result.error)}`);
  }
}

// ---------------------------------------------------------------------------
// SET PROPERTY (create new or overwrite existing)
// ---------------------------------------------------------------------------

async function setProperty(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, key, value } = payload;
  const now = new Date().toISOString();
  const serializedValue = typeof value === 'object' ? JSON.stringify(value) : String(value);

  try {
    let existing: any = null;
    if (db.from) {
      const res = await db.from('object_properties')
        .select('id, property_value')
        .eq('object_id', objectId)
        .eq('property_name', key)
        .eq('is_current', true)
        .limit(1);
      throwIfError(res, 'SELECT existing property');
      if (res.data && res.data.length > 0) {
        existing = { id: res.data[0].id, value: res.data[0].property_value };
      }
    } else {
      const res = await db.query(
        `SELECT id, property_value FROM object_properties WHERE object_id = $1 AND property_name = $2 AND is_current = true LIMIT 1`,
        [objectId, key]
      );
      if (res.rows.length > 0) existing = { id: res.rows[0].id, value: res.rows[0].property_value };
    }

    if (existing) {
      if (db.from) {
        const res = await db.from('object_properties')
          .update({ property_value: serializedValue, source: 'manual', updated_at: now })
          .eq('id', existing.id);
        throwIfError(res, 'UPDATE property');
      } else {
        await db.query(
          `UPDATE object_properties SET property_value = $2, source = 'manual', updated_at = $3 WHERE id = $1`,
          [existing.id, serializedValue, now]
        );
      }
    } else {
      const propId = uuidv4();
      if (db.from) {
        const res = await db.from('object_properties').insert({
          id: propId,
          object_id: objectId,
          property_name: key,
          property_value: serializedValue,
          confidence: 1.0,
          source: 'manual',
          is_current: true,
          observed_at: now,
          valid_from: now,
          system_from: now,
        });
        throwIfError(res, 'INSERT property');
      } else {
        await db.query(
          `INSERT INTO object_properties (id, object_id, property_name, property_value, confidence, source, is_current, observed_at, valid_from, system_from)
           VALUES ($1, $2, $3, $4, 1.0, 'manual', true, $5, $5, $5)`,
          [propId, objectId, key, serializedValue, now]
        );
      }
    }

    await touchObject(db, objectId, operation.userId, now);
    await recordGraphEvent(db, operation.userId, 'property.changed', objectId, {
      key, value: serializedValue, action: existing ? 'updated' : 'created', source: 'user',
    });

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, key, value: serializedValue },
      events: [{
        type: 'property:changed',
        objectId,
        data: { key, value: serializedValue, previousValue: existing?.value, action: existing ? 'updated' : 'created' },
        timestamp: now,
      }],
      undoData: existing
        ? { objectId, key, value: existing.value }
        : { objectId, key },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[property:set] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to set property',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// UPDATE PROPERTY (must exist)
// ---------------------------------------------------------------------------

async function updateProperty(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, key, value } = payload;
  const now = new Date().toISOString();
  const serializedValue = typeof value === 'object' ? JSON.stringify(value) : String(value);

  try {
    let existing: any = null;
    if (db.from) {
      const res = await db.from('object_properties')
        .select('id, property_value')
        .eq('object_id', objectId)
        .eq('property_name', key)
        .eq('is_current', true)
        .limit(1);
      throwIfError(res, 'SELECT property for update');
      if (!res.data || res.data.length === 0) throw new Error(`Property "${key}" not found on object`);
      existing = { id: res.data[0].id, value: res.data[0].property_value };
    } else {
      const res = await db.query(
        `SELECT id, property_value FROM object_properties WHERE object_id = $1 AND property_name = $2 AND is_current = true LIMIT 1`,
        [objectId, key]
      );
      if (res.rows.length === 0) throw new Error(`Property "${key}" not found on object`);
      existing = { id: res.rows[0].id, value: res.rows[0].property_value };
    }

    if (db.from) {
      const res = await db.from('object_properties')
        .update({ property_value: serializedValue, source: 'manual', updated_at: now })
        .eq('id', existing.id);
      throwIfError(res, 'UPDATE property');
    } else {
      await db.query(
        `UPDATE object_properties SET property_value = $2, source = 'manual', updated_at = $3 WHERE id = $1`,
        [existing.id, serializedValue, now]
      );
    }

    await touchObject(db, objectId, operation.userId, now);
    await recordGraphEvent(db, operation.userId, 'property.changed', objectId, {
      key, value: serializedValue, previousValue: existing.value, action: 'updated', source: 'user',
    });

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, key, value: serializedValue, previousValue: existing.value },
      events: [{
        type: 'property:changed',
        objectId,
        data: { key, value: serializedValue, previousValue: existing.value },
        timestamp: now,
      }],
      undoData: { objectId, key, value: existing.value },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[property:update] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to update property',
      errorCode: err instanceof Error && err.message.includes('not found') ? 'NOT_FOUND' : 'INTERNAL_ERROR',
      events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// DELETE PROPERTY (soft-delete via is_current = false)
// ---------------------------------------------------------------------------

async function deleteProperty(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, key } = payload;
  const now = new Date().toISOString();

  try {
    let existing: any = null;
    if (db.from) {
      const res = await db.from('object_properties')
        .select('id, property_value')
        .eq('object_id', objectId)
        .eq('property_name', key)
        .eq('is_current', true)
        .limit(1);
      throwIfError(res, 'SELECT property for delete');
      if (!res.data || res.data.length === 0) throw new Error(`Property "${key}" not found`);
      existing = { id: res.data[0].id, value: res.data[0].property_value };

      const upRes = await db.from('object_properties')
        .update({ is_current: false, valid_to: now, updated_at: now })
        .eq('id', existing.id);
      throwIfError(upRes, 'SOFT DELETE property');
    } else {
      const res = await db.query(
        `SELECT id, property_value FROM object_properties WHERE object_id = $1 AND property_name = $2 AND is_current = true LIMIT 1`,
        [objectId, key]
      );
      if (res.rows.length === 0) throw new Error(`Property "${key}" not found`);
      existing = { id: res.rows[0].id, value: res.rows[0].property_value };

      await db.query(
        `UPDATE object_properties SET is_current = false, valid_to = $2, updated_at = $2 WHERE id = $1`,
        [existing.id, now]
      );
    }

    await touchObject(db, objectId, operation.userId, now);
    await recordGraphEvent(db, operation.userId, 'property.changed', objectId, {
      key, action: 'deleted', previousValue: existing.value, source: 'user',
    });

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, key, deleted: true },
      events: [{
        type: 'property:changed',
        objectId,
        data: { key, action: 'deleted', previousValue: existing.value },
        timestamp: now,
      }],
      undoData: { objectId, key, value: existing.value },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[property:delete] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to delete property',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// BULK SET PROPERTIES
// ---------------------------------------------------------------------------

async function bulkSetProperties(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, properties } = payload;
  const now = new Date().toISOString();
  const events: GraphEvent[] = [];
  const previousValues: Record<string, any> = {};

  try {
    for (const [key, value] of Object.entries(properties)) {
      const serializedValue = typeof value === 'object' ? JSON.stringify(value) : String(value);

      let existing: any = null;
      if (db.from) {
        const res = await db.from('object_properties')
          .select('id, property_value')
          .eq('object_id', objectId)
          .eq('property_name', key)
          .eq('is_current', true)
          .limit(1);
        throwIfError(res, `SELECT property "${key}" for bulk_set`);
        if (res.data && res.data.length > 0) existing = { id: res.data[0].id, value: res.data[0].property_value };
      } else {
        const res = await db.query(
          `SELECT id, property_value FROM object_properties WHERE object_id = $1 AND property_name = $2 AND is_current = true LIMIT 1`,
          [objectId, key]
        );
        if (res.rows.length > 0) existing = { id: res.rows[0].id, value: res.rows[0].property_value };
      }

      if (existing) {
        previousValues[key] = existing.value;
        if (db.from) {
          const res = await db.from('object_properties')
            .update({ property_value: serializedValue, source: 'manual', updated_at: now })
            .eq('id', existing.id);
          throwIfError(res, `UPDATE property "${key}" in bulk_set`);
        } else {
          await db.query(
            `UPDATE object_properties SET property_value = $2, source = 'manual', updated_at = $3 WHERE id = $1`,
            [existing.id, serializedValue, now]
          );
        }
      } else {
        previousValues[key] = null;
        const propId = uuidv4();
        if (db.from) {
          const res = await db.from('object_properties').insert({
            id: propId, object_id: objectId,
            property_name: key, property_value: serializedValue,
            confidence: 1.0, source: 'manual', is_current: true,
            observed_at: now, valid_from: now, system_from: now,
          });
          throwIfError(res, `INSERT property "${key}" in bulk_set`);
        } else {
          await db.query(
            `INSERT INTO object_properties (id, object_id, property_name, property_value, confidence, source, is_current, observed_at, valid_from, system_from)
             VALUES ($1, $2, $3, $4, 1.0, 'manual', true, $5, $5, $5)`,
            [propId, objectId, key, serializedValue, now]
          );
        }
      }

      events.push({
        type: 'property:changed',
        objectId,
        data: { key, value: serializedValue, previousValue: existing?.value, action: existing ? 'updated' : 'created' },
        timestamp: now,
      });
    }

    await touchObject(db, objectId, operation.userId, now);
    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, updatedCount: Object.keys(properties).length },
      events,
      undoData: { objectId, previousValues },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[property:bulk_set] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to bulk set properties',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// ADD TAG
// ---------------------------------------------------------------------------

async function addTag(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, tag } = payload;
  const now = new Date().toISOString();
  const normalizedTag = tag.trim().toLowerCase();

  try {
    if (db.from) {
      const checkRes = await db.from('object_tags')
        .select('id')
        .eq('object_id', objectId)
        .eq('tag', normalizedTag)
        .limit(1);
      throwIfError(checkRes, 'SELECT existing tag');

      if (checkRes.data && checkRes.data.length > 0) {
        return {
          operationId: operation.id, success: true,
          data: { objectId, tag: normalizedTag, alreadyExists: true },
          events: [], durationMs: 0,
        };
      }

      const insRes = await db.from('object_tags').insert({
        id: uuidv4(), object_id: objectId, user_id: operation.userId, tag: normalizedTag,
      });
      throwIfError(insRes, 'INSERT tag');
    } else {
      const dup = await db.query(
        `SELECT id FROM object_tags WHERE object_id = $1 AND tag = $2 LIMIT 1`,
        [objectId, normalizedTag]
      );
      if (dup.rows.length > 0) {
        return {
          operationId: operation.id, success: true,
          data: { objectId, tag: normalizedTag, alreadyExists: true },
          events: [], durationMs: 0,
        };
      }

      await db.query(
        `INSERT INTO object_tags (id, object_id, user_id, tag) VALUES ($1,$2,$3,$4)`,
        [uuidv4(), objectId, operation.userId, normalizedTag]
      );
    }

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, tag: normalizedTag },
      events: [{
        type: 'tag:changed',
        objectId,
        data: { tag: normalizedTag, action: 'added' },
        timestamp: now,
      }],
      undoData: { objectId, tag: normalizedTag },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[tag:add] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to add tag',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// REMOVE TAG
// ---------------------------------------------------------------------------

async function removeTag(db: any, operation: Operation, payload: any): Promise<OperationResult> {
  const { objectId, tag } = payload;
  const now = new Date().toISOString();
  const normalizedTag = tag.trim().toLowerCase();

  try {
    if (db.from) {
      const res = await db.from('object_tags')
        .delete()
        .eq('object_id', objectId)
        .eq('tag', normalizedTag);
      throwIfError(res, 'DELETE tag');
    } else {
      await db.query(
        `DELETE FROM object_tags WHERE object_id = $1 AND tag = $2`,
        [objectId, normalizedTag]
      );
    }

    operation.metadata.objectId = objectId;

    return {
      operationId: operation.id,
      success: true,
      data: { objectId, tag: normalizedTag, removed: true },
      events: [{
        type: 'tag:changed',
        objectId,
        data: { tag: normalizedTag, action: 'removed' },
        timestamp: now,
      }],
      undoData: { objectId, tag: normalizedTag },
      durationMs: 0,
    };
  } catch (err) {
    console.error('[tag:remove] FAILED:', err);
    return {
      operationId: operation.id, success: false,
      error: err instanceof Error ? err.message : 'Failed to remove tag',
      errorCode: 'INTERNAL_ERROR', events: [], durationMs: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function touchObject(db: any, objectId: string, userId: string, now: string) {
  if (db.from) {
    const res = await db.from('objects').update({
      last_modified_by: userId,
      last_modified_at: now,
    }).eq('id', objectId);
    if (res.error) console.error('[touchObject] warning:', res.error.message);
  } else {
    await db.query(
      `UPDATE objects SET last_modified_by = $2, last_modified_at = $3 WHERE id = $1`,
      [objectId, userId, now]
    );
  }
}

async function recordGraphEvent(
  db: any, userId: string, eventType: string, objectId: string, data: any
) {
  if (db.from) {
    const res = await db.from('graph_events').insert({
      id: uuidv4(), user_id: userId, event_type: eventType, object_id: objectId, data,
    });
    if (res.error) console.error('[recordGraphEvent] warning:', res.error.message);
  } else {
    await db.query(
      `INSERT INTO graph_events (id, user_id, event_type, object_id, data) VALUES ($1,$2,$3,$4,$5)`,
      [uuidv4(), userId, eventType, objectId, JSON.stringify(data)]
    );
  }
}