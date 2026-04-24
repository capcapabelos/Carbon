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
  | 'service-field'   // Field exposed by the external service (native type)
  | 'transform'       // Data transformation (JSONata, static, AI, ...)
  | 'policy'          // Policy indicator (conflict, trigger, validation)
  | 'composite';      // Rollup/Split/Join — future work

/**
 * Transform sub-kinds (common vocabulary).
 * Services may contribute service-specific transforms later, but
 * these are the baseline every canvas speaks.
 */
export type TransformKind =
  | 'direct'
  | 'jsonata'
  | 'static'
  | 'contextual'
  | 'conditional'
  | 'lookup'
  | 'ai-transform';

/**
 * Policy sub-kinds.  Policies attach to edges, not flow positions.
 */
export type PolicyKind =
  | 'conflict'
  | 'sync-trigger'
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
}

export interface OtFieldArtifactData extends BaseArtifactData {
  kind: 'ot-field';
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey?: boolean;
  isTitle?: boolean;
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

export interface CompositeArtifactData extends BaseArtifactData {
  kind: 'composite';
  composite: 'rollup' | 'split' | 'join';
}

export type ArtifactData =
  | OtSlotArtifactData
  | OtFieldArtifactData
  | ServiceFieldArtifactData
  | TransformArtifactData
  | PolicyArtifactData
  | CompositeArtifactData;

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
