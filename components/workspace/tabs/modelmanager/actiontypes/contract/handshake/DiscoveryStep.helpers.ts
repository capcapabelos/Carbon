// ═══════════════════════════════════════════════════════════════════
// contract/handshake/DiscoveryStep.helpers.ts — Fase 6.3
//
// Lógica pura del DiscoveryStep:
//
//   · State machine (idle / ready / discovering / success / error)
//   · ¿Está listo para discover? (credentialId + adapter + locators OK)
//   · Resumen del snapshot para el header colapsado
//   · Conteo de fields del schema para el badge "12 fields"
//
// Service-agnostic. El componente React es un thin shell sobre estos.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceSchemaSnapshot } from '@/lib/handshake/types';
import type {
  HandshakeUIAdapter,
  LocatorDescriptor,
} from '@/lib/handshake/ui/adapters/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';
import { allLocatorsResolved, unresolvedLocatorIds } from './editor/widgets/ServiceLocatorPicker.helpers';

// ──────────────────────────────────────────────────────────────────
// Mode — discriminated union
// ──────────────────────────────────────────────────────────────────

export type DiscoveryMode =
  | 'no-adapter'        // service no tiene UI adapter registrado
  | 'no-credential'     // adapter OK, pero credentialId aún no provisto
  | 'awaiting-locators' // credentialId OK, locators sin resolver
  | 'ready'             // todo listo, esperando click "Discover"
  | 'discovering'       // request en flight
  | 'error'             // último request falló
  | 'success';          // snapshot poblado, modo colapsado

// ──────────────────────────────────────────────────────────────────
// Mode resolver
// ──────────────────────────────────────────────────────────────────

export interface ResolveModeArgs {
  adapter:      HandshakeUIAdapter | undefined;
  credentialId: string | null;
  params:       AdapterDiscoveryParams;
  snapshot:     ServiceSchemaSnapshot | null;
  isDiscovering: boolean;
  error:         string | null;
}

/**
 * Devuelve el modo del DiscoveryStep dado el estado actual. Pure.
 * Snapshot tiene precedencia sobre todo lo demás (modo `success`)
 * salvo que estemos re-discovering activamente.
 */
export function resolveDiscoveryMode(args: ResolveModeArgs): DiscoveryMode {
  if (args.isDiscovering) return 'discovering';
  if (args.error)         return 'error';
  if (args.snapshot)      return 'success';
  if (!args.adapter)      return 'no-adapter';
  if (!args.credentialId) return 'no-credential';
  if (!locatorsAllResolved(args.adapter, args.params)) return 'awaiting-locators';
  return 'ready';
}

function locatorsAllResolved(
  adapter: HandshakeUIAdapter,
  params:  AdapterDiscoveryParams,
): boolean {
  const locators = adapter.locators ?? [];
  if (locators.length === 0) return true; // adapter sin locators → ready inmediato
  return allLocatorsResolved({ locators, params });
}

// ──────────────────────────────────────────────────────────────────
// Ready check (button enable state)
// ──────────────────────────────────────────────────────────────────

/**
 * El botón "Discover schema" se habilita solo en modo `ready`.
 * Helpers separados de `resolveDiscoveryMode` para que el componente
 * no tenga que comparar strings en cada render.
 */
export function isReadyToDiscover(args: ResolveModeArgs): boolean {
  return resolveDiscoveryMode(args) === 'ready';
}

// ──────────────────────────────────────────────────────────────────
// Snapshot summary (collapsed view + badges)
// ──────────────────────────────────────────────────────────────────

export interface SnapshotSummary {
  /** Nombre legible del resource principal (ej. "Customers" para Airtable). */
  resourceLabel: string | null;
  /** Cantidad de fields descubiertos. */
  fieldCount:    number;
  /** Versión del schema/API del servicio. */
  version:       string;
  /** ISO timestamp de cuando se descubrió. */
  discoveredAt:  string;
}

/**
 * Resume un snapshot para mostrar en el modo `success` colapsado.
 * Heurística genérica: lee `serviceData.fields[]` (convención de
 * Airtable/Notion/HubSpot) y busca el "resource label" en `serviceData.table.name`,
 * `serviceData.channel.name`, etc. Returns null cuando no encuentra.
 */
export function summarizeSnapshot(
  snapshot: ServiceSchemaSnapshot | null,
): SnapshotSummary | null {
  if (!snapshot) return null;
  const data = snapshot.serviceData as Record<string, unknown> | undefined;
  if (!data) {
    return {
      resourceLabel: null,
      fieldCount:    0,
      version:       snapshot.version,
      discoveredAt:  snapshot.discoveredAt,
    };
  }

  return {
    resourceLabel: extractResourceLabel(data),
    fieldCount:    countFields(data),
    version:       snapshot.version,
    discoveredAt:  snapshot.discoveredAt,
  };
}

function extractResourceLabel(data: Record<string, unknown>): string | null {
  // Convención: el resource principal es el "child del leaf locator".
  // Para Airtable: serviceData.table.name.
  // Para Slack:    serviceData.channel.name.
  // Para Notion:   serviceData.database.title.
  // Probamos las claves comunes en orden de specificity.
  const candidates = ['table', 'channel', 'database', 'collection', 'resource'];
  for (const key of candidates) {
    const node = data[key];
    if (node && typeof node === 'object') {
      const name = (node as { name?: unknown; title?: unknown }).name
                ?? (node as { title?: unknown }).title;
      if (typeof name === 'string' && name.length > 0) return name;
    }
  }
  return null;
}

function countFields(data: Record<string, unknown>): number {
  const fields = data.fields;
  return Array.isArray(fields) ? fields.length : 0;
}

// ──────────────────────────────────────────────────────────────────
// Pretty messages (i18n-ready)
// ──────────────────────────────────────────────────────────────────

/**
 * Mensaje human-readable para cada modo. Usado en el header del
 * DiscoveryStep cuando el modo es informativo (no-adapter, no-credential…).
 */
export function describeMode(mode: DiscoveryMode): string {
  switch (mode) {
    case 'no-adapter':        return 'Service does not support schema discovery.';
    case 'no-credential':     return 'Pick a credential before discovering the schema.';
    case 'awaiting-locators': return 'Pick the resource locators below to enable discovery.';
    case 'ready':              return 'Ready to discover the schema.';
    case 'discovering':        return 'Discovering schema…';
    case 'error':              return 'Discovery failed. Pick a different resource or retry.';
    case 'success':            return 'Schema discovered.';
  }
}

/**
 * Lista los locator ids pendientes de resolver. Útil para el mensaje
 * "Waiting for: baseId, tableId" en el header del DiscoveryStep.
 */
export function listMissingLocators(
  adapter: HandshakeUIAdapter | undefined,
  params:  AdapterDiscoveryParams,
): string[] {
  if (!adapter) return [];
  const locators: ReadonlyArray<LocatorDescriptor> = adapter.locators ?? [];
  if (locators.length === 0) return [];
  return unresolvedLocatorIds({ locators, params });
}
