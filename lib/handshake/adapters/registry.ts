// lib/handshake/adapters/registry.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake adapter registry — Fase 4
// ═══════════════════════════════════════════════════════════════════
//
// Registro plug-in de `HandshakeServiceAdapter`s por service key. El
// executor handshake-driven NO conoce a Airtable, Slack, Shopify, etc.
// — pregunta al registry por el adapter del service del handshake y
// delega lo service-specific a él.
//
// Add new service = `register(myAdapter)` + import side-effect en algún
// barrel. El executor no se toca.
//
// Diseño:
//   · Map global mutable, idempotente (re-register sobrescribe).
//   · Sin auto-discovery — los adapters se registran explícitamente,
//     idealmente desde su propio módulo (side-effect import).
//   · `getAdapter()` lanza error claro si la key no existe.
//   · `clearRegistry()` solo para tests (no exportado del barrel).
// ═══════════════════════════════════════════════════════════════════

import type { HandshakeServiceAdapter } from './types';

// Acepta adapters con cualquier TSchemaData. El executor lo trata como
// opaco (pasa el snapshot al adapter sin inspeccionar), así que la
// varianza del genérico no aporta type safety útil aquí.
type AnyAdapter = HandshakeServiceAdapter<any>;

const registry = new Map<string, AnyAdapter>();

/**
 * Registra un adapter bajo su `service` key. Sobrescribe si ya existe
 * (último registro gana — útil para hot-reload en dev y mocks en test).
 */
export function register(adapter: AnyAdapter): void {
  if (!adapter || typeof adapter.service !== 'string' || !adapter.service) {
    throw new Error('register: adapter must have a non-empty `service` key');
  }
  registry.set(adapter.service, adapter);
}

/**
 * Obtiene el adapter por service key. Lanza UnknownServiceError si no
 * está registrado — el caller debe catchearlo y traducir a HTTP error.
 */
export function getAdapter(service: string): AnyAdapter {
  const adapter = registry.get(service);
  if (!adapter) throw new UnknownServiceError(service);
  return adapter;
}

/** Lookup safe — devuelve undefined en lugar de lanzar. */
export function tryGetAdapter(service: string): AnyAdapter | undefined {
  return registry.get(service);
}

/** Lista keys de adapters registrados (introspección/debug). */
export function registeredServices(): string[] {
  return Array.from(registry.keys()).sort();
}

/** Elimina todos los adapters. Solo para tests. */
export function clearRegistry(): void {
  registry.clear();
}

export class UnknownServiceError extends Error {
  readonly service: string;
  constructor(service: string) {
    super(
      `No HandshakeServiceAdapter registered for service '${service}'. ` +
      `Registered: ${registeredServices().join(', ') || '(none)'}`,
    );
    this.name    = 'UnknownServiceError';
    this.service = service;
    Object.setPrototypeOf(this, UnknownServiceError.prototype);
  }
}
