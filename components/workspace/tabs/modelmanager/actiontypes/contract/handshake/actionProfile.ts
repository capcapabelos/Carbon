// ═══════════════════════════════════════════════════════════════════
// contract/handshake/actionProfile.ts — Fase 5.10 registry-only
//
// Profile lookup que dice qué primitivos del handshake aplican por
// (service, resource, operation). Flujo:
//
//   1. Pregunta al UI adapter registry. Si hay match → usa.
//   2. Fallback service-agnostic derivado del contract type (cuando
//      ningún adapter registró el servicio).
//
// El barrel `@/lib/handshake/ui/adapters` se importa como side-effect
// al inicio del módulo para garantizar que todos los adapters (Airtable
// y futuros) estén registrados ANTES de la primera llamada a
// `getActionProfile`. Cero hardcoded `if (service === '…')`.
//
// Identity kind names alineados con backend canonical:
//   externalId  — 1 OT prop como ID opaco (recordId Airtable, etc.)
//   fieldMatch  — N campos que componen la match key (upsert)
//   none        — sin identity (create-only)
//   insertOnly  — batch inbound sin matching
//   compound    — JSONata expression (UI lo filtra del picker v1)
// ═══════════════════════════════════════════════════════════════════

// Side-effect: registra todos los UI adapters disponibles.
import '@/lib/handshake/ui/adapters';
import { tryGetUIAdapter } from '@/lib/handshake/ui/adapters/registry';
import type {
  HandshakeDraftOutboundBinding,
  HandshakeDraftInboundBinding,
  HandshakeValidationError,
  Identity,
  IdentityKind,
} from './types';

/**
 * Forma mínima que `validateHandshake` necesita. Acepta `identity: null`
 * (legacy alias) y lo trata como `{ kind: 'none' }`.
 */
export interface ValidatableHandshake {
  identity: Identity | null;
  outbound: HandshakeDraftOutboundBinding[];
  inbound:  HandshakeDraftInboundBinding[];
}

export interface ActionProfile {
  /** Identity es obligatoria para validar el contrato. */
  needsIdentity: boolean;
  /** Variante de Identity (alineado con backend canonical kinds). */
  identityKind: IdentityKind;
  /** Hay bindings OT → servicio (request body). */
  hasOutbound: boolean;
  /** Hay bindings servicio → OT (response). */
  hasInbound: boolean;
  /** El inbound se aplica por cada record de un array (getMany/search). */
  batchInbound: boolean;
  /**
   * Fields siempre presentes en la respuesta, independientes del
   * schema de la tabla del usuario. Para Airtable: ['id', 'createdTime'].
   */
  staticResponseFields: string[];
}

const NONE: ActionProfile = {
  needsIdentity: false,
  identityKind: 'none',
  hasOutbound: false,
  hasInbound: false,
  batchInbound: false,
  staticResponseFields: [],
};

export function getActionProfile(
  service:   string,
  resource:  string,
  operation: string,
  contract:  string,
): ActionProfile {
  // Registry-first lookup. Cada servicio aporta su propio profile
  // matrix vía HandshakeUIAdapter (auto-registered al import del barrel).
  const uiAdapter = tryGetUIAdapter(service);
  if (uiAdapter) {
    const fromAdapter = uiAdapter.actionProfile(resource, operation);
    if (fromAdapter) {
      return {
        needsIdentity:        fromAdapter.needsIdentity,
        identityKind:         fromAdapter.identityKind,
        hasOutbound:          fromAdapter.hasOutbound,
        hasInbound:           fromAdapter.hasInbound,
        batchInbound:         fromAdapter.batchInbound,
        staticResponseFields: fromAdapter.staticResponseFields,
      };
    }
  }

  // Fallback service-agnostic — deriva primitivos del contract type.
  // Identity queda en 'none' porque sin metadata service-específica
  // no podemos saber si esta operation matchea por id o no.
  if (contract === 'governed') return NONE;

  return {
    needsIdentity: false,
    identityKind: 'none',
    hasOutbound: contract === 'outbound' || contract === 'reciprocal',
    hasInbound:  contract === 'inbound'  || contract === 'reciprocal',
    batchInbound: false,
    staticResponseFields: [],
  };
}

/**
 * Valida un handshake (draft) contra su action profile. Devuelve la
 * lista de errores; vacía = contrato firmable.
 *
 * Block-on-sign: el caller (HandshakePanel) usa esta lista para
 * deshabilitar el botón "Sign contract" si hay errores.
 *
 * Cubre los 5 identity kinds del backend canonical. Para `compound`
 * (out of scope v1 UI) reporta error explícito si llegara a aparecer.
 */
export function validateHandshake(
  contract: ValidatableHandshake,
  profile:  ActionProfile,
): HandshakeValidationError[] {
  const errors: HandshakeValidationError[] = [];
  const id = contract.identity;

  if (profile.needsIdentity) {
    // Profile dice que hay que tener identity, pero el draft tiene 'none' o null.
    if (id === null || id.kind === 'none') {
      errors.push({
        section: 'identity',
        message: profile.identityKind === 'fieldMatch'
          ? 'Pick at least one match field for the upsert key.'
          : 'Pick the OT property that drives the record identifier.',
      });
    }

    // externalId — debe tener otProperty no vacío
    if (id !== null && id.kind === 'externalId' && !id.otProperty) {
      errors.push({
        section: 'identity',
        message: 'Pick the OT property that drives the record identifier.',
      });
    }

    // fieldMatch — debe tener al menos 1 mergeKey
    if (id !== null && id.kind === 'fieldMatch' && id.mergeKeys.length === 0) {
      errors.push({
        section: 'identity',
        message: 'Pick at least one match field for the upsert key.',
      });
    }

    // fieldMatch constraint: cada mergeKey debe apuntar a un outbound binding existente
    if (id !== null && id.kind === 'fieldMatch' && id.mergeKeys.length > 0) {
      const outboundIds = new Set(
        contract.outbound.map((b) => b.id).filter((x): x is string => typeof x === 'string'),
      );
      const orphan = id.mergeKeys.filter((mk) => !outboundIds.has(mk.outboundBindingId));
      if (orphan.length > 0) {
        errors.push({
          section: 'identity',
          message: `Match keys must reference outbound bindings (${orphan.length} orphan reference${orphan.length > 1 ? 's' : ''}).`,
        });
      }
    }

    // compound — UI v1 no soporta este kind. Si llega, error explícito.
    if (id !== null && id.kind === 'compound') {
      errors.push({
        section: 'identity',
        message: 'Compound identity (JSONata) is not yet supported in this UI.',
      });
    }

    // insertOnly — no requiere validación adicional (válido tal cual).
  }

  return errors;
}
