/**
 * Schema Extractor — Pure function, zero IO.
 *
 * Reads the canvas GraphState JSONB blob and produces a typed
 * SchemaExtractionResult that downstream validation/compilation can
 * consume without touching raw attrs ever again.
 */

import type { GraphState } from './persistence';
import type {
  SchemaExtractionResult,
  ExtractedNode,
  ExtractedEdge,
  ExtractedProperty,
  ExtractedConstraint,
  ExtractedIndex,
  EdgeCardinality,
} from './catalog-types';

// ── Helpers ─────────────────────────────────────────────────────────

function toPropertyArray(raw: unknown): ExtractedProperty[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (p): p is { name: string; type: string; column: string; isId?: boolean } =>
        typeof p === 'object' &&
        p !== null &&
        typeof p.name === 'string' &&
        typeof p.column === 'string',
    )
    .map((p) => ({
      name: p.name,
      type: typeof p.type === 'string' ? p.type : 'string',
      column: p.column,
      isId: !!p.isId,
    }));
}

function toConstraintArray(raw: unknown): ExtractedConstraint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (c): c is { kind: 'unique' | 'not_null'; properties: string[] } =>
        typeof c === 'object' &&
        c !== null &&
        (c.kind === 'unique' || c.kind === 'not_null') &&
        Array.isArray(c.properties),
    )
    .map((c) => ({ kind: c.kind, properties: c.properties }));
}

function toIndexArray(raw: unknown): ExtractedIndex[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (i): i is { kind: 'regular'; properties: string[] } =>
        typeof i === 'object' &&
        i !== null &&
        i.kind === 'regular' &&
        Array.isArray(i.properties),
    )
    .map((i) => ({ kind: i.kind, properties: i.properties }));
}

// ── Main ────────────────────────────────────────────────────────────

export function extractSchema(state: GraphState): SchemaExtractionResult {
  const nodes: ExtractedNode[] = [];
  const edges: ExtractedEdge[] = [];

  for (const n of state.nodes ?? []) {
    const attrs = (n.attrs ?? {}) as Record<string, unknown>;
    nodes.push({
      canvasNodeId: n.id,
      label: (n.label as string) || '',
      datasetId: typeof attrs.datasetId === 'string' ? attrs.datasetId : null,
      properties: toPropertyArray(attrs.properties),
      constraints: toConstraintArray(attrs.constraints),
      indexes: toIndexArray(attrs.indexes),
    });
  }

  for (const e of state.edges ?? []) {
    const attrs = (e.attrs ?? {}) as Record<string, unknown>;
    const mapping = (attrs.nodeMapping ?? {}) as Record<string, unknown>;
    edges.push({
      canvasEdgeId: e.id,
      label: typeof attrs.label === 'string' && attrs.label.trim() ? attrs.label : '',
      sourceCanvasNodeId: e.source,
      targetCanvasNodeId: e.target,
      datasetId: typeof attrs.datasetId === 'string' ? attrs.datasetId : null,
      properties: toPropertyArray(attrs.properties),
      constraints: toConstraintArray(attrs.constraints),
      indexes: toIndexArray(attrs.indexes),
      nodeMapping: {
        fromColumn:
          typeof mapping.fromColumn === 'string' ? mapping.fromColumn : null,
        toColumn:
          typeof mapping.toColumn === 'string' ? mapping.toColumn : null,
      },
      cardinality:
        (['1:1', '1:N', 'N:1', 'N:M'] as const).includes(
          attrs.cardinality as EdgeCardinality,
        )
          ? (attrs.cardinality as EdgeCardinality)
          : 'N:M',
    });
  }

  return { nodes, edges };
}
