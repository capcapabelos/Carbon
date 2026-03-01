// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/field-distribution.ts
//
// Workspace Action: field_distribution
// Category: transformer / analysis
// Effect: read (safe, no side effects)
//
// Analyzes the value distribution, frequency, and statistics of
// any field in any type. Works entirely from the organism's
// materialized intelligence — no raw data queries needed.
//
// Data sources:
//   - ObjectType.schemaAnalysis → full column list with stats
//   - Property nodes → key properties with uniqueness/completeness
//   - ObjectType.populationAnalysis → population context
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

/**
 * Analyze field distribution for a given type and field.
 */
export async function fieldDistribution(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;
  const fieldName = params.fieldName;
  const buckets = params.buckets || 10;

  if (!typeName || !fieldName) {
    return { success: false, summary: 'typeName and fieldName are required' };
  }

  // ── Query the ObjectType with its full schema + population analysis ──
  const typeRows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
     RETURN ot.id AS id, ot.name AS name,
            ot.totalObjects AS totalObjects,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis,
            ot.dataQualityScore AS dataQualityScore`,
    { canvasId, userId, typeName },
    'READ',
  );

  if (typeRows.length === 0) {
    return {
      success: false,
      summary: `Type "${typeName}" not found in canvas scope`,
      error: `No ObjectType named "${typeName}" is scoped to this canvas.`,
    };
  }

  const ot = typeRows[0];
  const totalObjects = toNum(ot.totalObjects);

  // ── Parse schema to find the field ──
  const schema = safeParse(ot.schemaAnalysis);
  const columns: any[] = schema.columns || schema.properties || schema.fields || [];
  const field = columns.find((c: any) =>
    c.name?.toLowerCase() === fieldName.toLowerCase()
  );

  if (!field) {
    // Field not found — list available fields
    const available = columns.map((c: any) => c.name).filter(Boolean);
    return {
      success: false,
      summary: `Field "${fieldName}" not found in ${typeName}`,
      error: `Available fields: ${available.join(', ')}`,
      data: { availableFields: available },
    };
  }

  // ── Also check Property node for richer data ──
  const propRows = await neo4jQuery<any>(
    `MATCH (p:Property {userId: $userId, parentTypeName: $typeName, name: $fieldName})
     RETURN p.uniqueness AS uniqueness, p.completeness AS completeness,
            p.dataType AS dataType, p.role AS role`,
    { userId, typeName, fieldName },
    'READ',
  );

  const propNode = propRows[0] || null;

  // ── Parse population for segment context ──
  const pop = safeParse(ot.populationAnalysis);
  const segments = pop.segments || pop.topSegments || [];

  // ── Build distribution analysis ──
  const dataType = field.type || field.dataType || propNode?.dataType || 'unknown';
  const completeness = toNum(field.completeness ?? propNode?.completeness ?? 0);
  const uniqueness = toNum(field.uniqueness ?? propNode?.uniqueness ?? 0);
  const nullable = field.nullable !== false;
  const role = field.role || propNode?.role || '';

  const nullCount = Math.round(totalObjects * (1 - completeness));
  const filledCount = totalObjects - nullCount;
  const estimatedCardinality = Math.round(filledCount * uniqueness);

  // ── Build type-specific distribution insights ──
  const isNumeric = ['number', 'integer', 'float', 'decimal', 'numeric', 'int', 'bigint', 'double'].includes(dataType.toLowerCase());
  const isDate = ['date', 'datetime', 'timestamp', 'timestamptz', 'time'].includes(dataType.toLowerCase());
  const isText = ['text', 'string', 'varchar', 'char'].includes(dataType.toLowerCase());

  // Extract any existing stats from the schema analysis
  const stats: Record<string, any> = {};
  if (field.min !== undefined) stats.min = field.min;
  if (field.max !== undefined) stats.max = field.max;
  if (field.mean !== undefined) stats.mean = field.mean;
  if (field.median !== undefined) stats.median = field.median;
  if (field.stddev !== undefined) stats.stddev = field.stddev;
  if (field.topValues) stats.topValues = field.topValues;
  if (field.distribution) stats.distribution = field.distribution;

  // ── Build classification ──
  let classification = 'unknown';
  if (uniqueness > 0.95) classification = 'identifier';
  else if (uniqueness > 0.7) classification = 'high-cardinality';
  else if (uniqueness > 0.3) classification = 'medium-cardinality';
  else if (uniqueness > 0.05) classification = 'categorical';
  else classification = 'low-cardinality';

  // ── Quality assessment ──
  const qualityFlags: string[] = [];
  if (completeness < 0.5) qualityFlags.push('critical: more than half the values are missing');
  else if (completeness < 0.8) qualityFlags.push('warning: significant null rate');
  if (uniqueness > 0.99 && role !== 'identifier' && role !== 'primary') {
    qualityFlags.push('note: near-unique values — might be an identifier');
  }
  if (uniqueness < 0.01 && totalObjects > 100) {
    qualityFlags.push('note: very low cardinality — might be a flag/boolean');
  }

  // ── Segment breakdown (if field matches segment criteria) ──
  const segmentBreakdown = segments
    .filter((s: any) => s.description?.toLowerCase().includes(fieldName.toLowerCase()))
    .map((s: any) => ({
      segment: s.name,
      count: toNum(s.count || s.estimatedCount),
      percentage: toNum(s.percentage || s.pct),
    }));

  // ── Assemble result ──
  const data = {
    typeName,
    fieldName,
    dataType,
    role,
    totalRecords: totalObjects,
    filled: filledCount,
    nulls: nullCount,
    completeness: round(completeness * 100, 1),
    uniqueness: round(uniqueness * 100, 1),
    estimatedCardinality,
    classification,
    isNumeric,
    isDate,
    isText,
    nullable,
    ...stats,
    qualityFlags,
    segmentBreakdown: segmentBreakdown.length > 0 ? segmentBreakdown : undefined,
  };

  // ── Build human summary — factual, not technical ──
  const pctComplete = round(completeness * 100, 1);
  const pctUnique = round(uniqueness * 100, 1);
  let summary = `${fieldName} in ${typeName}: ${filledCount.toLocaleString()} records have this value, ${nullCount.toLocaleString()} are missing (out of ${totalObjects.toLocaleString()} total).`;

  if (estimatedCardinality > 0) {
    summary += ` There are approximately ${estimatedCardinality.toLocaleString()} distinct values.`;
  }
  if (qualityFlags.length > 0) {
    summary += ` Note: ${qualityFlags.join('; ')}`;
  }

  // ── Ciro prompt summary — raw facts for LLM to interpret in domain language ──
  const ciroSummary = [
    `ACTION: field_distribution on "${typeName}.${fieldName}"`,
    `FACTS:`,
    `- ${totalObjects} total records in ${typeName}`,
    `- ${filledCount} have a value for ${fieldName}, ${nullCount} are missing`,
    `- Data type: ${dataType}`,
    `- ~${estimatedCardinality} distinct values out of ${filledCount} filled`,
    `- Classification: ${classification}`,
    qualityFlags.length > 0 ? `- Concerns: ${qualityFlags.join('; ')}` : null,
    segmentBreakdown.length > 0 ? `- Segments affected: ${segmentBreakdown.map((s: any) => `${s.segment}(${s.count})`).join(', ')}` : null,
    `INSTRUCTION: Explain what this means for the user's actual data. Do NOT say "completeness" or "uniqueness" — describe what ${nullCount} missing values means in their domain.`,
  ].filter(Boolean).join('\n');

  return {
    success: true,
    data,
    summary,
    ciroSummary,
    affectedCount: totalObjects,
    suggestedFollowUps: buildFollowUps(completeness, uniqueness, classification, fieldName, typeName),
  };
}

// ── Follow-up suggestions ──
function buildFollowUps(completeness: number, uniqueness: number, classification: string, field: string, type: string): string[] {
  const suggestions: string[] = [];
  if (completeness < 0.8) {
    suggestions.push(`workspace.transformer.fill_missing — Fill ${Math.round((1 - completeness) * 100)}% null values in ${field}`);
  }
  if (classification === 'categorical' || classification === 'low-cardinality') {
    suggestions.push(`workspace.transformer.cross_tabulation — Cross-tabulate ${field} with other fields`);
  }
  if (classification === 'identifier' && uniqueness < 1) {
    suggestions.push(`workspace.transformer.deduplicate — Check for duplicates using ${field}`);
  }
  suggestions.push(`workspace.transformer.completeness_audit — Full audit of all fields in ${type}`);
  return suggestions;
}

// ── Helpers ──
function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}

function round(n: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}