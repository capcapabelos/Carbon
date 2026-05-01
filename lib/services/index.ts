// ═══════════════════════════════════════════════════════════════════
// lib/services/index.ts — Service adapter registry
//
// Central lookup for everything the wizard/mapping-canvas needs per
// service.  Adding a new service:
//   1. Create lib/services/<service>/ with `template.ts`, `nativeTypes.ts`
//      and `index.ts` exporting a ServiceAdapter.
//   2. Import + register the adapter in the ADAPTERS array below.
//   3. (Optional — Phase B) add schema.ts + locators.ts for dynamic
//      schema discovery and resource locator providers.
//
// The existing templates/ directory under components/ still works —
// any service that hasn't migrated yet is picked up by that registry.
// This adapter registry is opt-in per service.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceAdapter, NativeTypeDescriptor } from './types';
import { airtableAdapter } from './airtable';

export type { ServiceAdapter, NativeTypeDescriptor };

// ── Register adapters here ──────────────────────────────────────────
const ADAPTERS: ServiceAdapter[] = [
  airtableAdapter,
  // stripeAdapter,
  // sharepointAdapter,
  // ...
];

const byKey: Map<string, ServiceAdapter> = new Map(
  ADAPTERS.map((a) => [a.key.toLowerCase(), a]),
);

/**
 * Look up a service adapter by service key (case-insensitive).
 * Returns null if the service has no adapter yet (legacy path falls
 * back to the components/templates/ registry for template lookup).
 */
export function getServiceAdapter(serviceKey: string): ServiceAdapter | null {
  return byKey.get(serviceKey.toLowerCase()) ?? null;
}

/**
 * Resolve a native type descriptor for a given service + type key.
 * Returns null if the service or the type isn't registered.
 */
export function getNativeType(
  serviceKey: string,
  nativeTypeKey: string,
): NativeTypeDescriptor | null {
  const adapter = getServiceAdapter(serviceKey);
  if (!adapter) return null;
  return adapter.nativeTypes[nativeTypeKey] ?? null;
}

/** True when the service has migrated to the adapter registry. */
export function hasAdapter(serviceKey: string): boolean {
  return byKey.has(serviceKey.toLowerCase());
}
