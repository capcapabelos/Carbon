// lib/datasets/schemaDependencies.ts
//
// Register / unregister / list helpers for `schema_dependencies`,
// plus the aggregated impact computation that backs
// `GET /api/datasets/[id]/schema-impact`.
//
// All operations use the service-role admin client. RLS on the
// table is deny-default for `authenticated`, so consumers wire
// dependency lifecycle from server-side handlers (object_type
// create/update, dashboard save, ML run start, etc.).

import supabaseAdmin from '@/lib/db/client';
import { computeSchemaImpact, type SchemaImpact, type ImpactLevel } from './computeSchemaImpact';
import type { SchemaColumn } from './schemaDiff';

export type ConsumerKind =
  | 'object_type'
  | 'dashboard_widget'
  | 'graph_catalog'
  | 'ml_training_run'
  | 'action_type_binding'
  | 'notebook_pin'
  | 'link_type';

export type FollowMode = 'pinned' | 'auto_compatible' | 'auto_head';

export interface RegisterDependencyInput {
  workspaceId: string;
  consumerKind: ConsumerKind;
  consumerId: string;
  datasetId: string;
  /** Column names the consumer references. Deduplicated server-side. */
  columnRefs: string[];
  /** Defaults to 'auto_compatible' if omitted. */
  followMode?: FollowMode;
  /** Free-form metadata persisted alongside the dependency. */
  metadata?: Record<string, unknown>;
  /** When provided, becomes both the pinned and acknowledged version.
   *  Defaults to the dataset's current head (read inside this fn). */
  schemaVersionId?: string | null;
}

export interface DependencyRow {
  id: string;
  workspaceId: string;
  consumerKind: ConsumerKind;
  consumerId: string;
  datasetId: string;
  pinnedVersionId: string | null;
  lastAcknowledgedVersionId: string | null;
  columnRefs: string[];
  followMode: FollowMode;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

function dedupeColumns(cols: string[]): string[] {
  return Array.from(
    new Set(cols.filter((c): c is string => typeof c === 'string' && c.length > 0)),
  );
}

async function resolveCurrentVersionId(datasetId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('current_schema_version_id')
    .eq('id', datasetId)
    .maybeSingle();
  return data?.current_schema_version_id ?? null;
}

/**
 * Idempotent: an existing (consumer_kind, consumer_id, dataset_id)
 * row is updated in place. Use this from create/update handlers —
 * the same call covers both "first time" and "refresh".
 */
export async function registerSchemaDependency(
  input: RegisterDependencyInput,
): Promise<DependencyRow | null> {
  const cols = dedupeColumns(input.columnRefs);
  const versionId =
    input.schemaVersionId !== undefined
      ? input.schemaVersionId
      : await resolveCurrentVersionId(input.datasetId);

  const payload = {
    workspace_id: input.workspaceId,
    consumer_kind: input.consumerKind,
    consumer_id: input.consumerId,
    dataset_id: input.datasetId,
    pinned_version_id: versionId,
    last_acknowledged_version_id: versionId,
    column_refs: cols,
    follow_mode: input.followMode ?? 'auto_compatible',
    metadata: input.metadata ?? {},
  };

  const { data, error } = await supabaseAdmin
    .from('schema_dependencies')
    .upsert(payload, { onConflict: 'consumer_kind,consumer_id,dataset_id' })
    .select()
    .single();

  if (error) {
    console.error(
      '[schema_dependencies] register failed:',
      input.consumerKind,
      input.consumerId,
      error.message,
    );
    return null;
  }
  return rowToDependency(data);
}

/**
 * Remove a single (consumer_kind, consumer_id, dataset_id) tuple, or
 * — when `datasetId` is omitted — every dataset binding for the
 * consumer. Useful when a consumer is deleted entirely.
 */
export async function unregisterSchemaDependency(
  consumerKind: ConsumerKind,
  consumerId: string,
  datasetId?: string,
): Promise<void> {
  let q = supabaseAdmin
    .from('schema_dependencies')
    .delete()
    .eq('consumer_kind', consumerKind)
    .eq('consumer_id', consumerId);
  if (datasetId) q = q.eq('dataset_id', datasetId);
  const { error } = await q;
  if (error) {
    console.error(
      '[schema_dependencies] unregister failed:',
      consumerKind,
      consumerId,
      datasetId ?? '*',
      error.message,
    );
  }
}

export async function listDatasetDependencies(
  datasetId: string,
): Promise<DependencyRow[]> {
  const { data, error } = await supabaseAdmin
    .from('schema_dependencies')
    .select('*')
    .eq('dataset_id', datasetId);
  if (error) {
    console.error('[schema_dependencies] list failed:', datasetId, error.message);
    return [];
  }
  return (data ?? []).map(rowToDependency);
}

/**
 * Inverse lookup: every dependency a single consumer has registered.
 * Used by the per-consumer refresh helpers (refreshLinkTypeDependencies)
 * so they can prune stale dataset bindings on shape changes
 * (join_method swap, FK loss, etc).
 */
export async function listConsumerDependencies(
  consumerKind: ConsumerKind,
  consumerId: string,
): Promise<DependencyRow[]> {
  const { data, error } = await supabaseAdmin
    .from('schema_dependencies')
    .select('*')
    .eq('consumer_kind', consumerKind)
    .eq('consumer_id', consumerId);
  if (error) {
    console.error(
      '[schema_dependencies] list-consumer failed:',
      consumerKind,
      consumerId,
      error.message,
    );
    return [];
  }
  return (data ?? []).map(rowToDependency);
}

function rowToDependency(row: any): DependencyRow {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    consumerKind: row.consumer_kind as ConsumerKind,
    consumerId: String(row.consumer_id),
    datasetId: String(row.dataset_id),
    pinnedVersionId: row.pinned_version_id ?? null,
    lastAcknowledgedVersionId: row.last_acknowledged_version_id ?? null,
    columnRefs: Array.isArray(row.column_refs) ? row.column_refs : [],
    followMode: row.follow_mode as FollowMode,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

// ─────────────────────────────────────────────────────────────────
// Aggregated impact for a dataset
// ─────────────────────────────────────────────────────────────────

export interface DatasetImpactReport {
  datasetId: string;
  fromVersionId: string | null;
  toVersionId: string | null;
  /** When `to` is the dataset's current head. */
  isHeadComparison: boolean;
  consumers: Array<{
    dependency: DependencyRow;
    impact: SchemaImpact;
  }>;
  /** Summary counts by level for quick UI rendering. */
  summary: Record<ImpactLevel, number>;
}

/**
 * Compute impact across every consumer of a dataset for the
 * transition `fromVersionId → toVersionId`. When versions are
 * omitted, defaults to "from each consumer's last_acknowledged
 * version → the dataset's current head".
 */
export async function getDatasetSchemaImpact(
  datasetId: string,
  options?: {
    fromVersionId?: string | null;
    toVersionId?: string | null;
  },
): Promise<DatasetImpactReport> {
  const headId = await resolveCurrentVersionId(datasetId);
  const toId = options?.toVersionId ?? headId;
  const fromId = options?.fromVersionId ?? null;

  const dependencies = await listDatasetDependencies(datasetId);

  // Fetch the columns of every version we'll need (toId + each
  // consumer's pinned/acknowledged) in one round-trip.
  const versionIds = new Set<string>();
  if (toId) versionIds.add(toId);
  if (fromId) versionIds.add(fromId);
  for (const dep of dependencies) {
    if (dep.lastAcknowledgedVersionId) versionIds.add(dep.lastAcknowledgedVersionId);
    if (dep.pinnedVersionId) versionIds.add(dep.pinnedVersionId);
  }

  const versionMap = await fetchVersionColumns(Array.from(versionIds));

  const consumers: DatasetImpactReport['consumers'] = [];
  const summary: Record<ImpactLevel, number> = {
    unaffected: 0,
    compatible: 0,
    breaking: 0,
  };

  const toCols = toId ? versionMap.get(toId) ?? null : null;

  for (const dep of dependencies) {
    // The "from" for this consumer: explicit override > consumer's
    // last acknowledged > consumer's pinned.
    const consumerFromId =
      fromId ?? dep.lastAcknowledgedVersionId ?? dep.pinnedVersionId;
    const fromCols = consumerFromId ? versionMap.get(consumerFromId) ?? null : null;

    const impact = computeSchemaImpact(fromCols, toCols, dep.columnRefs);
    consumers.push({ dependency: dep, impact });
    summary[impact.level]++;
  }

  return {
    datasetId,
    fromVersionId: fromId,
    toVersionId: toId,
    isHeadComparison: toId === headId,
    consumers,
    summary,
  };
}

async function fetchVersionColumns(
  versionIds: string[],
): Promise<Map<string, SchemaColumn[]>> {
  const out = new Map<string, SchemaColumn[]>();
  if (versionIds.length === 0) return out;

  const { data, error } = await supabaseAdmin
    .from('dataset_schema_versions')
    .select('id, columns')
    .in('id', versionIds);

  if (error) {
    console.error('[schema_dependencies] fetchVersionColumns failed:', error.message);
    return out;
  }
  for (const row of data ?? []) {
    out.set(
      String(row.id),
      Array.isArray(row.columns) ? (row.columns as SchemaColumn[]) : [],
    );
  }
  return out;
}
