// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract.ts
//
// Fase 8.1 — Helpers puros para el eje `contract`.
//
// Responsabilidades
// ─────────────────
// 1. `deriveContractFromOperation(op)` — mirror en TS del backfill SQL.
//    Útil en dos contextos:
//      · defensivo en loader cuando un pre-migration record no tiene
//        `contract` seteado (null).
//      · template-time en la UI: mostrar al creador el contract por
//        default según la operation elegida.
//
// 2. `contractBehavior(contract)` — declarative matrix: qué fases del
//    wrapper se ejecutan / se skipean por contrato. Única source of
//    truth consultada por validate, mapping, ot-sync, pipeline.
//
// 3. Type guards: `isOntologicalContract`, `isSteppedContract`.
//
// Purely functional, no I/O. Tests en contract.test.ts.
// ═══════════════════════════════════════════════════════════════════

import { CONTRACTS, type Contract } from './types';

// ────────────────────────────────────────────────────────────────────
// DERIVATION
// ────────────────────────────────────────────────────────────────────

/**
 * Mirror TS del backfill SQL (20260530). Si una row llega sin contract
 * explícito (pre-migration fallback o templates legacy), se deriva de
 * la operation con la misma lógica que aplicó el backfill.
 *
 * Convención:
 *   read-ish  → inbound   (service enriquece OT)
 *   write-ish → outbound  (OT dicta acción externa)
 *   upsert    → reciprocal (bi-sync — único caso histórico explícito)
 *   otro      → reciprocal (preserva comportamiento Fase 0-7)
 *
 * NOTA Fase 8.7: `governed` y `stepped` NUNCA se auto-derivan — son
 * elecciones semánticas explícitas del service (`supportedContracts`)
 * o del usuario (override en wizard). Auto-derivar a governed
 * convertiría action_types existentes en cajas opacas por accidente.
 */
export function deriveContractFromOperation(operation: string): Contract {
  const op = String(operation ?? '').toLowerCase().trim();
  if (['get', 'getall', 'getmany', 'search', 'list', 'find', 'read'].includes(op)) {
    return 'inbound';
  }
  if (['create', 'update', 'delete', 'modify', 'remove', 'write'].includes(op)) {
    return 'outbound';
  }
  if (['upsert', 'modify_or_create'].includes(op)) {
    return 'reciprocal';
  }
  return 'reciprocal';
}

// ────────────────────────────────────────────────────────────────────
// BEHAVIOR MATRIX
// ────────────────────────────────────────────────────────────────────

export interface ContractBehavior {
  /** ¿Requiere target_object_type_id NOT NULL en action_types? */
  requiresOt:          boolean;
  /** ¿Se ejecuta input mapping (OT/step → service params)? */
  requiresInputMapping:  boolean;
  /** ¿Se ejecuta output mapping (service response → OT properties)? */
  requiresOutputMapping: boolean;
  /** ¿Se valida que haya PK mapping en los outputs? */
  requiresPkMapping:   boolean;
  /** ¿Se escribe la response al OT via ot-sync? */
  syncsToOt:           boolean;
  /**
   * De dónde viene el payload del service:
   *   · 'ontological' — desde `$upstream.item.*` (mapping rows OT↔service)
   *   · 'stepped'     — desde `$step.<nodeId>.*` (canvas step outputs)
   *   · 'node'        — desde el node instance del canvas; el wrapper no
   *                     transforma — pasa request.parameters directo (Fase 8.7)
   */
  mappingSource:       'ontological' | 'stepped' | 'node';
  /** Human-readable label for dashboards/UI. */
  quadrantLabel:       'Q1 Reciprocal' | 'Q2 Outbound' | 'Q3 Inbound' | 'Q4 Stepped' | 'Governed';
  /** Short description — used in UI tooltips and admin panels. */
  description:         string;
}

const BEHAVIOR_MATRIX: Record<Contract, ContractBehavior> = {
  reciprocal: {
    requiresOt:            true,
    requiresInputMapping:  true,
    requiresOutputMapping: true,
    requiresPkMapping:     true,
    syncsToOt:             true,
    mappingSource:         'ontological',
    quadrantLabel:         'Q1 Reciprocal',
    description:           'OT↔service bi-sync. Input provided by OT, response enriches OT.',
  },
  inbound: {
    requiresOt:            true,
    requiresInputMapping:  false,
    requiresOutputMapping: true,
    requiresPkMapping:     true,
    syncsToOt:             true,
    mappingSource:         'ontological',
    quadrantLabel:         'Q3 Inbound',
    description:           'service → OT. Service emits, OT is enriched with response data.',
  },
  outbound: {
    requiresOt:            true,
    requiresInputMapping:  true,
    requiresOutputMapping: false,
    requiresPkMapping:     false,
    syncsToOt:             false,
    mappingSource:         'ontological',
    quadrantLabel:         'Q2 Outbound',
    description:           'OT → service. OT dictates the action, side-effect lives externally.',
  },
  stepped: {
    requiresOt:            false,
    requiresInputMapping:  true,
    requiresOutputMapping: false,
    requiresPkMapping:     false,
    syncsToOt:             false,
    mappingSource:         'stepped',
    quadrantLabel:         'Q4 Stepped',
    description:           'Workflow-scoped. Input from canvas step outputs; OT optional (audit only).',
  },
  // Fase 8.7 — governance-only envelope. Los params NO son construidos
  // por el wrapper: vienen tal cual del node instance del canvas
  // (request.parameters). El valor del wrapper es policy: versioning
  // inmutable + audit log + RLS + submission gating + chain lineage +
  // kill-switch. Ortogonal a la matriz Q1-Q4 (no es un quinto cuadrante).
  governed: {
    requiresOt:            false,
    requiresInputMapping:  false,
    requiresOutputMapping: false,
    requiresPkMapping:     false,
    syncsToOt:             false,
    mappingSource:         'node',
    quadrantLabel:         'Governed',
    description:           'Traceable invocation — params come from the canvas node; wrapper adds versioning, audit, RLS, submission & chains.',
  },
};

/**
 * Snapshot del behavior de un contrato. Retorna una copia para que
 * consumers no muten el singleton por accidente.
 */
export function contractBehavior(contract: Contract): ContractBehavior {
  return { ...BEHAVIOR_MATRIX[contract] };
}

// ────────────────────────────────────────────────────────────────────
// TYPE GUARDS
// ────────────────────────────────────────────────────────────────────

export function isContract(v: unknown): v is Contract {
  return typeof v === 'string' && (CONTRACTS as readonly string[]).includes(v);
}

export function isOntologicalContract(contract: Contract): boolean {
  return BEHAVIOR_MATRIX[contract].mappingSource === 'ontological';
}

export function isSteppedContract(contract: Contract): boolean {
  return contract === 'stepped';
}

/**
 * Resuelve un contract desde un valor posiblemente-unknown (p.ej. una
 * row de DB pre-migration, o un JSONB malformado). Cae al derive-from-
 * operation si el valor crudo no es un contract válido.
 */
export function resolveContract(
  raw:       unknown,
  operation: string,
): Contract {
  if (isContract(raw)) return raw;
  return deriveContractFromOperation(operation);
}

// ────────────────────────────────────────────────────────────────────
// UI COPY (Fase 8.5)
// ────────────────────────────────────────────────────────────────────
//
// El usuario NO ve "Q1 reciprocal" — ve "Two-way sync". Esta capa
// traduce los 4 contratos a lenguaje de producto. Las strings están
// aquí (no en i18n por ahora) porque son domain-specific y cambian
// con el entendimiento del paradigma — no son UI chrome estándar.
//
// Contract boundary con los componentes UI:
//   · shortLabel → chips/badges (≤20 chars ideal)
//   · description → banners/tooltips (1 frase, sin período final)
//   · verb → para componer frases dinámicas: "HubSpot will {verb}..."
//   · tone → clave semántica para paletas visuales (desacopla del color exacto)

export interface ContractUiCopy {
  /** Etiqueta compacta para chips/badges. */
  shortLabel:  string;
  /** Descripción en una frase para banners y tooltips, sin período final. */
  description: string;
  /** Verbo de acción para composición dinámica en UI. */
  verb:        string;
  /** Clave de paleta semántica (el componente resuelve los colores reales). */
  tone:        'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';
}

const UI_COPY: Record<Contract, ContractUiCopy> = {
  reciprocal: {
    shortLabel:  'Two-way sync',
    description: 'Data flows both ways — the ontology provides input and the response updates records',
    verb:        'sync',
    tone:        'reciprocal',
  },
  inbound: {
    shortLabel:  'Pull data',
    description: 'The service sends data that enriches your ontology',
    verb:        'pull',
    tone:        'inbound',
  },
  outbound: {
    shortLabel:  'Send updates',
    description: 'The ontology triggers the action — the result lives in the external service',
    verb:        'send',
    tone:        'outbound',
  },
  stepped: {
    shortLabel:  'Canvas action',
    description: 'Part of a workflow — inputs come from previous steps, not from an object type',
    verb:        'run',
    tone:        'stepped',
  },
  governed: {
    shortLabel:  'Governed only',
    description: 'The action is fully versioned, audited and policy-gated — no data flows to or from your ontology',
    verb:        'invoke',
    tone:        'governed',
  },
};

/** UI-facing copy per contract. Stable source of truth for labels/descriptions. */
export function contractUiCopy(contract: Contract): ContractUiCopy {
  return { ...UI_COPY[contract] };
}

// ────────────────────────────────────────────────────────────────────
// SERVICE CAPABILITY RESOLUTION (Fase 8.5)
// ────────────────────────────────────────────────────────────────────

/**
 * Default contract set when a `ServiceExecutor` doesn't declare
 * `supportedContracts` explicitly. Los 3 ontológicos son universal-
 * compatible con el wrapper Fase 0-7; `stepped` es opt-in porque
 * requiere que el service pueda operar sin OT.
 *
 * Expuesto para que validators, UI y tests compartan la misma política.
 */
export const DEFAULT_SUPPORTED_CONTRACTS: readonly Contract[] =
  ['reciprocal', 'inbound', 'outbound'] as const;

/**
 * True si el service executor declara soporte para el contract dado.
 * Si `supportedContracts` es undefined, usa la default set (ontológicos
 * únicamente). Pure function — no I/O, testeable.
 *
 * Uso típico:
 *   · UI wizard: filtrar opciones del drawer override
 *   · Validator (8.6): rechazar combinaciones incompatibles al guardar
 */
export function serviceSupportsContract(
  supportedContracts: readonly Contract[] | undefined,
  contract:           Contract,
): boolean {
  const supported = supportedContracts ?? DEFAULT_SUPPORTED_CONTRACTS;
  return supported.includes(contract);
}

/**
 * Fase 9 — contracts válidos para UNA acción concreta.
 *
 * Principio: cada action está definida por un único contract canónico
 * (el declarado en `defaultContractPerOperation` del executor o el
 * derivado del nombre de la op). Si una acción fuera polimórfica y
 * admitiera múltiples modos, debería ser `governed` — esa es la
 * naturaleza de governed como envelope sin binding ontológico.
 *
 * En la UI, el drawer del contract sólo debe ofrecer este conjunto.
 * Cuando contiene un único elemento (lo habitual), el chip se muestra
 * como badge informativo, sin override.
 */
export function resolveActionSupportedContracts(
  defaultContract: Contract,
  serviceSupported?: readonly Contract[],
): readonly Contract[] {
  const serviceAll = serviceSupported ?? DEFAULT_SUPPORTED_CONTRACTS;
  if (serviceAll.includes(defaultContract)) return [defaultContract];
  // Fallback defensivo: si por algún motivo el default no está en el
  // soporte del service, ofrecemos el primero que el service declare.
  return serviceAll.length > 0 ? [serviceAll[0]] : [defaultContract];
}
