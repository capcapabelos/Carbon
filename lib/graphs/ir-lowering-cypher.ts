// lib/graphs/ir-lowering-cypher.ts
// ═══════════════════════════════════════════════════════════════════
// Lowering 2: GraphQueryIR → Cypher query string
//
// Generates a valid Kuzu-compatible Cypher query from an IR.
// Used when the planner routes to `kuzu-guided`.
//
// This replaces the legacy cypher-compiler.ts which compiled
// directly from chips. Now the pipeline is: chips → IR → Cypher.
// ═══════════════════════════════════════════════════════════════════

import type { GraphQueryIR, IRFilter } from './graph-query-ir';

/**
 * Sanitize an identifier for safe use in Cypher.
 * Replaces anything that's not alphanumeric or underscore with underscore.
 */
function ident(s: string): string {
  return s.replace(/[^a-zA-Z0-9_]/g, '_');
}

/**
 * Escape a string value for Cypher single-quoted strings.
 */
function escapeVal(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Lower a GraphQueryIR into a Cypher query string.
 *
 * @param ir – The validated IR
 * @returns A Cypher query string ready for Kuzu execution
 */
export function lowerIRToCypher(ir: GraphQueryIR): string {
  // ── Variable-length path ──────────────────────────────────────
  if (ir.path) {
    return buildPathCypher(ir);
  }

  // ── Single node ───────────────────────────────────────────────
  if (ir.nodes.length === 1 && ir.edges.length === 0) {
    return buildSingleNodeCypher(ir);
  }

  // ── Chain pattern ─────────────────────────────────────────────
  return buildChainCypher(ir);
}

// ── Single node query ───────────────────────────────────────────

function buildSingleNodeCypher(ir: GraphQueryIR): string {
  const node = ir.nodes[0];
  let cypher = `MATCH (${node.alias}:${ident(node.label)})`;

  const wheres = buildWhereFragments(ir.nodes);
  if (wheres.length > 0) {
    cypher += ` WHERE ${wheres.join(' AND ')}`;
  }

  // ── Aggregations ──────────────────────────────────────────────
  if (ir.projection.aggregations.length > 0) {
    cypher += buildAggregationReturn(ir);
  } else {
    cypher += ` RETURN ${node.alias}`;
  }

  cypher += ` LIMIT ${ir.limit}`;
  return cypher;
}

// ── Variable-length path ────────────────────────────────────────

function buildPathCypher(ir: GraphQueryIR): string {
  const path = ir.path!;
  const srcNode = ir.nodes.find(n => n.alias === path.source);
  const tgtNode = ir.nodes.find(n => n.alias === path.target);

  if (!srcNode || !tgtNode) {
    throw new Error('Path references unknown node aliases');
  }

  let cypher = `MATCH path = (${srcNode.alias}:${ident(srcNode.label)})-[*${path.minDepth}..${path.maxDepth}]->(${tgtNode.alias}:${ident(tgtNode.label)})`;

  const wheres = buildWhereFragments(ir.nodes);
  if (wheres.length > 0) {
    cypher += ` WHERE ${wheres.join(' AND ')}`;
  }

  cypher += ` RETURN nodes(path) AS _nodes, relationships(path) AS _rels LIMIT ${ir.limit}`;
  return cypher;
}

// ── Chain pattern ───────────────────────────────────────────────

function buildChainCypher(ir: GraphQueryIR): string {
  // Build MATCH clause by walking nodes and edges
  let matchParts = '';

  // Map edge source/target to find the order
  const nodeOrder = ir.nodes.map(n => n.alias);
  const edgeMap = new Map(ir.edges.map(e => [`${e.source}->${e.target}`, e]));

  for (let i = 0; i < ir.nodes.length; i++) {
    const node = ir.nodes[i];
    matchParts += `(${node.alias}:${ident(node.label)})`;

    // Find edge connecting this node to the next
    if (i < ir.nodes.length - 1) {
      const nextNode = ir.nodes[i + 1];
      const edge = ir.edges.find(e =>
        (e.source === node.alias && e.target === nextNode.alias) ||
        (e.source === nextNode.alias && e.target === node.alias)
      );

      if (edge) {
        const relType = edge.label ? `:${ident(edge.label)}` : '';
        matchParts += `-[${edge.alias}${relType}]->`;
      } else {
        // Fallback: untyped edge
        matchParts += `-[r_auto_${i}]->`;
      }
    }
  }

  let cypher = `MATCH ${matchParts}`;

  const wheres = buildWhereFragments(ir.nodes);
  if (wheres.length > 0) {
    cypher += ` WHERE ${wheres.join(' AND ')}`;
  }

  // ── Aggregations ──────────────────────────────────────────────
  if (ir.projection.aggregations.length > 0) {
    cypher += buildAggregationReturn(ir);
  } else {
    const returnAliases = ir.projection.returns.join(', ');
    cypher += ` RETURN ${returnAliases}`;
  }

  cypher += ` LIMIT ${ir.limit}`;
  return cypher;
}

// ── WHERE clause builder ────────────────────────────────────────

function buildWhereFragments(nodes: GraphQueryIR['nodes']): string[] {
  const fragments: string[] = [];

  for (const node of nodes) {
    for (const filter of node.filters) {
      const fragment = lowerFilterToCypher(node.alias, filter);
      if (fragment) fragments.push(fragment);
    }
  }

  return fragments;
}

function lowerFilterToCypher(alias: string, filter: IRFilter): string | null {
  const prop = `${alias}.${ident(filter.property)}`;

  switch (filter.operator) {
    case 'eq':
      return `${prop} = '${escapeVal(String(filter.value ?? ''))}'`;
    case 'neq':
      return `${prop} <> '${escapeVal(String(filter.value ?? ''))}'`;
    case 'gt':
      return `${prop} > '${escapeVal(String(filter.value ?? ''))}'`;
    case 'lt':
      return `${prop} < '${escapeVal(String(filter.value ?? ''))}'`;
    case 'gte':
      return `${prop} >= '${escapeVal(String(filter.value ?? ''))}'`;
    case 'lte':
      return `${prop} <= '${escapeVal(String(filter.value ?? ''))}'`;
    case 'between': {
      const parts = Array.isArray(filter.value)
        ? filter.value
        : String(filter.value ?? '').split(',');
      if (parts.length !== 2) return null;
      return `${prop} >= '${escapeVal(parts[0].trim())}' AND ${prop} <= '${escapeVal(parts[1].trim())}'`;
    }
    case 'in': {
      const values = Array.isArray(filter.value)
        ? filter.value
        : String(filter.value ?? '').split(',').map(v => v.trim()).filter(Boolean);
      const quoted = values.map(v => `'${escapeVal(v)}'`).join(', ');
      return `${prop} IN [${quoted}]`;
    }
    case 'null':
      return `${prop} IS NULL`;
    case 'not_null':
      return `${prop} IS NOT NULL`;
    case 'contains':
      return `${prop} CONTAINS '${escapeVal(String(filter.value ?? ''))}'`;
    case 'regex':
      return `${prop} =~ '${escapeVal(String(filter.value ?? ''))}'`;
    default:
      return null;
  }
}

// ── Aggregation RETURN clause ───────────────────────────────────

function buildAggregationReturn(ir: GraphQueryIR): string {
  const parts: string[] = [];

  // Group-by aliases first
  for (const gb of ir.projection.groupBy) {
    parts.push(gb);
  }

  // Then aggregation expressions
  for (const agg of ir.projection.aggregations) {
    const prop = agg.property ? `${agg.over}.${ident(agg.property)}` : agg.over;

    switch (agg.fn) {
      case 'count':
        parts.push(`count(${agg.over}) AS ${ident(agg.alias)}`);
        break;
      case 'sum':
        parts.push(`sum(${prop}) AS ${ident(agg.alias)}`);
        break;
      case 'avg':
        parts.push(`avg(${prop}) AS ${ident(agg.alias)}`);
        break;
      case 'min':
        parts.push(`min(${prop}) AS ${ident(agg.alias)}`);
        break;
      case 'max':
        parts.push(`max(${prop}) AS ${ident(agg.alias)}`);
        break;
      case 'collect':
        parts.push(`collect(${prop}) AS ${ident(agg.alias)}`);
        break;
    }
  }

  return ` RETURN ${parts.join(', ')}`;
}
