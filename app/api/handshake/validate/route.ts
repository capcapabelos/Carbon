// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/validate/route.ts — Fase 5.2
//
// POST /api/handshake/validate
//
// Body: HandshakeDraft (canonical backend shape)
// Returns: { ok: boolean, issues: HandshakeValidationIssue[] }
//
// Combina:
//   1. Zod shape validation — rechaza shapes mal formados
//   2. Business validation — checks cross-field (mergeKeys → outbound,
//      identity coherence, required outbound, etc.)
//
// El UI llama a este endpoint debounced para feedback en vivo. La
// firma re-valida en /sign para defender contra bypass del UI.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { HandshakeDraftSchema } from '@/lib/handshake/schemas';
import type {
  HandshakeValidationIssue,
  Identity,
  OutboundBinding,
  InboundBinding,
} from '@/lib/handshake/types';

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // 1. Zod shape validation
  const parsed = HandshakeDraftSchema.safeParse(body);
  if (!parsed.success) {
    const issues: HandshakeValidationIssue[] = parsed.error.issues.map((i) => ({
      severity: 'error',
      path:     i.path.length > 0 ? '$.' + i.path.join('.') : '$',
      code:     'invalid_binding_source',
      message:  i.message,
    }));
    return NextResponse.json({ ok: false, issues });
  }

  // 2. Business validation (cross-field invariants)
  const draft = parsed.data;
  const issues = runBusinessValidation(draft);

  return NextResponse.json({
    ok:     issues.filter((i) => i.severity === 'error').length === 0,
    issues,
  });
}

/**
 * Reglas que Zod no puede expresar (cross-field):
 *   · fieldMatch.mergeKeys deben referenciar outbound bindings existentes
 *   · externalId.otProperty no puede estar vacío
 *   · outbound bindings required deben tener source declarada
 *   · inbound bindings unique por (handshake_id, ot_property)  [unique en DB]
 *   · outbound bindings unique por (handshake_id, service_field) [unique en DB]
 *   · compound identity → not yet implemented (UI v1)
 */
/**
 * Forma mínima que el validator necesita. Acepta tanto `Handshake`
 * (signed, ids resueltos) como `HandshakeDraft` (ids opcionales).
 */
export interface ValidatableHandshakeShape {
  identity: Identity;
  outbound: Array<Pick<OutboundBinding, 'serviceField' | 'source' | 'required' | 'serviceNativeType'> & { id?: string }>;
  inbound:  Array<Pick<InboundBinding,  'otProperty' | 'serviceField'> & { id?: string }>;
}

function runBusinessValidation(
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

// Exportado para reuso en tests + sign endpoint (server-side defense)
export { runBusinessValidation };
