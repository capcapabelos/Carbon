// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/types.ts
//
// Contracts shared across the ActionType wrapper executor modules.
// Loader, validator, mapping, ot-sync and the wrapper itself all
// speak through these types.  Everything a consumer needs to audit
// or debug an execution ends up in ActionTypeExecutionReport.
// ═══════════════════════════════════════════════════════════════════

// ── Fase 8.1 / 8.7 — Contract enum ─────────────────────────────────
//
// Declarative wrapper contract. Originalmente (8.1) una matriz 2×2 sobre
// el eje ontológico; Fase 8.7 introduce `governed` como contrato
// ortogonal — gobernabilidad pura sin enriquecimiento bidireccional.
//
//   · reciprocal = Q1 — OT↔service bi-sync (OT provee input + response
//                 enriquece OT).
//   · inbound    = Q3 — service → OT. El service emite, el OT recibe.
//                 Sin input mapping OT-scoped.
//   · outbound   = Q2 — OT → service. OT dicta, side-effect vive fuera.
//                 Sin output mapping ni PK check.
//   · stepped    = Q4 — workflow-scoped. Mapping lee de step outputs
//                 del canvas; OT es nominal (audit) o ausente.
//   · governed   = Fase 8.7 — sobre gobernable sobre la invocación
//                 del node. Ni input ni output mapping. Params vienen
//                 del node instance del canvas. Ortogonal a la matrix
//                 2×2: el valor está en versioning + audit + RLS +
//                 submission gating + chains, no en sync ontológico.
//
// DB source of truth: `action_types.contract` + `action_type_versions.contract`.
export type Contract = 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';

export const CONTRACTS: readonly Contract[] =
  ['reciprocal', 'inbound', 'outbound', 'stepped', 'governed'] as const;

// ── DB record shape (subset of the action_types row we care about) ──

export interface ActionTypeRecord {
  id: string;
  workspace_id: string;
  kind: string;
  operation: string;
  target_object_type_id: string | null;
  /** Set for kind='link'. Null otherwise. Mirrors target_link_type_id
   *  on action_types. Optional in the type so older test fixtures and
   *  pre-backfill rows that never carried it stay valid. */
  target_link_type_id?: string | null;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: string;
  config: Record<string, any>;
  submission: Record<string, any>;
  metadata: Record<string, any>;
  /** Fase 8.1 — declarative contract. NOT NULL in DB, default 'reciprocal'. */
  contract: Contract;

  // Fase 1 — punteros al snapshot de versión activo.
  // Null/0 sólo en estado pre-backfill (no debería ocurrir en prod).
  current_version_id?: string | null;
  current_version_number?: number;
}

// ── Snapshot inmutable (fila de action_type_versions) ──

export interface ActionTypeVersionRecord {
  id: string;
  action_type_id: string;
  workspace_id: string;
  version_number: number;
  config_hash: string;          // 64 hex chars (SHA-256)
  config: Record<string, any>;
  submission: Record<string, any>;
  kind: string;
  operation: string;
  target_object_type_id: string | null;
  target_link_type_id: string | null;
  /** Fase 8.1 — snapshoted at version create time. Runtime uses this
   *  over record.contract so historical runs reproduce against the
   *  contract vigent at the snapshot moment. */
  contract: Contract;
  created_by: string | null;
  created_at: string;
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
  /** Fase 8.1 — declarative contract.
   *  Informational copy of `LoadedActionType.contract` (from DB column).
   *  Optional to preserve back-compat with pre-migration configs.
   *  Runtime authoritative source: `LoadedActionType.contract`. */
  contract?: Contract;
}

// ── Context passed through every phase of an execution ──

export interface ActionTypeContext {
  actionTypeId: string;
  workspaceId: string;
  userId: string;
  /** Optional upstream item from the workflow (used to resolve `direct` input mappings). */
  upstreamItem?: Record<string, any>;
  /** Fase 8.3 — outputs de nodos previos del canvas, indexados por nodeId.
   *  Consumido por el mapping resolver cuando contract='stepped' para
   *  exponer `$step.<nodeId>.output.<field>` al JSONata eval. */
  stepOutputs?: Record<string, any>;
  /** Optional execution identifier for cross-system tracing. */
  executionId?: string;
}

// ── Loaded bundle: DB record + resolved OT schema + parsed config ──

export interface LoadedActionType {
  record: ActionTypeRecord;
  /**
   * Fase 1 — versión activa/solicitada desde action_type_versions.
   * null sólo en fallback defensivo (pre-backfill). A partir del
   * backfill 20260518 SIEMPRE hay versión; cualquier LoadedActionType
   * con version = null debe logearse como anomalía.
   */
  version: {
    id: string;
    number: number;
    hash: string;
  } | null;
  config: ConnectorConfig;
  ot: OtSchema | null;                 // null only if target_object_type_id missing (defensive)
  direction: 'read' | 'write' | 'readwrite';
  /** Fase 8.1 — authoritative contract resolved from version snapshot
   *  (preferred) or record (fallback). Drives validation, mapping
   *  source resolution, and ot-sync execution downstream. */
  contract: Contract;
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
//
// NOTA Fase 0 — este report sigue siendo persistido como SUMMARY en
// la columna `action_type_executions.report` (JSONB) para consumidores
// legacy y queries rápidas. Pero desde Fase 0 la SOURCE OF TRUTH de la
// trazabilidad es la tabla `action_type_events` (granularidad atómica
// por phase, W3C Trace Context-compatible). Para diagnóstico profundo,
// reconstruir SIEMPRE desde events, no desde este objeto.
//
// Fase 1 evaluará dejarlo como `@deprecated` en favor de un endpoint
// `GET /executions/:id/summary` que derive desde events.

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
  /**
   * EX.3 — Compensation signal for connector reciprocal/inbound runs.
   *
   * Set to true when the EXTERNAL service call succeeded but the OT
   * sync did not complete fully (errors in `otSync.errors[]` or sync
   * was supposed to run and didn't produce a result). Surface this
   * means: the side effect committed in the external system, but our
   * ontology doesn't reflect it. Manual reconciliation is needed.
   *
   * The wrapper still returns `success: true` to the caller because
   * the primary work (the external call) succeeded — but propagates
   * `meta.compensationRequired` so the caller is aware of the partial
   * state. Audit queries can filter by this flag to surface runs
   * needing follow-up.
   *
   * Not auto-retried: rolling back an external side effect (an email
   * sent, a row created in Stripe, a message posted) is generally
   * impossible. Compensation is a human-in-the-loop signal, not a
   * background job.
   */
  compensationRequired?: boolean;
  /** Human-readable explanation when `compensationRequired=true`. */
  compensationReason?: string;
  timing: {
    validationMs: number;
    serviceMs: number;
    syncMs: number;
    totalMs: number;
  };
}
