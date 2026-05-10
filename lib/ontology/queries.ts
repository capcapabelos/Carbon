// lib/ontology/queries.ts
//
// Read-side helpers for the SDK ↔ ontology service. Mutations go
// through RPCs in 20260701 (called via `.rpc()`); this module owns
// the SELECT path + the snake_case → DTO transformation so every
// handler returns the same canonical shape.
//
// The queries here generally use the service role client (`supabaseAdmin`)
// so we must enforce workspace boundaries explicitly via `.eq('workspace_id', ...)`
// checks. Read operations hit the resolved views by default unless `useRaw` is set.

import type { SupabaseClient } from '@supabase/supabase-js';

import { OntologyError, translateRpcError } from './errors';
import type {
  LinkDTO,
  ObjectDTO,
  ObjectTypeDTO,
  ObjectTypeStatus,
  ObjectStatus,
  ObjectStatus,
  UpsertObjectsBatchItemResult,
} from './types';

// ─────────────────────────────────────────────────────────────────
// Row → DTO — object_types
// ─────────────────────────────────────────────────────────────────

export interface ObjectTypeRow {
  id:                  string;
  workspace_id:        string;
  name:                string;
  description:         string | null;
  icon:                string | null;
  color:               string | null;
  plural:              string | null;
  status:              ObjectTypeStatus;
  record_count:        number;
  twin_sync_config:    Record<string, unknown> | null;
  created_by:          string | null;
  created_at:          string;
  updated_at:          string;
}

export const OBJECT_TYPE_COLS =
  'id, workspace_id, name, description, icon, color, plural, status, ' +
  'record_count, twin_sync_config, created_by, created_at, updated_at';

export function rowToObjectType(r: ObjectTypeRow): ObjectTypeDTO {
  return {
    id:               r.id,
    workspaceId:      r.workspace_id,
    name:             r.name,
    description:      r.description,
    icon:             r.icon,
    color:            r.color,
    plural:           r.plural,
    status:           r.status,
    recordCount:      r.record_count,
    twinSyncConfig:   r.twin_sync_config,
    createdBy:        r.created_by,
    createdAt:        r.created_at,
    updatedAt:        r.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// Row → DTO — objects
// ─────────────────────────────────────────────────────────────────

export interface ObjectRow {
  id:                       string;
  workspace_id:             string;
  object_type_id:           string;
  primary_key:              string;
  name:                     string;
  properties:               Record<string, unknown>;
  property_overrides:       Record<string, unknown>;
  confidence:               number;
  source_idempotency_key:   string | null;
  status:                   ObjectStatus;
  metadata:                 Record<string, unknown>;
  created_by:               string | null;
  created_at:               string;
  updated_at:               string;
}

export const OBJECT_COLS =
  'id, workspace_id, object_type_id, primary_key, name, ' +
  'properties, property_overrides, confidence, source_idempotency_key, ' +
  'status, metadata, created_by, created_at, updated_at';

export function rowToObject(r: ObjectRow): ObjectDTO {
  return {
    id:                   r.id,
    workspaceId:          r.workspace_id,
    objectTypeId:         r.object_type_id,
    primaryKey:           r.primary_key,
    name:                 r.name,
    properties:           r.properties,
    propertyOverrides:    r.property_overrides,
    confidence:           r.confidence,
    sourceIdempotencyKey: r.source_idempotency_key,
    status:               r.status,
    metadata:             r.metadata,
    createdBy:            r.created_by,
    createdAt:            r.created_at,
    updatedAt:            r.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// Row → DTO — object_links
// ─────────────────────────────────────────────────────────────────

export interface LinkRow {
  id:                       string;
  workspace_id:             string;
  link_type_id:             string;
  source_object_id:         string;
  target_object_id:         string;
  properties:               Record<string, unknown>;
  confidence:               number;
  source_idempotency_key:   string | null;
  created_by:               string | null;
  created_at:               string;
  updated_at:               string;
}

export const LINK_COLS =
  'id, workspace_id, link_type_id, source_object_id, target_object_id, ' +
  'properties, confidence, source_idempotency_key, ' +
  'created_by, created_at, updated_at';

export function rowToLink(r: LinkRow): LinkDTO {
  return {
    id:                   r.id,
    workspaceId:          r.workspace_id,
    linkTypeId:           r.link_type_id,
    sourceObjectId:       r.source_object_id,
    targetObjectId:       r.target_object_id,
    properties:           r.properties,
    confidence:           r.confidence,
    sourceIdempotencyKey: r.source_idempotency_key,
    createdBy:            r.created_by,
    createdAt:            r.created_at,
    updatedAt:            r.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// Object-type single-row + list queries
// ─────────────────────────────────────────────────────────────────

/** Fetch one object type by id. Returns null when RLS hides it. */
export async function getObjectTypeById(
  db: SupabaseClient,
  id: string,
): Promise<ObjectTypeDTO | null> {
  const { data, error } = await db
    .from('object_types')
    .select(OBJECT_TYPE_COLS)
    .eq('id', id)
    .maybeSingle<ObjectTypeRow>();

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object_type lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToObjectType(data) : null;
}

export interface ListObjectTypesInput {
  workspaceId: string;
  status?: ObjectTypeStatus;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ListObjectTypesPage {
  objectTypes: ObjectTypeDTO[];
  hasMore: boolean;
}

/** Fetch one object type by name within a workspace. Returns null
 *  when no match exists. Used by nameOrId resolution in route handlers. */
export async function getObjectTypeByNameInWorkspace(
  db: SupabaseClient,
  name: string,
  workspaceId: string,
): Promise<ObjectTypeDTO | null> {
  const { data, error } = await db
    .from('object_types')
    .select(OBJECT_TYPE_COLS)
    .eq('name', name)
    .eq('workspace_id', workspaceId)
    .maybeSingle<ObjectTypeRow>();

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object_type name lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToObjectType(data) : null;
}

/** List object types in a workspace, paginated, with optional status
 *  and name-substring filters. Asks for one extra row beyond `limit`
 *  to compute `hasMore` without a second COUNT round-trip. */
export async function listObjectTypes(
  db: SupabaseClient,
  input: ListObjectTypesInput,
): Promise<ListObjectTypesPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);

  let q = db
    .from('object_types')
    .select(OBJECT_TYPE_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('name', { ascending: true })
    .range(offset, offset + limit);

  if (input.status) q = q.eq('status', input.status);
  if (input.search && input.search.trim()) {
    const escaped = input.search.trim().replace(/[%_]/g, (m) => `\\${m}`);
    q = q.ilike('name', `%${escaped}%`);
  }

  const { data, error } = await q.returns<ObjectTypeRow[]>();
  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object_type list failed: ${error.message}`,
      { cause: error },
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { objectTypes: trimmed.map(rowToObjectType), hasMore };
}

// ─────────────────────────────────────────────────────────────────
// Object single-row + list queries
// ─────────────────────────────────────────────────────────────────

export interface ObjectTypePropertyRow {
  id: string;
  column_name: string;
  data_type: string;
  role: string | null;
  enabled: boolean;
  // Fallback: some schema variants might call it is_required
  is_required?: boolean;
}

/** Fetch schema properties for a given object type. Used for validation in handlers. */
export async function getObjectTypeWithProperties(
  db: SupabaseClient,
  objectTypeId: string,
): Promise<ObjectTypePropertyRow[]> {
  const { data, error } = await db
    .from('object_type_properties')
    .select('id, column_name, data_type, role, enabled')
    .eq('object_type_id', objectTypeId)
    .eq('enabled', true);

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object_type_properties lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ?? [];
}

export async function getObjectById(
  db: SupabaseClient,
  id: string,
  useRaw?: boolean,
): Promise<ObjectDTO | null> {
  const table = useRaw ? 'objects' : 'objects_resolved';
  const { data, error } = await db
    .from(table)
    .select(OBJECT_COLS)
    .eq('id', id)
    .maybeSingle<ObjectRow>();

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToObject(data) : null;
}

export interface ListObjectsInput {
  workspaceId: string;
  objectTypeId?: string;
  status?: ObjectStatus;
  search?: string;
  limit?: number;
  offset?: number;
  useRaw?: boolean;
}

export interface ListObjectsPage {
  objects: ObjectDTO[];
  hasMore: boolean;
}

/** List objects in a workspace, paginated, with optional type,
 *  status, and name-substring filters. Asks for one extra row beyond
 *  `limit` to compute `hasMore` without a second COUNT round-trip. */
export async function listObjects(
  db: SupabaseClient,
  input: ListObjectsInput,
): Promise<ListObjectsPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);
  const table = input.useRaw ? 'objects' : 'objects_resolved';

  let q = db
    .from(table)
    .select(OBJECT_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('name', { ascending: true })
    .range(offset, offset + limit);

  if (input.objectTypeId) q = q.eq('object_type_id', input.objectTypeId);
  if (input.status)       q = q.eq('status', input.status);
  if (input.search && input.search.trim()) {
    const escaped = input.search.trim().replace(/[%_]/g, (m) => `\\${m}`);
    q = q.ilike('name', `%${escaped}%`);
  }

  const { data, error } = await q.returns<ObjectRow[]>();
  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `object list failed: ${error.message}`,
      { cause: error },
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { objects: trimmed.map(rowToObject), hasMore };
}

// ─────────────────────────────────────────────────────────────────
// Link single-row + list queries
// ─────────────────────────────────────────────────────────────────

/** Fetch one link by id. Returns null when RLS hides it. */
export async function getLinkById(
  db: SupabaseClient,
  id: string,
): Promise<LinkDTO | null> {
  const { data, error } = await db
    .from('object_links')
    .select(LINK_COLS)
    .eq('id', id)
    .maybeSingle<LinkRow>();

  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `link lookup failed: ${error.message}`,
      { cause: error },
    );
  }
  return data ? rowToLink(data) : null;
}

export interface ListLinksForObjectInput {
  workspaceId: string;
  objectId: string;
  direction?: 'outgoing' | 'incoming' | 'both';   // default 'both'
  linkTypeId?: string;
  limit?: number;
  offset?: number;
}

export interface ListLinksForObjectPage {
  links: LinkDTO[];
  hasMore: boolean;
}

/** List links where the given object participates, paginated.
 *  Supports outgoing (source), incoming (target), or both. */
export async function listLinksForObject(
  db: SupabaseClient,
  input: ListLinksForObjectInput,
): Promise<ListLinksForObjectPage> {
  const limit = clampLimit(input.limit ?? 50);
  const offset = Math.max(input.offset ?? 0, 0);
  const direction = input.direction ?? 'both';

  let q = db
    .from('object_links')
    .select(LINK_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit);

  if (direction === 'outgoing') {
    q = q.eq('source_object_id', input.objectId);
  } else if (direction === 'incoming') {
    q = q.eq('target_object_id', input.objectId);
  } else {
    // both — the SDK and UI use this to get the full neighbourhood.
    // PostgREST supports OR filters:
    q = q.or(`source_object_id.eq.${input.objectId},target_object_id.eq.${input.objectId}`);
  }

  if (input.linkTypeId) q = q.eq('link_type_id', input.linkTypeId);

  const { data, error } = await q.returns<LinkRow[]>();
  if (error) {
    throw new OntologyError(
      'INTERNAL_ERROR',
      `link list failed: ${error.message}`,
      { cause: error },
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;
  return { links: trimmed.map(rowToLink), hasMore };
}

// ─────────────────────────────────────────────────────────────────
// Mutations — RPC wrappers
// ─────────────────────────────────────────────────────────────────
//
// Every mutation goes through a SECURITY DEFINER RPC from migration
// 20260701. The route handler calls these with supabaseAdmin (or
// supabaseRLS, depending on the RPC's auth mode).

// ── sdk_upsert_object ─────────────────────────────────────────

export interface UpsertObjectInput {
  workspaceId:       string;
  objectTypeId:      string;
  primaryKey:        string;
  name:              string;
  properties?:       Record<string, unknown>;
  propertyOverrides?: Record<string, unknown>;
  idempotencyKey?:   string;
  confidence?:       number;
  actor?:            string;
}

export interface UpsertObjectResult {
  ok: boolean;
  wasCreated: boolean;
  objectId: string;
  primaryKey: string;
  name: string;
  properties: Record<string, unknown>;
  status: ObjectStatus;
  updatedAt: string;
}

interface UpsertObjectRpcRow {
  ok:           boolean;
  was_created:  boolean;
  object_id:    string;
  primary_key:  string;
  name:         string;
  properties:   Record<string, unknown>;
  status:       ObjectStatus;
  updated_at:   string;
}

/** Upsert a single object via the SDK RPC. Throws OntologyError on
 *  RPC failure (the RPC itself raises typed exceptions that
 *  translateRpcError maps to the correct code). */
export async function upsertObject(
  db: SupabaseClient,
  input: UpsertObjectInput,
): Promise<UpsertObjectResult> {
  const { data, error } = await db.rpc('sdk_upsert_object', {
    p_workspace_id:        input.workspaceId,
    p_object_type_id:      input.objectTypeId,
    p_primary_key:         input.primaryKey,
    p_name:                input.name,
    p_properties:          input.properties ?? {},
    p_property_overrides:  input.propertyOverrides ?? {},
    p_idempotency_key:     input.idempotencyKey ?? null,
    p_confidence:          input.confidence ?? 1.0,
    p_actor:               input.actor ?? null,
    p_metadata: {
      external_source: {
        source: 'sdk',
        actor: input.actor,
        synced_at: new Date().toISOString()
      }
    }
  });

  if (error) throw translateRpcError(error);

  // RPC returns TABLE → PostgREST sends an array. The RPC has
  // exactly one return row (single upsert).
  const rows = (Array.isArray(data) ? data : []) as UpsertObjectRpcRow[];
  const row = rows[0];
  if (!row) {
    throw new OntologyError('INTERNAL_ERROR', 'sdk_upsert_object returned no rows');
  }

  return {
    ok:         row.ok,
    wasCreated: row.was_created,
    objectId:   row.object_id,
    primaryKey: row.primary_key,
    name:       row.name,
    properties: row.properties,
    status:     row.status,
    updatedAt:  row.updated_at,
  };
}

// ── sdk_upsert_objects_batch ──────────────────────────────────

export interface UpsertObjectsBatchInput {
  workspaceId:   string;
  objectTypeId:  string;
  items:         Array<{
    primaryKey:        string;
    name:              string;
    properties?:       Record<string, unknown>;
    propertyOverrides?: Record<string, unknown>;
    idempotencyKey?:   string;
    confidence?:       number;
  }>;
  actor?:        string;
}

export interface UpsertObjectsBatchResult {
  ok:           boolean;
  totalCount:   number;
  createdCount: number;
  updatedCount: number;
  results:      UpsertObjectsBatchItemResult[];
}

interface UpsertObjectsBatchRpcRow {
  ok:            boolean;
  total_count:   number;
  created_count: number;
  updated_count: number;
  results:       Array<{
    primary_key: string;
    object_id:   string;
    was_created: boolean;
  }>;
}

/** Upsert multiple objects atomically via the SDK batch RPC. */
export async function upsertObjectsBatch(
  db: SupabaseClient,
  input: UpsertObjectsBatchInput,
): Promise<UpsertObjectsBatchResult> {
  const items = input.items.map((item) => ({
    primary_key:         item.primaryKey,
    name:                item.name,
    properties:          item.properties ?? {},
    property_overrides:  item.propertyOverrides ?? {},
    idempotency_key:     item.idempotencyKey ?? null,
    confidence:          item.confidence ?? 1.0,
  }));

  const { data, error } = await db.rpc('sdk_upsert_objects_batch', {
    p_workspace_id:    input.workspaceId,
    p_object_type_id:  input.objectTypeId,
    p_items:           items,
    p_actor:           input.actor ?? null,
    p_metadata: {
      external_source: {
        source: 'sdk',
        actor: input.actor,
        synced_at: new Date().toISOString()
      }
    }
  });

  if (error) throw translateRpcError(error);

  const rows = (Array.isArray(data) ? data : []) as UpsertObjectsBatchRpcRow[];
  const row = rows[0];
  if (!row) {
    throw new OntologyError('INTERNAL_ERROR', 'sdk_upsert_objects_batch returned no rows');
  }

  return {
    ok:           row.ok,
    totalCount:   row.total_count,
    createdCount: row.created_count,
    updatedCount: row.updated_count,
    results:      (row.results ?? []).map((r) => ({
      primaryKey: r.primary_key,
      objectId:   r.object_id,
      wasCreated: r.was_created,
    })),
  };
}

// ── sdk_archive_object ────────────────────────────────────────

export interface ArchiveObjectInput {
  objectId: string;
  actor?:   string;
}

export interface ArchiveObjectResult {
  id:     string;
  status: ObjectStatus;
  updatedAt: string;
}

interface ArchiveObjectRpcRow {
  id:         string;
  status:     ObjectStatus;
  updated_at: string;
}

/** Archive (soft-delete) an object via the SDK RPC. Idempotent:
 *  archiving an already-archived object is a no-op success. */
export async function archiveObject(
  db: SupabaseClient,
  input: ArchiveObjectInput,
): Promise<ArchiveObjectResult> {
  const { data, error } = await db.rpc('sdk_archive_object', {
    p_object_id: input.objectId,
    p_actor:     input.actor ?? null,
  });

  if (error) throw translateRpcError(error);

  // sdk_archive_object returns a single `public.objects` row.
  const row = (Array.isArray(data) ? data : []) as ArchiveObjectRpcRow[];
  const obj = row[0];
  if (!obj) {
    throw new OntologyError('INTERNAL_ERROR', 'sdk_archive_object returned no rows');
  }

  return { id: obj.id, status: obj.status, updatedAt: obj.updated_at };
}

// ── sdk_create_link ───────────────────────────────────────────

export interface CreateLinkInput {
  workspaceId:    string;
  linkTypeId:     string;
  sourceObjectId: string;
  targetObjectId: string;
  properties?:    Record<string, unknown>;
  confidence?:    number;
  idempotencyKey?: string;
  actor?:         string;
}

export interface CreateLinkResult {
  ok:            boolean;
  wasCreated:    boolean;
  linkId:        string;
  linkTypeId:    string;
  sourceObjectId: string;
  targetObjectId: string;
  createdAt:     string;
}

interface CreateLinkRpcRow {
  ok:                boolean;
  was_created:       boolean;
  link_id:           string;
  link_type_id:      string;
  source_object_id:  string;
  target_object_id:  string;
  created_at:        string;
}

/** Create a link between two objects via the SDK RPC. The RPC handles
 *  cardinality enforcement, workspace coherence, and replay
 *  idempotency. */
export async function createLink(
  db: SupabaseClient,
  input: CreateLinkInput,
): Promise<CreateLinkResult> {
  const { data, error } = await db.rpc('sdk_create_link', {
    p_workspace_id:      input.workspaceId,
    p_link_type_id:      input.linkTypeId,
    p_source_object_id:  input.sourceObjectId,
    p_target_object_id:  input.targetObjectId,
    p_properties:        input.properties ?? {},
    p_confidence:        input.confidence ?? 1.0,
    p_idempotency_key:   input.idempotencyKey ?? null,
    p_actor:             input.actor ?? null,
  });

  if (error) throw translateRpcError(error);

  const rows = (Array.isArray(data) ? data : []) as CreateLinkRpcRow[];
  const row = rows[0];
  if (!row) {
    throw new OntologyError('INTERNAL_ERROR', 'sdk_create_link returned no rows');
  }

  return {
    ok:             row.ok,
    wasCreated:     row.was_created,
    linkId:         row.link_id,
    linkTypeId:     row.link_type_id,
    sourceObjectId: row.source_object_id,
    targetObjectId: row.target_object_id,
    createdAt:      row.created_at,
  };
}

// ── sdk_delete_link ───────────────────────────────────────────

export interface DeleteLinkInput {
  linkId: string;
  actor?: string;
}

export interface DeleteLinkResult {
  ok:      boolean;
  deleted: boolean;
  linkId:  string;
}

interface DeleteLinkRpcRow {
  ok:      boolean;
  deleted: boolean;
  link_id: string;
}

/** Delete a link by id via the SDK RPC. Idempotent — deleting a
 *  non-existent link returns `deleted: false`. */
export async function deleteLink(
  db: SupabaseClient,
  input: DeleteLinkInput,
): Promise<DeleteLinkResult> {
  const { data, error } = await db.rpc('sdk_delete_link', {
    p_link_id: input.linkId,
    p_actor:   input.actor ?? null,
  });

  if (error) throw translateRpcError(error);

  const rows = (Array.isArray(data) ? data : []) as DeleteLinkRpcRow[];
  const row = rows[0];
  if (!row) {
    throw new OntologyError('INTERNAL_ERROR', 'sdk_delete_link returned no rows');
  }

  return {
    ok:      row.ok,
    deleted: row.deleted,
    linkId:  row.link_id,
  };
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

const MAX_LIMIT = 200;

function clampLimit(n: number): number {
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return 50;
  return Math.min(n, MAX_LIMIT);
}
