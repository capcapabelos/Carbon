// lib/executors/handshake/types.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake executor — Fase 4 — types
// ═══════════════════════════════════════════════════════════════════
//
// Estructuras runtime que el executor handshake-driven manipula.
// Diseñado para ser SERVICE-AGNOSTIC: nada aquí menciona Airtable,
// Slack, Shopify. Lo service-specific vive en el adapter (registry).
//
// El "LoadedHandshake" es el resultado de leer las 5 tablas
// (handshakes + identity + outbound + inbound + identity_keys) y
// reconstruir el documento canónico que el resto de la pipeline
// consume.
//
// ───────────────────────────────────────────────────────────────────
// Fase 4.X — Forward-compat slots (diferidos a 9.x post-UI)
// ───────────────────────────────────────────────────────────────────
//
// El paradigma declara primitivos que la Fase 4.1 NO implementa pero
// reserva con `NotImplemented*Error` en runtime. La UI v1 (Fase 5)
// debe filtrar estos slots de los pickers — no exponer al usuario lo
// que el executor todavía rechaza.
//
// 4.5 — Inbound binding `fallback` BindingSource
//   Estado: campo persiste en `handshake_inbound_bindings.fallback`
//   pero `applyInbound` (sync) no lo resuelve. Para resolverlo hay
//   que: (a) refactor applyInbound a async, (b) inyectar
//   ResolverContext desde el orchestrator, (c) testear chain con
//   fallback profundo (transform/computed sobre fallback).
//   UI v1: oculto (los inbound bindings v1 solo declaran serviceField
//   directo + normalization opcional).
//
// 4.6 — Identity kind 'compound'
//   Estado: shape declarado en `Identity` (JSONata expression), schema
//   acepta. Runtime → throws `NotImplementedIdentityKindError` desde
//   `resolvePrimaryKey` y `resolveIdentity`. Para implementar: reusar
//   source-interpreter (computed kind) para evaluar la expression
//   contra el item.properties y la otRow, devolver string PK.
//   UI v1: dropdown de identity kind solo expone none / externalId /
//   fieldMatch / insertOnly.
//
// 4.7 — Conflict policies 'last-write-wins' y 'manual'
//   Estado: shape declarado en `HandshakePolicies.conflictResolution`.
//   Runtime → throws `NotImplementedConflictPolicyError` desde
//   `applyConflictPolicy`. Para implementar:
//     LWW: el adapter debe capturar `lastModifiedTime` del response y
//          el executor compararlo con `objects.updated_at`. Requiere
//          extender `ParsedResponseItem.identity` con timestamp.
//     manual: tabla nueva `pending_reviews` con la row preparada y
//             la existing; el resolver humano la materializa o descarta.
//   UI v1: dropdown de conflictResolution solo expone service-wins
//   y ot-wins.
// ═══════════════════════════════════════════════════════════════════

import type { Handshake } from '@/lib/handshake/types';
import type { HandshakeServiceAdapter } from '@/lib/handshake/adapters/types';

/**
 * Metadata mínima del object_type que el sync layer necesita para
 * resolver primary_key, title y conflict targets. Pre-cargado por el
 * loader (Fase 4.1.1) para evitar queries extra en el sync hot path.
 */
export interface LoadedObjectTypeMeta {
  id:                string;
  /** column_name en object_type_properties que actúa como PK lógica del OT. */
  primaryKeyColumn:  string | null;
  /** column_name que se materializa como `objects.name` para humans-friendly UI. */
  titleColumn:       string | null;
}

/**
 * Snapshot completo cargado desde DB + adapter resuelto + version
 * info denormalizada. El executor lo construye una vez y lo pasa por
 * referencia a cada stage (validate, resolveOutbound, identity, etc.).
 */
export interface LoadedHandshake {
  /** Documento canónico reconstruido desde las 5 tablas. */
  handshake: Handshake;
  /**
   * Adapter del servicio del handshake. Pre-resuelto por el loader
   * (lookup en el registry) para evitar que cada stage haga el call.
   */
  adapter:   HandshakeServiceAdapter<any>;
  /** Versión del action_type asociada — se persiste en el audit. */
  versionNumber: number;
  /** OT meta pre-cargado para el sync layer (Fase 4.1.1). */
  ot: LoadedObjectTypeMeta;
}

/**
 * Identity resuelta — service-agnostic. El adapter consume esto
 * en `assembleRequest` y lo traduce a la shape del servicio.
 */
export type ResolvedIdentity =
  | { kind: 'none' }
  | { kind: 'externalId'; value: unknown; serviceField: string }
  | { kind: 'fieldMatch'; mergeFields: Record<string, unknown> }
  | { kind: 'compound';   value: unknown }
  | { kind: 'insertOnly' };

/**
 * Per-item OT properties materializadas tras aplicar inbound bindings
 * + normalization. El executor las pasa a syncOutputToOntology.
 */
export interface ResolvedOtItem {
  /** Map otProperty → value. */
  properties: Record<string, unknown>;
  /** Identity capturada del servicio (para reciprocal sync-back). */
  externalIdentity: { externalId?: string; mergeKeys?: Record<string, unknown> } | null;
  /** Raw response item (audit). */
  raw: unknown;
}

/**
 * Counters denormalizados que el executor reporta al persist layer.
 * Subset de los campos de `action_type_executions` que no requieren
 * leer el report jsonb completo.
 */
export interface HandshakeOtSyncResult {
  upserted: number;
  updated:  number;
  skipped:  number;
  errors:   Array<{ rowKey: string; message: string }>;
}

/**
 * Reporte completo persistido en `action_type_executions.report`.
 * Shape espejo del legacy `ActionTypeExecutionReport` para mantener
 * audit unificado, con campos handshake-específicos añadidos.
 */
export interface HandshakeExecutionReport {
  /** Identidad del handshake ejecutado. */
  handshakeId:        string;
  handshakeHash:      string;
  actionTypeId:       string;
  actionTypeVersionId: string;

  /** Contract envelope. */
  service:   string;
  resource:  string;
  operation: string;
  contract:  Handshake['contract'];

  /** Validación pre-execute. */
  validation: { ok: boolean; issues: Array<{ code: string; message: string; path: string }> };

  /** Request enviado al servicio (sanitized — sin credentials). */
  serviceRequest: { resource: string; operation: string; params: Record<string, unknown> };

  /** Response del servicio. */
  serviceResponse: { success: boolean; data?: unknown; error?: string };

  /** OT sync (solo si contract.syncsToOt). */
  otSync: HandshakeOtSyncResult | null;

  /** Timing breakdown. */
  timing: {
    loadMs:     number;
    validateMs: number;
    outboundMs: number;
    delegateMs: number;
    inboundMs:  number;
    syncMs:     number;
    totalMs:    number;
  };
}
