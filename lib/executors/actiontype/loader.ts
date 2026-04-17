// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/loader.ts
//
// Load the action_type record from DB + resolve the backing Object
// Type schema (primary key + properties).  Zero side effects — pure
// data loading.  Throws on not-found with clear messages so the
// wrapper can surface them in the execution report.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import type {
  ActionTypeRecord,
  ConnectorConfig,
  LoadedActionType,
  OtProperty,
  OtSchema,
} from './types';

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Load an action_type by id along with its resolved OT schema.
 * Throws a typed Error if the record or its target OT cannot be found.
 */
export async function loadActionType(actionTypeId: string): Promise<LoadedActionType> {
  const record = await loadActionTypeRecord(actionTypeId);
  const config = parseConnectorConfig(record);
  const ot = record.target_object_type_id
    ? await loadOtSchema(record.target_object_type_id)
    : null;
  const direction = inferDirection(config.operation);

  return { record, config, ot, direction };
}

// ============================================================================
// INTERNAL
// ============================================================================

async function loadActionTypeRecord(id: string): Promise<ActionTypeRecord> {
  const { data, error } = await supabaseRLS
    .from('action_types')
    .select('id, workspace_id, kind, operation, target_object_type_id, name, description, icon, color, status, config, submission, metadata')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new ActionTypeLoadError('DB_ERROR', `Failed to load action_type: ${error.message}`);
  if (!data)  throw new ActionTypeLoadError('NOT_FOUND', `Action type ${id} not found`);
  return data as ActionTypeRecord;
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

function parseConnectorConfig(record: ActionTypeRecord): ConnectorConfig {
  const cfg = record.config ?? {};
  return {
    service:         String(cfg.service  ?? ''),
    resource:        String(cfg.resource ?? ''),
    operation:       String(cfg.operation ?? record.operation),
    sourceNodeName:  String(cfg.sourceNodeName ?? ''),
    mapping:         { rows: Array.isArray(cfg.mapping?.rows) ? cfg.mapping.rows : [] },
    templateVersion: typeof cfg.templateVersion === 'number' ? cfg.templateVersion : null as any,
    persistToOntology: cfg.persistToOntology ?? inferPersistDefault(String(cfg.operation ?? record.operation)),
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
