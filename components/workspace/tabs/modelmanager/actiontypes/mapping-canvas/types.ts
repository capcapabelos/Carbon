// ═══════════════════════════════════════════════════════════════════
// mapping-canvas/types.ts — Shared types for the Mapping Canvas
//
// The base UI is shared across all services; per-service richness
// comes through the artifact payloads (typed per service) and the
// inspector panels (registered per artifact kind).
// ═══════════════════════════════════════════════════════════════════

import type { Node, Edge } from 'reactflow';

// ────────────────────────────────────────────────────────────────────
// Artifact kinds — common vocabulary across all services
// ────────────────────────────────────────────────────────────────────

/**
 * The six kinds of artifacts the canvas understands.
 * Per-service richness lives inside the `payload` field of each node,
 * not in the kind taxonomy.
 */
export type ArtifactKind =
  | 'ot-slot'         // The Object Type anchor (cube icon) — picks which OT backs this mapping
  | 'ot-field'        // Column on the selected OT (typed, may be PK/Title)
  | 'action-slot'     // The service+action anchor — parallel to ot-slot, right pole
  | 'service-field'   // Field exposed by the external service (native type)
  | 'transform'       // Data transformation (JSONata, static, AI, ...)
  | 'policy';         // Execution-time policy (validation, conflict, error-handling)

/**
 * Transform sub-kinds (common vocabulary).
 * Services may contribute service-specific transforms later, but
 * these are the baseline every canvas speaks.
 *
 * Excluded on purpose:
 *   · `conditional` — if/else routing is workflow-level (IF node in the
 *     workflow builder); within a single action, branches live inside
 *     JSONata expressions (`cond ? a : b`), not as a separate transform.
 */
export type TransformKind =
  | 'direct'
  | 'jsonata'
  | 'static'
  | 'contextual'
  | 'lookup'
  | 'ai-transform';

/**
 * Policy sub-kinds.  Scope = execution of THIS action.
 *
 * Excluded on purpose:
 *   · `sync-trigger` — when-to-fire is orchestration, owned by the
 *     workflow builder (webhook / cron / manual trigger nodes).  The
 *     action-type unit only describes what happens on invocation, not
 *     when.  A trigger here would collide with the enclosing workflow's
 *     own trigger.
 */
export type PolicyKind =
  | 'conflict'
  | 'validation'
  | 'error-handling';

// ────────────────────────────────────────────────────────────────────
// Edge direction
// ────────────────────────────────────────────────────────────────────

export type EdgeDirection = 'outbound' | 'inbound' | 'bidirectional';

// ────────────────────────────────────────────────────────────────────
// Artifact data — carried on each ReactFlow node via `data`
// ────────────────────────────────────────────────────────────────────

export interface BaseArtifactData {
  kind: ArtifactKind;
  label: string;
  description?: string;
  /** Per-service / per-kind specific config — opaque to the shell. */
  payload?: Record<string, unknown>;
}

export interface OtSlotArtifactData extends BaseArtifactData {
  kind: 'ot-slot';
  /** Selected backing Object Type — null until the user picks one. */
  selectedOt: {
    id: string;
    name: string;
    icon: string;
    color: string;
    primaryKeyColumn: string | null;
  } | null;
  /**
   * Column names toggled as "participating in this mapping".
   * Drives which columns appear as ot-field satellites in the canvas
   * and which are offered as direct-source options on the action side.
   * `undefined` = all columns participate (initial default).
   */
  includedColumns?: string[];
  /**
   * Full column metadata (name, display, data type, PK/TITLE flags).
   * Cached here so downstream consumers on the canvas (e.g. the action-
   * slot modal's "From OT column" dropdown) can render rich options
   * without re-fetching `/api/model`.  Refreshed each time the OT
   * modal loads; persisted so it survives across popover open/close.
   */
  availableColumns?: Array<{
    columnName:   string;
    displayName:  string;
    dataType:     string;
    isPrimaryKey: boolean;
    isTitle:      boolean;
  }>;
}

export interface OtFieldArtifactData extends BaseArtifactData {
  kind: 'ot-field';
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey?: boolean;
  isTitle?: boolean;
}

export interface ActionSlotArtifactData extends BaseArtifactData {
  kind: 'action-slot';
  /** Lowercase service key — resolves the service icon. */
  service: string;
  /** Human-readable service name (e.g. "Microsoft SharePoint"). */
  serviceDisplayName: string;
  resource: string;
  operation: string;
  /** Display name of the action (e.g. "Create a Record"). */
  actionDisplayName: string;
  /**
   * Per-request-param mapping (keyed by the param's `key` in the
   * template). Missing key → `unmapped`. The 80% of the mapping work
   * lives here.
   */
  requestMappings?: Record<string, CanvasFieldMapping>;
  /**
   * Per-response-field mapping (keyed by the field's `key`). For the
   * response side the `direct` strategy points at an OT column to write
   * into. Other strategies allow transforms before write-back.
   */
  responseMappings?: Record<string, CanvasFieldMapping>;
}

/**
 * Universal mapping strategies — scale across every service.
 * Each strategy carries its own `config` shape (see CanvasFieldMapping).
 */
export type CanvasMappingStrategy =
  | 'unmapped'
  | 'direct'        // take value straight from an OT column
  | 'static'        // hard-coded literal
  | 'contextual'    // current_user / current_date / current_workspace
  | 'jsonata'       // JSONata expression over inputs
  | 'function'      // JS function body over inputs (sandboxed at runtime)
  | 'ai-transform'; // natural-language described transform

/**
 * One field's mapping config.  Discriminated by `strategy`; `config`
 * carries the strategy-specific payload (OT column name, literal value,
 * expression text, NL description, context source).
 */
export interface CanvasFieldMapping {
  strategy: CanvasMappingStrategy;
  config?: {
    /** strategy='direct' → OT column name */
    otColumn?: string;
    /** strategy='static' → literal value (string for now; native-type
     *  aware rendering comes later) */
    staticValue?: string;
    /** strategy='contextual' → which runtime context value */
    contextSource?: 'current_user' | 'current_date' | 'current_workspace';
    /** strategy='jsonata' → expression text */
    expression?: string;
    /** strategy='function' → JS function body (arg name is `input`) */
    functionBody?: string;
    /** strategy='ai-transform' → natural-language description */
    description?: string;
  };
}

export interface ServiceFieldArtifactData extends BaseArtifactData {
  kind: 'service-field';
  /** Lowercase service key, matches `template.service`. */
  service: string;
  fieldKey: string;
  /** Service-native type name (e.g. 'singleSelect', 'currency', 'multipleRecordLinks'). */
  nativeType: string;
  required?: boolean;
  /** Native type config (choices for enum, target for relation, etc.). */
  typeConfig?: Record<string, unknown>;
}

export interface TransformArtifactData extends BaseArtifactData {
  kind: 'transform';
  transform: TransformKind;
  config?: Record<string, unknown>;
}

export interface PolicyArtifactData extends BaseArtifactData {
  kind: 'policy';
  policy: PolicyKind;
  config?: Record<string, unknown>;
}

export type ArtifactData =
  | OtSlotArtifactData
  | OtFieldArtifactData
  | ActionSlotArtifactData
  | ServiceFieldArtifactData
  | TransformArtifactData
  | PolicyArtifactData;

// ────────────────────────────────────────────────────────────────────
// ReactFlow node / edge aliases
// ────────────────────────────────────────────────────────────────────

export type MappingNode = Node<ArtifactData>;

export interface EdgeData {
  direction: EdgeDirection;
  transformNodeId?: string | null;
  policyIds?: string[];
}

export type MappingEdge = Edge<EdgeData>;

// ────────────────────────────────────────────────────────────────────
// Palette model — common shell, per-service items added by plugins
// ────────────────────────────────────────────────────────────────────

export interface PaletteItem {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  /** Typed payload passed to the canvas on drop. */
  artifact: ArtifactData;
}

export interface PaletteGroup {
  id: string;
  label: string;
  items: PaletteItem[];
}

// ────────────────────────────────────────────────────────────────────
// Canvas value — what the wizard serializes / persists
// ────────────────────────────────────────────────────────────────────

export interface MappingCanvasValue {
  service: string;
  resource: string;
  operation: string;
  nodes: MappingNode[];
  edges: MappingEdge[];
}

export function emptyCanvasValue(
  service: string,
  resource: string,
  operation: string,
): MappingCanvasValue {
  return { service, resource, operation, nodes: [], edges: [] };
}
