// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakeView.helpers.ts — Fase 5.11
//
// Lógica pura del HandshakeView. Tres responsabilidades:
//
//   1. Conversión draft ↔ payload de API (strip flag UI-only)
//   2. Aplicar / quitar `signedAs` flag (sign success / fork as draft)
//   3. Agregación + dedupe de issues (client-side + server-side)
//
// El componente React es shell sobre estos helpers.
// ═══════════════════════════════════════════════════════════════════

import type {
  HandshakeContract as HandshakeContractType,
  HandshakeDraft,
  HandshakePolicies,
  HandshakeValidationIssue,
  Identity,
  ServiceSchemaSnapshot,
} from '@/lib/handshake/types';
import type { SignHandshakeResponse } from '@/lib/handshake/ui/api';
import type {
  HandshakeDraftInboundBinding,
  HandshakeDraftOutboundBinding,
  HandshakeDraftValue,
  HandshakeSignedFlag,
} from './types';

// ──────────────────────────────────────────────────────────────────
// Draft conversion — strip UI-only state for API payload
// ──────────────────────────────────────────────────────────────────

/**
 * Convierte el value del UI (con flag `signedAs`) al payload canónico
 * que aceptan los endpoints `/api/handshake/{validate,sign}`. Solo
 * descarta `signedAs`; todos los demás campos pasan tal cual.
 *
 * Idempotente: si `value.signedAs` no existe, devuelve el mismo shape
 * sin la prop. El consumer no debe asumir igualdad de referencia.
 */
export function toHandshakeDraft(value: HandshakeDraftValue): HandshakeDraft {
  // Destructuring out signedAs — el resto es la shape canonical.
  const { signedAs: _signedAs, ...draft } = value;
  return draft as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Signed flag lifecycle
// ──────────────────────────────────────────────────────────────────

/**
 * Aplica el flag `signedAs` al value tras una firma exitosa. Toma el
 * response del endpoint /sign y arma el flag con los 5 campos canónicos.
 */
export function applySignedFlag(
  value:    HandshakeDraftValue,
  response: SignHandshakeResponse,
): HandshakeDraftValue {
  const flag: HandshakeSignedFlag = {
    actionTypeVersionId: response.actionTypeVersionId,
    versionNumber:       response.versionNumber,
    handshakeHash:       response.handshakeHash,
    signedAt:            response.signedAt,
    signedBy:            response.signedBy,
  };
  return { ...value, signedAs: flag };
}

/**
 * Remueve el flag `signedAs` del value — vuelve al modo draft editable.
 * El handshake firmado en BD no se toca; el usuario puede volver a
 * firmar esta misma config (no-op porque mismo hash) o editarla
 * (creando una nueva version_number al firmar).
 */
export function forkAsDraft(value: HandshakeDraftValue): HandshakeDraftValue {
  if (value.signedAs === undefined) return value;
  const { signedAs: _signedAs, ...rest } = value;
  return rest as HandshakeDraftValue;
}

// ──────────────────────────────────────────────────────────────────
// Issue aggregation — client-side + server-side
// ──────────────────────────────────────────────────────────────────

/**
 * Combina issues client-side + server-side y deduplica por (path, code,
 * message). El cliente puede detectar errores antes que el server
 * (typing en vivo); cuando el server responde, evitamos duplicar.
 */
export function aggregateIssues(
  client: HandshakeValidationIssue[],
  server: HandshakeValidationIssue[],
): HandshakeValidationIssue[] {
  const seen = new Set<string>();
  const out: HandshakeValidationIssue[] = [];
  for (const issue of [...client, ...server]) {
    const key = `${issue.severity}|${issue.path}|${issue.code}|${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out;
}

/** ¿Algún issue blocking (severity === 'error')? */
export function hasBlockingIssue(issues: HandshakeValidationIssue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

/** Cuenta issues por severity. Útil para badges en el header. */
export function countIssuesBySeverity(
  issues: HandshakeValidationIssue[],
): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const i of issues) {
    if (i.severity === 'error') errors++;
    else if (i.severity === 'warning') warnings++;
  }
  return { errors, warnings };
}

// ──────────────────────────────────────────────────────────────────
// Display helpers
// ──────────────────────────────────────────────────────────────────

/**
 * Trunca el SHA-256 hex a un fingerprint corto para chips/badges
 * (primeros 8 + últimos 4). Si el input no parece un hash válido,
 * devuelve el input tal cual (defensivo).
 */
export function shortHandshakeHash(hash: string): string {
  if (typeof hash !== 'string') return '';
  if (hash.length < 12) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-4)}`;
}

/**
 * Formatea un ISO timestamp para display compacto (`YYYY-MM-DD HH:mm`).
 * Devuelve el input tal cual si no parsea — sin throws.
 */
export function formatSignedAt(isoTimestamp: string): string {
  if (!isoTimestamp) return '';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    ` ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
  );
}

// ──────────────────────────────────────────────────────────────────
// Mode discriminator
// ──────────────────────────────────────────────────────────────────

export type HandshakeViewMode = 'draft' | 'signed';

export function viewModeOf(value: HandshakeDraftValue): HandshakeViewMode {
  return value.signedAs === undefined ? 'draft' : 'signed';
}

// ──────────────────────────────────────────────────────────────────
// Legacy → canonical migration — Fase 6.4
// ──────────────────────────────────────────────────────────────────
//
// Hasta Fase 6.4 los consumidores guardaban el handshake en
// `node.data.handshake` con la shape legacy `{ identity, outbound,
// inbound, policies? }` (sin header, sin snapshot). El nuevo flow
// canonical usa `HandshakeDraftValue` completo (header + snapshot +
// signedAs). Este helper migra al vuelo: read-time tolerance.
//
// `HandshakeBodyLike` es structural — acepta tanto la shape legacy
// como un slice de HandshakeDraftValue. El header se inyecta from
// caller (que conoce actionTypeId, workspaceId, etc).

/**
 * Body subset que el migrator acepta. Cubre la shape legacy
 * `{ identity, outbound, inbound, policies? }` Y un slice del
 * HandshakeDraftValue canonical (mismos field names, solo opcional
 * para tolerancia).
 */
export interface HandshakeBodyLike {
  identity?: Identity | null;
  outbound?: HandshakeDraftOutboundBinding[];
  inbound?:  HandshakeDraftInboundBinding[];
  policies?: HandshakePolicies;
  /** Si el body ya tiene snapshot (porque viene de un canonical), se honra. */
  serviceSchemaSnapshot?: ServiceSchemaSnapshot;
  /** Si el body ya tiene signedAs (porque viene de un canonical), se honra. */
  signedAs?: HandshakeSignedFlag;
}

export interface HandshakeDraftHeader {
  actionTypeId:          string;
  workspaceId:           string;
  objectTypeId:          string;
  contract:              HandshakeContractType;
  service:               string;
  resource:              string;
  operation:             string;
  serviceSchemaSnapshot: ServiceSchemaSnapshot;
}

/**
 * Construye un `HandshakeDraftValue` canonical desde un body
 * potencialmente legacy + el header conocido por el caller.
 *
 *   · Si `body.identity` es null/undefined → fallback a `{ kind: 'none' }`.
 *   · Si `body.serviceSchemaSnapshot` viene poblado (caller leyó un
 *     canonical), tiene precedencia sobre `header.serviceSchemaSnapshot`
 *     — el body es la fuente de verdad cuando ya existió un draft.
 *   · `body.signedAs` se preserva tal cual (incluyendo undefined).
 *
 * Idempotente: aplicar dos veces no cambia el resultado.
 */
export function legacyToHandshakeDraftValue(
  body:   HandshakeBodyLike,
  header: HandshakeDraftHeader,
): HandshakeDraftValue {
  const draft: HandshakeDraftValue = {
    actionTypeId: header.actionTypeId,
    workspaceId:  header.workspaceId,
    objectTypeId: header.objectTypeId,
    contract:     header.contract,
    service:      header.service,
    resource:     header.resource,
    operation:    header.operation,
    identity:     body.identity ?? { kind: 'none' },
    outbound:     body.outbound ?? [],
    inbound:      body.inbound  ?? [],
    policies:     body.policies ?? {},
    serviceSchemaSnapshot: body.serviceSchemaSnapshot ?? header.serviceSchemaSnapshot,
  };
  if (body.signedAs !== undefined) {
    draft.signedAs = body.signedAs;
  }
  return draft;
}

/**
 * Snapshot vacío para usar como placeholder cuando aún no se
 * descubrió el schema. El executor lo rechazaría (`sign` valida
 * via Zod), pero el UI lo necesita para que el draft tenga shape
 * válida durante la edición.
 */
export function emptyServiceSchemaSnapshot(service: string): ServiceSchemaSnapshot {
  return {
    service,
    version:      'unknown',
    discoveredAt: '1970-01-01T00:00:00Z',
    serviceData:  {},
  };
}

/**
 * ¿El snapshot es el placeholder vacío? Útil para gating del Sign
 * button + para detectar si la discovery aún no se ejecutó.
 */
export function isPlaceholderSnapshot(snapshot: ServiceSchemaSnapshot | null | undefined): boolean {
  if (!snapshot) return true;
  return (
    snapshot.version === 'unknown' &&
    snapshot.discoveredAt === '1970-01-01T00:00:00Z'
  );
}
