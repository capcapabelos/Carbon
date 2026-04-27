// lib/graphs/ir-compiler-cypher.ts
// ═══════════════════════════════════════════════════════════════════
// Compiler 2: Cypher string → GraphQueryIR
//
// Lightweight regex-based parser that extracts the essential structure
// from a Cypher MATCH/WHERE/RETURN query. This is NOT a full Cypher
// parser — it handles the subset that our system generates and that
// users typically write in the manual Cypher box.
//
// Supported patterns:
//   MATCH (n0:Label)-[r0:REL]->(n1:Label) WHERE ... RETURN ... LIMIT n
//   MATCH path = (n0:Label)-[*1..3]->(n1:Label) RETURN nodes(path), ...
//   MATCH (n0:Label) WHERE n0.prop CONTAINS 'val' RETURN n0 LIMIT 30
// ═══════════════════════════════════════════════════════════════════

import type { CompiledCatalog, CompiledNodeLabel } from './catalog-types';
import {
  GraphQueryIRSchema,
  type GraphQueryIR,
  type IRNode,
  type IREdge,
  type IRFilter,
  type FilterOperator,
} from './graph-query-ir';

/**
 * Parse a Cypher query string into a GraphQueryIR.
 *
 * @param cypher  – The Cypher query string
 * @param catalog – The compiled catalog (for resolving dataset IDs, properties, etc.)
 * @returns A Zod-validated GraphQueryIR
 * @throws Error if the Cypher cannot be parsed or references unknown labels
 */
export function compileCypherToIR(
  cypher: string,
  catalog: CompiledCatalog,
): GraphQueryIR {
  const normalized = cypher.trim();

  // ── Extract MATCH clause ──────────────────────────────────────
  const matchRe = /MATCH\s+(.*?)(?:\s+WHERE|\s+RETURN)/is;
  const matchMatch = normalized.match(matchRe);
  if (!matchMatch) {
    throw new Error('Cannot parse Cypher: no MATCH clause found');
  }
  const matchClause = matchMatch[1].trim();

  // ── Check for variable-length path ────────────────────────────
  const pathRe = /path\s*=\s*\((\w+):(\w+)\)\s*-\[\*(\d+)\.\.(\d+)\]\s*->\s*\((\w+):(\w+)\)/i;
  const pathMatch = matchClause.match(pathRe);

  // ── Extract nodes and edges from MATCH pattern ────────────────
  // Pattern: (alias:Label)-[rAlias:REL]->(alias:Label)
  const nodeRe = /\((\w+):(\w+)\)/g;
  const edgeRe = /-\[(\w+)(?::(\w+))?\]->/g;

  const nodeMatches = [...matchClause.matchAll(nodeRe)];
  const edgeMatches = [...matchClause.matchAll(edgeRe)];

  // ── Extract WHERE clause ──────────────────────────────────────
  const whereRe = /WHERE\s+(.*?)(?:\s+RETURN)/is;
  const whereMatch = normalized.match(whereRe);
  const whereClause = whereMatch ? whereMatch[1].trim() : '';

  // ── Parse WHERE conditions ────────────────────────────────────
  const conditions = parseWhereConditions(whereClause);

  // ── Extract LIMIT ─────────────────────────────────────────────
  const limitRe = /LIMIT\s+(\d+)/i;
  const limitMatch = normalized.match(limitRe);
  const limit = limitMatch ? Math.min(parseInt(limitMatch[1], 10), 500) : 30;

  // ── Build IR nodes ────────────────────────────────────────────
  const irNodes: IRNode[] = [];
  const aliasToLabel = new Map<string, string>();

  for (const nm of nodeMatches) {
    const alias = nm[1];
    const label = nm[2];
    aliasToLabel.set(alias, label);

    const catalogNode = catalog.nodeLabels.find(nl => nl.label === label);
    if (!catalogNode) {
      throw new Error(`Unknown node label in Cypher: "${label}". Available: ${catalog.nodeLabels.map(n => n.label).join(', ')}`);
    }

    // Collect filters that reference this alias
    const filters: IRFilter[] = conditions
      .filter(c => c.alias === alias)
      .map(c => ({
        property: c.property,
        column: resolveColumn(catalogNode, c.property),
        operator: c.operator,
        value: c.value,
        dataType: catalogNode.properties.find(p => p.name === c.property)?.dataType,
      }));

    irNodes.push({
      alias,
      label,
      datasetId: catalogNode.datasetId,
      idColumns: catalogNode.idColumns,
      properties: catalogNode.properties.map(p => ({
        name: p.name,
        column: p.column,
        dataType: p.dataType,
        isId: p.isId,
      })),
      filters,
    });
  }

  // ── Build IR edges ────────────────────────────────────────────
  const irEdges: IREdge[] = [];
  for (let i = 0; i < edgeMatches.length; i++) {
    const em = edgeMatches[i];
    const alias = em[1];
    const label = em[2] || null;

    // Edges connect consecutive nodes
    const srcNode = irNodes[i];
    const tgtNode = irNodes[i + 1];
    if (!srcNode || !tgtNode) continue;

    // Resolve edge metadata from catalog
    const catalogEdge = catalog.edgeLabels.find(el => {
      const matchLabel = label == null || el.label === label;
      const matchForward = el.sourceLabel === srcNode.label && el.targetLabel === tgtNode.label;
      const matchReverse = el.sourceLabel === tgtNode.label && el.targetLabel === srcNode.label;
      return matchLabel && (matchForward || matchReverse);
    });

    irEdges.push({
      alias,
      label,
      source: srcNode.alias,
      target: tgtNode.alias,
      direction: catalogEdge
        ? (catalogEdge.sourceLabel === srcNode.label ? 'forward' : 'reverse')
        : 'forward',
      datasetId: catalogEdge?.datasetId ?? null,
      fromColumn: catalogEdge?.fromColumn ?? null,
      toColumn: catalogEdge?.toColumn ?? null,
    });
  }

  // ── Build path spec ───────────────────────────────────────────
  let pathSpec: GraphQueryIR['path'] = null;
  if (pathMatch) {
    pathSpec = {
      source: pathMatch[1],
      target: pathMatch[5],
      minDepth: parseInt(pathMatch[3], 10),
      maxDepth: parseInt(pathMatch[4], 10),
    };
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
    limit,
  };

  return GraphQueryIRSchema.parse(ir);
}

// ── WHERE condition parser ──────────────────────────────────────

interface ParsedCondition {
  alias: string;
  property: string;
  operator: FilterOperator;
  value: string;
}

/**
 * Parse a WHERE clause into structured conditions.
 *
 * Supports:
 *   n0.prop CONTAINS 'val'
 *   n0.prop = 'val'
 *   n0.prop <> 'val'
 *   n0.prop > 'val'
 *   n0.prop < 'val'
 *   n0.prop >= 'val'
 *   n0.prop <= 'val'
 *   n0.prop IS NULL
 *   n0.prop IS NOT NULL
 *   n0.prop =~ 'regex'
 *   n0.prop IN ['a', 'b']
 */
function parseWhereConditions(whereClause: string): ParsedCondition[] {
  if (!whereClause) return [];

  const conditions: ParsedCondition[] = [];

  // Split on AND (simple — doesn't handle nested parens)
  const parts = whereClause.split(/\s+AND\s+/i);

  for (const part of parts) {
    const trimmed = part.trim();

    // IS NOT NULL
    const notNullRe = /(\w+)\.(\w+)\s+IS\s+NOT\s+NULL/i;
    const notNullMatch = trimmed.match(notNullRe);
    if (notNullMatch) {
      conditions.push({ alias: notNullMatch[1], property: notNullMatch[2], operator: 'not_null', value: '' });
      continue;
    }

    // IS NULL
    const nullRe = /(\w+)\.(\w+)\s+IS\s+NULL/i;
    const nullMatch = trimmed.match(nullRe);
    if (nullMatch) {
      conditions.push({ alias: nullMatch[1], property: nullMatch[2], operator: 'null', value: '' });
      continue;
    }

    // CONTAINS
    const containsRe = /(\w+)\.(\w+)\s+CONTAINS\s+'((?:[^'\\]|\\.)*)'/i;
    const containsMatch = trimmed.match(containsRe);
    if (containsMatch) {
      conditions.push({ alias: containsMatch[1], property: containsMatch[2], operator: 'contains', value: unescapeCypher(containsMatch[3]) });
      continue;
    }

    // Regex =~
    const regexRe = /(\w+)\.(\w+)\s+=~\s+'((?:[^'\\]|\\.)*)'/i;
    const regexMatch = trimmed.match(regexRe);
    if (regexMatch) {
      conditions.push({ alias: regexMatch[1], property: regexMatch[2], operator: 'regex', value: unescapeCypher(regexMatch[3]) });
      continue;
    }

    // Comparison: >=, <=, <>, =, >, <
    const compRe = /(\w+)\.(\w+)\s*(>=|<=|<>|!=|=|>|<)\s*'((?:[^'\\]|\\.)*)'/i;
    const compMatch = trimmed.match(compRe);
    if (compMatch) {
      const opMap: Record<string, FilterOperator> = {
        '=': 'eq', '<>': 'neq', '!=': 'neq',
        '>': 'gt', '<': 'lt', '>=': 'gte', '<=': 'lte',
      };
      conditions.push({
        alias: compMatch[1],
        property: compMatch[2],
        operator: opMap[compMatch[3]] ?? 'eq',
        value: unescapeCypher(compMatch[4]),
      });
      continue;
    }

    // IN [...] — basic parse
    const inRe = /(\w+)\.(\w+)\s+IN\s+\[([^\]]*)\]/i;
    const inMatch = trimmed.match(inRe);
    if (inMatch) {
      const values = inMatch[3]
        .split(',')
        .map(v => v.trim().replace(/^'|'$/g, ''))
        .filter(Boolean);
      conditions.push({
        alias: inMatch[1],
        property: inMatch[2],
        operator: 'in',
        value: values.join(','),
      });
    }
  }

  return conditions;
}

function unescapeCypher(s: string): string {
  return s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
}

function resolveColumn(catalogNode: CompiledNodeLabel, propName: string): string {
  const prop = catalogNode.properties.find(p => p.name === propName);
  return prop?.column ?? propName;
}
