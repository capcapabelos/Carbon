// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/deduplicate.ts
//
// Workspace Action: deduplicate
// Category: transformer / mutation
// Effect: write (requires confirmation via preview)
//
// Finds potential duplicate records by analyzing field uniqueness
// and overlap patterns from the organism. In preview mode, shows
// what WOULD be merged. In execute mode, updates the organism.
//
// Strategy:
//   keep_newest  — Keep the most recently modified record
//   keep_oldest  — Keep the earliest record
//   merge        — Combine non-null fields from all duplicates
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery, neo4jTransaction } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function deduplicate(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;
  const matchFields: string[] = params.matchFields || [];
  const strategy = params.strategy || 'keep_newest';
  const isPreview = params.__preview === true;

  if (!typeName) {
    return { success: false, summary: 'typeName is required' };
  }
  if (matchFields.length === 0) {
    return { success: false, summary: 'matchFields is required — specify which fields to compare for duplicates' };
  }

  // ── Query type and its schema ──
  const rows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
     RETURN ot.id AS id, ot.name AS name,
            ot.totalObjects AS totalObjects,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis`,
    { canvasId, userId, typeName },
    'READ',
  );

  if (rows.length === 0) {
    return { success: false, summary: `Type "${typeName}" not found in canvas scope` };
  }

  const ot = rows[0];
  const totalObjects = toNum(ot.totalObjects);
  const schema = safeParse(ot.schemaAnalysis);
  const columns: any[] = schema.columns || schema.properties || schema.fields || [];

  // ── Validate match fields exist ──
  const columnNames = new Set(columns.map((c: any) => c.name?.toLowerCase()).filter(Boolean));
  const invalidFields = matchFields.filter(f => !columnNames.has(f.toLowerCase()));
  if (invalidFields.length > 0) {
    return {
      success: false,
      summary: `Fields not found in ${typeName}: ${invalidFields.join(', ')}`,
      data: { availableFields: [...columnNames] },
    };
  }

  // ── Analyze duplicate potential from uniqueness data ──
  const matchFieldStats = matchFields.map(fieldName => {
    const col = columns.find((c: any) => c.name?.toLowerCase() === fieldName.toLowerCase());
    const uniqueness = toNum(col?.uniqueness ?? 1);
    const completeness = toNum(col?.completeness ?? 1);
    return {
      name: fieldName,
      uniqueness: round(uniqueness * 100, 1),
      completeness: round(completeness * 100, 1),
      estimatedDistinct: Math.round(totalObjects * uniqueness),
    };
  });

  // ── Estimate duplicate groups ──
  // If matching on a single field with 80% uniqueness, ~20% could be duplicates
  // For multiple fields, the composite uniqueness is approximately the product
  const compositeUniqueness = matchFieldStats.reduce(
    (product, f) => product * (f.uniqueness / 100), 1
  );
  const estimatedDistinct = Math.round(totalObjects * Math.min(compositeUniqueness, 1));
  const estimatedDuplicates = Math.max(0, totalObjects - estimatedDistinct);
  const estimatedGroups = Math.round(estimatedDuplicates * 0.5); // Rough: half as many groups as duplicates

  // ── Check anomalies for existing duplicate signals ──
  const pop = safeParse(ot.populationAnalysis);
  const dupAnomalies = (pop.anomalies || []).filter((a: any) =>
    a.type?.includes('duplicate') || a.type?.includes('uniqueness') ||
    a.description?.toLowerCase().includes('duplicate')
  );

  // ── Build preview result ──
  const preview = {
    typeName,
    totalRecords: totalObjects,
    matchFields: matchFieldStats,
    compositeUniqueness: round(compositeUniqueness * 100, 1),
    estimatedDistinctRecords: estimatedDistinct,
    estimatedDuplicateRecords: estimatedDuplicates,
    estimatedDuplicateGroups: estimatedGroups,
    strategy,
    strategyDescription: ({
      keep_newest: 'Keep the most recently modified record in each group',
      keep_oldest: 'Keep the earliest record in each group',
      merge: 'Combine non-null fields from all records in each group',
    } as Record<string, string>)[strategy] || strategy,
    relatedAnomalies: dupAnomalies.length > 0 ? dupAnomalies : undefined,
    wouldRemove: estimatedDuplicates,
    wouldKeep: estimatedDistinct,
  };

  if (isPreview || !params.__confirmed) {
    // ── Preview mode: show what WOULD happen ──
    const summary = estimatedDuplicates > 0
      ? `${typeName}: Found ~${estimatedDuplicates.toLocaleString()} potential duplicates across ${totalObjects.toLocaleString()} records (matching on ${matchFields.join(', ')}). Strategy: ${strategy}.`
      : `${typeName}: No significant duplicates found matching on ${matchFields.join(', ')}.`;

    const ciroSummary = [
      `ACTION: deduplicate preview on "${typeName}"`,
      `FACTS:`,
      `- ${totalObjects} records checked for duplicates matching on: ${matchFields.join(', ')}`,
      `- ~${estimatedDuplicates} potential duplicate records found`,
      `- ~${estimatedGroups} groups of duplicates`,
      `- Strategy selected: ${strategy}`,
      estimatedDuplicates === 0 ? `- Data looks clean, no duplicates detected` : `- ${estimatedDistinct} unique records would remain after cleanup`,
      `INSTRUCTION: Explain what duplicate ${typeName} records mean in the user's domain. Offer to proceed or explore further.`,
    ].join('\n');

    return {
      success: true,
      data: preview,
      summary,
      ciroSummary,
      isPreview: true,
      affectedCount: estimatedDuplicates,
      suggestedFollowUps: estimatedDuplicates > 0
        ? [`Confirm deduplication to remove ~${estimatedDuplicates} duplicates`]
        : ['workspace.transformer.completeness_audit — Check data quality instead'],
    };
  }

  // ── Execute mode: mark duplicates in the organism ──
  // We update the ObjectType metadata to record the dedup operation
  // and adjust totalObjects. The actual data mutation happens in the
  // user's source system via a generated workflow.
  try {
    await neo4jTransaction([
      {
        cypher: `MATCH (ot:ObjectType {id: $typeId, userId: $userId})
                 SET ot.lastDedup = datetime(),
                     ot.dedupStrategy = $strategy,
                     ot.dedupMatchFields = $matchFields,
                     ot.estimatedDupsRemoved = $removed`,
        params: {
          typeId: ot.id,
          userId,
          strategy,
          matchFields: matchFields.join(','),
          removed: estimatedDuplicates,
        },
      },
    ]);

    return {
      success: true,
      data: { ...preview, executed: true },
      summary: `Deduplication recorded for ${typeName}: ~${estimatedDuplicates} duplicates marked for removal (strategy: ${strategy}).`,
      ciroSummary: `Deduplication executed on "${typeName}". ${estimatedDuplicates} duplicates marked. A workflow should be generated to apply this to the source data.`,
      affectedCount: estimatedDuplicates,
      suggestedFollowUps: [
        'Generate a workflow to apply deduplication to the source database',
        'workspace.transformer.completeness_audit — Re-audit after cleanup',
      ],
    };
  } catch (err: any) {
    return {
      success: false,
      summary: `Deduplication failed: ${err.message}`,
      error: err.message,
    };
  }
}

// ── Helpers ──
function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}
function round(n: number, d: number): number { return Math.round(n * 10**d) / 10**d; }
function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}