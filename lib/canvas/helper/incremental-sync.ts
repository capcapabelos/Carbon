// lib/canvas/helper/incremental-sync.ts
// ═══════════════════════════════════════════════════════════════════
// Incremental Sync — O(1) Neo4j Object/Link Operations
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Creates, updates, or deletes individual :Object nodes and
//   :LINKED_TO edges in Neo4j without doing a full sync.
//   Each operation is a single Cypher query — O(1) regardless
//   of twin size.
//
// COMPARED TO FULL SYNC (neo4j-sync.ts Phase 5+6):
//   Full sync:  SELECT * FROM objects (5K rows) → UNWIND MERGE all
//               Time: 10-30s for 5K objects
//
//   Incremental: MERGE 1 node / DELETE 1 node
//               Time: 5-20ms regardless of twin size
//
// USED BY:
//   net-sync-listener.ts — replaces debounceNeo4jSync (full sync)
//   with direct incremental operations per mutation.
//
// DESIGN:
//   - Uses the same Cypher patterns as neo4j-sync.ts Phase 5+6
//   - Same node structure: :Object with propertiesJson, INSTANCE_OF
//   - Same edge structure: :LINKED_TO with linkTypeId
//   - Fire-and-forget: errors logged, never thrown
//   - Requires the :ObjectType node to already exist in Neo4j
//     (created by Networker → neo4j-sync Phase 2)
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession } from '@/lib/db/neo4j';
import { createClient } from '@supabase/supabase-js';
import { embedNodes } from '@/lib/neo4j/graph-embeddings';

const LOG_PREFIX = '[IncrSync]';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GUARD: Only run if Neo4j is configured
// ============================================================================

function neo4jAvailable(): boolean {
  return !!process.env.NEO4J_URI;
}

// ============================================================================
// OBJECT CREATED / UPDATED
// ============================================================================
// Reads the object from Supabase, then MERGEs it into Neo4j.
// Handles both create and update (MERGE is idempotent).
// Also creates the [:INSTANCE_OF] edge to the ObjectType.

export async function incrementalObjectUpsert(
  userId: string,
  objectTypeId: string,
  objectIds: string[],
): Promise<number> {
  if (!neo4jAvailable() || objectIds.length === 0) return 0;

  try {
    // Read from objects_resolved to get merged dataset_row.data + property_overrides
    let objects: any[] | null = null;
    let error: any = null;
    const resolved = await supabaseAdmin
      .from('objects_resolved')
      .select('id, name, object_type_id, primary_key, properties, source_refs, confidence')
      .in('id', objectIds)
      .eq('user_id', userId)
      .eq('status', 'active');
    if (resolved.error || !resolved.data?.length) {
      // Fallback to raw objects table
      const raw = await supabaseAdmin
        .from('objects')
        .select('id, name, object_type_id, primary_key, properties, source_refs, confidence')
        .in('id', objectIds)
        .eq('user_id', userId)
        .eq('status', 'active');
      objects = raw.data;
      error = raw.error;
    } else {
      objects = resolved.data;
    }

    if (error || !objects || objects.length === 0) return 0;

    const batch = objects.map(row => {
      // Flatten properties into Neo4j-safe scalar map
      const flatProps: Record<string, any> = {};
      // Reserved keys that must NOT be overwritten by dataset properties
      const RESERVED_KEYS = new Set([
        'id', 'userId', 'objectTypeId', 'name', 'primaryKey',
        'propertiesJson', 'confidence', 'syncGen', 'lastSyncAt',
        'createdAt', 'location',
      ]);
      let propsObj = row.properties;
      if (typeof propsObj === 'string') {
        try { propsObj = JSON.parse(propsObj); } catch { propsObj = null; }
      }
      if (propsObj && typeof propsObj === 'object' && !Array.isArray(propsObj)) {
        for (const [key, val] of Object.entries(propsObj)) {
          if (val == null) continue;
          if (RESERVED_KEYS.has(key)) continue; // never overwrite node identity/meta
          if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            flatProps[key] = val;
          } else {
            flatProps[key] = JSON.stringify(val);
          }
        }
      }
      return {
        id: String(row.id),
        objectTypeId: row.object_type_id,
        name: row.name || 'Unnamed',
        primaryKey: row.primary_key || '',
        propertiesJson: safeJsonString(row.properties),
        flatProps,
        confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
      };
    });

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MERGE (o:Object {id: item.id})
         ON CREATE SET o.createdAt = datetime()
         SET o.userId = $userId,
             o.objectTypeId = item.objectTypeId,
             o.name = item.name,
             o.primaryKey = item.primaryKey,
             o.propertiesJson = item.propertiesJson,
             o.confidence = item.confidence,
             o.lastSyncAt = datetime()
         SET o += item.flatProps
         WITH o, item
         MATCH (ot:ObjectType {id: item.objectTypeId, userId: $userId})
         MERGE (o)-[:INSTANCE_OF]->(ot)`,
        { userId, batch },
      );

      console.log(`${LOG_PREFIX} +${batch.length} objects → Neo4j`);
 
      // Embed new/updated objects — fire-and-forget
      // Runs async: embedding failure never blocks the sync
      const idsToEmbed = batch.map(b => b.id);
      embedNodes(userId, idsToEmbed, 'Object').then(count => {
        if (count > 0) console.log(`${LOG_PREFIX} ✨ ${count} objects embedded`);
      }).catch(err => {
        console.error(`${LOG_PREFIX} Embedding failed (non-blocking):`, err.message);
      });
 
      return batch.length;
    } finally {
      await session.close();
    }
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Object upsert failed:`, err.message);
    return 0;
  }
}

// ============================================================================
// OBJECT DELETED
// ============================================================================
// DETACH DELETE removes the node and all its edges (INSTANCE_OF, LINKED_TO).

export async function incrementalObjectDelete(
  userId: string,
  objectIds: string[],
): Promise<number> {
  if (!neo4jAvailable() || objectIds.length === 0) return 0;

  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.id IN $objectIds
       DETACH DELETE o
       RETURN count(o) AS deleted`,
      { userId, objectIds },
    );

    const deleted = result.records[0]?.get('deleted')?.toNumber?.()
      ?? result.records[0]?.get('deleted') ?? 0;

    if (deleted > 0) {
      console.log(`${LOG_PREFIX} -${deleted} objects from Neo4j`);
    }
    return deleted;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Object delete failed:`, err.message);
    return 0;
  } finally {
    await session.close();
  }
}

// ============================================================================
// LINK CREATED
// ============================================================================
// Reads the link from Supabase, then MERGEs it into Neo4j.
// Both source and target :Object nodes must already exist.

export async function incrementalLinkUpsert(
  userId: string,
  linkIds: string[],
): Promise<number> {
  if (!neo4jAvailable() || linkIds.length === 0) return 0;

  try {
    const { data: links, error } = await supabaseAdmin
      .from('object_links')
      .select(`
        id, link_type_id, source_object_id, target_object_id,
        confidence, properties,
        link_types!left(name, display_name)
      `)
      .in('id', linkIds)
      .eq('user_id', userId);

    if (error || !links || links.length === 0) return 0;

    const batch = links.map((row: any) => ({
      id: row.id,
      linkTypeId: row.link_type_id,
      sourceObjectId: row.source_object_id,
      targetObjectId: row.target_object_id,
      linkTypeName: row.link_types?.name || '',
      displayName: row.link_types?.display_name || row.link_types?.name || '',
      confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
    }));

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MATCH (src:Object {id: item.sourceObjectId})
         MATCH (tgt:Object {id: item.targetObjectId})
         MERGE (src)-[r:LINKED_TO {linkTypeId: item.linkTypeId}]->(tgt)
         SET r.id = item.id,
             r.linkTypeName = item.linkTypeName,
             r.displayName = item.displayName,
             r.confidence = item.confidence,
             r.userId = $userId,
             r.lastSyncAt = datetime()`,
        { userId, batch },
      );

      console.log(`${LOG_PREFIX} +${batch.length} links → Neo4j`);
      return batch.length;
    } finally {
      await session.close();
    }
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Link upsert failed:`, err.message);
    return 0;
  }
}

// ============================================================================
// LINK DELETED
// ============================================================================
// Delete specific LINKED_TO edges by their id property.

export async function incrementalLinkDelete(
  userId: string,
  linkIds: string[],
): Promise<number> {
  if (!neo4jAvailable() || linkIds.length === 0) return 0;

  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (:Object {userId: $userId})-[r:LINKED_TO]->(:Object {userId: $userId})
       WHERE r.id IN $linkIds
       DELETE r
       RETURN count(r) AS deleted`,
      { userId, linkIds },
    );

    const deleted = result.records[0]?.get('deleted')?.toNumber?.()
      ?? result.records[0]?.get('deleted') ?? 0;

    if (deleted > 0) {
      console.log(`${LOG_PREFIX} -${deleted} links from Neo4j`);
    }
    return deleted;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Link delete failed:`, err.message);
    return 0;
  } finally {
    await session.close();
  }
}

// ============================================================================
// OBJECT TYPE UPSERT (Schema metadata sync)
// ============================================================================
// Reads the ObjectType from Supabase, then updates the existing :ObjectType
// node in Neo4j. Uses MATCH (not MERGE) because the :ObjectType node must
// already exist — it's created by Networker Phase 2.
// If the node doesn't exist yet, this is a no-op (same as hotSchemaUpdated).
//
// Syncs ALL mutable fields, not just SCHEMA_CHANGE_FIELDS:
//   name, pluralName, description, color, icon, primaryKeyColumn,
//   titleColumn, status
//
// Fire-and-forget: errors logged, never thrown.

export async function incrementalObjectTypeUpsert(
  userId: string,
  objectTypeId: string,
): Promise<boolean> {
  if (!neo4jAvailable()) return false;

  try {
    // Read the current state from Supabase (source of truth)
    const { data: ot, error } = await supabaseAdmin
      .from('object_types')
      .select('id, name, plural_name, description, color, icon, primary_key_column, title_column, status')
      .eq('id', objectTypeId)
      .eq('user_id', userId)
      .single();

    if (error || !ot) {
      console.warn(`${LOG_PREFIX} ObjectType ${objectTypeId} not found in Supabase — skipping`);
      return false;
    }

    const session = getNeo4jSession('WRITE');
    try {
      const result = await session.run(
        `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
         SET ot.name = $name,
             ot.pluralName = $pluralName,
             ot.description = $description,
             ot.color = $color,
             ot.icon = $icon,
             ot.primaryKeyColumn = $primaryKeyColumn,
             ot.titleColumn = $titleColumn,
             ot.status = $status,
             ot.lastSyncAt = datetime()
         RETURN ot.id AS id`,
        {
          userId,
          objectTypeId: ot.id,
          name: ot.name,
          pluralName: ot.plural_name || `${ot.name}s`,
          description: ot.description || '',
          color: ot.color || '#2d72d2',
          icon: ot.icon || '📦',
          primaryKeyColumn: ot.primary_key_column || '',
          titleColumn: ot.title_column || '',
          status: ot.status || 'active',
        },
      );

      const updated = result.records.length > 0;
      if (updated) {
        console.log(`${LOG_PREFIX} ⟳ ObjectType "${ot.name}" synced to Neo4j`);
      } else {
        console.log(`${LOG_PREFIX} ObjectType ${objectTypeId} not in Neo4j yet — skipped`);
      }
      return updated;
    } finally {
      await session.close();
    }
  } catch (err: any) {
    console.error(`${LOG_PREFIX} ObjectType upsert failed:`, err.message);
    return false;
  }
}

// ============================================================================
// HELPER
// ============================================================================

function safeJsonString(value: any): string {
  if (value === null || value === undefined) return '{}';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return '{}';
  }
}

export default {
  incrementalObjectUpsert,
  incrementalObjectDelete,
  incrementalLinkUpsert,
  incrementalLinkDelete,
  incrementalObjectTypeUpsert,
};