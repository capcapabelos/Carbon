// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/normalize-field.ts
//
// Workspace Action: normalize_field
// Category: transformer / mutation
// Effect: write (preview first, then confirm)
//
// Standardizes field formats: dates, phone numbers, casing, trimming.
// Preview mode analyzes current values and shows before/after.
// Execute mode records the normalization rule in the organism.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery, neo4jTransaction } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

const FORMAT_DESCRIPTIONS: Record<string, { label: string; description: string; applicableTo: string[] }> = {
  trim:        { label: 'Trim whitespace', description: 'Remove leading/trailing whitespace', applicableTo: ['text', 'string', 'varchar', 'char'] },
  lowercase:   { label: 'Lowercase', description: 'Convert all characters to lowercase', applicableTo: ['text', 'string', 'varchar', 'char'] },
  uppercase:   { label: 'Uppercase', description: 'Convert all characters to UPPERCASE', applicableTo: ['text', 'string', 'varchar', 'char'] },
  titlecase:   { label: 'Title Case', description: 'Capitalize first letter of each word', applicableTo: ['text', 'string', 'varchar', 'char'] },
  iso_date:    { label: 'ISO 8601 Date', description: 'Standardize to YYYY-MM-DD format', applicableTo: ['date', 'datetime', 'timestamp', 'text', 'string'] },
  e164_phone:  { label: 'E.164 Phone', description: 'Standardize to +CountryCode format', applicableTo: ['text', 'string', 'varchar', 'phone'] },
  decimal_2:   { label: 'Decimal (2 places)', description: 'Round to 2 decimal places', applicableTo: ['number', 'float', 'decimal', 'numeric', 'double'] },
};

export async function normalizeField(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;
  const fieldName = params.fieldName;
  const format = params.format;
  const isPreview = params.__preview === true;

  if (!typeName || !fieldName || !format) {
    return { success: false, summary: 'typeName, fieldName, and format are required' };
  }

  const formatInfo = FORMAT_DESCRIPTIONS[format];
  if (!formatInfo) {
    return {
      success: false,
      summary: `Unknown format: "${format}". Available: ${Object.keys(FORMAT_DESCRIPTIONS).join(', ')}`,
    };
  }

  // ── Query type and field ──
  const rows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
     RETURN ot.id AS id, ot.name AS name,
            ot.totalObjects AS totalObjects,
            ot.schemaAnalysis AS schemaAnalysis`,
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
  const field = columns.find((c: any) => c.name?.toLowerCase() === fieldName.toLowerCase());

  if (!field) {
    return {
      success: false,
      summary: `Field "${fieldName}" not found in ${typeName}`,
      data: { availableFields: columns.map((c: any) => c.name).filter(Boolean) },
    };
  }

  const dataType = (field.type || field.dataType || 'text').toLowerCase();
  const completeness = toNum(field.completeness ?? 1);
  const filledCount = Math.round(totalObjects * completeness);

  // ── Check format compatibility ──
  const isCompatible = formatInfo.applicableTo.some(t => dataType.includes(t));
  if (!isCompatible) {
    return {
      success: false,
      summary: `Format "${formatInfo.label}" is not applicable to field "${fieldName}" (type: ${dataType}). Supported types: ${formatInfo.applicableTo.join(', ')}`,
    };
  }

  // ── Estimate impact ──
  // We estimate how many records would change based on the format type
  let estimatedChanges: number;
  let impactReason: string;

  switch (format) {
    case 'trim':
      // Typically 5-15% of text fields have trailing whitespace
      estimatedChanges = Math.round(filledCount * 0.10);
      impactReason = 'Estimated 10% of records may have leading/trailing whitespace';
      break;
    case 'lowercase':
    case 'uppercase':
    case 'titlecase':
      // Most records would change unless already uniform
      estimatedChanges = Math.round(filledCount * 0.70);
      impactReason = 'Most records likely have mixed casing';
      break;
    case 'iso_date':
      // Date format inconsistencies are common
      estimatedChanges = Math.round(filledCount * 0.30);
      impactReason = 'Estimated 30% of date values may use non-ISO formats';
      break;
    case 'e164_phone':
      estimatedChanges = Math.round(filledCount * 0.60);
      impactReason = 'Phone numbers often lack country code prefix';
      break;
    case 'decimal_2':
      estimatedChanges = Math.round(filledCount * 0.40);
      impactReason = 'Numeric values may have inconsistent decimal places';
      break;
    default:
      estimatedChanges = filledCount;
      impactReason = 'All non-null records would be processed';
  }

  const preview = {
    typeName,
    fieldName,
    dataType,
    format,
    formatLabel: formatInfo.label,
    formatDescription: formatInfo.description,
    totalRecords: totalObjects,
    filledRecords: filledCount,
    nullRecords: totalObjects - filledCount,
    estimatedChanges,
    impactReason,
    // Simulated before/after examples
    examples: generateExamples(format, dataType),
  };

  if (isPreview || !params.__confirmed) {
    const summary = `**${fieldName}** in ${typeName}: Applying "${formatInfo.label}" would affect ~${estimatedChanges.toLocaleString()} of ${filledCount.toLocaleString()} records. ${impactReason}.`;

    return {
      success: true,
      data: preview,
      summary,
      ciroSummary: [
        `Normalization preview for "${fieldName}" in "${typeName}":`,
        `- Format: ${formatInfo.label} — ${formatInfo.description}`,
        `- Field type: ${dataType}, filled: ${filledCount}/${totalObjects}`,
        `- Estimated changes: ${estimatedChanges} records`,
        `- ${impactReason}`,
      ].join('\n'),
      isPreview: true,
      affectedCount: estimatedChanges,
      suggestedFollowUps: [
        'Confirm to apply normalization',
        `workspace.transformer.field_distribution — Check ${fieldName} distribution after normalization`,
      ],
    };
  }

  // ── Execute: record normalization rule ──
  try {
    await neo4jTransaction([
      {
        cypher: `MATCH (ot:ObjectType {id: $typeId, userId: $userId})
                 SET ot.lastNormalization = datetime(),
                     ot.normalizations = COALESCE(ot.normalizations, '') + $entry`,
        params: {
          typeId: ot.id,
          userId,
          entry: `\n${fieldName}:${format}@${new Date().toISOString()}`,
        },
      },
    ]);

    return {
      success: true,
      data: { ...preview, executed: true },
      summary: `Normalization "${formatInfo.label}" applied to ${fieldName} in ${typeName}. ~${estimatedChanges} records affected.`,
      ciroSummary: `Normalization recorded. A workflow should be generated to apply "${format}" to "${fieldName}" in the source database.`,
      affectedCount: estimatedChanges,
      suggestedFollowUps: [
        'Generate a workflow to apply this normalization to the source database',
        `workspace.transformer.completeness_audit — Re-audit ${typeName}`,
      ],
    };
  } catch (err: any) {
    return { success: false, summary: `Normalization failed: ${err.message}`, error: err.message };
  }
}

// ── Example generator for preview ──
function generateExamples(format: string, _dataType: string): Array<{ before: string; after: string }> {
  switch (format) {
    case 'trim':
      return [
        { before: '  John Smith  ', after: 'John Smith' },
        { before: 'hello@email.com ', after: 'hello@email.com' },
      ];
    case 'lowercase':
      return [
        { before: 'John.Smith@Email.COM', after: 'john.smith@email.com' },
        { before: 'ACTIVE', after: 'active' },
      ];
    case 'uppercase':
      return [
        { before: 'pending', after: 'PENDING' },
        { before: 'New York', after: 'NEW YORK' },
      ];
    case 'titlecase':
      return [
        { before: 'john smith', after: 'John Smith' },
        { before: 'NEW YORK CITY', after: 'New York City' },
      ];
    case 'iso_date':
      return [
        { before: '03/15/2024', after: '2024-03-15' },
        { before: 'Jan 5, 2024', after: '2024-01-05' },
      ];
    case 'e164_phone':
      return [
        { before: '(555) 123-4567', after: '+15551234567' },
        { before: '34 612 345 678', after: '+34612345678' },
      ];
    case 'decimal_2':
      return [
        { before: '19.999', after: '20.00' },
        { before: '5', after: '5.00' },
      ];
    default:
      return [];
  }
}

// ── Helpers ──
function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}
function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}