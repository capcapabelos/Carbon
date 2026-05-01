// lib/graphs/pg-edge-resolver.ts

import { workerDb } from '@/lib/db/worker-pool';
import { UnifiedNode, UnifiedEdge, QueryEdgeLabel, buildNodeId, buildDisplay } from './query-types';

export interface NodeDef {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{ name: string; column: string; dataType: string; isId?: boolean }>;
}

export interface HopResult {
  nodes: UnifiedNode[];
  edges: UnifiedEdge[];
}

export function isSafeColumn(col: string): boolean {
  return /^[a-zA-Z0-9_]+$/.test(col);
}

export function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

export function rowToNode(
  def: NodeDef,
  row: { row_index: number; data: Record<string, unknown> }
): UnifiedNode {
  const d = row.data ?? {};
  const id = buildNodeId(def.label, def.idColumns, d, row.row_index);
  const props: Record<string, unknown> = {};
  for (const p of def.properties) {
    const col = p.column ?? p.name;
    if (col in d) props[p.name] = d[col];
  }

  const _lineage: Record<string, unknown> = { sourceTable: def.datasetId };
  if (d._source_url) _lineage.sourceUrl = d._source_url;
  if (d._created_at) _lineage.ingestedAt = d._created_at;

  return {
    id,
    label: def.label,
    datasetId: def.datasetId,
    properties: props,
    display: buildDisplay(props, id),
    _lineage,
  };
}

export async function resolveHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcDef: NodeDef,
  tgtDef: NodeDef,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  if (sourceNodes.length === 0) return { nodes: [], edges: [] };

  const hasJoinTable = edgeDef.datasetId && edgeDef.fromColumn && edgeDef.toColumn;

  if (hasJoinTable) {
    return resolveJoinTableHop(sourceNodes, edgeDef, srcDef, tgtDef, isForward, limit);
  }

  return resolveFkHop(sourceNodes, edgeDef, srcDef, tgtDef, isForward, limit);
}

async function resolveJoinTableHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcDef: NodeDef,
  tgtDef: NodeDef,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  const matchCol = isForward ? edgeDef.fromColumn! : edgeDef.toColumn!;
  const otherCol = isForward ? edgeDef.toColumn! : edgeDef.fromColumn!;

  if (!isSafeColumn(matchCol) || !isSafeColumn(otherCol) || !isUuid(edgeDef.datasetId!)) {
    return { nodes: [], edges: [] };
  }

  const srcIdCol = srcDef.idColumns[0];
  if (!srcIdCol) return { nodes: [], edges: [] }; // Cannot join without PK

  const srcPkValues = [...new Set(sourceNodes
    .map((n) => String(n.properties[srcIdCol] ?? ''))
    .filter(Boolean)
  )];

  if (srcPkValues.length === 0) return { nodes: [], edges: [] };

  const { rows: joinRows } = await workerDb.query<{ data: Record<string, unknown> }>(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${matchCol}' = ANY($2::text[]) LIMIT $3`,
    [edgeDef.datasetId, srcPkValues, limit],
  );

  const tgtPkValues = [...new Set(
    joinRows.map((r) => String((r.data ?? {})[otherCol] ?? '')).filter(Boolean),
  )];

  if (tgtPkValues.length === 0) return { nodes: [], edges: [] };

  const tgtIdCol = tgtDef.idColumns[0];
  if (!tgtIdCol || !isSafeColumn(tgtIdCol) || !isUuid(tgtDef.datasetId)) {
    return { nodes: [], edges: [] };
  }

  const { rows: tgtRows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
    `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${tgtIdCol}' = ANY($2::text[]) LIMIT $3`,
    [tgtDef.datasetId, tgtPkValues, limit],
  );

  const targetNodes = tgtRows.map((r) => rowToNode(tgtDef, r));

  const tgtById = new Map(targetNodes.map((n) => [String(n.properties[tgtIdCol] ?? ''), n]));
  const srcById = new Map(sourceNodes.map((n) => [String(n.properties[srcIdCol] ?? ''), n]));
  const edges: UnifiedEdge[] = [];

  for (const jr of joinRows) {
    const d = jr.data ?? {};
    const srcPk = String(d[matchCol] ?? '');
    const tgtPk = String(d[otherCol] ?? '');
    const srcNode = srcById.get(srcPk);
    const tgtNode = tgtById.get(tgtPk);
    if (srcNode && tgtNode) {
      const sourceId = isForward ? srcNode.id : tgtNode.id;
      const targetId = isForward ? tgtNode.id : srcNode.id;
      const edgeId = `${edgeDef.label}|${sourceId}|${targetId}`;
      edges.push({ id: edgeId, label: edgeDef.label, sourceId, targetId });
    }
  }

  return { nodes: targetNodes, edges };
}

async function resolveFkHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcDef: NodeDef,
  tgtDef: NodeDef,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  const fkCol = edgeDef.fromColumn;
  if (!fkCol || !isSafeColumn(fkCol)) return { nodes: [], edges: [] };

  if (isForward) {
    const fkValues = [...new Set(
      sourceNodes.map((n) => {
        // Also check raw value fallback incase column != prop name, though our prop mapper should handle it.
        // It's safer to use the prop mapping:
        let val = n.properties[fkCol];
        if (val === undefined) {
           const propDef = srcDef.properties.find(p => (p.column ?? p.name) === fkCol);
           if (propDef) val = n.properties[propDef.name];
        }
        return String(val ?? '');
      }).filter(Boolean),
    )];

    if (fkValues.length === 0) return { nodes: [], edges: [] };

    const tgtIdCol = tgtDef.idColumns[0];
    if (!tgtIdCol || !isSafeColumn(tgtIdCol) || !isUuid(tgtDef.datasetId)) {
      return { nodes: [], edges: [] };
    }

    const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
      `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${tgtIdCol}' = ANY($2::text[]) LIMIT $3`,
      [tgtDef.datasetId, fkValues, limit],
    );

    const targetNodes = rows.map((r) => rowToNode(tgtDef, r));
    const tgtById = new Map(targetNodes.map((n) => [String(n.properties[tgtIdCol] ?? ''), n]));
    const edges: UnifiedEdge[] = [];

    for (const src of sourceNodes) {
      let fkVal = src.properties[fkCol];
      if (fkVal === undefined) {
         const propDef = srcDef.properties.find(p => (p.column ?? p.name) === fkCol);
         if (propDef) fkVal = src.properties[propDef.name];
      }
      const tgt = tgtById.get(String(fkVal ?? ''));
      if (tgt) {
        const edgeId = `${edgeDef.label}|${src.id}|${tgt.id}`;
        edges.push({ id: edgeId, label: edgeDef.label, sourceId: src.id, targetId: tgt.id });
      }
    }

    return { nodes: targetNodes, edges };
  }

  // Reverse hop
  const srcIdCol = srcDef.idColumns[0];
  if (!srcIdCol || !isUuid(tgtDef.datasetId)) return { nodes: [], edges: [] };

  const srcPkValues = [...new Set(
    sourceNodes.map((n) => String(n.properties[srcIdCol] ?? '')).filter(Boolean),
  )];
  if (srcPkValues.length === 0) return { nodes: [], edges: [] };

  const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
    `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${fkCol}' = ANY($2::text[]) LIMIT $3`,
    [tgtDef.datasetId, srcPkValues, limit],
  );

  const targetNodes = rows.map((r) => rowToNode(tgtDef, r));
  const edges: UnifiedEdge[] = [];
  const srcById = new Map(sourceNodes.map((n) => [String(n.properties[srcIdCol] ?? ''), n]));

  for (const tgtNode of targetNodes) {
    let fkVal = tgtNode.properties[fkCol];
    if (fkVal === undefined) {
       const propDef = tgtDef.properties.find(p => (p.column ?? p.name) === fkCol);
       if (propDef) fkVal = tgtNode.properties[propDef.name];
    }
    const srcNode = srcById.get(String(fkVal ?? ''));
    if (srcNode) {
      const edgeId = `${edgeDef.label}|${tgtNode.id}|${srcNode.id}`;
      // In a reverse hop, tgtNode is actually the edge's source.
      edges.push({ id: edgeId, label: edgeDef.label, sourceId: tgtNode.id, targetId: srcNode.id });
    }
  }

  return { nodes: targetNodes, edges };
}
