// lib/graphs/ir-compiler-chips.ts
// ═══════════════════════════════════════════════════════════════════
// Compiles ExplorerSearch chip array → GraphQueryIR.
// ═══════════════════════════════════════════════════════════════════

import type { QueryChip, QueryNodeChip, QueryEdgeLabel } from './query-types';
import {
  GraphQueryIRSchema,
  type GraphQueryIR,
  type IRNode,
  type IREdge,
  type IRFilter,
  type FilterOperator,
} from './graph-query-ir';

/**
 * Compile a chip array + edge label definitions into a GraphQueryIR.
 *
 * @param chips      – The chip array from the frontend (node/rel/path)
 * @param edgeLabels – All edge label definitions from the compiled schema
 * @param limit      – Max results (default 30)
 * @returns A Zod-validated GraphQueryIR
 * @throws ZodError if the produced IR is structurally invalid
 */
export function compileChipsToIR(
  chips: QueryChip[],
  edgeLabels: QueryEdgeLabel[],
  limit = 30,
): GraphQueryIR {
  const nodeChips: QueryNodeChip[] = [];
  const irNodes: IRNode[] = [];
  const irEdges: IREdge[] = [];
  let pathSpec: GraphQueryIR['path'] = null;

  // ── Pass 1: extract nodes & build IR nodes ────────────────────
  let nodeIdx = 0;
  for (const chip of chips) {
    if (chip.kind === 'node') {
      const alias = `n${nodeIdx}`;
      const filters: IRFilter[] = [];

      if (chip.filter) {
        // Determine operator from the filter.
        // Legacy chips only have column/value — default to smart detection.
        const operator = detectOperator(chip);
        let parsedValue: string | string[] | undefined = chip.filter.value;
        
        if (operator === 'between') {
          parsedValue = chip.filter.value.split(',').map(v => v.trim());
        } else if (operator === 'in') {
          parsedValue = chip.filter.value.split(',').map(v => v.trim()).filter(Boolean);
        } else if (operator === 'null' || operator === 'not_null') {
          parsedValue = undefined;
        }

        filters.push({
          property: chip.filter.propName,
          column: chip.filter.column,
          operator,
          value: parsedValue,
          dataType: chip.properties.find(p => p.column === chip.filter!.column)?.dataType,
        });
      }

      irNodes.push({
        alias,
        label: chip.label,
        datasetId: chip.datasetId,
        idColumns: chip.idColumns,
        properties: chip.properties,
        filters,
      });

      nodeChips.push(chip);
      nodeIdx++;
    }
  }

  // ── Pass 2: extract edges & path ──────────────────────────────
  let prevNodeLabel: string | null = null;
  let prevNodeIdx = -1;
  let edgeIdx = 0;

  for (const chip of chips) {
    if (chip.kind === 'node') {
      prevNodeLabel = chip.label;
      prevNodeIdx++;
      continue;
    }

    if (chip.kind === 'path') {
      // Variable-length path: source is last node before path,
      // target is the node after path.
      const srcAlias = `n${prevNodeIdx}`;
      const tgtIdx = prevNodeIdx + 1;
      const tgtAlias = `n${tgtIdx}`;
      pathSpec = {
        source: srcAlias,
        target: tgtAlias,
        minDepth: chip.minDepth,
        maxDepth: chip.maxDepth,
      };
      continue;
    }

    if (chip.kind === 'rel') {
      if (prevNodeLabel === null) continue;

      // Find the next node chip after this rel
      const relPos = chips.indexOf(chip);
      const nextNode = chips.slice(relPos + 1).find(c => c.kind === 'node') as QueryNodeChip | undefined;
      if (!nextNode) continue;

      const srcAlias = `n${prevNodeIdx}`;
      const tgtAlias = `n${prevNodeIdx + 1}`;

      // Resolve the edge definition from the schema
      const resolved = resolveEdge(edgeLabels, chip.label, prevNodeLabel, nextNode.label);

      irEdges.push({
        alias: `r${edgeIdx}`,
        label: chip.label,
        source: srcAlias,
        target: tgtAlias,
        direction: resolved
          ? (resolved.sourceLabel === prevNodeLabel ? 'forward' : 'reverse')
          : 'forward',
        datasetId: resolved?.datasetId ?? null,
        fromColumn: resolved?.fromColumn ?? null,
        toColumn: resolved?.toColumn ?? null,
      });

      edgeIdx++;
    }
  }

  // ── Build projection ──────────────────────────────────────────
  const returns: string[] = [];
  for (const n of irNodes) returns.push(n.alias);
  for (const e of irEdges) returns.push(e.alias);

  const ir: GraphQueryIR = {
    version: 1,
    nodes: irNodes,
    edges: irEdges,
    path: pathSpec,
    projection: {
      returns,
      aggregations: [],
      groupBy: [],
    },
    limit: Math.min(Math.max(limit, 1), 500),
  };

  // Validate with Zod — throws on structural issues
  return GraphQueryIRSchema.parse(ir);
}

// ── Helpers ────────────────────────────────────────────────────

/**
 * Detect the best filter operator for a chip based on its property type.
 *
 * Rules:
 *   - ID columns           → `eq`  (exact match)
 *   - number/boolean/date  → `eq`  (exact match, not substring)
 *   - string (default)     → `contains` (ILIKE substring)
 *
 * Future: The frontend will pass an explicit operator field. When present,
 * we respect it. This function handles backward compatibility.
 */
function detectOperator(chip: QueryNodeChip): FilterOperator {
  if (!chip.filter) return 'contains';

  // If the frontend already passes an operator, use it
  const explicitOp = (chip.filter as any).operator;
  if (explicitOp && typeof explicitOp === 'string') {
    return explicitOp as FilterOperator;
  }

  // Auto-detect from property metadata
  const propDef = chip.properties.find(p => p.column === chip.filter!.column);
  if (!propDef) return 'contains';

  if (propDef.isId) return 'eq';
  if (['number', 'boolean', 'date', 'integer', 'float'].includes(propDef.dataType)) return 'eq';

  return 'contains';
}

/**
 * Find an edge definition matching a relationship between two node labels.
 *
 * Handles:
 *   - Typed relationship (relLabel = "EATS")
 *   - "Any" relationship (relLabel = null) → resolves if exactly 1 candidate
 *   - Both directions (forward or reverse)
 */
function resolveEdge(
  edgeLabels: QueryEdgeLabel[],
  relLabel: string | null,
  srcLabel: string,
  tgtLabel: string,
): QueryEdgeLabel | null {
  const candidates = edgeLabels.filter(el => {
    const matchLabel = relLabel == null || el.label === relLabel;
    const matchForward = el.sourceLabel === srcLabel && el.targetLabel === tgtLabel;
    const matchReverse = el.sourceLabel === tgtLabel && el.targetLabel === srcLabel;
    return matchLabel && (matchForward || matchReverse);
  });

  if (candidates.length === 1) return candidates[0];

  if (relLabel && candidates.length > 1) {
    const exact = candidates.find(
      el => el.sourceLabel === srcLabel && el.targetLabel === tgtLabel,
    );
    if (exact) return exact;
  }

  return null;
}
