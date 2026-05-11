// lib/ontology/types.ts
//
// Wire-level types for the SDK ↔ ontology API surface (objects,
// links, object types, and link types). Mirrors the pattern
// established in lib/branches/types.ts — every shape is camelCase
// and suffixed with `DTO` so the boundary between "row coming back
// from Supabase (snake_case)" and "object the API returns (camelCase)"
// is unambiguous in code.
//
// The error codes here are designed to match the RAISE EXCEPTION
// messages emitted by the 20260701 SDK RPCs, so translateRpcError
// in errors.ts can 1:1 map PostgREST errors back to typed codes
// without each handler rewriting the same string-match dance.

// ─────────────────────────────────────────────────────────────────
// Object types
// ─────────────────────────────────────────────────────────────────

/** Lifecycle. 'archived' is terminal. */
export type ObjectTypeStatus = 'active' | 'archived';

/**
 * Public object-type shape returned by every object-types endpoint.
 * camelCase + ISO timestamps; the row-to-DTO mapper in queries.ts
 * handles the snake_case → camelCase transform.
 */
export interface ObjectTypeDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  plural: string | null;
  status: ObjectTypeStatus;
  recordCount: number;
  twinSyncConfig: Record<string, unknown> | null;
  createdBy: string | null;
  createdAt: string;            // ISO 8601
  updatedAt: string;            // ISO 8601
}

/** Object type with denormalised counts for the detail endpoint. */
export interface ObjectTypeDetailDTO extends ObjectTypeDTO {
  stats: {
    /** Number of active objects of this type. */
    activeObjectCount: number;
    /** Number of link types that reference this type as source. */
    outgoingLinkTypeCount: number;
    /** Number of link types that reference this type as target. */
    incomingLinkTypeCount: number;
  };
}

// ─────────────────────────────────────────────────────────────────
// Link types
// ─────────────────────────────────────────────────────────────────

export type LinkTypeCardinality =
  | 'one_to_one'
  | 'one_to_many'
  | 'many_to_one'
  | 'many_to_many';

/** Lifecycle. 'archived' is terminal. */
export type LinkTypeStatus = 'active' | 'archived';

export interface LinkTypeDTO {
  id: string;
  workspaceId: string;
  name: string;
  displayName: string | null;
  description: string | null;
  icon: string | null;
  color: string | null;
  sourceTypeId: string;         // FK → object_types
  targetTypeId: string;         // FK → object_types
  cardinality: LinkTypeCardinality;
  foreignKeyColumn: string | null;
  status: LinkTypeStatus;
  createdBy: string | null;
  createdAt: string;            // ISO 8601
  updatedAt: string;            // ISO 8601
}

// ─────────────────────────────────────────────────────────────────
// Objects
// ─────────────────────────────────────────────────────────────────

/** Lifecycle. 'archived' is terminal. */
export type ObjectStatus = 'active' | 'archived';

export interface ObjectDTO {
  id: string;
  workspaceId: string;
  objectTypeId: string;
  primaryKey: string;
  name: string;
  properties: Record<string, unknown>;
  propertyOverrides: Record<string, unknown>;
  confidence: number;           // 0..1
  sourceIdempotencyKey: string | null;
  status: ObjectStatus;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;            // ISO 8601
  updatedAt: string;            // ISO 8601
}

// ─────────────────────────────────────────────────────────────────
// Links (object_links)
// ─────────────────────────────────────────────────────────────────

export interface LinkDTO {
  id: string;
  workspaceId: string;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  properties: Record<string, unknown>;
  confidence: number;           // 0..1
  sourceIdempotencyKey: string | null;
  createdBy: string | null;
  createdAt: string;            // ISO 8601
  updatedAt: string;            // ISO 8601
}

// ─────────────────────────────────────────────────────────────────
// Request bodies
// ─────────────────────────────────────────────────────────────────

export interface UpsertObjectRequest {
  objectTypeId: string;
  primaryKey: string;
  name: string;
  properties?: Record<string, unknown>;
  propertyOverrides?: Record<string, unknown>;
  idempotencyKey?: string;      // SDK-supplied — stored as source_idempotency_key
  confidence?: number;
}

export interface UpsertObjectsBatchItem {
  primaryKey: string;
  name: string;
  properties?: Record<string, unknown>;
  propertyOverrides?: Record<string, unknown>;
  idempotencyKey?: string;
  confidence?: number;
}

export interface UpsertObjectsBatchRequest {
  objectTypeId: string;
  items: UpsertObjectsBatchItem[];
}

export interface CreateLinkRequest {
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  properties?: Record<string, unknown>;
  confidence?: number;
  idempotencyKey?: string;
}

export interface DeleteLinkRequest {
  linkId: string;
}

// ─────────────────────────────────────────────────────────────────
// Response shapes
// ─────────────────────────────────────────────────────────────────

export interface ListObjectTypesResponse {
  objectTypes: ObjectTypeDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface ObjectTypeDetailResponse {
  objectType: ObjectTypeDetailDTO;
}

export interface UpsertObjectResponse {
  object: {
    id: string;
    wasCreated: boolean;
    primaryKey: string;
    name: string;
    status: ObjectStatus;
    updatedAt: string;
  };
}

export interface UpsertObjectsBatchItemResult {
  primaryKey: string;
  objectId: string;
  wasCreated: boolean;
}

export interface UpsertObjectsBatchResponse {
  ok: boolean;
  totalCount: number;
  createdCount: number;
  updatedCount: number;
  results: UpsertObjectsBatchItemResult[];
}

export interface ListObjectsResponse {
  objects: ObjectDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface ObjectDetailResponse {
  object: ObjectDTO;
}

export interface ArchiveObjectResponse {
  object: Pick<ObjectDTO, 'id' | 'status' | 'updatedAt'>;
}

export interface ListLinksResponse {
  links: LinkDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface CreateLinkResponse {
  link: {
    id: string;
    wasCreated: boolean;
    linkTypeId: string;
    sourceObjectId: string;
    targetObjectId: string;
    createdAt: string;
  };
}

export interface DeleteLinkResponse {
  ok: boolean;
  deleted: boolean;
  linkId: string;
}

// ─────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────

/**
 * Stable error codes the API + UI both match on. Adding a new code
 * is a MINOR bump; renaming or removing one is a MAJOR.
 *
 * These codes mirror the RAISE EXCEPTION messages emitted by the
 * SDK ontology RPCs in migration 20260701. The translateRpcError
 * helper in errors.ts maps PostgREST error strings to these codes.
 *
 * Categories:
 *   - Input: INVALID_INPUT
 *   - Resource: OBJECT_TYPE_NOT_FOUND, LINK_TYPE_NOT_FOUND,
 *     OBJECT_NOT_FOUND, LINK_NOT_FOUND
 *   - State: OBJECT_TYPE_NOT_ACTIVE, LINK_TYPE_NOT_ACTIVE,
 *     OBJECT_NOT_ACTIVE
 *   - Authz / mismatch: WORKSPACE_MISMATCH
 *   - Integrity: CARDINALITY_VIOLATION
 *   - Server: INTERNAL_ERROR
 */
export type OntologyErrorCode =
  // Input
  | 'INVALID_INPUT'
  | 'INVALID_PROPERTIES'
  | 'PROPERTY_DEPRECATED'
  // Resources
  | 'OBJECT_TYPE_NOT_FOUND'
  | 'OBJECT_TYPE_NOT_ACTIVE'
  | 'LINK_TYPE_NOT_FOUND'
  | 'LINK_TYPE_NOT_ACTIVE'
  | 'OBJECT_NOT_FOUND'
  | 'OBJECT_NOT_ACTIVE'
  | 'LINK_NOT_FOUND'
  // Authz / mismatch
  | 'WORKSPACE_MISMATCH'
  // Integrity
  | 'CARDINALITY_VIOLATION'
  // Server
  | 'INTERNAL_ERROR';
