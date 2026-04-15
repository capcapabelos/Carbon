// services/kuzu-service/src/types.ts
// ═══════════════════════════════════════════════════════════════════
// Types for the kuzu-service. Kept in sync with lib/graphs/query-types.ts
// in the main app — both sides of the HTTP boundary speak the same shape.
// ═══════════════════════════════════════════════════════════════════

// ── Schema (loaded from graph_explorer) ─────────────────────────

export interface NodeLabelDef {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{ name: string; column: string; dataType: string }>;
}

export interface EdgeLabelDef {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  datasetId: string | null;
  fromColumn: string | null;
  toColumn: string | null;
}

export interface GraphSchema {
  graphId: string;
  userId: string;
  catalogVersion: number;
  nodeLabels: Map<string, NodeLabelDef>;
  edgeLabels: EdgeLabelDef[];
}

// ── Hydration scope (guided queries) ────────────────────────────

export interface HydrationScope {
  nodeScopes: Array<{
    label: string;
    datasetId: string;
    idColumns: string[];
    properties: Array<{ name: string; column: string; dataType: string }>;
    filter?: { column: string; value: string };
  }>;
  edgeScopes: EdgeLabelDef[];
}

// ── Query results ───────────────────────────────────────────────

export interface KuzuNode {
  id: string;
  label: string;
  properties: Record<string, unknown>;
  display: string;
}

export interface KuzuEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

export interface KuzuResult {
  nodes: KuzuNode[];
  edges: KuzuEdge[];
  raw: Record<string, unknown>[];
}

// ── Internal hydration bookkeeping ──────────────────────────────
// Maps a label's natural-key string → row_id assigned during CSV load.
// Needed so edge ingestion can resolve FK column values back to PK ids.

export type LabelPkMap = Map<string, Map<string, number>>;
export type LabelRawMap = Map<string, Map<number, Record<string, unknown>>>;
