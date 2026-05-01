// ═══════════════════════════════════════════════════════════════════
// contract/handshake/types.ts — Fase 5.1 alignment
//
// Capa de adaptación entre los types canónicos del backend
// (`@/lib/handshake/types`) y los needs del UI (draft state + signed
// flag). Los componentes del wizard consumen los types del backend
// vía esta barrel — single source of truth.
//
// Nada de definiciones duplicadas. Si algo no encaja con el backend,
// es bug del backend o del UI, no del puente.
// ═══════════════════════════════════════════════════════════════════

import type {
  BindingSource,
  CanonicalDataType,
  Handshake,
  HandshakeDraft,
  HandshakeContract as BackendHandshakeContract,
  HandshakePolicies,
  HandshakeValidationCode,
  HandshakeValidationIssue,
  Identity,
  InboundBinding,
  MergeKey,
  NormalizationRule,
  OutboundBinding,
  ServiceSchemaSnapshot,
} from '@/lib/handshake/types';

// ────────────────────────────────────────────────────────────────────
// Re-exports — single source of truth, no duplicación
// ────────────────────────────────────────────────────────────────────

export type {
  BindingSource,
  CanonicalDataType,
  Handshake,
  HandshakeDraft,
  HandshakePolicies,
  HandshakeValidationCode,
  HandshakeValidationIssue,
  Identity,
  InboundBinding,
  MergeKey,
  NormalizationRule,
  OutboundBinding,
  ServiceSchemaSnapshot,
};

/** Discriminator de Identity (5 kinds: none, externalId, fieldMatch, compound, insertOnly). */
export type IdentityKind = Identity['kind'];

/** Contract directional type del handshake (outbound | inbound | reciprocal). */
export type HandshakeContractType = BackendHandshakeContract;

// ────────────────────────────────────────────────────────────────────
// UI-only state types
// ────────────────────────────────────────────────────────────────────

/**
 * Flag que el UI añade para tracking del estado draft/signed sin tocar
 * el shape backend. Si está presente → handshake fue firmado y persistido.
 *
 * El UI muestra read-only mode cuando signedAs !== undefined.
 * "Fork as new draft" remueve signedAs.
 */
export interface HandshakeSignedFlag {
  actionTypeVersionId: string;
  versionNumber:       number;
  handshakeHash:       string;  // SHA-256 hex (64 chars)
  signedAt:            string;  // ISO timestamp
  signedBy:            string;  // Clerk user id
}

/**
 * Valor que el UI maneja durante el wizard. Extiende `HandshakeDraft`
 * del backend pero aflojando los IDs de bindings (en draft pueden ser
 * uuids locales aún no persistidos) y añadiendo el flag `signedAs`.
 *
 * Diferencias con `Handshake` (signed):
 *   · Sin `id`, `actionTypeVersionId`, `handshakeHash`, `signedAt`,
 *     `signedBy` (vienen al firmar)
 *   · `outbound[].id` y `outbound[].handshakeId` opcionales (UI genera
 *     uuids locales para `id` desde la creación; `handshakeId` se
 *     llena al persistir)
 *   · `signedAs?` puede estar populated tras firmar (modo read-only)
 */
export interface HandshakeDraftValue {
  // Header / lineage (parcial — sin handshakeId/actionTypeVersionId hasta firma)
  actionTypeId: string;
  workspaceId:  string;
  objectTypeId: string;

  // Contract envelope
  contract:  HandshakeContractType;
  service:   string;
  resource:  string;
  operation: string;

  // Body
  identity:               Identity;
  outbound:               HandshakeDraftOutboundBinding[];
  inbound:                HandshakeDraftInboundBinding[];
  policies:               HandshakePolicies;
  serviceSchemaSnapshot:  ServiceSchemaSnapshot;

  // UI flag — populated solo cuando ya fue firmado
  signedAs?: HandshakeSignedFlag;
}

/** Outbound binding en draft — id local opcional, handshakeId aún ausente. */
export type HandshakeDraftOutboundBinding =
  Omit<OutboundBinding, 'handshakeId'> & { handshakeId?: string };

/** Inbound binding en draft — id local opcional, handshakeId aún ausente. */
export type HandshakeDraftInboundBinding =
  Omit<InboundBinding, 'handshakeId'> & { handshakeId?: string };

// ────────────────────────────────────────────────────────────────────
// Constantes
// ────────────────────────────────────────────────────────────────────

/**
 * Draft vacío — base para wizard fresh. Caller llena los campos del
 * header (workspaceId, actionTypeId, objectTypeId, contract envelope,
 * serviceSchemaSnapshot) tras los primeros pasos del wizard.
 */
export const EMPTY_HANDSHAKE_DRAFT_BODY = {
  identity: { kind: 'none' as const } as Identity,
  outbound: [] as HandshakeDraftOutboundBinding[],
  inbound:  [] as HandshakeDraftInboundBinding[],
  policies: {} as HandshakePolicies,
};

// ────────────────────────────────────────────────────────────────────
// Discriminadores (helpers de tipo)
// ────────────────────────────────────────────────────────────────────

export function isSignedHandshake(value: HandshakeDraftValue): boolean {
  return value.signedAs !== undefined;
}

export function isDraftHandshake(value: HandshakeDraftValue): boolean {
  return value.signedAs === undefined;
}

// ────────────────────────────────────────────────────────────────────
// UI-only validation tuple — Fase 6.4
// ────────────────────────────────────────────────────────────────────
//
// Forma compacta para los inline errors que `HandshakePanel` renderea
// por sección. `HandshakeView` lo adapta a `HandshakeValidationIssue`
// canonical vía `legacyToIssue` antes de mostrarlos al user.
//
// El canonical `HandshakeValidationIssue` (severity/path/code/message)
// es lo que el server-side validate produce; este tuple solo vive en
// el cliente para el feedback per-section del panel.

export type HandshakeValidationError = {
  section: 'identity' | 'outbound' | 'inbound' | 'policies' | 'general';
  message: string;
};
