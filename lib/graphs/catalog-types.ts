/**
 * Canonical types for the graph schema catalog.
 *
 * Shared by:  schema-extractor  (produces ExtractedNode/Edge)
 *             schema-validator  (produces Diagnostic[])
 *             schema-compiler   (produces CompiledCatalog)
 *             API routes        (request/response shapes)
 *             UI                (status badges, inline errors)
 */

// ── Diagnostics ─────────────────────────────────────────────────────

export type DiagnosticLevel = 'error' | 'warning' | 'info';

export type DiagnosticCode =
  | 'DATASET_NOT_FOUND'
  | 'COLUMN_NOT_FOUND'
  | 'TYPE_MISMATCH'
  | 'NO_ID_PROPERTY'
  | 'NO_PROPERTIES'
  | 'NO_DATASET'
  | 'LABEL_EMPTY'
  | 'DUPLICATE_LABEL'
  | 'EDGE_MISSING_MAPPING'
  | 'EDGE_NO_DATASET'
  | 'EDGE_LABEL_EMPTY'
  | 'EDGE_SOURCE_UNRESOLVABLE'
  | 'EDGE_TARGET_UNRESOLVABLE'
  | 'REFERENTIAL_INTEGRITY_VIOLATION'
  | 'UNIQUE_CONSTRAINT_VIOLATION'
  | 'NOT_NULL_VIOLATION'
  | 'DATASET_EMPTY';

export interface DiagnosticTarget {
  kind: 'node' | 'edge';
  /** canvas_node_id or canvas_edge_id */
  id: string;
  /** Specific property name, when the diagnostic is scoped to one. */
  property?: string;
}

export interface Diagnostic {
  level: DiagnosticLevel;
  code: DiagnosticCode;
  message: string;
  target: DiagnosticTarget;
}

// ── Catalog status ──────────────────────────────────────────────────

/** draft = never compiled, valid = compiled + all checks pass,
 *  invalid = compiled + has errors, stale = canvas edited since last compile */
export type CatalogStatus = 'draft' | 'valid' | 'invalid' | 'stale';

// ── Compiled catalog (read shape) ───────────────────────────────────

export interface CompiledProperty {
  name: string;
  column: string;
  dataType: string;
  isId: boolean;
  isNullable: boolean;
  isIndexed: boolean;
}

export interface CompiledNodeLabel {
  id: string;
  canvasNodeId: string;
  label: string;
  datasetId: string;
  datasetName: string;
  idColumns: string[];
  properties: CompiledProperty[];
}

export interface CompiledEdgeLabel {
  id: string;
  canvasEdgeId: string;
  label: string;
  datasetId: string | null;
  /** Qualified `catalog.schema.table` for display; null when no dataset
   *  is bound (or it isn't placed in the catalog hierarchy yet). */
  datasetName?: string | null;
  sourceLabelId: string;
  sourceLabel: string;
  targetLabelId: string;
  targetLabel: string;
  fromColumn: string | null;
  toColumn: string | null;
  cardinality: EdgeCardinality;
  properties: CompiledProperty[];
}

export interface CompiledCatalog {
  id: string;
  graphId: string;
  version: number;
  status: CatalogStatus;
  compiledAt: string | null;
  nodeLabels: CompiledNodeLabel[];
  edgeLabels: CompiledEdgeLabel[];
  diagnostics: Diagnostic[];
}

// ── Extraction (canvas state → typed input for validator) ───────────

export interface ExtractedProperty {
  name: string;
  type: string;
  column: string;
  isId: boolean;
}

export interface ExtractedConstraint {
  kind: 'unique' | 'not_null';
  properties: string[];
}

export interface ExtractedIndex {
  kind: 'regular';
  properties: string[];
}

export interface ExtractedNode {
  canvasNodeId: string;
  label: string;
  datasetId: string | null;
  properties: ExtractedProperty[];
  constraints: ExtractedConstraint[];
  indexes: ExtractedIndex[];
}

export type EdgeCardinality = '1:1' | '1:N' | 'N:1' | 'N:M';

export interface ExtractedEdge {
  canvasEdgeId: string;
  label: string;
  sourceCanvasNodeId: string;
  targetCanvasNodeId: string;
  datasetId: string | null;
  properties: ExtractedProperty[];
  constraints: ExtractedConstraint[];
  indexes: ExtractedIndex[];
  nodeMapping: { fromColumn: string | null; toColumn: string | null };
  cardinality: EdgeCardinality;
}

export interface SchemaExtractionResult {
  nodes: ExtractedNode[];
  edges: ExtractedEdge[];
}

// ── Validation result ───────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  diagnostics: Diagnostic[];
}
