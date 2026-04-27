// lib/graphs/ir-validator.ts
// ═══════════════════════════════════════════════════════════════════
// IR Validator — validates a GraphQueryIR against the catalog schema.
//
// This runs AFTER Zod validation (structural) and checks semantic
// correctness: labels exist, properties exist, edge connections are
// valid, filter types are compatible, etc.
// ═══════════════════════════════════════════════════════════════════

import type { GraphQueryIR } from './graph-query-ir';
import type { CompiledCatalog } from './catalog-types';

export interface IRValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate a GraphQueryIR against the compiled catalog.
 *
 * @param ir      – The Zod-validated IR
 * @param catalog – The compiled catalog to check against
 * @returns Validation result with errors and warnings
 */
export function validateIR(
  ir: GraphQueryIR,
  catalog: CompiledCatalog,
): IRValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const catalogLabelSet = new Set(catalog.nodeLabels.map(nl => nl.label));
  const catalogEdgeLabelSet = new Set(catalog.edgeLabels.map(el => el.label));
  const aliasSet = new Set<string>();

  // ── Validate nodes ────────────────────────────────────────────
  for (const node of ir.nodes) {
    // Check duplicate aliases
    if (aliasSet.has(node.alias)) {
      errors.push(`Duplicate node alias: "${node.alias}"`);
    }
    aliasSet.add(node.alias);

    // Check label exists in catalog
    if (!catalogLabelSet.has(node.label)) {
      errors.push(
        `Node "${node.alias}" references unknown label "${node.label}". ` +
        `Available: ${[...catalogLabelSet].join(', ')}`
      );
      continue;
    }

    const catalogNode = catalog.nodeLabels.find(nl => nl.label === node.label)!;

    // Check filters reference valid properties
    for (const filter of node.filters) {
      const prop = catalogNode.properties.find(p => p.name === filter.property);
      if (!prop) {
        errors.push(
          `Node "${node.alias}" filter references unknown property "${filter.property}" ` +
          `on label "${node.label}". Available: ${catalogNode.properties.map(p => p.name).join(', ')}`
        );
        continue;
      }

      // Type compatibility warnings
      if (filter.operator === 'gt' || filter.operator === 'lt' ||
          filter.operator === 'gte' || filter.operator === 'lte' ||
          filter.operator === 'between') {
        if (prop.dataType === 'string') {
          warnings.push(
            `Node "${node.alias}" uses numeric operator "${filter.operator}" ` +
            `on string property "${filter.property}". Results may be unexpected.`
          );
        }
      }
    }

    // Check datasetId matches catalog
    if (node.datasetId !== catalogNode.datasetId) {
      warnings.push(
        `Node "${node.alias}" datasetId mismatch. ` +
        `IR: "${node.datasetId}", Catalog: "${catalogNode.datasetId}"`
      );
    }
  }

  // ── Validate edges ────────────────────────────────────────────
  for (const edge of ir.edges) {
    // Check aliases don't collide with nodes
    if (aliasSet.has(edge.alias)) {
      errors.push(`Edge alias "${edge.alias}" collides with a node alias`);
    }
    aliasSet.add(edge.alias);

    // Check source/target exist
    const srcNode = ir.nodes.find(n => n.alias === edge.source);
    const tgtNode = ir.nodes.find(n => n.alias === edge.target);

    if (!srcNode) {
      errors.push(`Edge "${edge.alias}" references unknown source "${edge.source}"`);
    }
    if (!tgtNode) {
      errors.push(`Edge "${edge.alias}" references unknown target "${edge.target}"`);
    }

    // Check edge label exists in catalog (if typed)
    if (edge.label && !catalogEdgeLabelSet.has(edge.label)) {
      warnings.push(
        `Edge "${edge.alias}" references unknown edge label "${edge.label}". ` +
        `Available: ${[...catalogEdgeLabelSet].join(', ')}`
      );
    }

    // Check edge connects valid labels
    if (srcNode && tgtNode && edge.label) {
      const catalogEdge = catalog.edgeLabels.find(el =>
        el.label === edge.label &&
        ((el.sourceLabel === srcNode.label && el.targetLabel === tgtNode.label) ||
         (el.sourceLabel === tgtNode.label && el.targetLabel === srcNode.label))
      );
      if (!catalogEdge) {
        errors.push(
          `Edge "${edge.alias}" (${edge.label}) does not connect ` +
          `${srcNode.label} and ${tgtNode.label} in the schema`
        );
      }
    }
  }

  // ── Validate path ─────────────────────────────────────────────
  if (ir.path) {
    if (!ir.nodes.find(n => n.alias === ir.path!.source)) {
      errors.push(`Path source "${ir.path.source}" references unknown node alias`);
    }
    if (!ir.nodes.find(n => n.alias === ir.path!.target)) {
      errors.push(`Path target "${ir.path.target}" references unknown node alias`);
    }
    if (ir.path.minDepth > ir.path.maxDepth) {
      errors.push(`Path minDepth (${ir.path.minDepth}) > maxDepth (${ir.path.maxDepth})`);
    }

    // Path + edges = ambiguous
    if (ir.edges.length > 0) {
      warnings.push('IR has both edges and a path. Edges will be ignored by Kuzu.');
    }
  }

  // ── Validate projection ───────────────────────────────────────
  for (const ret of ir.projection.returns) {
    if (!aliasSet.has(ret)) {
      warnings.push(`Projection returns unknown alias "${ret}"`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
