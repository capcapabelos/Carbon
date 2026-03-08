// lib/canvas/helper/hot-sync.ts
// ═══════════════════════════════════════════════════════════════════
// Hot Sync — Immediate Neo4j Micro-Mutations
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Reflect CRUD mutations in Neo4j IMMEDIATELY, without AI.
//   The twin stays structurally correct at all times. The warm path
//   (Networker + AI) enriches it later when there's enough delta.
//
// DESIGN:
//   - Every operation is a single Cypher MATCH + SET or MERGE
//   - All operations are fire-and-forget (non-fatal)
//   - No AI, no harvest, no tokens consumed
//   - Idempotent: safe to re-run if the warm path overwrites later
//
// OPERATIONS:
//   objectCreated(n)    → totalObjects += n on :ObjectType
//   objectDeleted(n)    → totalObjects -= n on :ObjectType
//   linkCreated()       → MERGE :RELATES_TO edge + increment linkCount
//   linkDeleted()       → decrement linkCount (or remove edge if 0)
//   schemaUpdated()     → update name/metadata on :ObjectType
//   objectTypeDeleted() → DETACH DELETE :ObjectType + :Net nodes
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession } from '@/lib/db/neo4j';

const LOG_PREFIX = '[HotSync]';

// ============================================================================
// GUARD: Only run if Neo4j is configured
// ============================================================================

function neo4jAvailable(): boolean {
  return !!process.env.NEO4J_URI;
}

// ============================================================================
// SAFE EXECUTE: Wraps every Cypher call in try/catch — never throws
// ============================================================================

async function safeExecute(
  description: string,
  mode: 'READ' | 'WRITE',
  cypher: string,
  params: Record<string, any>,
): Promise<boolean> {
  if (!neo4jAvailable()) return false;

  const session = getNeo4jSession(mode);
  try {
    await session.run(cypher, params);
    console.log(`${LOG_PREFIX} ${description}`);
    return true;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} ${description} failed:`, err.message);
    return false;
  } finally {
    await session.close();
  }
}

// ============================================================================
// CHECK: Does this ObjectType exist in Neo4j?
// ============================================================================

async function objectTypeExistsInNeo4j(
  userId: string,
  objectTypeId: string,
): Promise<boolean> {
  if (!neo4jAvailable()) return false;

  const session = getNeo4jSession('READ');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
       RETURN ot.id AS id LIMIT 1`,
      { objectTypeId, userId },
    );
    return result.records.length > 0;
  } catch {
    return false;
  } finally {
    await session.close();
  }
}

// ============================================================================
// OBJECTS: Created / Deleted
// ============================================================================

export async function hotObjectCreated(
  userId: string,
  objectTypeId: string,
  count: number = 1,
): Promise<boolean> {
  if (!(await objectTypeExistsInNeo4j(userId, objectTypeId))) return false;

  return safeExecute(
    `+${count} objects → ${objectTypeId}`,
    'WRITE',
    `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
     SET ot.totalObjects = COALESCE(ot.totalObjects, 0) + $count,
         ot.lastHotSync = datetime()`,
    { objectTypeId, userId, count },
  );
}

export async function hotObjectDeleted(
  userId: string,
  objectTypeId: string,
  count: number = 1,
): Promise<boolean> {
  if (!(await objectTypeExistsInNeo4j(userId, objectTypeId))) return false;

  return safeExecute(
    `-${count} objects → ${objectTypeId}`,
    'WRITE',
    `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
     SET ot.totalObjects = CASE
           WHEN COALESCE(ot.totalObjects, 0) - $count < 0 THEN 0
           ELSE COALESCE(ot.totalObjects, 0) - $count
         END,
         ot.lastHotSync = datetime()`,
    { objectTypeId, userId, count },
  );
}

// ============================================================================
// LINKS: Created / Deleted
// ============================================================================

/**
 * When a link is created between objects of two types, we:
 * 1. MERGE a RELATES_TO edge between the two ObjectType nodes
 * 2. Increment linkCount and totalLinks on both sides
 *
 * We need the link type name for the edge's linkType property.
 * If not provided, we use 'related_to' as fallback.
 */
export async function hotLinkCreated(
  userId: string,
  sourceTypeId: string,
  targetTypeId: string,
  linkTypeName: string = 'related_to',
): Promise<boolean> {
  // Both types must exist in Neo4j
  const [srcExists, tgtExists] = await Promise.all([
    objectTypeExistsInNeo4j(userId, sourceTypeId),
    objectTypeExistsInNeo4j(userId, targetTypeId),
  ]);
  if (!srcExists || !tgtExists) return false;

  return safeExecute(
    `+link ${sourceTypeId} →[${linkTypeName}]→ ${targetTypeId}`,
    'WRITE',
    `MATCH (src:ObjectType {id: $sourceTypeId, userId: $userId})
     MATCH (tgt:ObjectType {id: $targetTypeId, userId: $userId})

     // MERGE the edge — creates if not exists
     MERGE (src)-[r:RELATES_TO {linkType: $linkTypeName}]->(tgt)
     ON CREATE SET r.linkCount = 1,
                   r.displayName = $linkTypeName,
                   r.lastHotSync = datetime()
     ON MATCH SET  r.linkCount = COALESCE(r.linkCount, 0) + 1,
                   r.lastHotSync = datetime()

     // Update totalLinks on both ObjectType nodes
     WITH src, tgt
     SET src.totalLinks = COALESCE(src.totalLinks, 0) + 1,
         src.lastHotSync = datetime(),
         tgt.totalLinks = COALESCE(tgt.totalLinks, 0) + 1,
         tgt.lastHotSync = datetime()`,
    { sourceTypeId, targetTypeId, userId, linkTypeName },
  );
}

export async function hotLinkDeleted(
  userId: string,
  sourceTypeId: string,
  targetTypeId: string,
  linkTypeName: string = 'related_to',
): Promise<boolean> {
  const [srcExists, tgtExists] = await Promise.all([
    objectTypeExistsInNeo4j(userId, sourceTypeId),
    objectTypeExistsInNeo4j(userId, targetTypeId),
  ]);
  if (!srcExists || !tgtExists) return false;

  return safeExecute(
    `-link ${sourceTypeId} →[${linkTypeName}]→ ${targetTypeId}`,
    'WRITE',
    `MATCH (src:ObjectType {id: $sourceTypeId, userId: $userId})
     MATCH (tgt:ObjectType {id: $targetTypeId, userId: $userId})

     // Find the edge
     OPTIONAL MATCH (src)-[r:RELATES_TO {linkType: $linkTypeName}]->(tgt)

     // Decrement or remove
     WITH src, tgt, r,
          CASE WHEN r IS NOT NULL AND COALESCE(r.linkCount, 1) <= 1
               THEN true ELSE false END AS shouldDelete

     // If linkCount drops to 0, remove the edge entirely
     FOREACH (_ IN CASE WHEN shouldDelete AND r IS NOT NULL THEN [1] ELSE [] END |
       DELETE r
     )
     // Otherwise just decrement
     FOREACH (_ IN CASE WHEN NOT shouldDelete AND r IS NOT NULL THEN [1] ELSE [] END |
       SET r.linkCount = COALESCE(r.linkCount, 1) - 1,
           r.lastHotSync = datetime()
     )

     // Update totalLinks on both nodes
     WITH src, tgt
     SET src.totalLinks = CASE
           WHEN COALESCE(src.totalLinks, 0) - 1 < 0 THEN 0
           ELSE COALESCE(src.totalLinks, 0) - 1
         END,
         src.lastHotSync = datetime(),
         tgt.totalLinks = CASE
           WHEN COALESCE(tgt.totalLinks, 0) - 1 < 0 THEN 0
           ELSE COALESCE(tgt.totalLinks, 0) - 1
         END,
         tgt.lastHotSync = datetime()`,
    { sourceTypeId, targetTypeId, userId, linkTypeName },
  );
}

// ============================================================================
// SCHEMA: Updated name/metadata on ObjectType
// ============================================================================

export async function hotSchemaUpdated(
  userId: string,
  objectTypeId: string,
  updates: {
    name?: string;
    pluralName?: string;
    primaryKeyColumn?: string;
    titleColumn?: string;
  },
): Promise<boolean> {
  if (!(await objectTypeExistsInNeo4j(userId, objectTypeId))) return false;

  // Build dynamic SET clauses — only set what changed
  const sets: string[] = ['ot.lastHotSync = datetime()'];
  const params: Record<string, any> = { objectTypeId, userId };

  if (updates.name !== undefined) {
    sets.push('ot.name = $name');
    params.name = updates.name;
  }
  if (updates.pluralName !== undefined) {
    sets.push('ot.pluralName = $pluralName');
    params.pluralName = updates.pluralName;
  }
  if (updates.primaryKeyColumn !== undefined) {
    sets.push('ot.primaryKeyColumn = $primaryKeyColumn');
    params.primaryKeyColumn = updates.primaryKeyColumn;
  }
  if (updates.titleColumn !== undefined) {
    sets.push('ot.titleColumn = $titleColumn');
    params.titleColumn = updates.titleColumn;
  }

  if (sets.length === 1) return false; // Nothing to update besides timestamp

  return safeExecute(
    `schema updated → ${objectTypeId} (${Object.keys(updates).join(', ')})`,
    'WRITE',
    `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
     SET ${sets.join(', ')}`,
    params,
  );
}

// ============================================================================
// OBJECT TYPE: Deleted — full removal from graph
// ============================================================================

export async function hotObjectTypeDeleted(
  userId: string,
  objectTypeId: string,
): Promise<boolean> {
  if (!neo4jAvailable()) return false;

  // Remove the ObjectType node (DETACH removes all relationships)
  const removedOt = await safeExecute(
    `DETACH DELETE ObjectType ${objectTypeId}`,
    'WRITE',
    `MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
     DETACH DELETE ot`,
    { objectTypeId, userId },
  );

  // Also remove the Net node that points to it
  const removedNet = await safeExecute(
    `DELETE Net → ${objectTypeId}`,
    'WRITE',
    `MATCH (n:Net {objectTypeId: $objectTypeId, userId: $userId})
     DETACH DELETE n`,
    { objectTypeId, userId },
  );

  return removedOt || removedNet;
}

// ============================================================================
// LINK TYPE: Deleted — remove all RELATES_TO edges of that type
// ============================================================================

export async function hotLinkTypeDeleted(
  userId: string,
  sourceTypeId: string,
  targetTypeId: string,
  linkTypeName: string,
): Promise<boolean> {
  if (!neo4jAvailable()) return false;

  return safeExecute(
    `DELETE RELATES_TO[${linkTypeName}] between ${sourceTypeId} ↔ ${targetTypeId}`,
    'WRITE',
    `MATCH (src:ObjectType {id: $sourceTypeId, userId: $userId})
           -[r:RELATES_TO {linkType: $linkTypeName}]->
           (tgt:ObjectType {id: $targetTypeId, userId: $userId})
     DELETE r`,
    { sourceTypeId, targetTypeId, userId, linkTypeName },
  );
}

export default {
  hotObjectCreated,
  hotObjectDeleted,
  hotLinkCreated,
  hotLinkDeleted,
  hotSchemaUpdated,
  hotObjectTypeDeleted,
  hotLinkTypeDeleted,
};