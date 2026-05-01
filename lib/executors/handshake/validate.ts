// lib/executors/handshake/validate.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake runtime validator — Fase 4
// ═══════════════════════════════════════════════════════════════════
//
// Checks que se aplican AL EJECUTAR (no al firmar). UI ya hizo block
// on sign vía `validateHandshake()` en actionProfile.ts; aquí
// validamos invariantes que sólo emergen en runtime:
//
//   · El otRow tiene la PK property (si la identity la requiere)
//   · MergeKey FKs apuntan a outbound bindings que existen
//   · El profile activo del adapter coincide con el contract persistido
//   · Los outbound bindings required están materializados
//
// Returns issues array en lugar de throw — el executor decide bloquear
// o degradar según `policies.onMissingRequired`.
// ═══════════════════════════════════════════════════════════════════

import type { LoadedHandshake } from './types';
import type { Handshake, HandshakeValidationCode, HandshakeValidationIssue } from '@/lib/handshake/types';

export interface ValidateOptions {
  /** otRow de la operación (null para inbound batch / insertOnly). */
  otRow: Record<string, unknown> | null;
}

export function validateHandshakeRuntime(
  loaded:  LoadedHandshake,
  options: ValidateOptions,
): HandshakeValidationIssue[] {
  const issues: HandshakeValidationIssue[] = [];
  const { handshake, adapter } = loaded;
  const { otRow } = options;

  // 1. Adapter consistency: el profile que el adapter declara para
  // (resource, operation) debe coincidir con el contract persistido.
  // Si no, hay deriva entre la firma y el código actual del adapter.
  try {
    const profile = adapter.actionProfile(handshake.resource, handshake.operation);
    if (profile.contract !== handshake.contract) {
      issues.push(issue(
        'error',
        '$.contract',
        'invalid_identity',
        `Adapter profile contract='${profile.contract}' diverges from handshake contract='${handshake.contract}'`,
      ));
    }
  } catch {
    issues.push(issue(
      'error',
      '$.operation',
      'unknown_service_field',
      `Service '${handshake.service}' no longer supports operation '${handshake.resource}:${handshake.operation}'`,
    ));
  }

  // 2. Identity coherence
  validateIdentity(handshake, otRow, issues);

  // 3. Required outbound bindings: presencia. La resolución real
  // pasa por source-interpreter; aquí solo verificamos que estén
  // declarados (un required ausente no puede salir del wizard, pero
  // por defensa runtime lo chequeamos).
  for (const ob of handshake.outbound) {
    if (ob.required && !ob.source) {
      issues.push(issue(
        'error',
        `$.outbound[${ob.serviceField}]`,
        'missing_required_outbound',
        `Required outbound binding '${ob.serviceField}' has no source`,
      ));
    }
  }

  // 4. MergeKey FK integrity: cada mergeKey.outboundBindingId debe
  // existir como outbound binding del mismo handshake.
  if (handshake.identity.kind === 'fieldMatch') {
    const outboundIds = new Set(handshake.outbound.map((o) => o.id));
    for (const mk of handshake.identity.mergeKeys) {
      if (!outboundIds.has(mk.outboundBindingId)) {
        issues.push(issue(
          'error',
          '$.identity.mergeKeys',
          'missing_outbound_for_merge_key',
          `Merge key references outbound binding ${mk.outboundBindingId} not present in handshake`,
        ));
      }
    }
  }

  return issues;
}

function validateIdentity(
  handshake: Handshake,
  otRow:     Record<string, unknown> | null,
  issues:    HandshakeValidationIssue[],
): void {
  const id = handshake.identity;

  // outbound contracts y reciprocal con identity NO 'none' requieren otRow
  const requiresOtRow =
    id.kind !== 'none' && id.kind !== 'insertOnly' && handshake.contract !== 'inbound';

  if (requiresOtRow && !otRow) {
    issues.push(issue(
      'error',
      '$.identity',
      'missing_identity',
      `Identity kind '${id.kind}' requires an otRow but none was provided`,
    ));
    return;
  }

  switch (id.kind) {
    case 'externalId':
      if (otRow && !Object.prototype.hasOwnProperty.call(otRow, id.otProperty)) {
        issues.push(issue(
          'error',
          '$.identity.otProperty',
          'unknown_ot_property',
          `Identity references OT property '${id.otProperty}' missing in row`,
        ));
      }
      break;

    case 'fieldMatch':
      if (id.mergeKeys.length === 0) {
        issues.push(issue(
          'error',
          '$.identity.mergeKeys',
          'invalid_identity',
          'fieldMatch identity must have at least one merge key',
        ));
      }
      break;

    case 'compound':
      if (!id.expression) {
        issues.push(issue(
          'error',
          '$.identity.expression',
          'invalid_identity',
          'compound identity missing JSONata expression',
        ));
      }
      break;

    case 'none':
    case 'insertOnly':
      // No checks adicionales
      break;
  }
}

function issue(
  severity: 'error' | 'warning',
  path:     string,
  code:     HandshakeValidationCode,
  message:  string,
): HandshakeValidationIssue {
  return { severity, path, code, message };
}

/**
 * Helper: si hay AL MENOS un issue de severity='error', el executor
 * debe abortar pre-execution.
 */
export function hasBlockingIssues(issues: HandshakeValidationIssue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}
