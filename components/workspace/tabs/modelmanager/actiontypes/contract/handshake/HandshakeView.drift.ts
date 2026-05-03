// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakeView.drift.ts — Fase 5.12
//
// Detección de schema drift entre el handshake (identity + bindings)
// y el snapshot del servicio. Genera issues `severity='warning'` con
// `code='schema_drift'` — non-blocking, pero el usuario debe verlos
// antes de firmar.
//
// Casos detectados:
//
//   · outbound[].serviceField no existe en snapshot.fields
//   · inbound[].serviceField  no existe en snapshot.fields
//   · inbound[].otProperty    no existe en otProperties (cross-OT drift)
//   · identity.externalId.serviceField no existe en snapshot.fields
//
// Service-agnostic: el caller extrae la lista de serviceFields válidos
// (vía `extractServiceFieldsFromSnapshot` o ad-hoc para shapes raros)
// y los pasa como argumento. Esta función no conoce a Airtable.
// ═══════════════════════════════════════════════════════════════════

import type {
  HandshakeDraftInboundBinding,
  HandshakeDraftOutboundBinding,
  HandshakeValidationIssue,
  Identity,
  ServiceSchemaSnapshot,
} from './types';

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface DriftDetectionArgs {
  outbound: ReadonlyArray<HandshakeDraftOutboundBinding>;
  inbound:  ReadonlyArray<HandshakeDraftInboundBinding>;
  identity: Identity;
  /** Lista de serviceFields válidos según el snapshot actual + static fields. */
  validServiceFields: ReadonlyArray<string>;
  /** Lista de OT properties válidas. Si se omite, no se chequea otProperty drift. */
  validOtProperties?: ReadonlyArray<string>;
}

export function detectSchemaDrift(args: DriftDetectionArgs): HandshakeValidationIssue[] {
  const { outbound, inbound, identity, validServiceFields, validOtProperties } = args;
  const issues: HandshakeValidationIssue[] = [];
  const validFieldSet    = new Set(validServiceFields);
  const validOtPropSet   = validOtProperties ? new Set(validOtProperties) : null;

  // Outbound: serviceField → service
  for (const b of outbound) {
    if (!validFieldSet.has(b.serviceField)) {
      issues.push({
        severity: 'warning',
        path:     `$.outbound[${b.serviceField}]`,
        code:     'schema_drift',
        message:  `Outbound binding targets serviceField '${b.serviceField}' that no longer exists in the discovered schema. Re-discover or update the binding before signing.`,
      });
    }
  }

  // Inbound: serviceField (service → OT) and otProperty (target column)
  for (const b of inbound) {
    if (!validFieldSet.has(b.serviceField)) {
      issues.push({
        severity: 'warning',
        path:     `$.inbound[${b.otProperty || b.serviceField}].serviceField`,
        code:     'schema_drift',
        message:  `Inbound binding sources from serviceField '${b.serviceField}' that no longer exists in the discovered schema.`,
      });
    }
    if (validOtPropSet !== null && b.otProperty && !validOtPropSet.has(b.otProperty)) {
      issues.push({
        severity: 'warning',
        path:     `$.inbound[${b.otProperty}].otProperty`,
        code:     'schema_drift',
        message:  `Inbound binding targets OT property '${b.otProperty}' that is not part of the current Object Type schema.`,
      });
    }
  }

  // Identity (only externalId references a serviceField at this layer;
  // fieldMatch resolves through outbound bindings which we already checked).
  if (identity.kind === 'externalId' && !validFieldSet.has(identity.serviceField)) {
    issues.push({
      severity: 'warning',
      path:     '$.identity.serviceField',
      code:     'schema_drift',
      message:  `Identity targets serviceField '${identity.serviceField}' that no longer exists in the discovered schema.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Snapshot extraction helpers
// ──────────────────────────────────────────────────────────────────

/**
 * Extrae los serviceField names desde un snapshot genérico. Funciona
 * para servicios que siguen la convención `serviceData.fields[].name`
 * (Airtable, Notion, HubSpot…). Devuelve `[]` si el shape es
 * desconocido — caller debe pasar `validServiceFields` directamente.
 */
export function extractServiceFieldsFromSnapshot(
  snapshot: ServiceSchemaSnapshot | null | undefined,
): string[] {
  if (!snapshot || typeof snapshot !== 'object') return [];
  const data = (snapshot as { serviceData?: unknown }).serviceData;
  if (!data || typeof data !== 'object') return [];
  const fields = (data as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return [];
  const out: string[] = [];
  for (const f of fields) {
    if (f && typeof f === 'object' && typeof (f as { name?: unknown }).name === 'string') {
      out.push((f as { name: string }).name);
    }
  }
  return out;
}

/**
 * Compone el universo total de serviceFields válidos: los del snapshot
 * + los static fields siempre presentes en la response (declarados por
 * el adapter/profile, ej. `['id', 'createdTime']` en Airtable).
 */
export function unionServiceFields(
  fromSnapshot: ReadonlyArray<string>,
  staticResponseFields: ReadonlyArray<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of [...fromSnapshot, ...staticResponseFields]) {
    if (seen.has(f)) continue;
    seen.add(f);
    out.push(f);
  }
  return out;
}
