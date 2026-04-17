// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/types.ts
//
// Contracts shared across the ActionType wrapper executor modules.
// Loader, validator, mapping, ot-sync and the wrapper itself all
// speak through these types.  Everything a consumer needs to audit
// or debug an execution ends up in ActionTypeExecutionReport.
// ═══════════════════════════════════════════════════════════════════

// ── DB record shape (subset of the action_types row we care about) ──

export interface ActionTypeRecord {
  id: string;
  workspace_id: string;
  kind: string;
  operation: string;
  target_object_type_id: string | null;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: string;
  config: Record<string, any>;
  submission: Record<string, any>;
  metadata: Record<string, any>;
}

// ── OT schema (resolved from /api/model-style query) ──

export interface OtProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
}

export interface OtSchema {
  id: string;
  name: string;
  primaryKeyColumn: string | null;
  titleColumn: string | null;
  properties: OtProperty[];
}

// ── Mapping row (mirror of the client template types, runtime subset) ──

export type MappingStrategy =
  | 'unmapped' | 'direct' | 'static' | 'contextual' | 'transformed' | 'computed';

export interface MappingRowRuntime {
  id: string;
  field: {
    key: string;
    displayName: string;
    type: string;
    required: boolean;
    direction: 'input' | 'output' | 'bidirectional';
    transformHint?: string;
  };
  mapping:
    | { strategy: 'unmapped' }
    | { strategy: 'direct'; propertyColumn: string; propertyDisplayName: string }
    | { strategy: 'static'; value: string }
    | { strategy: 'contextual'; source: 'current_user' | 'current_date' | 'current_workspace' }
    | { strategy: 'transformed'; propertyColumn: string; propertyDisplayName: string; transform: string }
    | { strategy: 'computed'; expression: string };
}

export interface ConnectorConfig {
  service: string;
  resource: string;
  operation: string;
  sourceNodeName: string;
  mapping: { rows: MappingRowRuntime[] };
  templateVersion?: number;
  persistToOntology?: boolean;
}

// ── Context passed through every phase of an execution ──

export interface ActionTypeContext {
  actionTypeId: string;
  workspaceId: string;
  userId: string;
  /** Optional upstream item from the workflow (used to resolve `direct` input mappings). */
  upstreamItem?: Record<string, any>;
  /** Optional execution identifier for cross-system tracing. */
  executionId?: string;
}

// ── Loaded bundle: DB record + resolved OT schema + parsed config ──

export interface LoadedActionType {
  record: ActionTypeRecord;
  config: ConnectorConfig;
  ot: OtSchema | null;                 // null only if target_object_type_id missing (defensive)
  direction: 'read' | 'write' | 'readwrite';
}

// ── Validation result returned by validate() BEFORE any side effect ──

export interface ValidationIssue {
  code:
    | 'missing_pk_mapping'
    | 'missing_required_input'
    | 'missing_ot'
    | 'unknown_property'
    | 'incompatible_type'
    | 'template_mismatch';
  message: string;
  field?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

// ── Pure mapping output ──

export interface ResolvedInputParams {
  params: Record<string, any>;
  unresolved: string[];                // fields that produced no value
}

export interface ResolvedOutputItem {
  /** OT property values extracted from a single service-response row. */
  properties: Record<string, any>;
  /** Value that identifies this item against the OT PK (if mapped). Used to upsert. */
  identity: { column: string; value: any } | null;
  /** Raw response row preserved for traceability. */
  raw: Record<string, any>;
}

// ── OT sync result (per execution) ──

export interface OtSyncError {
  row: Record<string, any>;
  error: string;
}

export interface OtSyncResult {
  upserted: number;
  updated: number;
  skipped: number;
  errors: OtSyncError[];
}

// ── Final execution report (auditable, persistable) ──

export interface ActionTypeExecutionReport {
  actionTypeId: string;
  templateVersion: number | null;
  service: string;
  resource: string;
  operation: string;
  direction: 'read' | 'write' | 'readwrite';
  validation: ValidationResult;
  inputParams: Record<string, any>;
  serviceRequest: {
    resource: string;
    operation: string;
    params: Record<string, any>;
  };
  serviceResponse: {
    success: boolean;
    data?: any;
    error?: string;
  };
  otSync: OtSyncResult | null;
  timing: {
    validationMs: number;
    serviceMs: number;
    syncMs: number;
    totalMs: number;
  };
}
