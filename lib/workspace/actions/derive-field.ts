// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/derive-field.ts
//
// Workspace Action: derive_field
// Category: transformer / enrichment
// Effect: write (preview first, then confirm)
//
// Creates a computed field from an expression over existing fields.
// Example: "price * quantity" → total_amount
//          "firstName + ' ' + lastName" → full_name
//          "YEAR(created_at)" → created_year
//
// Validates expression against available fields, computes sample
// output, and records the derived field in the organism schema.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery, neo4jTransaction } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

/** Supported expression operators and functions */
const EXPRESSION_FUNCTIONS = [
  'YEAR', 'MONTH', 'DAY', 'HOUR',
  'UPPER', 'LOWER', 'TRIM', 'LENGTH',
  'ROUND', 'CEIL', 'FLOOR', 'ABS',
  'CONCAT', 'SUBSTRING', 'REPLACE',
  'IF', 'COALESCE', 'NULLIF',
  'NOW', 'DATE_DIFF',
];

export async function deriveField(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;
  const newFieldName = params.newFieldName;
  const expression = params.expression;
  const isPreview = params.__preview === true;

  if (!typeName || !newFieldName || !expression) {
    return { success: false, summary: 'typeName, newFieldName, and expression are required' };
  }

  // ── Validate field name format ──
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(newFieldName)) {
    return {
      success: false,
      summary: `Invalid field name "${newFieldName}". Use letters, numbers, and underscores (start with letter or _).`,
    };
  }

  // ── Query type schema ──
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

  // ── Check if field already exists ──
  const existingField = columns.find((c: any) =>
    c.name?.toLowerCase() === newFieldName.toLowerCase()
  );
  if (existingField) {
    return {
      success: false,
      summary: `Field "${newFieldName}" already exists in ${typeName} (type: ${existingField.type || existingField.dataType})`,
    };
  }

  // ── Parse and validate expression ──
  const availableFields = new Map(
    columns.map((c: any) => [c.name?.toLowerCase(), {
      name: c.name,
      type: (c.type || c.dataType || 'text').toLowerCase(),
    }])
  );

  const validation = validateExpression(expression, availableFields);
  if (!validation.valid) {
    return {
      success: false,
      summary: validation.error!,
      data: {
        availableFields: columns.map((c: any) => ({
          name: c.name,
          type: c.type || c.dataType,
        })),
        supportedFunctions: EXPRESSION_FUNCTIONS,
      },
    };
  }

  // ── Infer output type ──
  const inferredType = inferOutputType(expression, validation.referencedFields!, availableFields);

  // ── Generate sample outputs ──
  const samples = generateSamples(expression, validation.referencedFields!, availableFields);

  // ── Estimate completeness ──
  // The derived field will be null wherever any referenced field is null
  const referencedCompleteness = validation.referencedFields!.map(fieldName => {
    const col = columns.find((c: any) => c.name?.toLowerCase() === fieldName.toLowerCase());
    return toNum(col?.completeness ?? 1);
  });
  const estimatedCompleteness = referencedCompleteness.reduce((min, c) => Math.min(min, c), 1);
  const estimatedFilled = Math.round(totalObjects * estimatedCompleteness);

  const preview = {
    typeName,
    newFieldName,
    expression,
    inferredType,
    referencedFields: validation.referencedFields,
    totalRecords: totalObjects,
    estimatedFilled,
    estimatedNulls: totalObjects - estimatedFilled,
    estimatedCompleteness: round(estimatedCompleteness * 100, 1),
    samples,
  };

  if (isPreview || !params.__confirmed) {
    const summary = `**${newFieldName}** = \`${expression}\` → ${inferredType} field. Would compute for ${estimatedFilled.toLocaleString()} of ${totalObjects.toLocaleString()} records (${round(estimatedCompleteness * 100, 1)}% completeness).`;

    return {
      success: true,
      data: preview,
      summary,
      ciroSummary: [
        `Derived field preview for "${typeName}":`,
        `- New field: ${newFieldName} = ${expression}`,
        `- Inferred type: ${inferredType}`,
        `- References: ${validation.referencedFields!.join(', ')}`,
        `- Estimated completeness: ${round(estimatedCompleteness * 100, 1)}%`,
        `- Samples: ${samples.map(s => `${s.input} → ${s.output}`).join(', ')}`,
      ].join('\n'),
      isPreview: true,
      affectedCount: estimatedFilled,
      suggestedFollowUps: [
        'Confirm to add the derived field',
        `workspace.transformer.field_distribution — Analyze ${newFieldName} after creation`,
      ],
    };
  }

  // ── Execute: add derived field to organism schema ──
  try {
    // Update schemaAnalysis to include the new derived field
    const updatedColumns = [
      ...columns,
      {
        name: newFieldName,
        type: inferredType,
        role: 'derived',
        expression,
        referencedFields: validation.referencedFields,
        completeness: estimatedCompleteness,
        uniqueness: 0, // Unknown until computed
        nullable: estimatedCompleteness < 1,
        derived: true,
      },
    ];

    const updatedSchema = { ...schema, columns: updatedColumns };

    await neo4jTransaction([
      {
        cypher: `MATCH (ot:ObjectType {id: $typeId, userId: $userId})
                 SET ot.schemaAnalysis = $schemaJson,
                     ot.propertyCount = $propCount`,
        params: {
          typeId: ot.id,
          userId,
          schemaJson: JSON.stringify(updatedSchema),
          propCount: updatedColumns.length,
        },
      },
    ]);

    return {
      success: true,
      data: { ...preview, executed: true },
      summary: `Derived field "${newFieldName}" added to ${typeName}. Expression: \`${expression}\`. A workflow should apply this computation to source data.`,
      ciroSummary: `Derived field "${newFieldName}" = ${expression} recorded in organism schema. Generate a workflow to compute this in the source database.`,
      affectedCount: estimatedFilled,
      suggestedFollowUps: [
        'Generate a workflow to compute this field in the source database',
        `workspace.transformer.field_distribution — Analyze ${newFieldName}`,
      ],
    };
  } catch (err: any) {
    return { success: false, summary: `Derive field failed: ${err.message}`, error: err.message };
  }
}

// ============================================================================
// EXPRESSION VALIDATION
// ============================================================================

interface ValidationResult {
  valid: boolean;
  error?: string;
  referencedFields?: string[];
}

function validateExpression(
  expression: string,
  availableFields: Map<string, { name: string; type: string }>,
): ValidationResult {
  const referencedFields: string[] = [];

  // Extract field references — any word that matches an available field
  // Also support quoted references like `field name`
  const tokens = expression
    .replace(/['"][^'"]*['"]/g, '') // Remove string literals
    .replace(/\b(YEAR|MONTH|DAY|HOUR|UPPER|LOWER|TRIM|LENGTH|ROUND|CEIL|FLOOR|ABS|CONCAT|SUBSTRING|REPLACE|IF|COALESCE|NULLIF|NOW|DATE_DIFF)\b/gi, '') // Remove functions
    .match(/[a-zA-Z_]\w*/g) || [];

  for (const token of tokens) {
    const field = availableFields.get(token.toLowerCase());
    if (field && !referencedFields.includes(field.name)) {
      referencedFields.push(field.name);
    }
  }

  if (referencedFields.length === 0) {
    // Check if it's a constant expression (still valid, like "NOW()")
    const hasFunctions = EXPRESSION_FUNCTIONS.some(f =>
      expression.toUpperCase().includes(f)
    );
    if (!hasFunctions) {
      return {
        valid: false,
        error: `Expression "${expression}" doesn't reference any fields in ${[...availableFields.values()].map(f => f.name).join(', ')}`,
      };
    }
  }

  // Basic syntax check — balanced parentheses
  let depth = 0;
  for (const ch of expression) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth < 0) return { valid: false, error: 'Unbalanced parentheses in expression' };
  }
  if (depth !== 0) return { valid: false, error: 'Unbalanced parentheses in expression' };

  return { valid: true, referencedFields };
}

// ============================================================================
// TYPE INFERENCE
// ============================================================================

function inferOutputType(
  expression: string,
  referencedFields: string[],
  availableFields: Map<string, { name: string; type: string }>,
): string {
  const upper = expression.toUpperCase();

  // Function-based inference
  if (upper.includes('CONCAT') || upper.includes('+') && hasStringField(referencedFields, availableFields)) return 'text';
  if (upper.includes('YEAR') || upper.includes('MONTH') || upper.includes('DAY')) return 'integer';
  if (upper.includes('LENGTH')) return 'integer';
  if (upper.includes('UPPER') || upper.includes('LOWER') || upper.includes('TRIM')) return 'text';
  if (upper.includes('ROUND') || upper.includes('CEIL') || upper.includes('FLOOR')) return 'number';
  if (upper.includes('NOW') || upper.includes('DATE')) return 'datetime';

  // Operator-based inference
  if (upper.includes('*') || upper.includes('/') || upper.includes('-')) return 'number';
  if (upper.includes('+')) {
    // + can be string concat or numeric add
    return hasStringField(referencedFields, availableFields) ? 'text' : 'number';
  }

  // Default to first referenced field type
  if (referencedFields.length > 0) {
    const field = availableFields.get(referencedFields[0].toLowerCase());
    if (field) return field.type;
  }

  return 'text';
}

function hasStringField(fields: string[], available: Map<string, { name: string; type: string }>): boolean {
  return fields.some(f => {
    const field = available.get(f.toLowerCase());
    return field && ['text', 'string', 'varchar', 'char'].includes(field.type);
  });
}

// ============================================================================
// SAMPLE GENERATION
// ============================================================================

function generateSamples(
  expression: string,
  referencedFields: string[],
  availableFields: Map<string, { name: string; type: string }>,
): Array<{ input: string; output: string }> {
  const samples: Array<{ input: string; output: string }> = [];
  const upper = expression.toUpperCase();

  // Generate contextual samples based on expression type
  if (upper.includes('*')) {
    samples.push(
      { input: `${referencedFields[0]}=10, ${referencedFields[1] || 'b'}=5`, output: '50' },
      { input: `${referencedFields[0]}=0, ${referencedFields[1] || 'b'}=100`, output: '0' },
    );
  } else if (upper.includes('CONCAT') || (upper.includes('+') && hasStringField(referencedFields, availableFields))) {
    samples.push(
      { input: `${referencedFields[0]}="John", ${referencedFields[1] || 'b'}="Smith"`, output: '"John Smith"' },
    );
  } else if (upper.includes('YEAR')) {
    samples.push(
      { input: `${referencedFields[0]}="2024-03-15"`, output: '2024' },
      { input: `${referencedFields[0]}="2023-12-01"`, output: '2023' },
    );
  } else if (upper.includes('LENGTH')) {
    samples.push(
      { input: `${referencedFields[0]}="hello"`, output: '5' },
      { input: `${referencedFields[0]}=""`, output: '0' },
    );
  } else {
    samples.push(
      { input: referencedFields.map(f => `${f}=...`).join(', '), output: '(computed)' },
    );
  }

  return samples;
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