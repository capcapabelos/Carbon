// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/validate.ts
//
// Validates a LoadedActionType before any side effects.  The wrapper
// MUST call this first and short-circuit on `ok: false` — the whole
// point is to never let a half-broken action_type hit the external
// service.
//
// Fase 8.4 — contract-aware
// ─────────────────────────
// Cada check consulta la matriz `contractBehavior(loaded.contract)`
// para decidir si aplica. Semántica por contrato:
//
//   reciprocal (Q1) : todos los checks aplican. OT + input/output maps + PK.
//   inbound    (Q3) : OT + output map + PK. NO required-input check (no hay input).
//   outbound   (Q2) : OT + input map. NO PK check, NO output validation.
//   stepped    (Q4) : ningún OT check. Input map (contra $step). Nada más.
//
// El piso universal (audit, trace, permission) NO se toca aquí —
// vive aguas arriba en el wrapper + guard.
// ═══════════════════════════════════════════════════════════════════

import { contractBehavior } from './contract';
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

  const { record, config, ot, contract } = loaded;

  // ── kind='link' / kind='object' — connector-paradigm checks N/A ──
  //
  // Both kinds are purely ontological mutations (write to `objects` /
  // `object_links` via internal handlers). The contract matrix
  // (reciprocal/inbound/outbound/stepped/governed) is connector-only
  // — it gates OT, input/output mapping rows, PK mapping, all of
  // which are meaningless for them. Their persisted config shape
  // (`{ rows: MappingRow[], … }`) also doesn't match the connector
  // schema this validator expects (`mapping.rows[*].field.direction`),
  // so running the checks would produce spurious failures.
  //
  // The wrapper already short-circuits both kinds before calling this
  // function, but we keep these guards as belt-and-braces: if any
  // future path (worker, chain dispatch, direct import) reaches here,
  // returning ok keeps the ontological execution stable. Per-variant
  // validation lives inside each kind's handler.
  //
  if (record.kind === 'link' || record.kind === 'object') {
    return { ok: true, errors, warnings };
  }

  const behavior = contractBehavior(contract);

  // ── 1. OT required (solo para contratos ontológicos) ─────────────
  // stepped salta todo este bloque — el OT es nominal o ausente y no
  // hay mapping resolution que lo necesite.
  if (behavior.requiresOt && !ot) {
    errors.push({
      code: 'missing_ot',
      message: `Action type "${record.name}" (contract=${contract}) requires a backing object type`,
    });
    return { ok: false, errors, warnings };
  }

  const rows: MappingRowRuntime[] = config.mapping.rows || [];
  const inputRows  = rows.filter(r => r.field.direction === 'input'  || r.field.direction === 'bidirectional');
  const outputRows = rows.filter(r => r.field.direction === 'output' || r.field.direction === 'bidirectional');

  // ── 2. PK mapping — gating por contract ──────────────────────────
  //
  // Solo los contratos que escriben de vuelta al OT necesitan PK para
  // upsert determinista. outbound/stepped: no sync-back → no PK check.
  // reciprocal/inbound: PK obligatorio si la config activa persistToOntology.
  //
  if (behavior.requiresPkMapping && config.persistToOntology !== false && ot) {
    if (!ot.primaryKeyColumn) {
      errors.push({
        code: 'missing_pk_mapping',
        message: `Object type "${ot.name}" has no primary_key_column — contract '${contract}' requires it for sync-back`,
      });
    } else {
      const hasPkMapping = outputRows.some(r =>
        r.mapping.strategy === 'direct' &&
        r.mapping.propertyColumn === ot.primaryKeyColumn,
      );
      if (!hasPkMapping) {
        errors.push({
          code: 'missing_pk_mapping',
          message: `Contract '${contract}' requires an output field mapped to the OT primary key (${ot.primaryKeyColumn})`,
        });
      }
    }
  }

  // ── 3. Required input fields — solo si el contract usa input map ─
  //
  // inbound (Q3) no tiene input mapping (el servicio emite, no recibe).
  // Skipeamos el check entero para no falsear como "required unmapped".
  //
  if (behavior.requiresInputMapping) {
    for (const row of inputRows) {
      if (row.field.required && row.mapping.strategy === 'unmapped') {
        errors.push({
          code: 'missing_required_input',
          message: `Required input field "${row.field.displayName}" is not mapped`,
          field: row.field.key,
        });
      }
    }
  }

  // ── 4. Unknown OT columns → warning (solo si hay OT) ─────────────
  //
  // stepped puede carecer de OT; sin OT no hay columnas conocidas
  // contra las cuales comparar. En tal caso se omite la warning
  // (mapping rows en stepped no deberían referenciar propertyColumn
  // OT-scoped — UI deberá forbiddar en 8.5).
  //
  if (ot) {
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
  }

  // ── 5. Template version drift → warning (futuro) ─────────────────

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
