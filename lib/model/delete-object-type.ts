// lib/model/delete-object-type.ts
// ═══════════════════════════════════════════════════════════════════
// Shared object_type cascade-delete used by:
//   • `DELETE /api/model?id=…&resource=object_type` — explicit
//     user delete from the Ontology tab.
//   • `DELETE /api/pipelines/[id]` — pipeline removal that cascades
//     produced object_types (so deleting a pipeline doesn't leave
//     orphan OTs in the ontology).
//   • Canvas-side `cleanupProducedArtifact` calls this via the
//     `/api/model` endpoint when a single pipeline_output node is
//     removed (see lib/pipelines/cleanup-produced-artifact.ts).
//
// Mirrors the order the original handler in app/api/model/route.ts
// established. The cascade is wider than dataset because object_types
// are first-class graph citizens with link_types, object_links, and
// extracted children to tear down.
// ═══════════════════════════════════════════════════════════════════
//
//   1. Find ALL link_types referencing this OT (direct source/target
//      OR backing_object_type_id in metadata).
//   2. Pull in any reverse/forward sibling link_types (metadata-linked).
//   3. Delete `object_links` for the affected link types.
//   4. Delete `project_files` for affected link types.
//   5. Delete the link_types themselves.
//   6. Delete `net` rows pointing at this OT (graph projection cache).
//   7. Delete `project_files` for the OT and its objects (the polymorphic
//      `metadata->>'objectTypeId'` index).
//   8. Delete `object_extractions` referencing this OT.
//   9. Delete the OT itself.
//  10. Unregister schema dependencies (consumer_id polymorphic; no FK
//      cascade fires automatically).
// ═══════════════════════════════════════════════════════════════════

import type { SupabaseClient } from '@supabase/supabase-js';
import { unregisterSchemaDependency } from '@/lib/datasets/schemaDependencies';

export interface DeleteObjectTypeResult {
  cascadedLinkTypes: number;
}

export async function deleteObjectTypeCascade(
  client: SupabaseClient,
  objectTypeId: string,
): Promise<DeleteObjectTypeResult> {
  const { data: otData } = await client
    .from('object_types')
    .select('id')
    .eq('id', objectTypeId)
    .single();

  if (!otData) {
    throw new ObjectTypeNotFoundError(objectTypeId);
  }

  // Step 1: Find every link_type that references this OT as
  // source / target / backing.
  const { data: allUserLinks } = await client
    .from('link_types')
    .select('id, name, source_type_id, target_type_id, metadata, foreign_key_column');

  const affectedLinks = (allUserLinks || []).filter(lt =>
    lt.source_type_id === objectTypeId ||
    lt.target_type_id === objectTypeId ||
    (lt.metadata as any)?.backing_object_type_id === objectTypeId,
  );

  // Step 2: Include reverse / forward siblings (metadata-linked).
  const allAffectedLinkIds = new Set<string>();
  for (const lt of affectedLinks) {
    if (!allAffectedLinkIds.has(lt.id)) {
      allAffectedLinkIds.add(lt.id);
      const reverseId = (lt.metadata as any)?.reverse_link_id;
      if (reverseId) allAffectedLinkIds.add(reverseId);
      const forwardId = (lt.metadata as any)?.reverse_of;
      if (forwardId) allAffectedLinkIds.add(forwardId);
    }
  }
  const linkIdsToDelete = Array.from(allAffectedLinkIds);

  // Step 3: object_links for affected link types
  if (linkIdsToDelete.length > 0) {
    await client.from('object_links').delete().in('link_type_id', linkIdsToDelete);
  }

  // Step 4: project_files for affected link types (polymorphic metadata key)
  for (const ltId of linkIdsToDelete) {
    await client
      .from('project_files')
      .delete()
      .eq('type', 'link_type')
      .filter('metadata->>link_type_id', 'eq', ltId);
  }

  // Step 5: the link_types themselves
  if (linkIdsToDelete.length > 0) {
    await client.from('link_types').delete().in('id', linkIdsToDelete);
  }

  // Step 6: `net` graph projection rows for this OT
  await client.from('net').delete().eq('object_type_id', objectTypeId);

  // Step 7: project_files for the OT and its objects
  await client
    .from('project_files')
    .delete()
    .eq('type', 'object_type')
    .filter('metadata->>objectTypeId', 'eq', objectTypeId);
  await client
    .from('project_files')
    .delete()
    .eq('type', 'object')
    .filter('metadata->>objectTypeId', 'eq', objectTypeId);

  // Step 8: object_extractions referencing this OT
  await client.from('object_extractions').delete().eq('object_type_id', objectTypeId);

  // Step 9: the OT itself
  const { error } = await client.from('object_types').delete().eq('id', objectTypeId);
  if (error) {
    throw new Error(`Failed to delete object_type ${objectTypeId}: ${error.message}`);
  }

  // Step 10: schema dependencies (polymorphic; no FK cascade)
  await unregisterSchemaDependency('object_type', objectTypeId);

  return { cascadedLinkTypes: linkIdsToDelete.length };
}

export class ObjectTypeNotFoundError extends Error {
  readonly objectTypeId: string;
  constructor(objectTypeId: string) {
    super(`Object type not found: ${objectTypeId}`);
    this.name = 'ObjectTypeNotFoundError';
    this.objectTypeId = objectTypeId;
  }
}
