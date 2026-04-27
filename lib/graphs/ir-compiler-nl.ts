// lib/graphs/ir-compiler-nl.ts
// ═══════════════════════════════════════════════════════════════════
// Compiler 3: Natural Language → GraphQueryIR
//
// Uses Claude to translate a user's natural language question into
// a GraphQueryIR JSON directly (NOT raw Cypher). The IR is then
// validated against the catalog before execution.
//
// This is safer than text2cypher because:
//   1. IR is a constrained JSON schema — no SQL injection risk
//   2. Every field is validated by Zod before touching the DB
//   3. Labels and properties are cross-checked against the catalog
// ═══════════════════════════════════════════════════════════════════

import type { CompiledCatalog } from './catalog-types';
import {
  GraphQueryIRSchema,
  type GraphQueryIR,
} from './graph-query-ir';

/**
 * Build the schema context string for Claude's system prompt.
 * Describes available node labels, their properties, and relationships.
 */
function buildSchemaContext(catalog: CompiledCatalog): string {
  const nodeDescs: string[] = [];
  for (const nl of catalog.nodeLabels) {
    const props = nl.properties
      .map(p => `${p.name} (${p.dataType}${p.isId ? ', PK' : ''})`)
      .join(', ');
    nodeDescs.push(`  ${nl.label}: ${props || '(no properties)'}`);
  }

  const edgeDescs: string[] = [];
  for (const el of catalog.edgeLabels) {
    edgeDescs.push(`  ${el.sourceLabel} -[${el.label}]-> ${el.targetLabel}`);
  }

  return `
Graph database schema:

Node labels and properties:
${nodeDescs.join('\n') || '  (none)'}

Relationships:
${edgeDescs.join('\n') || '  (none)'}

Available filter operators: eq, neq, gt, lt, gte, lte, between, in, null, not_null, contains, regex
Available aggregation functions: count, sum, avg, min, max, collect
`;
}

/**
 * Build the IR example for Claude to understand the output format.
 */
function buildIRExample(): string {
  return `
Example IR for "Find people older than 30 who work at Google":
{
  "version": 1,
  "nodes": [
    {
      "alias": "n0",
      "label": "Person",
      "datasetId": "<will be filled>",
      "idColumns": ["id"],
      "properties": [],
      "filters": [{ "property": "age", "column": "age", "operator": "gt", "value": "30" }]
    },
    {
      "alias": "n1",
      "label": "Company",
      "datasetId": "<will be filled>",
      "idColumns": ["id"],
      "properties": [],
      "filters": [{ "property": "name", "column": "name", "operator": "eq", "value": "Google" }]
    }
  ],
  "edges": [
    {
      "alias": "r0",
      "label": "WORKS_AT",
      "source": "n0",
      "target": "n1",
      "direction": "forward",
      "datasetId": null,
      "fromColumn": null,
      "toColumn": null
    }
  ],
  "path": null,
  "projection": { "returns": ["n0", "r0", "n1"], "aggregations": [], "groupBy": [] },
  "limit": 30
}

IMPORTANT: For datasetId, idColumns, and properties, use EMPTY values ("<will be filled>", [], []).
I will fill them in from the catalog after you return the IR.
Only fill in: label, alias, filters, edges, path, projection, and limit.
`;
}

/**
 * Translate a natural language question into a GraphQueryIR using Claude.
 *
 * @param question – The user's natural language question
 * @param catalog  – The compiled graph catalog
 * @returns A validated GraphQueryIR with catalog metadata filled in
 */
export async function compileNLToIR(
  question: string,
  catalog: CompiledCatalog,
): Promise<{ ir: GraphQueryIR; explanation: string; confidence: 'high' | 'medium' | 'low' }> {
  const Anthropic = (await import('@anthropic-ai/sdk')).default;
  const client = new Anthropic();

  const schemaContext = buildSchemaContext(catalog);
  const irExample = buildIRExample();

  const msg = await client.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 1200,
    system: `You are a graph query expert. Given a natural language question about a graph database, produce a GraphQueryIR JSON object.

${schemaContext}
${irExample}

Respond with ONLY a JSON object:
{
  "ir": { ... the GraphQueryIR ... },
  "explanation": "Brief explanation of what the query does",
  "confidence": "high" | "medium" | "low"
}

Rules:
- Use ONLY labels that exist in the schema above.
- Use ONLY property names that exist for each label.
- For datasetId, use an empty string "". I will fill it from the catalog.
- For idColumns and properties arrays, use []. I will fill them from the catalog.
- Always include a limit (default 30, max 100).
- Do NOT include markdown code fences. Return raw JSON only.`,
    messages: [{ role: 'user', content: question.trim() }],
  });

  const text = msg.content[0].type === 'text' ? msg.content[0].text : '';
  const parsed = JSON.parse(text.trim());
  const rawIR = parsed.ir;

  // ── Enrich IR with catalog metadata ───────────────────────────
  // Claude produces skeleton nodes — fill in datasetId, idColumns, properties
  for (const node of rawIR.nodes) {
    const catalogNode = catalog.nodeLabels.find(nl => nl.label === node.label);
    if (!catalogNode) {
      throw new Error(`Claude referenced unknown label: "${node.label}"`);
    }
    node.datasetId = catalogNode.datasetId;
    node.idColumns = catalogNode.idColumns;
    node.properties = catalogNode.properties.map((p: any) => ({
      name: p.name,
      column: p.column,
      dataType: p.dataType,
      isId: p.isId,
    }));

    // Also resolve filter columns from property names
    for (const f of node.filters ?? []) {
      const prop = catalogNode.properties.find((p: any) => p.name === f.property);
      if (prop) {
        f.column = prop.column;
        f.dataType = prop.dataType;
      }
    }
  }

  // Resolve edge metadata from catalog
  for (const edge of rawIR.edges ?? []) {
    const srcNode = rawIR.nodes.find((n: any) => n.alias === edge.source);
    const tgtNode = rawIR.nodes.find((n: any) => n.alias === edge.target);
    if (!srcNode || !tgtNode) continue;

    const catalogEdge = catalog.edgeLabels.find(el => {
      const matchLabel = edge.label == null || el.label === edge.label;
      const matchFwd = el.sourceLabel === srcNode.label && el.targetLabel === tgtNode.label;
      const matchRev = el.sourceLabel === tgtNode.label && el.targetLabel === srcNode.label;
      return matchLabel && (matchFwd || matchRev);
    });

    if (catalogEdge) {
      edge.datasetId = catalogEdge.datasetId;
      edge.fromColumn = catalogEdge.fromColumn;
      edge.toColumn = catalogEdge.toColumn;
      edge.direction = catalogEdge.sourceLabel === srcNode.label ? 'forward' : 'reverse';
    }
  }

  // Validate the enriched IR
  const validatedIR = GraphQueryIRSchema.parse(rawIR);

  return {
    ir: validatedIR,
    explanation: parsed.explanation || '',
    confidence: parsed.confidence || 'medium',
  };
}
