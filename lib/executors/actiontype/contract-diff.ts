// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-diff.ts
//
// Fase 9.1.4.0 — Pure structural diff entre dos `ConnectorContract`.
//
// Foundation para:
//   · ContractDiffModal (Fase 9.1.4.3) — render semántico de cambios.
//   · Upgrade flow (Fase 9.1.4.4) — preview antes de aplicar.
//
// Design rationale
// ────────────────
// Discriminated unions `{ changed: false } | { changed: true; from; to }`
// para cambios escalares (type, binding, ot, identityStrategy,
// roleAwareness) — el consumer hace narrowing tipográfico limpio.
// Buckets `{ added, removed, changed }` para colecciones (mappings,
// validations, normalizations).
//
// Identidad de items en colecciones:
//   · Mappings        → por `id` (row id, estable por definición)
//   · Validations     → por `(property, rule)` (tupla canónica)
//   · Normalizations  → por `(field, operator)` (permite múltiples
//                        rules por field, p.ej. trim + lowercase)
//
// Pure: zero I/O. Service-agnostic — funciona para cualquier service
// binding del que `ConnectorContract` haya sido construido.
//
// `ref` se EXCLUYE deliberadamente del diff. Por construcción dos
// contracts comparados tienen versions distintas; comparar refs sería
// trivialmente true. El consumer ya sabe qué versions está comparando.
// ═══════════════════════════════════════════════════════════════════

import type {
  ConnectorContract,
  ConnectorContractBinding,
  IdentityStrategy,
  NormalizationRule,
  RoleAwareness,
  SHACLValidation,
} from './contract-artifact';
import type { Contract, MappingRowRuntime } from './types';

// ────────────────────────────────────────────────────────────────────
// PUBLIC TYPES
// ────────────────────────────────────────────────────────────────────

export type ScalarDiff<T> =
  | { changed: false }
  | { changed: true; from: T; to: T };

export interface CollectionDiff<T> {
  added:   T[];
  removed: T[];
  changed: Array<{ from: T; to: T }>;
}

export interface ContractOtRef {
  id:   string;
  name: string;
}

export interface ContractDiff {
  /** True iff ningún campo del contract semántico cambió. */
  identical: boolean;

  /** Cambio de contract type (reciprocal/inbound/outbound/governed/stepped). */
  type: ScalarDiff<Contract>;

  /** Cambio de service binding (service / resource / operation). */
  binding: ScalarDiff<ConnectorContractBinding>;

  /** Cambio de OT bound. null↔present también cuenta. */
  ot: ScalarDiff<ContractOtRef | null>;

  /** Mappings agregados, eliminados, o con contenido modificado. */
  mappings: CollectionDiff<MappingRowRuntime>;

  /** Identity strategy completa (presence o kind/fields). */
  identityStrategy: ScalarDiff<IdentityStrategy | undefined>;

  /** SHACL validations: identidad por (property, rule). */
  validations: CollectionDiff<SHACLValidation>;

  /** Normalization rules: identidad por (field, operator). */
  inboundNormalization: CollectionDiff<NormalizationRule>;

  /** Role awareness completo (identityField/titleField/semanticRoles). */
  roleAwareness: ScalarDiff<RoleAwareness | undefined>;
}

// ────────────────────────────────────────────────────────────────────
// PUBLIC API
// ────────────────────────────────────────────────────────────────────

export function diffContracts(
  a: ConnectorContract,
  b: ConnectorContract,
): ContractDiff {
  const type    = scalarDiff(a.type, b.type);
  const binding = scalarDiff(a.binding, b.binding);
  const ot      = scalarDiff(reduceOt(a.ot), reduceOt(b.ot));

  const mappings             = collectionDiff(a.mappings, b.mappings, mappingKey);
  const validations          = collectionDiff(a.validations          ?? [], b.validations          ?? [], validationKey);
  const inboundNormalization = collectionDiff(a.inboundNormalization ?? [], b.inboundNormalization ?? [], normalizationKey);

  const identityStrategy = scalarDiff(a.identityStrategy, b.identityStrategy);
  const roleAwareness    = scalarDiff(a.roleAwareness,    b.roleAwareness);

  const identical =
    !type.changed
    && !binding.changed
    && !ot.changed
    && mappings.added.length === 0 && mappings.removed.length === 0 && mappings.changed.length === 0
    && !identityStrategy.changed
    && validations.added.length === 0 && validations.removed.length === 0 && validations.changed.length === 0
    && inboundNormalization.added.length === 0 && inboundNormalization.removed.length === 0 && inboundNormalization.changed.length === 0
    && !roleAwareness.changed;

  return {
    identical,
    type,
    binding,
    ot,
    mappings,
    identityStrategy,
    validations,
    inboundNormalization,
    roleAwareness,
  };
}

// ────────────────────────────────────────────────────────────────────
// PRIVATE — equality + diff primitives
// ────────────────────────────────────────────────────────────────────

/**
 * Deep-equal vía serialización canónica. Suficiente para los shapes
 * del contract — son producidos por `toConnectorContract` (key order
 * determinista) o por DB (snake_case estable). Si en el futuro
 * apareciera un caso de keys reordenadas, swap por un deep-equal
 * recursivo es 1-line change.
 */
function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

function scalarDiff<T>(from: T, to: T): ScalarDiff<T> {
  return isEqual(from, to)
    ? { changed: false }
    : { changed: true, from, to };
}

/**
 * Diff genérico sobre colecciones identificadas por una key estable.
 *   · Si la key existe en `b` pero no en `a` → `added`.
 *   · Si la key existe en `a` pero no en `b` → `removed`.
 *   · Si existe en ambos pero el contenido difiere → `changed`.
 *   · Si existe en ambos y el contenido es idéntico → omitido.
 */
function collectionDiff<T>(
  a:       readonly T[],
  b:       readonly T[],
  keyFn:   (item: T) => string,
): CollectionDiff<T> {
  const aByKey = new Map<string, T>();
  for (const item of a) aByKey.set(keyFn(item), item);

  const bByKey = new Map<string, T>();
  for (const item of b) bByKey.set(keyFn(item), item);

  const added:   T[] = [];
  const removed: T[] = [];
  const changed: Array<{ from: T; to: T }> = [];

  for (const [key, bItem] of bByKey) {
    const aItem = aByKey.get(key);
    if (aItem === undefined) {
      added.push(bItem);
    } else if (!isEqual(aItem, bItem)) {
      changed.push({ from: aItem, to: bItem });
    }
  }

  for (const [key, aItem] of aByKey) {
    if (!bByKey.has(key)) removed.push(aItem);
  }

  return { added, removed, changed };
}

// ────────────────────────────────────────────────────────────────────
// PRIVATE — key extractors per collection
// ────────────────────────────────────────────────────────────────────

const mappingKey       = (r: MappingRowRuntime) => r.id;
const validationKey    = (v: SHACLValidation)   => `${v.property}::${v.rule}`;
const normalizationKey = (n: NormalizationRule) => `${n.field}::${n.operator}`;

// ────────────────────────────────────────────────────────────────────
// PRIVATE — OT reduction (id+name only — diffing full schema sería
// ruido visual; properties cambian en otros workflows ontológicos).
// ────────────────────────────────────────────────────────────────────

function reduceOt(ot: ConnectorContract['ot']): ContractOtRef | null {
  return ot ? { id: ot.id, name: ot.name } : null;
}
