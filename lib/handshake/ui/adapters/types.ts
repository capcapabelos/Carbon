// lib/handshake/ui/adapters/types.ts
// ═══════════════════════════════════════════════════════════════════
// HandshakeUIAdapter — contract de extensión del UI per-service.
// ═══════════════════════════════════════════════════════════════════
//
// Dual UI del backend `HandshakeServiceAdapter`. Cada servicio aporta
// el conocimiento UI-specific (action profiles, render slots, locator
// pickers) sin tocar el core del wizard.
//
// Plug-in pattern: cada adapter se auto-registra al hacer import del
// módulo (side-effect). El UI core llama a `getUIAdapter(service)` —
// nunca hardcodea `if (service === 'airtable')`.
//
// Sincronización con backend
// ──────────────────────────
// El `actionProfile()` del UI debe ser COHERENTE con el del backend
// (`HandshakeServiceAdapter.actionProfile`). Si divergen, el executor
// runtime detectará drift en `validateHandshakeRuntime` y bloqueará.
// Recomendación: cada servicio implementa una sola fuente de verdad
// (matriz exportada desde un módulo común consumido por ambos lados).
// ═══════════════════════════════════════════════════════════════════

import type { ComponentType } from 'react';
import type {
  HandshakeContract,
  HandshakeDraft,
  HandshakeValidationIssue,
  Identity,
} from '@/lib/handshake/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';

// ──────────────────────────────────────────────────────────────────
// UIActionProfile — matriz operation → primitivos del handshake
// ──────────────────────────────────────────────────────────────────
//
// Mismo shape que el `ActionProfile` que `actionProfile.ts` expone hoy
// (con `staticResponseFields` que el inbound editor consume), más el
// `contract` sugerido (pre-Step 1 → user-overridable).
//
export interface UIActionProfile {
  service:               string;
  resource:              string;
  operation:             string;
  /** Contract sugerido por defecto. User puede sobreescribir. */
  contract:              HandshakeContract;
  /** Identity es obligatoria para validar el contrato. */
  needsIdentity:         boolean;
  /** Variante de Identity. */
  identityKind:          Identity['kind'];
  /** Hay bindings OT → servicio (request body). */
  hasOutbound:           boolean;
  /** Hay bindings servicio → OT (response). */
  hasInbound:            boolean;
  /** El inbound se aplica por cada record de un array (getMany/search). */
  batchInbound:          boolean;
  /** Fields siempre presentes en la respuesta. */
  staticResponseFields:  string[];
}

// ──────────────────────────────────────────────────────────────────
// Slot props — contracts de los componentes React que cada adapter
// puede aportar. En Fase 5.3 SOLO se declaran; las implementaciones
// vienen con airtableUIAdapter en 5.10.
// ──────────────────────────────────────────────────────────────────

/**
 * Slot del Step 2 del wizard. El usuario elige el resource del servicio
 * (base+table en Airtable, channel en Slack, store en Shopify…). El
 * value resultante se pasa luego a `discoverSchema()` como `params`.
 */
export interface ResourceLocatorProps {
  credentialId: string | null;
  value:        AdapterDiscoveryParams;
  onChange:     (next: AdapterDiscoveryParams) => void;
  /** Disabled mientras no hay credentialId. */
  disabled?:    boolean;
}

// ──────────────────────────────────────────────────────────────────
// Locator descriptors — Fase 5.9
// ──────────────────────────────────────────────────────────────────
//
// Forma declarativa para que un servicio describa sus pickers de
// resource (base+table en Airtable, workspace+channel en Slack…) sin
// aportar un componente custom.
//
// El `ServiceLocatorPicker` genérico lee `adapter.locators`, ordena
// topológicamente por `parentLocatorId`, y renderea dropdowns
// dependientes con loading/error/cascade reset built-in.
//
// El slot legacy `ResourceLocator` sigue disponible como override
// (si un servicio futuro necesita una UI no expresable en pickers
// dependientes), pero la ruta default es declarativa.

/** Una opción seleccionable dentro del dropdown de un locator. */
export interface LocatorOption {
  value: string;
  label: string;
}

/** Contexto pasado al adapter para construir la fetch URL. */
export interface LocatorFetchContext {
  credentialId: string;
  /** Valores ya seleccionados de locators ancestros (id → value). */
  parentValues: Record<string, string>;
}

/**
 * Descriptor declarativo de un locator. El servicio aporta solo:
 * cómo construir la URL, cómo parsear el response, y cuál es su
 * parent (si depende de otro). El picker genérico hace el resto.
 */
export interface LocatorDescriptor {
  /** Id único dentro del adapter. Usado como key en `AdapterDiscoveryParams`. */
  id: string;
  /** Display label para el dropdown. */
  label: string;
  /** Texto del primer option vacío (placeholder). */
  placeholder?: string;
  /** Si está set, este locator solo se habilita cuando el parent tiene value. */
  parentLocatorId?: string;
  /** Hint corto debajo del dropdown (opcional). */
  hint?: string;

  /**
   * Construye la fetch URL dado credentialId + valores de parents ya
   * seleccionados. Devuelve null si no hay dependencias suficientes
   * para hacer el fetch (el picker queda disabled hasta que las haya).
   */
  buildFetchUrl(ctx: LocatorFetchContext): string | null;

  /**
   * Parsea el JSON crudo del fetch en una lista de options. Si el
   * shape esperado no se cumple (e.g., `{ success: false }`), debe
   * lanzar Error con un mensaje human-readable — el picker lo muestra.
   */
  parseResponse(json: unknown): LocatorOption[];
}

/**
 * Slot opcional para enriquecer el render de un field del schema
 * snapshot. Por defecto el core renderea {name, type, badge}; el adapter
 * puede sobreescribir para mostrar metadata service-specific (choices
 * de singleSelect Airtable, badge de read-only, etc.).
 */
export interface FieldDescriptorProps {
  /** Forma libre — el adapter sabe leer su propio shape. */
  field: unknown;
}

/**
 * Slot opcional para configurar un static value cuyo destino es un
 * nativeType específico. Ej: serviceField espera `airtable:singleSelect`
 * → el adapter renderiza un dropdown con las choices.
 */
export interface NativeTypeConfigProps {
  nativeType:    string;
  /** Forma libre — el adapter sabe leer el field del schema snapshot. */
  serviceField:  unknown;
  value:         unknown;
  onChange:      (next: unknown) => void;
}

// ──────────────────────────────────────────────────────────────────
// HandshakeUIAdapter — contrato principal
// ──────────────────────────────────────────────────────────────────

export interface HandshakeUIAdapter {
  /** Lowercase service key — matches HandshakeServiceAdapter.service. */
  service:     string;
  /** Display name shown en el service picker (Step 1). */
  displayName: string;
  /** Optional logo / icon (URL or SVG component name). */
  icon?:       string;

  /**
   * Lookup del profile para (resource, operation). Devuelve null si
   * el servicio no soporta esta combinación — el caller cae a fallback
   * genérico derivado del contract.
   */
  actionProfile(resource: string, operation: string): UIActionProfile | null;

  /**
   * Lista de operations soportadas. Used por Step 1 para construir el
   * dropdown de operations al elegir el servicio.
   */
  supportedOperations(resource: string): string[];

  /**
   * Lista de resources soportados. La mayoría de servicios solo tienen
   * uno (Airtable: 'record'). Algunos pueden tener varios (Stripe:
   * 'customer', 'subscription', 'invoice', etc.).
   */
  supportedResources(): string[];

  // ── Slots de UI (opcionales en 5.3, implementados en 5.10) ───────

  /**
   * Locators declarativos — el `ServiceLocatorPicker` genérico los
   * consume y renderiza dropdowns dependientes. Default route para
   * la mayoría de servicios (Airtable, Slack, Notion, HubSpot…).
   */
  locators?: LocatorDescriptor[];

  /**
   * Override custom del Step 2. Se usa solo si un servicio tiene una
   * UI no expresable como dropdowns dependientes (ej. file picker,
   * tree explorer). Toma precedencia sobre `locators` si ambos están.
   */
  ResourceLocator?: ComponentType<ResourceLocatorProps>;

  /** Render rico de un field del schema snapshot. */
  FieldDescriptor?: ComponentType<FieldDescriptorProps>;
  /** Editor de static value para nativeType específico. */
  NativeTypeConfig?: ComponentType<NativeTypeConfigProps>;

  /**
   * Validador service-specific del body del draft (Fase 8.5).
   * Hook opcional para reglas que el core no puede expresar — el core
   * sabe del paradigma (identity kinds, binding shapes), no de los
   * invariantes del servicio.
   *
   * Casos de uso reales:
   *   · DynamoDB: count(fieldMatch.mergeKeys) debe matchear el
   *     keySchema arity (1 si HASH-only, 2 si HASH+RANGE).
   *   · Postgres: identity column debe ser PK declared en la tabla.
   *   · Stripe: customer.email debe estar bound (required por API).
   *
   * Devuelve issues con `severity` adecuada — los `error` bloquean
   * el Sign en HandshakeView.aggregateIssues; `warning` solo informa.
   *
   * Idempotente: el HandshakeView lo invoca en cada render del draft.
   * Tiene que ser cheap — sin async, sin fetch, sin side-effects.
   */
  validateBody?(draft: HandshakeDraft): HandshakeValidationIssue[];
}

// ──────────────────────────────────────────────────────────────────
// Errores tipados
// ──────────────────────────────────────────────────────────────────

export class UnknownUIServiceError extends Error {
  readonly service: string;
  constructor(service: string, registered: string[]) {
    super(
      `No HandshakeUIAdapter registered for service '${service}'. ` +
      `Registered: ${registered.join(', ') || '(none)'}`,
    );
    this.name    = 'UnknownUIServiceError';
    this.service = service;
    Object.setPrototypeOf(this, UnknownUIServiceError.prototype);
  }
}
