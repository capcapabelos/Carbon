// ═══════════════════════════════════════════════════════════════════
// editor/IdentityEditor.helpers.ts — Fase 5.5
//
// Lógica pura del IdentityEditor. Cubre los 5 kinds del backend
// (`none | externalId | fieldMatch | compound | insertOnly`) con
// `compound` filtrado del UI v1 (executor también lo rechaza con
// NotImplementedIdentityKindError).
//
// Separado del JSX para testeo sin DOM, mismo patrón que
// BindingSourceEditor.helpers.ts.
// ═══════════════════════════════════════════════════════════════════

import type {
  HandshakeDraftOutboundBinding,
  Identity,
  IdentityKind,
  MergeKey,
} from '../types';

// ──────────────────────────────────────────────────────────────────
// Kinds disponibles en el UI v1 (compound filtrado)
// ──────────────────────────────────────────────────────────────────

export const UI_IDENTITY_KINDS: ReadonlyArray<IdentityKind> = [
  'none',
  'externalId',
  'fieldMatch',
  'insertOnly',
];

/**
 * Compound está declarado en el backend pero el executor lo rechaza
 * con NotImplementedIdentityKindError. UI lo filtra del kind picker.
 */
export const UI_IDENTITY_KINDS_WITH_COMPOUND: ReadonlyArray<IdentityKind> = [
  ...UI_IDENTITY_KINDS,
  'compound',
];

// ──────────────────────────────────────────────────────────────────
// Defaults per kind
// ──────────────────────────────────────────────────────────────────

/**
 * Shape default cuando se cambia el kind. El usuario configura después;
 * los campos vacíos producen validation errors hasta que se llenen.
 */
export function defaultIdentityFor(kind: IdentityKind): Identity {
  switch (kind) {
    case 'none':
      return { kind: 'none' };
    case 'externalId':
      return { kind: 'externalId', otProperty: '', serviceField: 'id' };
    case 'fieldMatch':
      return { kind: 'fieldMatch', mergeKeys: [] };
    case 'compound':
      return { kind: 'compound', expression: '' };
    case 'insertOnly':
      return { kind: 'insertOnly' };
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unknown identity kind: ${String(exhaustive)}`);
    }
  }
}

/**
 * Cambia el kind preservando el current cuando el kind no cambia.
 * Reset a default cuando sí cambia (no se intenta migrar datos —
 * los shapes son demasiado distintos).
 */
export function changeIdentityKind(
  current: Identity | null | undefined,
  nextKind: IdentityKind,
): Identity {
  if (current && current.kind === nextKind) return current;
  return defaultIdentityFor(nextKind);
}

// ──────────────────────────────────────────────────────────────────
// Validation local — sub-set de /api/handshake/validate
// ──────────────────────────────────────────────────────────────────

export interface IdentityValidationContext {
  /** Outbound bindings ya declarados en el draft. Necesario para fieldMatch. */
  outbound: HandshakeDraftOutboundBinding[];
  /** Si el profile dice needsIdentity=true, kind='none' es error. */
  needsIdentity: boolean;
}

/**
 * Devuelve un mensaje de error si la identity está incompleta,
 * o null si está válida.
 */
export function localIdentityError(
  identity: Identity | null,
  ctx: IdentityValidationContext,
): string | null {
  // null → kind='none' implicit
  const id = identity ?? ({ kind: 'none' } as Identity);

  if (ctx.needsIdentity && id.kind === 'none') {
    return 'Identity is required for this operation.';
  }

  switch (id.kind) {
    case 'none':
      return null;

    case 'externalId':
      if (!id.otProperty) return 'Pick the OT property that drives the record identifier.';
      if (!id.serviceField) return 'Pick the service field name that maps to the identifier.';
      return null;

    case 'fieldMatch': {
      if (id.mergeKeys.length === 0) {
        return 'Pick at least one match field for the upsert key.';
      }
      // FK integrity: cada mergeKey debe apuntar a un outbound binding
      const outboundIds = new Set(
        ctx.outbound.map((b) => b.id).filter((x): x is string => typeof x === 'string'),
      );
      const orphan = id.mergeKeys.filter((mk) => !outboundIds.has(mk.outboundBindingId));
      if (orphan.length > 0) {
        return `Match keys must reference outbound bindings (${orphan.length} orphan reference${orphan.length > 1 ? 's' : ''}).`;
      }
      return null;
    }

    case 'compound':
      return 'Compound identity (JSONata) is not supported in this UI. Pick another kind.';

    case 'insertOnly':
      return null;

    default: {
      const exhaustive: never = id;
      return `Unknown identity kind: ${String(exhaustive)}`;
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// fieldMatch helpers — mapeo bidireccional id ↔ serviceField
// ──────────────────────────────────────────────────────────────────

export interface MergeKeyDisplay {
  outboundBindingId: string;
  serviceField:      string;
  priority:          number;
}

/**
 * Lookup id → serviceField. Si el id no existe en outbound (orphan),
 * devuelve undefined y el caller debe mostrar warning.
 */
export function buildOutboundIdToFieldMap(
  outbound: HandshakeDraftOutboundBinding[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of outbound) {
    if (b.id && b.serviceField) map.set(b.id, b.serviceField);
  }
  return map;
}

/**
 * Lookup inverso. Útil cuando user añade un mergeKey desde un dropdown
 * de serviceField names — necesitamos resolver al id correspondiente.
 */
export function buildFieldToOutboundIdMap(
  outbound: HandshakeDraftOutboundBinding[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of outbound) {
    if (b.id && b.serviceField) map.set(b.serviceField, b.id);
  }
  return map;
}

/**
 * Resuelve la lista de mergeKeys a una lista display-ready (con
 * serviceField name resuelto). Filters orphans (mergeKeys cuyo id no
 * existe ya en outbound) — esos son inconsistencia, el caller decide
 * si los muestra como warning.
 */
export function resolveMergeKeysForDisplay(
  mergeKeys: MergeKey[],
  outbound:  HandshakeDraftOutboundBinding[],
): MergeKeyDisplay[] {
  const idToField = buildOutboundIdToFieldMap(outbound);
  return mergeKeys
    .map((mk) => {
      const serviceField = idToField.get(mk.outboundBindingId);
      if (!serviceField) return null;
      return {
        outboundBindingId: mk.outboundBindingId,
        serviceField,
        priority: mk.priority,
      };
    })
    .filter((x): x is MergeKeyDisplay => x !== null);
}

/**
 * Lista de outbound serviceFields disponibles para añadir al
 * fieldMatch (los que NO están ya seleccionados).
 */
export function availableMergeFields(
  mergeKeys: MergeKey[],
  outbound:  HandshakeDraftOutboundBinding[],
): Array<{ id: string; serviceField: string }> {
  const selectedIds = new Set(mergeKeys.map((mk) => mk.outboundBindingId));
  return outbound
    .filter((b) => b.id && b.serviceField && !selectedIds.has(b.id))
    .map((b) => ({ id: b.id!, serviceField: b.serviceField }));
}

/**
 * Añade un nuevo mergeKey al final, con priority = current.length.
 * No-op si el id ya está en mergeKeys (anti-duplicate).
 */
export function addMergeKey(
  current: MergeKey[],
  outboundBindingId: string,
): MergeKey[] {
  if (current.some((mk) => mk.outboundBindingId === outboundBindingId)) {
    return current;
  }
  return [...current, { outboundBindingId, priority: current.length }];
}

/**
 * Elimina un mergeKey por id. Re-numera priorities sin gaps.
 */
export function removeMergeKey(
  current: MergeKey[],
  outboundBindingId: string,
): MergeKey[] {
  return current
    .filter((mk) => mk.outboundBindingId !== outboundBindingId)
    .map((mk, i) => ({ ...mk, priority: i }));
}

// ──────────────────────────────────────────────────────────────────
// Update helpers — mutaciones inmutables type-safe
// ──────────────────────────────────────────────────────────────────

export function updateExternalIdIdentity(
  current: Extract<Identity, { kind: 'externalId' }>,
  partial: Partial<Extract<Identity, { kind: 'externalId' }>>,
): Extract<Identity, { kind: 'externalId' }> {
  return { ...current, ...partial, kind: 'externalId' };
}

export function updateFieldMatchIdentity(
  current: Extract<Identity, { kind: 'fieldMatch' }>,
  partial: Partial<Extract<Identity, { kind: 'fieldMatch' }>>,
): Extract<Identity, { kind: 'fieldMatch' }> {
  return { ...current, ...partial, kind: 'fieldMatch' };
}
