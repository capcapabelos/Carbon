// lib/graphs/enhance-with-ai.ts
// ════════════════════════════════════════════════════════════════════
// AI enhancement layer for schema-generated graphs.
//
// Takes the deterministic output of `generateGraphFromSchema` and
// enriches it with a single Sonnet call that:
//   • Improves relationship labels (semantic, not just suffix stripping)
//   • Infers cardinality (1:1, 1:N, N:M)
//   • Corrects node type classification (multi-language aware)
//   • Suggests missing relationships the heuristics missed
//
// Design:
//   • Non-destructive: returns a patch, caller applies it
//   • Graceful degradation: if the AI call fails, the base graph
//     is fully functional — AI is a polish layer, not a dependency
//   • Single call: schema summary → Sonnet → structured JSON patch
// ════════════════════════════════════════════════════════════════════

import Anthropic from '@anthropic-ai/sdk';
import type { GenerateOutput, DatasetForGenerator } from './generate-from-schema';

// ── Patch shape ─────────────────────────────────────────────────
// The AI returns an array of surgical edits. The caller matches by
// id and applies only the fields present.

export interface AiNodePatch {
  id: string;
  /** Improved display label (e.g., "Customers" → "Clientes") */
  label?: string;
  /** Corrected canvas type */
  type?: string;
}

export interface AiEdgePatch {
  id: string;
  /** Semantic relationship label (e.g., "SHIPS_FROM") */
  label?: string;
  /** Inferred cardinality */
  cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M';
}

export interface AiNewEdge {
  /** Suggested source node id */
  source: string;
  /** Suggested target node id */
  target: string;
  /** Relationship label */
  label: string;
  /** Inferred cardinality */
  cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M';
}

export interface AiEnhancement {
  nodePatch: AiNodePatch[];
  edgePatch: AiEdgePatch[];
  newEdges: AiNewEdge[];
}

// ── Build the prompt ────────────────────────────────────────────
// We send a compact schema summary (tables, columns, FKs, existing
// edges) so Sonnet has full context without token bloat.

function buildSchemaSummary(
  datasets: DatasetForGenerator[],
  graph: GenerateOutput,
): string {
  const tables = datasets.map((ds) => {
    const cols = (ds.schema || [])
      .map((c) => {
        const flags: string[] = [];
        if (c.isPrimaryKey) flags.push('PK');
        if (c.nullable === false) flags.push('NOT NULL');
        return `    ${c.name} ${c.type || 'text'}${flags.length ? ' [' + flags.join(', ') + ']' : ''}`;
      })
      .join('\n');
    const fks = (ds.foreign_keys || [])
      .map((fk) => `    FK ${fk.column} → ${fk.refTable}(${fk.refColumn})`)
      .join('\n');
    return `  TABLE ${ds.name}${ds.display_name ? ` (display: "${ds.display_name}")` : ''}\n${cols}${fks ? '\n' + fks : ''}`;
  });

  const nodes = graph.nodes.map(
    (n) => `  NODE ${n.id} label="${n.label}" type="${n.type}"`,
  );
  const edges = graph.edges.map(
    (e) => `  EDGE ${e.id} ${e.source} → ${e.target} label="${e.attrs?.label || ''}"`,
  );

  return [
    'SCHEMA:',
    ...tables,
    '',
    'GENERATED GRAPH:',
    ...nodes,
    '',
    'GENERATED EDGES:',
    ...edges,
  ].join('\n');
}

const SYSTEM_PROMPT = `You are a graph data modeling expert. You receive a database schema and a deterministic graph generated from it. Your job is to ENHANCE the graph with semantic intelligence.

Return a JSON object with exactly this structure:
{
  "nodePatch": [{ "id": "...", "label": "...", "type": "..." }],
  "edgePatch": [{ "id": "...", "label": "...", "cardinality": "1:N" }],
  "newEdges": [{ "source": "...", "target": "...", "label": "...", "cardinality": "1:N" }]
}

Rules:
- nodePatch: only include nodes where you have a BETTER label or type. Don't echo back what's already correct.
- edgePatch: improve relationship labels to be semantic (e.g., "CUSTOMER" → "PLACED_BY", "FULFILLMENT_CENTER" → "SHIPS_FROM"). Add cardinality (1:1, 1:N, N:1, N:M).
- newEdges: suggest relationships the generator MISSED (no formal FK). Only suggest high-confidence ones. Use existing node IDs.
- Valid node types: part, manufacturer, warehouse, customer, supplier, region, category, tag
- Relationship labels should be UPPER_SNAKE_CASE, verb-based when possible (HAS, BELONGS_TO, SHIPS_FROM, etc.)
- Cardinality is from source perspective: 1:N means one source has many targets
- Be concise. Omit empty arrays. Only include what you'd change.
- Return ONLY valid JSON, no markdown, no explanation.`;

// ── Main function ───────────────────────────────────────────────

export async function enhanceGraphWithAI(
  datasets: DatasetForGenerator[],
  graph: GenerateOutput,
  options?: { signal?: AbortSignal },
): Promise<AiEnhancement> {
  const anthropic = new Anthropic();
  const summary = buildSchemaSummary(datasets, graph);

  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Enhance this graph:\n\n${summary}`,
      },
    ],
  });

  // Extract text content from the response.
  const text = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');

  // Parse the JSON — defensive, never throws to caller.
  try {
    const parsed = JSON.parse(text) as Partial<AiEnhancement>;
    return {
      nodePatch: Array.isArray(parsed.nodePatch) ? parsed.nodePatch : [],
      edgePatch: Array.isArray(parsed.edgePatch) ? parsed.edgePatch : [],
      newEdges: Array.isArray(parsed.newEdges) ? parsed.newEdges : [],
    };
  } catch {
    console.warn('[enhance-with-ai] Failed to parse AI response:', text.slice(0, 200));
    return { nodePatch: [], edgePatch: [], newEdges: [] };
  }
}

// ── Apply patch ─────────────────────────────────────────────────
// Merges AI enhancements into the generated graph. Pure function,
// returns a new output — never mutates the input.

export function applyAiEnhancement(
  graph: GenerateOutput,
  patch: AiEnhancement,
): GenerateOutput {
  // Build lookup maps for O(1) patching.
  const nodePatchMap = new Map(patch.nodePatch.map((p) => [p.id, p]));
  const edgePatchMap = new Map(patch.edgePatch.map((p) => [p.id, p]));

  const nodes = graph.nodes.map((n) => {
    const p = nodePatchMap.get(n.id);
    if (!p) return n;
    return {
      ...n,
      ...(p.label !== undefined ? { label: p.label } : {}),
      ...(p.type !== undefined ? { type: p.type } : {}),
    };
  });

  const edges = graph.edges.map((e) => {
    const p = edgePatchMap.get(e.id);
    if (!p) return e;
    const attrs = { ...(e.attrs || {}) };
    if (p.label !== undefined) attrs.label = p.label;
    if (p.cardinality !== undefined) attrs.cardinality = p.cardinality;
    return { ...e, attrs };
  });

  // Append new edges suggested by AI.
  // Each edge inherits datasetId from the source node (the table
  // where the implicit FK column would live). This ensures every
  // edge has a dataset bound — required by the canvas validator.
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  for (const ne of patch.newEdges) {
    if (!nodeMap.has(ne.source) || !nodeMap.has(ne.target)) continue;
    const sourceNode = nodeMap.get(ne.source)!;
    const sourceDatasetId = (sourceNode.attrs?.datasetId as string) || null;
    const edgeId = `gen-ai-${ne.source}-${ne.target}-${Date.now()}`;
    edges.push({
      id: edgeId,
      source: ne.source,
      target: ne.target,
      type: 'has_part',
      attrs: {
        label: ne.label,
        datasetId: sourceDatasetId,
        inferred: true,
        aiSuggested: true,
        properties: [],
        constraints: [],
        indexes: [],
        nodeMapping: { fromColumn: null, toColumn: null },
        ...(ne.cardinality ? { cardinality: ne.cardinality } : {}),
      },
    });
  }

  return {
    nodes,
    edges,
    stats: {
      ...graph.stats,
      // Surface AI additions in stats.
      edgesFromSoftFks:
        graph.stats.edgesFromSoftFks + patch.newEdges.length,
    },
  };
}
