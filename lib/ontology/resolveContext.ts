// lib/ontology/resolveContext.ts
//
// Tenancy validation layer for the SDK ontology endpoints.
//
// Every `/api/sdk/v1/*` handler needs at minimum:
//   1. The kernel JWT → workspace context (handled upstream by
//      authenticateSdkRequest).
//   2. The ontology entity (object type, object, link type) to
//      verify it belongs to the caller's workspace.
//
// Rather than reproducing the same `getXxxById` + workspace guard
// in every handler, we expose three helpers that throw typed
// OntologyError so the handler's catch + ontologyErrorResponse
// pipeline turns them into proper HTTP.

import type { SupabaseClient } from '@supabase/supabase-js';

import { OntologyError } from './errors';
import { getObjectTypeById, getObjectById, getObjectTypeByNameInWorkspace, getLinkById } from './queries';
import type { ObjectDTO, ObjectTypeDTO, LinkDTO } from './types';

/**
 * Minimum context needed for ontology tenancy validation.
 *
 * WorkspaceContext from @/lib/graphs/auth satisfies this via
 * structural typing (it has userId + workspaceId + more).
 *
 * SDK route handlers construct a plain object from kernel JWT claims:
 *   { userId: claims.sub, workspaceId: claims.ws }
 */
export interface OntologyContext {
  userId: string;
  workspaceId: string;
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getLinkTypeById(
  db: SupabaseClient,
  id: string,
): Promise<{ id: string; workspaceId: string; name: string; status: string } | null> {
  const { data, error } = await db
    .from('link_types')
    .select('id, workspace_id, name, status')
    .eq('id', id)
    .maybeSingle<{ id: string; workspace_id: string; name: string; status: string }>();

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `link_type lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data
    ? { id: data.id, workspaceId: data.workspace_id, name: data.name, status: data.status }
    : null;
}

// ─────────────────────────────────────────────────────────────────
// Resolvers
// ─────────────────────────────────────────────────────────────────

/**
 * Resolve an object type by name or UUID within the workspace.
 * UUID-shaped string → `object_types.id` direct.
 * Anything else → `object_types.name` filtered by workspace.
 *
 * Throws:
 *   · OBJECT_TYPE_NOT_FOUND   (no match)
 *   · WORKSPACE_MISMATCH      (UUID matches a row in a different workspace)
 */
export async function resolveObjectTypeNameOrId(
  db: SupabaseClient,
  nameOrId: string,
  workspaceId: string,
): Promise<ObjectTypeDTO> {
  if (UUID_RE.test(nameOrId)) {
    const ot = await getObjectTypeById(db, nameOrId);
    if (!ot) {
      throw new OntologyError(
        'OBJECT_TYPE_NOT_FOUND',
        `object type ${nameOrId} not found`,
      );
    }
    if (ot.workspaceId !== workspaceId) {
      throw new OntologyError(
        'WORKSPACE_MISMATCH',
        'object type does not belong to the caller\'s workspace',
      );
    }
    return ot;
  }

  // Name lookup, always scoped to the caller's workspace.
  const ot = await getObjectTypeByNameInWorkspace(db, nameOrId, workspaceId);
  if (!ot) {
    throw new OntologyError(
      'OBJECT_TYPE_NOT_FOUND',
      `No object type matching "${nameOrId}" in this workspace`,
    );
  }
  return ot;
}

/**
 * Look up an object type by id and verify the caller can address it.
 *
 * Throws OntologyError with one of:
 *   · OBJECT_TYPE_NOT_FOUND   (RLS hides it / id doesn't exist)
 *   · WORKSPACE_MISMATCH      (object type in a different workspace)
 *   · INTERNAL_ERROR          (DB lookup failed)
 */
export async function resolveObjectTypeInWorkspace(
  db: SupabaseClient,
  objectTypeId: string,
  ctx: OntologyContext,
): Promise<ObjectTypeDTO> {
  const ot = await getObjectTypeById(db, objectTypeId);
  if (!ot) {
    throw new OntologyError(
      'OBJECT_TYPE_NOT_FOUND',
      `object type ${objectTypeId} not found`,
    );
  }
  if (ot.workspaceId !== ctx.workspaceId) {
    throw new OntologyError(
      'WORKSPACE_MISMATCH',
      'object type does not belong to the caller\'s workspace',
    );
  }
  return ot;
}

/**
 * Look up an object by id and verify the caller can address it.
 *
 * Throws OntologyError with one of:
 *   · OBJECT_NOT_FOUND        (RLS hides it / id doesn't exist)
 *   · WORKSPACE_MISMATCH      (object in a different workspace)
 *   · INTERNAL_ERROR          (DB lookup failed)
 */
export async function resolveObjectInWorkspace(
  db: SupabaseClient,
  objectId: string,
  ctx: OntologyContext,
): Promise<ObjectDTO> {
  const obj = await getObjectById(db, objectId);
  if (!obj) {
    throw new OntologyError(
      'OBJECT_NOT_FOUND',
      `object ${objectId} not found`,
    );
  }
  if (obj.workspaceId !== ctx.workspaceId) {
    throw new OntologyError(
      'WORKSPACE_MISMATCH',
      'object does not belong to the caller\'s workspace',
    );
  }
  return obj;
}

/**
 * Look up a link type by id and verify the caller can address it.
 *
 * Throws OntologyError with one of:
 *   · LINK_TYPE_NOT_FOUND     (RLS hides it / id doesn't exist)
 *   · WORKSPACE_MISMATCH      (link type in a different workspace)
 *   · INTERNAL_ERROR          (DB lookup failed)
 */
export async function resolveLinkTypeInWorkspace(
  db: SupabaseClient,
  linkTypeId: string,
  ctx: OntologyContext,
): Promise<{ id: string; workspaceId: string; name: string; status: string }> {
  const lt = await getLinkTypeById(db, linkTypeId);
  if (!lt) {
    throw new OntologyError(
      'LINK_TYPE_NOT_FOUND',
      `link type ${linkTypeId} not found`,
    );
  }
  if (lt.workspaceId !== ctx.workspaceId) {
    throw new OntologyError(
      'WORKSPACE_MISMATCH',
      'link type does not belong to the caller\'s workspace',
    );
  }
  return lt;
}

/**
 * Look up a link by id and verify the caller can address it.
 *
 * Throws OntologyError with one of:
 *   · LINK_NOT_FOUND          (RLS hides it / id doesn't exist)
 *   · WORKSPACE_MISMATCH      (link in a different workspace)
 *   · INTERNAL_ERROR          (DB lookup failed)
 */
export async function resolveLinkInWorkspace(
  db: SupabaseClient,
  linkId: string,
  ctx: OntologyContext,
): Promise<LinkDTO> {
  const link = await getLinkById(db, linkId);
  if (!link) {
    throw new OntologyError(
      'LINK_NOT_FOUND',
      `link ${linkId} not found`,
    );
  }
  if (link.workspaceId !== ctx.workspaceId) {
    throw new OntologyError(
      'WORKSPACE_MISMATCH',
      'link does not belong to the caller\'s workspace',
    );
  }
  return link;
}
