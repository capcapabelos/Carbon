// lib/graphs/query-types.ts
// ═══════════════════════════════════════════════════════════════════
// Shared types for the hybrid PG pushdown + KuZu query engine.
//
// Used by: query-router, pg-executor, kuzu-engine, /api/graphs/explorer/query
// ═══════════════════════════════════════════════════════════════════

// ── Chip types (wire format from frontend) ─────────────────────

export interface QueryNodeChip {
  kind: 'node';
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{
    name: string;
    column: string;
    dataType: string;
    isId: boolean;
  }>;
  filter?: { column: string; propName: string; value: string; operator?: string };
}

export interface QueryRelChip {
  kind: 'rel';
  label: string | null;
}

export interface QueryPathChip {
  kind: 'path';
  minDepth: number;
  maxDepth: number;
}

export type QueryChip = QueryNodeChip | QueryRelChip | QueryPathChip;

// ── Edge label definition (from schema) ────────────────────────

export interface QueryEdgeLabel {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  datasetId: string | null;
  fromColumn: string | null;
  toColumn: string | null;
}

// ── Routing ────────────────────────────────────────────────────

export type QueryRoute = 'pg-single' | 'pg-chain' | 'kuzu-guided';

// ── Unified result types ───────────────────────────────────────

export interface UnifiedNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
  _lineage?: {
    sourceTable?: string;
    sourceUrl?: string;
    ingestedAt?: string;
    [key: string]: unknown;
  };
}

export interface UnifiedEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

export interface QueryResult {
  nodes: UnifiedNode[];
  edges: UnifiedEdge[];
  route: QueryRoute;
  elapsed: number;
}

// ── Hydration scope (for KuZu guided mode) ─────────────────────

export interface HydrationScope {
  nodeScopes: Array<{
    label: string;
    datasetId: string;
    idColumns: string[];
    properties: Array<{ name: string; column: string; dataType: string }>;
    filter?: { column: string; value: string };
    irFilters?: Array<{
      property: string;
      column: string;
      operator: string;
      value?: string | string[];
      dataType?: string;
    }>;
  }>;
  edgeScopes: QueryEdgeLabel[];
}

// ── Helpers ────────────────────────────────────────────────────

/**
 * Build a node ID from a data row — same logic as kuzu-engine + search endpoint.
 *
 * P·2 · Con `idColumns` el id es ESTABLE: sale de la clave que el usuario declaró, así
 * que el mismo nodo se llama igual entre hidrataciones. Sin ellas no hay clave, y no la
 * puede haber: el fallback `label:row:<ordinal>` es estable **sólo dentro de una
 * hidratación**. Antes ese ordinal era el `__row_index` estampado en la fila, lo que le
 * daba una apariencia de permanencia que no tenía — se re-estampa desde 0 en cada
 * `replace` (ver §0.7 de legacy-plane-removal.md). Ahora es explícitamente posicional:
 * la única forma honesta de nombrar algo que no tiene nombre.
 *
 * Medido el 2026-07-30: **cero etiquetas de nodo configuradas** en `graph_explorer`, así
 * que hoy no hay ningún consumidor de esta rama.
 */
export function buildNodeId(
  label: string,
  idColumns: string[],
  data: Record<string, unknown>,
  ordinal: number,
): string {
  const encLabel = encodeURIComponent(label);
  if (idColumns.length > 0) {
    return `${encLabel}:${idColumns.map((c) => encodeURIComponent(String(data[c] ?? ''))).join(':')}`;
  }
  return `${encLabel}:row:${ordinal}`;
}

/** Pick a human-readable display string from node properties. */
export function buildDisplay(
  properties: Record<string, unknown>,
  nodeId: string,
): string {
  return String(
    properties.name ?? properties.nombre ?? properties.title
      ?? properties.display_name ?? Object.values(properties)[0] ?? nodeId,
  );
}

/**
 * ¿Es un nombre de columna seguro para interpolar en SQL? Regex pura, sin dependencias.
 *
 * D·1 · Vivía en `pg-edge-resolver.ts`, que se borró con el resto del camino de grafo
 * sobre `dataset_rows`. El guard sobrevive porque no es del plano: lo usa el pushdown
 * de filtros de `kuzu-engine`, que no toca Postgres.
 */
export function isSafeColumn(col: string): boolean {
  return /^[a-zA-Z0-9_]+$/.test(col);
}
