// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/loader.ts
//
// Load the action_type record + its version snapshot + the backing OT
// schema.  Zero side effects — pure data loading.
//
// Fase 1 — versionado inmutable
// ─────────────────────────────
// Desde Fase 1 el loader NO usa `record.config` como fuente de verdad
// de la ejecución. Resuelve la config desde `action_type_versions`:
//
//   · Si el caller pasa `opts.versionId`, carga ese snapshot exacto
//     (reproducible — ideal para reproducir runs históricas y para
//     tier-3 jobs que esperaron en cola).
//   · Si no viene versionId, carga la versión apuntada por
//     `record.current_version_id` (el "latest").
//   · Fallback defensivo: si nada de lo anterior resuelve (record
//     pre-backfill u otra anomalía), se usa `record.config` + `record
//     .submission` del record mutable, pero el `LoadedActionType`
//     devuelto lleva `version = null` para que el pipeline logee
//     la anomalía vía observabilidad.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import type {
  ActionTypeRecord,
  ActionTypeVersionRecord,
  ConnectorConfig,
  Contract,
  LoadedActionType,
  OtProperty,
  OtSchema,
} from './types';
import { resolveContract } from './contract';

// ============================================================================
// PUBLIC API
// ============================================================================

export interface LoadActionTypeOptions {
  /**
   * Si viene, carga la versión exacta del snapshot. Úsalo para
   * reproducir runs históricas o para workers Tier-3 que
   * snapshotearon versionId al enqueue.
   * Si no viene, se resuelve `record.current_version_id`.
   */
  versionId?: string;
}

export async function loadActionType(
  actionTypeId: string,
  opts: LoadActionTypeOptions = {},
): Promise<LoadedActionType> {
  const record = await loadActionTypeRecord(actionTypeId);

  // 1. Resolver la versión a usar (explícita o current).
  const versionIdToLoad = opts.versionId ?? record.current_version_id ?? null;
  const version = versionIdToLoad ? await loadVersionById(versionIdToLoad) : null;

  // 2. Elegir fuente de la config: snapshot preferido, fallback al record.
  const sourceConfig     = version?.config     ?? record.config;
  const sourceSubmission = version?.submission ?? record.submission;

  // 3. Fase 8.1 — contract: version snapshot (reproducible) > record > derive.
  // Los tres fallbacks existen para cubrir (a) versions backfill-ed en
  // 20260531, (b) records backfill-ed en 20260530, (c) templates legacy
  // o JSON corrupto (derivamos desde operation).
  const contract: Contract = resolveContract(
    (version as any)?.contract ?? (record as any).contract,
    String(sourceConfig?.operation ?? record.operation),
  );

  const config = parseConnectorConfig(record, sourceConfig, sourceSubmission, contract);

  // 4. OT schema — nullable en Fase 8.1 (stepped contract puede carecer).
  const ot = record.target_object_type_id
    ? await loadOtSchema(record.target_object_type_id)
    : null;

  const direction = inferDirection(config.operation);

  return {
    record,
    version: version
      ? { id: version.id, number: version.version_number, hash: version.config_hash }
      : null,
    config,
    ot,
    direction,
    contract,
  };
}

// ============================================================================
// INTERNAL
// ============================================================================

async function loadActionTypeRecord(id: string): Promise<ActionTypeRecord> {
  const { data, error } = await supabaseRLS
    .from('action_types')
    .select('id, workspace_id, kind, operation, target_object_type_id, target_link_type_id, name, description, icon, color, status, config, submission, metadata, contract, current_version_id, current_version_number')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new ActionTypeLoadError('DB_ERROR', `Failed to load action_type: ${error.message}`);
  if (!data)  throw new ActionTypeLoadError('NOT_FOUND', `Action type ${id} not found`);
  return data as ActionTypeRecord;
}

async function loadVersionById(versionId: string): Promise<ActionTypeVersionRecord | null> {
  const { data, error } = await supabaseRLS
    .from('action_type_versions')
    .select('id, action_type_id, workspace_id, version_number, config_hash, config, submission, kind, operation, target_object_type_id, target_link_type_id, contract, created_by, created_at')
    .eq('id', versionId)
    .maybeSingle();

  if (error) throw new ActionTypeLoadError('DB_ERROR', `Failed to load action_type_version: ${error.message}`);
  // Sin throw si !data — caller decide si el fallback al record es aceptable.
  return (data as ActionTypeVersionRecord | null) ?? null;
}

async function loadOtSchema(otId: string): Promise<OtSchema> {
  const { data: ot, error: otErr } = await supabaseRLS
    .from('object_types')
    .select('id, name, primary_key_column, title_column')
    .eq('id', otId)
    .maybeSingle();

  if (otErr) throw new ActionTypeLoadError('DB_ERROR', `Failed to load object_type: ${otErr.message}`);
  if (!ot)   throw new ActionTypeLoadError('NOT_FOUND', `Object type ${otId} not found`);

  const { data: propsRaw, error: propsErr } = await supabaseRLS
    .from('object_type_properties')
    .select('column_name, display_name, data_type, role, enabled')
    .eq('object_type_id', otId)
    .eq('enabled', true);

  if (propsErr) throw new ActionTypeLoadError('DB_ERROR', `Failed to load properties: ${propsErr.message}`);

  const pkCol: string | null = (ot as any).primary_key_column || null;
  const titleCol: string | null = (ot as any).title_column || null;

  const properties: OtProperty[] = (propsRaw || []).map((p: any) => ({
    columnName: p.column_name,
    displayName: p.display_name || p.column_name,
    dataType: p.data_type || 'text',
    isPrimaryKey: pkCol ? p.column_name === pkCol : false,
    isTitle: titleCol ? p.column_name === titleCol : false,
  }));

  return {
    id: (ot as any).id,
    name: (ot as any).name,
    primaryKeyColumn: pkCol,
    titleColumn: titleCol,
    properties,
  };
}

/**
 * Parse la ConnectorConfig desde un objeto de config + submission.
 * Se alimenta del SNAPSHOT cuando hay versión; del record mutable
 * sólo en fallback.
 *
 * Para `kind='link'` y `kind='object'` (acciones puramente
 * ontológicas), devolvemos la config raw — el connector schema
 * (service/resource/sourceNodeName/mapping.rows/...) no aplica a
 * estas acciones. Cada handler lee sus propios campos:
 *   · link-handler   → sourceObjectId, targetObjectId, joinMethod,
 *                       linkTypeId, foreignKeyColumn, backing
 *   · object-handler → rows[], pkMode
 *
 * Si dejamos que el parse connector-only se ejecute, esos campos se
 * pierden silenciosamente (rows se reinterpretan como
 * MappingRowRuntime y se vacían) y el handler recibe una config
 * vacía → "Missing rows / Missing PK row".
 */
function parseConnectorConfig(
  record: ActionTypeRecord,
  sourceConfig: Record<string, any>,
  _sourceSubmission: Record<string, any>,
  contract: Contract,
): ConnectorConfig {
  const cfg = sourceConfig ?? {};

  // kind='link' / kind='object' — return as-is, just stamp `contract`
  // (read by some downstream consumers) and `operation` (canonical
  // from record). Cast to ConnectorConfig because this code path is
  // typed against it; in practice each handler downcasts back to its
  // own LinkConfig / ObjectConfig.
  if (record.kind === 'link' || record.kind === 'object') {
    return {
      ...cfg,
      operation: String(cfg.operation ?? record.operation),
      contract,
    } as unknown as ConnectorConfig;
  }

  return {
    service:         String(cfg.service  ?? ''),
    resource:        String(cfg.resource ?? ''),
    operation:       String(cfg.operation ?? record.operation),
    sourceNodeName:  String(cfg.sourceNodeName ?? ''),
    mapping:         { rows: Array.isArray(cfg.mapping?.rows) ? cfg.mapping.rows : [] },
    templateVersion: typeof cfg.templateVersion === 'number' ? cfg.templateVersion : null as any,
    persistToOntology: cfg.persistToOntology ?? inferPersistDefault(String(cfg.operation ?? record.operation)),
    contract,
  };
}

function inferDirection(operation: string): 'read' | 'write' | 'readwrite' {
  const op = operation.toLowerCase();
  if (['create', 'update', 'delete'].includes(op)) return 'write';
  if (['upsert'].includes(op))                     return 'readwrite';
  return 'read';
}

function inferPersistDefault(operation: string): boolean {
  const op = operation.toLowerCase();
  // Reads → default ON (enrich the ontology); writes → default OFF (avoid silent local mirror).
  if (['get', 'getall', 'getmany', 'search'].includes(op)) return true;
  return false;
}

// ============================================================================
// ERRORS
// ============================================================================

export class ActionTypeLoadError extends Error {
  constructor(public code: 'NOT_FOUND' | 'DB_ERROR', message: string) {
    super(message);
    this.name = 'ActionTypeLoadError';
  }
}
