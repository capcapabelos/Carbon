// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/completeness-audit.ts
//
// Workspace Action: completeness_audit
// Category: transformer / analysis
// Effect: read (safe, no side effects)
//
// Audits data completeness across ALL fields of a type.
// Returns per-field null rate, quality score, patterns, and
// actionable recommendations. Uses the organism's schemaAnalysis
// for the full column inventory.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function completenessAudit(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;

  if (!typeName) {
    return { success: false, summary: 'typeName is required' };
  }

  // ── Query ObjectType with full schema + data quality ──
  const rows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
     RETURN ot.id AS id, ot.name AS name,
            ot.totalObjects AS totalObjects,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis,
            ot.dataQualityScore AS dataQualityScore,
            ot.healthScore AS healthScore`,
    { canvasId, userId, typeName },
    'READ',
  );

  if (rows.length === 0) {
    return { success: false, summary: `Type "${typeName}" not found in canvas scope` };
  }

  const ot = rows[0];
  const totalObjects = toNum(ot.totalObjects);

  // ── Parse full column list from schemaAnalysis ──
  const schema = safeParse(ot.schemaAnalysis);
  const columns: any[] = schema.columns || schema.properties || schema.fields || [];

  if (columns.length === 0) {
    return {
      success: false,
      summary: `No schema columns found for "${typeName}". The organism may not have analyzed this type yet.`,
    };
  }

  // ── Also get Property nodes for enrichment ──
  const propRows = await neo4jQuery<any>(
    `MATCH (p:Property {userId: $userId, parentTypeName: $typeName})
     RETURN p.name AS name, p.completeness AS completeness,
            p.uniqueness AS uniqueness, p.dataType AS dataType, p.role AS role`,
    { userId, typeName },
    'READ',
  );
  const propMap = new Map(propRows.map((p: any) => [p.name?.toLowerCase(), p]));

  // ── Analyze each field ──
  const fieldAudits: FieldAudit[] = columns.map((col: any) => {
    const propNode = propMap.get(col.name?.toLowerCase());
    const completeness = toNum(col.completeness ?? propNode?.completeness ?? 1);
    const uniqueness = toNum(col.uniqueness ?? propNode?.uniqueness ?? 0);
    const dataType = col.type || col.dataType || propNode?.dataType || 'unknown';
    const role = col.role || propNode?.role || '';
    const nullCount = Math.round(totalObjects * (1 - completeness));

    // Severity classification
    let severity: 'ok' | 'warning' | 'critical' = 'ok';
    if (completeness < 0.5) severity = 'critical';
    else if (completeness < 0.8) severity = 'warning';

    // Suggestion
    let suggestion = '';
    if (severity === 'critical') {
      suggestion = `Critical gap: ${Math.round((1 - completeness) * 100)}% null. Consider fill_missing or investigate data source.`;
    } else if (severity === 'warning') {
      suggestion = `${Math.round((1 - completeness) * 100)}% null values. May need attention depending on field importance.`;
    }

    return {
      name: col.name,
      dataType,
      role,
      completeness: round(completeness * 100, 1),
      uniqueness: round(uniqueness * 100, 1),
      nullCount,
      severity,
      suggestion,
    };
  });

  // ── Sort: worst first ──
  fieldAudits.sort((a, b) => a.completeness - b.completeness);

  // ── Compute overall scores ──
  const avgCompleteness = fieldAudits.reduce((sum, f) => sum + f.completeness, 0) / fieldAudits.length;
  const criticalCount = fieldAudits.filter(f => f.severity === 'critical').length;
  const warningCount = fieldAudits.filter(f => f.severity === 'warning').length;
  const okCount = fieldAudits.filter(f => f.severity === 'ok').length;

  // Quality score: weighted by severity
  let qualityScore = round(avgCompleteness, 1);
  if (criticalCount > 0) qualityScore = Math.min(qualityScore, 50);

  // Quality grade
  let grade: string;
  if (qualityScore >= 95) grade = 'A';
  else if (qualityScore >= 85) grade = 'B';
  else if (qualityScore >= 70) grade = 'C';
  else if (qualityScore >= 50) grade = 'D';
  else grade = 'F';

  // ── Parse anomalies related to completeness ──
  const pop = safeParse(ot.populationAnalysis);
  const anomalies = (pop.anomalies || []).filter((a: any) =>
    a.type?.includes('null') || a.type?.includes('missing') ||
    a.description?.toLowerCase().includes('null') ||
    a.description?.toLowerCase().includes('missing')
  );

  // ── Build recommendations ──
  const recommendations: string[] = [];
  const criticalFields = fieldAudits.filter(f => f.severity === 'critical');
  const warningFields = fieldAudits.filter(f => f.severity === 'warning');

  if (criticalFields.length > 0) {
    recommendations.push(
      `Immediate attention: ${criticalFields.map(f => `${f.name} (${f.completeness}%)`).join(', ')}`
    );
    recommendations.push(
      `Use fill_missing to impute values or investigate why ${criticalFields[0].name} has ${criticalFields[0].nullCount} nulls`
    );
  }
  if (warningFields.length > 0) {
    recommendations.push(
      `Review: ${warningFields.map(f => `${f.name} (${f.completeness}%)`).join(', ')}`
    );
  }
  if (qualityScore >= 95) {
    recommendations.push('Data quality is excellent. Consider setting up a monitor_rule to maintain it.');
  }

  // ── Assemble result ──
  const data = {
    typeName,
    totalRecords: totalObjects,
    totalFields: fieldAudits.length,
    qualityScore,
    grade,
    avgCompleteness: round(avgCompleteness, 1),
    summary: {
      critical: criticalCount,
      warning: warningCount,
      ok: okCount,
    },
    fields: fieldAudits,
    recommendations,
    relatedAnomalies: anomalies.length > 0 ? anomalies : undefined,
  };

  // ── Human summary — factual ──
  const summary = `${typeName}: Analyzed ${fieldAudits.length} fields across ${totalObjects.toLocaleString()} records. ${criticalCount} fields have significant gaps, ${warningCount} need review, ${okCount} are solid.`;

  // ── Ciro summary — raw facts for LLM domain interpretation ──
  const ciroSummary = [
    `ACTION: completeness_audit on "${typeName}"`,
    `FACTS:`,
    `- ${totalObjects} records, ${fieldAudits.length} fields analyzed`,
    `- Fields with major gaps: ${criticalFields.length > 0 ? criticalFields.map(f => `${f.name} (${f.nullCount} missing out of ${totalObjects})`).join(', ') : 'none'}`,
    `- Fields needing attention: ${warningFields.length > 0 ? warningFields.map(f => `${f.name} (${f.nullCount} missing)`).join(', ') : 'none'}`,
    `- ${okCount} fields are well-populated`,
    recommendations.length > 0 ? `- Recommendations: ${recommendations.join('; ')}` : null,
    `INSTRUCTION: Tell the user what these gaps mean for their actual data. Reference real entities, not field names. Offer to fix the issues or create a report.`,
  ].filter(Boolean).join('\n');

  return {
    success: true,
    data,
    summary,
    ciroSummary,
    affectedCount: totalObjects,
    suggestedFollowUps: [
      ...(criticalCount > 0 ? [`workspace.transformer.fill_missing — Fill critical gaps in ${criticalFields[0].name}`] : []),
      ...(warningCount > 0 ? [`workspace.transformer.normalize_field — Standardize inconsistent fields`] : []),
      'workspace.reasoner.explain_pattern — Understand why data is missing',
      'workspace.meta.evaluate_data_quality — Full quality evaluation beyond completeness',
    ],
  };
}

// ── Types ──
interface FieldAudit {
  name: string;
  dataType: string;
  role: string;
  completeness: number;
  uniqueness: number;
  nullCount: number;
  severity: 'ok' | 'warning' | 'critical';
  suggestion: string;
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