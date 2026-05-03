// ═══════════════════════════════════════════════════════════════════
// lib/services/types.ts — Service Adapter contract
//
// A `ServiceAdapter` is the single front-door for everything the
// wizard/mapping-canvas needs to know about a service: its action
// catalog (template), its native-type vocabulary, and — once we wire
// Phase B — dynamic schema discovery and resource-locator providers.
//
// Separation of concerns:
//   · lib/executors/services/<service>.executor.ts  → runtime API calls
//   · lib/services/<service>/                       → wizard-time config
//
// Runtime and wizard cross-reference each other only through the
// service `key` (lowercase) — not shared types.  This avoids pulling
// server-only code into the client bundle.
// ═══════════════════════════════════════════════════════════════════

import type {
  ConnectorTemplate,
  OntologyDataType,
} from '@/components/workspace/tabs/modelmanager/actiontypes/templates/types';

// ────────────────────────────────────────────────────────────────────
// Native type descriptor
//
// The "language" a service speaks at the field level.  Each key is a
// namespaced identifier (e.g. `airtable:singleSelect`, `stripe:money`)
// that TemplateField.nativeType references.  The descriptor drives:
//   · render hints (Phase C: native-type-aware static value inputs)
//   · ontology compatibility (which OT types bridge cleanly to it)
//   · writability (some native types — formulas, timestamps — are
//     response-only and cannot be put in a request body)
// ────────────────────────────────────────────────────────────────────

export interface NativeTypeDescriptor {
  /** Namespaced unique key (e.g. `airtable:singleSelect`). */
  key:         string;
  /** Human-readable label shown in tooltips/popovers. */
  displayName: string;
  /** OT data types that naturally bridge to this native type (no transform needed). */
  ontologyCompat: readonly OntologyDataType[];
  /**
   * Whether the user can assign a value to a field of this type.
   * Airtable formulas, rollups, createdTime, autoNumber… are response-
   * only and throw 422 if sent in a request body.
   */
  writable: boolean;
  /**
   * Short description for UI (e.g. "Dropdown from a fixed choice set").
   * Kept optional because not every descriptor needs prose.
   */
  description?: string;
  /**
   * Static config shape for this native type (e.g. singleSelect needs
   * `choices`, currency needs `scale` + `symbol`).  The actual values
   * come per-field from TemplateField.nativeConfig (or from dynamic
   * schema discovery at runtime).
   */
  configKeys?: readonly string[];
}

// ────────────────────────────────────────────────────────────────────
// Service adapter
// ────────────────────────────────────────────────────────────────────

export interface ServiceAdapter {
  /** Lowercase unique key (matches ConnectorTemplate.service). */
  key: string;
  /** Human-readable service name. */
  displayName: string;
  /**
   * Static action catalog + endpoint fields.
   * Stage C: opcional. Servicios sin template caen al modo manual del
   * HandshakePanel (sin discovery, input typed por el usuario). Solo
   * los servicios con `lib/services/<svc>/template.ts` propio aportan
   * schema estático aquí.
   */
  template?: ConnectorTemplate;
  /**
   * Native type vocabulary for this service, keyed by `NativeTypeDescriptor.key`
   * (e.g. `airtable:singleSelect`).  Fields in the template reference entries
   * here via `nativeType`.
   */
  nativeTypes: Record<string, NativeTypeDescriptor>;

  // ── Phase B — discovery capabilities (declarative) ────────────────
  /**
   * If true, the action modal requires the user to select a credential
   * before any locator/schema discovery can run.  The modal exposes a
   * credential picker at the top.
   */
  requiresCredentials?: boolean;
  /**
   * Locator definitions — keyed by template field key (e.g. `base`,
   * `table`, `view`).  When a field has a locator registered, its
   * static-value input is replaced by a dropdown fetched from `listUrl`.
   * Dependencies are substituted via `{depKey}` placeholders in the URL.
   */
  locators?: Record<string, LocatorDefinition>;
  /**
   * Dynamic field discovery — fetches the service's per-record schema
   * and injects those fields into the action modal as dynamic fields
   * (request.fields.* for writes, response.fields.* for reads).
   */
  schemaDiscovery?: SchemaDiscoveryConfig;
}

export interface LocatorDefinition {
  /**
   * URL to GET (relative, starting with `/api/services/...`).
   * `{credentialId}` and any dep key (e.g. `{baseId}`) are substituted
   * before the fetch.  The response is expected to return a JSON
   * object with the array under the key given in `resultsKey`.
   */
  listUrl:     string;
  /**
   * Field keys whose current values must be resolved before this
   * locator can fetch.  Example: `tables` depends on `base`.
   */
  dependsOn?:  string[];
  /** Key in the response JSON that holds the options array. */
  resultsKey:  string;
  /** Key in each option object that maps to the option value (stored). */
  valueKey:    string;
  /** Key in each option object that maps to the option label (displayed). */
  labelKey:    string;
}

export interface SchemaDiscoveryConfig {
  /**
   * URL to GET.  `{credentialId}` and dep keys are substituted before
   * the fetch.  The response is expected to return `{ success, fields }`
   * where `fields` is a `TemplateField[]`.
   */
  schemaUrl:   string;
  /** Field keys whose values are required to discover the schema. */
  dependsOn:   string[];
}
