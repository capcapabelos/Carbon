// ═══════════════════════════════════════════════════════════════════
// lib/handshake/business-validation.ts — Fase 5.2
//
// Cross-field validation reglas que Zod no puede expresar:
//   · fieldMatch.mergeKeys deben referenciar outbound bindings existentes
//   · externalId.otProperty no puede estar vacío
//   · outbound bindings required deben tener source declarada
//   · inbound bindings unique por (handshake_id, ot_property)  [unique en DB]
//   · outbound bindings unique por (handshake_id, service_field) [unique en DB]
//   · compound identity → not yet implemented (UI v1)
//
// Reusado por /api/handshake/validate (live UI feedback) y por
// /api/handshake/sign (server-side defense vs UI bypass).
// ═══════════════════════════════════════════════════════════════════

import type {
  HandshakeValidationIssue,
  Identity,
  OutboundBinding,
  InboundBinding,
} from './types';

/**
 * Forma mínima que el validator necesita. Acepta tanto `Handshake`
 * (signed, ids resueltos) como `HandshakeDraft` (ids opcionales).
 */
export interface ValidatableHandshakeShape {
  identity: Identity;
  outbound: Array<Pick<OutboundBinding, 'serviceField' | 'source' | 'required' | 'serviceNativeType'> & { id?: string }>;
  inbound:  Array<Pick<InboundBinding,  'otProperty' | 'serviceField'> & { id?: string }>;
}

export function runBusinessValidation(
  draft: ValidatableHandshakeShape,
): HandshakeValidationIssue[] {
  const issues: HandshakeValidationIssue[] = [];
  const id = draft.identity;

  // Identity coherence
  if (id.kind === 'externalId' && !id.otProperty) {
    issues.push({
      severity: 'error',
      path:     '$.identity.otProperty',
      code:     'invalid_identity',
      message:  'externalId identity requires non-empty otProperty',
    });
  }
  if (id.kind === 'externalId' && !id.serviceField) {
    issues.push({
      severity: 'error',
      path:     '$.identity.serviceField',
      code:     'invalid_identity',
      message:  'externalId identity requires non-empty serviceField',
    });
  }
  if (id.kind === 'fieldMatch' && id.mergeKeys.length === 0) {
    issues.push({
      severity: 'error',
      path:     '$.identity.mergeKeys',
      code:     'invalid_identity',
      message:  'fieldMatch identity must have at least one merge key',
    });
  }
  if (id.kind === 'compound') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:  'compound identity is declared but not implemented in v1',
    });
  }

  // fieldMatch FK integrity
  if (id.kind === 'fieldMatch' && id.mergeKeys.length > 0) {
    const outboundIds = new Set(
      draft.outbound.map((b) => b.id).filter((x): x is string => typeof x === 'string'),
    );
    for (const mk of id.mergeKeys) {
      if (!outboundIds.has(mk.outboundBindingId)) {
        issues.push({
          severity: 'error',
          path:     '$.identity.mergeKeys',
          code:     'missing_outbound_for_merge_key',
          message:  `Merge key references outbound binding ${mk.outboundBindingId} not present in handshake`,
        });
      }
    }
  }

  // Outbound: required → must have source
  for (const ob of draft.outbound) {
    if (ob.required && !ob.source) {
      issues.push({
        severity: 'error',
        path:     `$.outbound[${ob.serviceField}]`,
        code:     'missing_required_outbound',
        message:  `Required outbound binding '${ob.serviceField}' has no source declared`,
      });
    }
  }

  // Outbound: dedupe service_field (DB UNIQUE)
  const obFieldCounts = new Map<string, number>();
  for (const ob of draft.outbound) {
    obFieldCounts.set(ob.serviceField, (obFieldCounts.get(ob.serviceField) ?? 0) + 1);
  }
  for (const [field, count] of obFieldCounts) {
    if (count > 1) {
      issues.push({
        severity: 'error',
        path:     `$.outbound[${field}]`,
        code:     'duplicate_binding',
        message:  `Duplicate outbound binding for serviceField '${field}'`,
      });
    }
  }

  // Inbound: dedupe ot_property (DB UNIQUE)
  const ibPropCounts = new Map<string, number>();
  for (const ib of draft.inbound) {
    if (ib.otProperty) {
      ibPropCounts.set(ib.otProperty, (ibPropCounts.get(ib.otProperty) ?? 0) + 1);
    }
  }
  for (const [prop, count] of ibPropCounts) {
    if (count > 1) {
      issues.push({
        severity: 'error',
        path:     `$.inbound[${prop}]`,
        code:     'duplicate_binding',
        message:  `Duplicate inbound binding for otProperty '${prop}'`,
      });
    }
  }

  return issues;
}
