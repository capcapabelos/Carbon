/**
 * Schema Validator — Async validation against live dataset metadata.
 *
 * Takes a SchemaExtractionResult and checks it against the real
 * datasets stored in Supabase. Returns a structured diagnostic
 * report that the UI can render inline and the compiler can persist.
 */

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { normalizeDbType } from '@/lib/types/base-types';
import type {
  SchemaExtractionResult,
  ExtractedNode,
  ExtractedEdge,
  Diagnostic,
  DiagnosticLevel,
  DiagnosticCode,
  DiagnosticTarget,
  ValidationResult,
} from './catalog-types';

// ── Helpers ─────────────────────────────────────────────────────────

interface DatasetMeta {
  id: string;
  name: string;
  row_count: number | null;
  schema: Array<{ name: string; type?: string; nullable?: boolean }> | null;
}

function diag(
  level: DiagnosticLevel,
  code: DiagnosticCode,
  message: string,
  target: DiagnosticTarget,
): Diagnostic {
  return { level, code, message, target };
}

/** Normalize a raw DB column type to a canonical base type.
 *  Delegates to the single source of truth in lib/types/base-types. */
function normalizeBaseType(raw: string | undefined): string {
  return normalizeDbType(raw ?? '');
}

// ── Main ────────────────────────────────────────────────────────────

export async function validateSchema(
  extraction: SchemaExtractionResult,
  userId: string,
): Promise<ValidationResult> {
  const diagnostics: Diagnostic[] = [];

  // ── 1. Batch-fetch all referenced datasets ────────────────────
  const datasetIds = new Set<string>();
  for (const n of extraction.nodes) {
    if (n.datasetId) datasetIds.add(n.datasetId);
  }
  for (const e of extraction.edges) {
    if (e.datasetId) datasetIds.add(e.datasetId);
  }

  const datasetsById = new Map<string, DatasetMeta>();

  if (datasetIds.size > 0) {
    const { data } = await supabaseRLS
      .from('datasets')
      .select('id, name, row_count, schema')
      .eq('created_by', userId)
      .in('id', [...datasetIds]);

    for (const d of data ?? []) {
      datasetsById.set(d.id, d as DatasetMeta);
    }
  }

  // Helper: column lookup set for a dataset
  const columnMap = new Map<string, Map<string, { type?: string; nullable?: boolean }>>();
  for (const [dsId, ds] of datasetsById) {
    const cols = new Map<string, { type?: string; nullable?: boolean }>();
    for (const c of ds.schema ?? []) {
      cols.set(c.name, { type: c.type, nullable: c.nullable });
    }
    columnMap.set(dsId, cols);
  }

  // Build a lookup for valid nodes (used by edge resolution checks)
  const validNodes = new Map<string, ExtractedNode>();

  // ── 2. Validate nodes ─────────────────────────────────────────
  const labelsSeen = new Map<string, string>(); // label → canvasNodeId

  for (const node of extraction.nodes) {
    const target: DiagnosticTarget = { kind: 'node', id: node.canvasNodeId };

    // 2a. Label must be set
    if (!node.label.trim()) {
      diagnostics.push(
        diag('error', 'LABEL_EMPTY',
          `Node label cannot be empty`,
          target),
      );
    }

    // 2b. Dataset is required
    if (!node.datasetId) {
      diagnostics.push(
        diag('error', 'NO_DATASET',
          `Node "${node.label || '(unnamed)'}" has no dataset bound`,
          target),
      );
    }

    // 2c. At least one property
    if (node.properties.length === 0) {
      diagnostics.push(
        diag('error', 'NO_PROPERTIES',
          `No properties are defined. A node requires at least one property`,
          target),
      );
    }

    // Skip deeper checks if no dataset bound
    if (!node.datasetId) continue;

    // 2b. Dataset existence
    const ds = datasetsById.get(node.datasetId);
    if (!ds) {
      diagnostics.push(
        diag('error', 'DATASET_NOT_FOUND',
          `Dataset ${node.datasetId} not found for node "${node.label}"`,
          target),
      );
      continue;
    }

    // 2c. Empty dataset
    if (ds.row_count === 0 || ds.row_count === null) {
      diagnostics.push(
        diag('warning', 'DATASET_EMPTY',
          `Dataset "${ds.name}" has no rows`,
          target),
      );
    }

    // 2d. Column existence + type compatibility
    const cols = columnMap.get(node.datasetId);
    for (const prop of node.properties) {
      const propTarget: DiagnosticTarget = {
        kind: 'node',
        id: node.canvasNodeId,
        property: prop.name,
      };

      if (cols && !cols.has(prop.column)) {
        diagnostics.push(
          diag('error', 'COLUMN_NOT_FOUND',
            `Column "${prop.column}" not found in dataset "${ds.name}"`,
            propTarget),
        );
        continue;
      }

      if (cols) {
        const col = cols.get(prop.column)!;
        const normalizedCol = normalizeBaseType(col.type);
        const normalizedProp = normalizeBaseType(prop.type);
        if (normalizedCol !== normalizedProp) {
          diagnostics.push(
            diag('warning', 'TYPE_MISMATCH',
              `Property "${prop.name}" declared as ${prop.type} but column "${prop.column}" is ${col.type ?? 'unknown'} (→ ${normalizedCol})`,
              propTarget),
          );
        }
      }
    }

    // 2e. Node ID requirement
    const hasId = node.properties.some((p) => p.isId);
    if (!hasId) {
      diagnostics.push(
        diag('error', 'NO_ID_PROPERTY',
          `Node "${node.label}" has a dataset binding but no property marked as ID`,
          target),
      );
    }

    // 2f. NOT_NULL constraint check
    for (const c of node.constraints) {
      if (c.kind !== 'not_null' || !cols) continue;
      for (const propName of c.properties) {
        const prop = node.properties.find((p) => p.name === propName);
        if (!prop) continue;
        const col = cols.get(prop.column);
        if (col?.nullable === true) {
          diagnostics.push(
            diag('warning', 'NOT_NULL_VIOLATION',
              `NOT NULL constraint on "${propName}" but column "${prop.column}" is nullable in the dataset schema`,
              { kind: 'node', id: node.canvasNodeId, property: propName }),
          );
        }
      }
    }

    // Mark as valid for edge resolution
    if (hasId && ds) {
      validNodes.set(node.canvasNodeId, node);
    }
  }

  // ── 3. Validate edges ─────────────────────────────────────────
  for (const edge of extraction.edges) {
    const target: DiagnosticTarget = { kind: 'edge', id: edge.canvasEdgeId };

    // 3-structural. Label must be set
    if (!edge.label.trim()) {
      diagnostics.push(
        diag('error', 'EDGE_LABEL_EMPTY',
          `Relationship type cannot be empty`,
          target),
      );
    }

    // 3-structural. Dataset is required
    if (!edge.datasetId) {
      diagnostics.push(
        diag('error', 'EDGE_NO_DATASET',
          `Edge "${edge.label || '(unnamed)'}" has no dataset bound`,
          target),
      );
    }

    // 3a. Endpoint resolution
    const srcNode = extraction.nodes.find(
      (n) => n.canvasNodeId === edge.sourceCanvasNodeId,
    );
    const tgtNode = extraction.nodes.find(
      (n) => n.canvasNodeId === edge.targetCanvasNodeId,
    );

    if (!srcNode || !validNodes.has(edge.sourceCanvasNodeId)) {
      diagnostics.push(
        diag('error', 'EDGE_SOURCE_UNRESOLVABLE',
          `Source node of edge "${edge.label}" is not a valid, ID-bearing node`,
          target),
      );
    }
    if (!tgtNode || !validNodes.has(edge.targetCanvasNodeId)) {
      diagnostics.push(
        diag('error', 'EDGE_TARGET_UNRESOLVABLE',
          `Target node of edge "${edge.label}" is not a valid, ID-bearing node`,
          target),
      );
    }

    // Skip dataset-specific checks if no dataset bound
    if (!edge.datasetId) continue;

    // 3b. Dataset existence
    const ds = datasetsById.get(edge.datasetId);
    if (!ds) {
      diagnostics.push(
        diag('error', 'DATASET_NOT_FOUND',
          `Dataset ${edge.datasetId} not found for edge "${edge.label}"`,
          target),
      );
      continue;
    }

    // 3c. Empty dataset
    if (ds.row_count === 0 || ds.row_count === null) {
      diagnostics.push(
        diag('warning', 'DATASET_EMPTY',
          `Dataset "${ds.name}" has no rows`,
          target),
      );
    }

    // 3d. Mapping completeness
    if (!edge.nodeMapping.fromColumn || !edge.nodeMapping.toColumn) {
      diagnostics.push(
        diag('error', 'EDGE_MISSING_MAPPING',
          `Edge "${edge.label}" has a dataset but fromColumn/toColumn mapping is incomplete`,
          target),
      );
    }

    // 3e. Mapping columns exist in edge dataset
    const cols = columnMap.get(edge.datasetId);
    if (cols && edge.nodeMapping.fromColumn && !cols.has(edge.nodeMapping.fromColumn)) {
      diagnostics.push(
        diag('error', 'COLUMN_NOT_FOUND',
          `fromColumn "${edge.nodeMapping.fromColumn}" not found in dataset "${ds.name}"`,
          target),
      );
    }
    if (cols && edge.nodeMapping.toColumn && !cols.has(edge.nodeMapping.toColumn)) {
      diagnostics.push(
        diag('error', 'COLUMN_NOT_FOUND',
          `toColumn "${edge.nodeMapping.toColumn}" not found in dataset "${ds.name}"`,
          target),
      );
    }

    // 3f. Property column checks
    for (const prop of edge.properties) {
      const propTarget: DiagnosticTarget = {
        kind: 'edge',
        id: edge.canvasEdgeId,
        property: prop.name,
      };

      if (cols && !cols.has(prop.column)) {
        diagnostics.push(
          diag('error', 'COLUMN_NOT_FOUND',
            `Column "${prop.column}" not found in dataset "${ds.name}"`,
            propTarget),
        );
      }
    }
  }

  const hasErrors = diagnostics.some((d) => d.level === 'error');
  return { valid: !hasErrors, diagnostics };
}
