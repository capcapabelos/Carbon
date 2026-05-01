// ═══════════════════════════════════════════════════════════════════
// editor/PoliciesEditor.helpers.ts — Fase 5.8
//
// Lógica pura del PoliciesEditor. Listas de opciones filtradas a v1
// (LWW + manual ocultos del UI; backend los rechaza con
// NotImplementedConflictPolicyError) + defaults + mutaciones inmutables.
// ═══════════════════════════════════════════════════════════════════

import type { HandshakePolicies } from '../types';

// ──────────────────────────────────────────────────────────────────
// Tipos derivados de HandshakePolicies del backend
// ──────────────────────────────────────────────────────────────────

export type ConflictResolution = NonNullable<HandshakePolicies['conflictResolution']>;
export type OnMissingRequired  = NonNullable<HandshakePolicies['onMissingRequired']>;
export type OnTypeMismatch     = NonNullable<HandshakePolicies['onTypeMismatch']>;

// ──────────────────────────────────────────────────────────────────
// Opciones disponibles en UI v1
// ──────────────────────────────────────────────────────────────────
//
// `last-write-wins` y `manual` están declarados en el shape backend
// pero el executor los rechaza con NotImplementedConflictPolicyError
// (Fase 4.X documentación de slots forward-compat). UI los filtra.

export const UI_CONFLICT_RESOLUTION_OPTIONS: ReadonlyArray<ConflictResolution> = [
  'service-wins',
  'ot-wins',
];

/** Lista completa incluyendo NotImplemented — solo para introspección. */
export const ALL_CONFLICT_RESOLUTION_OPTIONS: ReadonlyArray<ConflictResolution> = [
  'service-wins',
  'ot-wins',
  'last-write-wins',
  'manual',
];

export const UI_ON_MISSING_REQUIRED_OPTIONS: ReadonlyArray<OnMissingRequired> = [
  'fail',
  'skip-row',
  'use-default',
];

export const UI_ON_TYPE_MISMATCH_OPTIONS: ReadonlyArray<OnTypeMismatch> = [
  'coerce',
  'fail',
  'warn',
];

// ──────────────────────────────────────────────────────────────────
// Labels para los dropdowns
// ──────────────────────────────────────────────────────────────────

export const CONFLICT_RESOLUTION_LABELS: Record<ConflictResolution, string> = {
  'service-wins':    'Service wins — service overwrites OT properties (default)',
  'ot-wins':         'OT wins — preserve existing OT, only fill gaps',
  'last-write-wins': '(unsupported in v1)',
  'manual':          '(unsupported in v1)',
};

export const ON_MISSING_REQUIRED_LABELS: Record<OnMissingRequired, string> = {
  'fail':         'fail — abort execution if a required value is missing (default)',
  'skip-row':     'skip-row — drop the row, continue with the rest',
  'use-default':  'use-default — substitute null/empty without erroring',
};

export const ON_TYPE_MISMATCH_LABELS: Record<OnTypeMismatch, string> = {
  'coerce': 'coerce — try to convert to the declared OT type (default)',
  'fail':   'fail — abort execution on type mismatch',
  'warn':   'warn — log warning but pass through unchanged',
};

// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────

/**
 * Defaults explícitos del UI. El backend trata `undefined` como
 * `service-wins / fail / coerce`. El UI inicializa los dropdowns con
 * estos defaults y los persiste explícitamente al firmar.
 */
export const DEFAULT_CONFLICT_RESOLUTION:  ConflictResolution = 'service-wins';
export const DEFAULT_ON_MISSING_REQUIRED:  OnMissingRequired  = 'fail';
export const DEFAULT_ON_TYPE_MISMATCH:     OnTypeMismatch     = 'coerce';

export const DEFAULT_POLICIES: Required<HandshakePolicies> = {
  conflictResolution: DEFAULT_CONFLICT_RESOLUTION,
  onMissingRequired:  DEFAULT_ON_MISSING_REQUIRED,
  onTypeMismatch:     DEFAULT_ON_TYPE_MISMATCH,
};

/**
 * Resuelve el value efectivo del dropdown — usa el explícito si existe,
 * fallback al default. Permite que el UI muestre "service-wins" aunque
 * `policies.conflictResolution` sea undefined.
 */
export function effectivePolicies(
  policies: HandshakePolicies | undefined | null,
): Required<HandshakePolicies> {
  return {
    conflictResolution: policies?.conflictResolution ?? DEFAULT_CONFLICT_RESOLUTION,
    onMissingRequired:  policies?.onMissingRequired  ?? DEFAULT_ON_MISSING_REQUIRED,
    onTypeMismatch:     policies?.onTypeMismatch     ?? DEFAULT_ON_TYPE_MISMATCH,
  };
}

// ──────────────────────────────────────────────────────────────────
// Validación: opción seleccionada debe estar en whitelist UI
// ──────────────────────────────────────────────────────────────────

export function isUISupportedConflictResolution(
  value: ConflictResolution,
): boolean {
  return UI_CONFLICT_RESOLUTION_OPTIONS.includes(value);
}

export function isUISupportedOnMissingRequired(
  value: OnMissingRequired,
): boolean {
  return UI_ON_MISSING_REQUIRED_OPTIONS.includes(value);
}

export function isUISupportedOnTypeMismatch(
  value: OnTypeMismatch,
): boolean {
  return UI_ON_TYPE_MISMATCH_OPTIONS.includes(value);
}

/**
 * Valida un policies completo contra las whitelists UI. Devuelve
 * mensaje de error si alguna option es out-of-scope v1, null si OK.
 */
export function validatePolicies(
  policies: HandshakePolicies,
): string | null {
  if (
    policies.conflictResolution !== undefined &&
    !isUISupportedConflictResolution(policies.conflictResolution)
  ) {
    return `Conflict resolution '${policies.conflictResolution}' is declared but not supported in v1.`;
  }
  if (
    policies.onMissingRequired !== undefined &&
    !isUISupportedOnMissingRequired(policies.onMissingRequired)
  ) {
    return `On-missing-required '${policies.onMissingRequired}' is not a recognized option.`;
  }
  if (
    policies.onTypeMismatch !== undefined &&
    !isUISupportedOnTypeMismatch(policies.onTypeMismatch)
  ) {
    return `On-type-mismatch '${policies.onTypeMismatch}' is not a recognized option.`;
  }
  return null;
}

// ──────────────────────────────────────────────────────────────────
// Mutaciones inmutables
// ──────────────────────────────────────────────────────────────────

export function setConflictResolution(
  current: HandshakePolicies | undefined | null,
  value:   ConflictResolution,
): HandshakePolicies {
  return { ...(current ?? {}), conflictResolution: value };
}

export function setOnMissingRequired(
  current: HandshakePolicies | undefined | null,
  value:   OnMissingRequired,
): HandshakePolicies {
  return { ...(current ?? {}), onMissingRequired: value };
}

export function setOnTypeMismatch(
  current: HandshakePolicies | undefined | null,
  value:   OnTypeMismatch,
): HandshakePolicies {
  return { ...(current ?? {}), onTypeMismatch: value };
}

/**
 * Inicializa policies con todos los defaults explícitos. Útil cuando
 * el handshake está fresh y queremos que los dropdowns muestren values
 * persistidos (no el placeholder "default" implícito).
 */
export function initializeWithDefaults(
  current: HandshakePolicies | undefined | null,
): Required<HandshakePolicies> {
  return effectivePolicies(current);
}
