// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/validate.ts
//
// Validates a LoadedActionType before any side effects.  The wrapper
// MUST call this first and short-circuit on `ok: false` — the whole
// point is to never let a half-broken action_type hit the external
// service.
// ═══════════════════════════════════════════════════════════════════

import type {
  LoadedActionType,
  MappingRowRuntime,
  ValidationIssue,
  ValidationResult,
} from './types';

// ============================================================================
// PUBLIC API
// ============================================================================

export function validateActionType(loaded: LoadedActionType): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const { record, config, ot, direction } = loaded;

  // ── 1. OT must exist ──────────────────────────────────────────
  if (!ot) {
    errors.push({
      code: 'missing_ot',
      message: `Action type "${record.name}" has no backing object type`,
    });
    return { ok: false, errors, warnings };
  }

  const rows: MappingRowRuntime[] = config.mapping.rows || [];
  const inputRows  = rows.filter(r => r.field.direction === 'input'  || r.field.direction === 'bidirectional');
  const outputRows = rows.filter(r => r.field.direction === 'output' || r.field.direction === 'bidirectional');

  // ── 2. PK mapping required for reads ──────────────────────────
  //
  // Reads (get/getAll/search) need a way to identify which OT object
  // each returned row belongs to.  That means at least ONE output row
  // whose mapping is `direct` and whose propertyColumn equals the OT
  // primary_key_column.  Without it, re-running the action produces
  // duplicates — so we refuse to execute at all.
  //
  if ((direction === 'read' || direction === 'readwrite') && config.persistToOntology) {
    if (!ot.primaryKeyColumn) {
      errors.push({
        code: 'missing_pk_mapping',
        message: `Object type "${ot.name}" has no primary_key_column — cannot sync reads to ontology`,
      });
    } else {
      const hasPkMapping = outputRows.some(r =>
        r.mapping.strategy === 'direct' &&
        r.mapping.propertyColumn === ot.primaryKeyColumn,
      );
      if (!hasPkMapping) {
        errors.push({
          code: 'missing_pk_mapping',
          message: `Read actions require an output field mapped to the OT primary key (${ot.primaryKeyColumn})`,
        });
      }
    }
  }

  // ── 3. Required input fields must be mapped ───────────────────
  for (const row of inputRows) {
    if (row.field.required && row.mapping.strategy === 'unmapped') {
      errors.push({
        code: 'missing_required_input',
        message: `Required input field "${row.field.displayName}" is not mapped`,
        field: row.field.key,
      });
    }
  }

  // ── 4. Unknown OT columns referenced by mapping → warning ─────
  //
  // If a mapping points to a propertyColumn that no longer exists
  // on the OT (schema drift), we DON'T fail — we warn and will skip
  // that field at sync time.  Failing here would make every schema
  // edit break every action_type.
  //
  const knownColumns = new Set(ot.properties.map(p => p.columnName));
  for (const row of rows) {
    const m = row.mapping;
    if ((m.strategy === 'direct' || m.strategy === 'transformed') && !knownColumns.has(m.propertyColumn)) {
      warnings.push({
        code: 'unknown_property',
        message: `Mapping references unknown property "${m.propertyColumn}" — it will be skipped`,
        field: row.field.key,
      });
    }
  }

  // ── 5. Template version drift → warning ───────────────────────
  //
  // If the stored templateVersion is older than the runtime-expected
  // one, we warn.  We don't know the current version here (lives
  // client-side in the template registry), so this is just a place-
  // holder for future strict checks when we bump versions.
  //

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
