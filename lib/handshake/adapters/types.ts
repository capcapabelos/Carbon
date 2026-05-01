// lib/handshake/adapters/types.ts
// ═══════════════════════════════════════════════════════════════════
// HandshakeServiceAdapter — contract genérico para servicios externos
// ═══════════════════════════════════════════════════════════════════
//
// Distinto y complementario al `ServiceAdapter` de `lib/services/types.ts`
// (ese es UI-oriented: template, locators, discovery URLs para el wizard).
//
// Este `HandshakeServiceAdapter` es el contrato de runtime/sign-time del
// handshake paradigm:
//
//   · discoverSchema()        → llama al servicio, devuelve snapshot
//                                congelado para `serviceSchemaSnapshot`
//   · actionProfile()         → matriz operation → contract/identity/...
//   · nativeTypeToCanonical() → mapea nativeType del servicio a uno de
//                                los 27 CanonicalDataType del OT
//   · canonicalToNativeType() → preferido en este servicio para un
//                                canonical (null si no expressable)
//   · isWritable()            → si una nativeType es válida en outbound
//   · nativeTypes()           → introspección completa (UI listings)
//
// Servicio-agnóstico en core, servicio-específico en cada implementación.
// El `service` key (lowercase) une adapter ↔ handshakes.service column.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import type {
  CanonicalDataType,
  HandshakeContract,
  Identity,
  ServiceSchemaSnapshot,
} from '../types';

// ──────────────────────────────────────────────────────────────────
// Discovery params — shape libre per servicio (Airtable: baseId+tableId)
// ──────────────────────────────────────────────────────────────────
export type AdapterDiscoveryParams = Record<string, unknown>;

// ──────────────────────────────────────────────────────────────────
// ActionProfile — qué primitivos del handshake aplican a una operation
// ──────────────────────────────────────────────────────────────────
//
// Para Airtable la matriz es:
//
//   operation | contract    | needsIdentity | identityKind | outbound | inbound | batch
//   ──────────────────────────────────────────────────────────────────────────────────
//   create    | reciprocal  | false         | none         | true     | true    | false
//   update    | reciprocal  | true          | externalId   | true     | true    | false
//   upsert    | reciprocal  | true          | fieldMatch   | true     | true    | false
//   delete    | outbound    | true          | externalId   | false    | false   | false
//   get       | inbound     | true          | externalId   | false    | true    | false
//   getMany   | inbound     | false         | insertOnly   | false    | true    | true
//   search    | inbound     | false         | insertOnly   | false    | true    | true
//
export interface ActionProfile {
  service:       string;
  resource:      string;
  operation:     string;
  contract:      HandshakeContract;
  needsIdentity: boolean;
  identityKind:  Identity['kind'];
  hasOutbound:   boolean;
  hasInbound:    boolean;
  /** Inbound batch (getMany, search). Implica que la response es array de items. */
  batchInbound:  boolean;
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeMapping — descriptor de un native type en el adapter
// ──────────────────────────────────────────────────────────────────
export interface NativeTypeMapping {
  /** Namespaced key — ej. 'airtable:singleLineText'. */
  nativeType: string;
  /** OT canonical destino, o null si el servicio expresa algo sin equivalente claro. */
  canonical:  CanonicalDataType | null;
  /** Si false → solo válido en inbound bindings (read-only en el servicio). */
  writable:   boolean;
  /** Si true → es un campo de sistema (recordId, createdTime…) que no aparece en bindings de usuario. */
  systemField: boolean;
}

// ──────────────────────────────────────────────────────────────────
// Execution-time shapes — service-agnostic
// ──────────────────────────────────────────────────────────────────

/**
 * Identity payload resuelto (post-source-interpreter), service-agnostic.
 * El adapter decide cómo materializarlo en su request específico.
 */
export type ResolvedIdentity =
  | { kind: 'none' }
  | { kind: 'externalId'; value: unknown; serviceField: string }
  | { kind: 'fieldMatch'; mergeFields: Record<string, unknown> }
  | { kind: 'compound';   value: unknown }
  | { kind: 'insertOnly' };

/**
 * Input al `assembleRequest` del adapter. Service-agnostic — el executor
 * resuelve outbound + identity vía source-interpreter y el adapter
 * traduce a la shape específica del servicio.
 */
export interface AssembleRequestInput {
  /** Schema snapshot congelado at sign-time (ej. base+table+fields para Airtable). */
  serviceSchemaSnapshot: Record<string, unknown>;
  /** Map serviceField → resolved value (de outbound bindings). */
  resolvedOutbound: Record<string, unknown>;
  /**
   * Metadatos por outbound binding (serviceField → nativeType + required).
   * Permite al adapter validar tipos service-specific antes de armar el
   * request (rechazar nativeTypes desconocidos, fail-loud si un Object
   * canonical va a un text-class field sin json_stringify, etc.).
   *
   * Optional para retro-compat con tests/adapters legacy. Adapters
   * nuevos deberían exigirlo si quieren validación type-aware.
   */
  outboundBindings?: ReadonlyArray<{
    serviceField:      string;
    serviceNativeType: string;
    required:          boolean;
  }>;
  /** Identity resuelta (kind + valores). */
  identity: ResolvedIdentity;
  /** Profile activo (operation, contract, batch flag…). */
  profile: ActionProfile;
  /**
   * Continuation token de la página anterior (paginación). El pipeline
   * lo pasa al ejecutar el round N de un batch op (getMany/search). El
   * adapter decide cómo materializarlo en el request específico (Airtable
   * usa `offset`; Slack usa `cursor`; Notion usa `start_cursor`).
   *
   * Solo aplica cuando `profile.batchInbound === true`. Para single-item
   * ops el pipeline no hace loop, así que este campo se ignora.
   */
  continuationToken?: string;
}

/**
 * Una row "iterable" extraída del response del servicio. El executor
 * itera estos items y aplica inbound bindings a cada uno.
 *
 * Para operaciones single-item (create/get/update), el adapter devuelve
 * `[item]`. Para batch (getMany/search), `[item, item, ...]`.
 */
export interface ParsedResponseItem {
  /** Map serviceField → raw value. Indexable por inbound bindings. */
  fields: Record<string, unknown>;
  /** Identity capturada del response (ej. recordId del create). null si N/A. */
  identity: { externalId?: string; mergeKeys?: Record<string, unknown> } | null;
  /** Raw item completo — para audit/debug. */
  raw: unknown;
}

// ──────────────────────────────────────────────────────────────────
// HandshakeServiceAdapter — contrato principal
// ──────────────────────────────────────────────────────────────────
export interface HandshakeServiceAdapter<TSchemaData = Record<string, unknown>> {
  /** Lowercase service key — matches handshakes.service column. */
  service:     string;
  displayName: string;

  // ── Sign-time / introspection ──────────────────────────────────

  /**
   * Descubre el schema dinámico del servicio at sign-time.
   * El snapshot devuelto se persiste en handshakes.service_schema_snapshot
   * y queda inmutable hasta el próximo sign.
   */
  discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<TSchemaData>>;

  /**
   * Lookup del profile para (resource, operation). Lanza Error si la
   * combinación no es soportada por este servicio.
   */
  actionProfile(resource: string, operation: string): ActionProfile;

  /**
   * Native type → uno de los 27 canónicos. null si el adapter no puede
   * mapear (caller debe decidir: rechazar binding o aplicar normalization).
   */
  nativeTypeToCanonical(nativeType: string): CanonicalDataType | null;

  /**
   * Canonical → native type preferido en este servicio. null si el
   * servicio no tiene un equivalente natural (ej. Vector en Airtable).
   */
  canonicalToNativeType(canonical: CanonicalDataType): string | null;

  /** Conveniencia: ¿este nativeType puede aparecer en outbound bindings? */
  isWritable(nativeType: string): boolean;

  /** Introspección completa — lista todos los native types del adapter. */
  nativeTypes(): NativeTypeMapping[];

  // ── Execution-time ─────────────────────────────────────────────

  /**
   * Construye el `parameters` payload service-specific desde valores
   * resueltos. Es el ÚNICO lugar donde el shape del request del servicio
   * vive. El executor llama esto, pasa el resultado a la pipeline de
   * delegate (legacy ServiceExecutor) y olvida.
   */
  assembleRequest(input: AssembleRequestInput): Record<string, unknown>;

  /**
   * Convierte un response crudo del ServiceExecutor en una lista
   * canónica de items que el executor itera. Single-item ops devuelven
   * array de 1; batch ops devuelven N. Si el response es error o vacío
   * → array vacío (el executor decide qué hacer según contract).
   */
  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[];

  /**
   * Extrae el continuation token del response crudo para paginación.
   * Devuelve `null` cuando no hay más páginas (la última o única).
   *
   * Solo se invoca cuando `profile.batchInbound === true`. Adapters que
   * no soportan paginación pueden omitirlo — el pipeline asume "una sola
   * página" y rompe el loop.
   *
   * Airtable: lee `response.offset`. Slack: `response_metadata.next_cursor`.
   * Notion: `response.next_cursor` cuando `has_more === true`.
   */
  extractContinuationToken?(
    rawResponse: unknown,
    profile:     ActionProfile,
  ): string | null;
}

// ──────────────────────────────────────────────────────────────────
// Errores tipados
// ──────────────────────────────────────────────────────────────────
export class UnsupportedOperationError extends Error {
  constructor(service: string, resource: string, operation: string) {
    super(`Service '${service}' does not support operation '${resource}:${operation}'`);
    this.name = 'UnsupportedOperationError';
  }
}

export class SchemaDiscoveryError extends Error {
  constructor(service: string, message: string, public readonly cause?: unknown) {
    super(`Schema discovery failed for service '${service}': ${message}`);
    this.name = 'SchemaDiscoveryError';
  }
}

/**
 * Outbound binding cita un nativeType que el adapter no reconoce. Suele
 * ocurrir por schema drift (re-discover removió/renombró el field) o por
 * un canonical type que el servicio no representa nativamente.
 */
export class UnknownNativeTypeError extends Error {
  constructor(
    public readonly service:           string,
    public readonly serviceField:      string,
    public readonly serviceNativeType: string,
  ) {
    super(
      `Service '${service}': outbound binding for '${serviceField}' uses unknown nativeType ` +
      `'${serviceNativeType}'. Re-discover the schema or pick a different field.`,
    );
    this.name = 'UnknownNativeTypeError';
  }
}

/**
 * Resolved value es non-primitive pero target nativeType expresa un texto.
 * Sin un transform `json_stringify` aplicado en el source, el servicio
 * recibirá `[object Object]` o un payload nested rejected. Fail-loud.
 */
export class UnsafeSerializationError extends Error {
  constructor(
    public readonly service:           string,
    public readonly serviceField:      string,
    public readonly serviceNativeType: string,
    public readonly receivedKind:      'object' | 'array',
  ) {
    super(
      `Service '${service}': serviceField '${serviceField}' (${serviceNativeType}) expects a ` +
      `primitive value but received an ${receivedKind}. Add a 'json_stringify' transform to the ` +
      `binding source, or pick a structured native type (Array→multipleSelects, Object→…).`,
    );
    this.name = 'UnsafeSerializationError';
  }
}
