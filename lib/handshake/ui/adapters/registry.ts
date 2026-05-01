// lib/handshake/ui/adapters/registry.ts
// ═══════════════════════════════════════════════════════════════════
// UI adapter registry — Fase 5.3 (paralelo del backend registry)
// ═══════════════════════════════════════════════════════════════════
//
// Registro plug-in de `HandshakeUIAdapter`s por service key. El UI
// core (wizard, editors) no conoce a Airtable/Slack/Shopify — pregunta
// al registry y delega.
//
// Diseño idéntico al backend `lib/handshake/adapters/registry.ts`:
//   · Map global mutable, idempotente
//   · Sin auto-discovery — registro explícito desde cada adapter
//   · `getUIAdapter()` lanza error si la key no existe
//   · `tryGetUIAdapter()` safe (returns undefined)
//   · `clearUIRegistry()` solo para tests
// ═══════════════════════════════════════════════════════════════════

import { HandshakeUIAdapter, UnknownUIServiceError } from './types';

const registry = new Map<string, HandshakeUIAdapter>();

/**
 * Registra un adapter UI bajo su `service` key. Sobrescribe si ya existe
 * (último registro gana — útil para hot-reload en dev).
 */
export function registerUIAdapter(adapter: HandshakeUIAdapter): void {
  if (!adapter || typeof adapter.service !== 'string' || !adapter.service) {
    throw new Error('registerUIAdapter: adapter must have a non-empty `service` key');
  }
  registry.set(adapter.service, adapter);
}

/**
 * Obtiene el adapter UI por service key. Lanza UnknownUIServiceError
 * si no está registrado.
 */
export function getUIAdapter(service: string): HandshakeUIAdapter {
  const adapter = registry.get(service);
  if (!adapter) throw new UnknownUIServiceError(service, registeredUIServices());
  return adapter;
}

/** Lookup safe — devuelve undefined en lugar de lanzar. */
export function tryGetUIAdapter(service: string): HandshakeUIAdapter | undefined {
  return registry.get(service);
}

/** Lista keys registradas (introspección/debug + service picker). */
export function registeredUIServices(): string[] {
  return Array.from(registry.keys()).sort();
}

/**
 * Lista todos los adapters registrados (UI puede iterar para mostrar
 * service picker con icon + displayName de cada uno).
 */
export function allUIAdapters(): HandshakeUIAdapter[] {
  return Array.from(registry.values());
}

/** Elimina todos los adapters. Solo para tests. */
export function clearUIRegistry(): void {
  registry.clear();
}
