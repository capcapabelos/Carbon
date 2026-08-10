// lib/compute/engines/index.ts
//
// EL REGISTRY de motores — `Engine` → `EngineAdapter`. Un mapa total: todo valor del
// eje motor tiene adaptador, así que preguntar "¿quién puede ejecutar esto?" es una
// consulta al registry, no una cadena de ifs esparcida por los call-sites.
//
// INERTE en F2: nada lo llama todavía. Su primer consumidor es `runQuery` (F4), que
// pedirá un motor SQL por `getSqlEngine()` y despachará el `QueryRequest` cerrado.
// El registry es el punto donde la capa-3 (selección automática) se enchufará —
// hoy la política aún no existe y NO se finge (junction.md §9, principio 12).

import type { Engine } from '../contract';
import {
  isSqlEngine,
  EngineCapabilityError,
  EngineUnavailableError,
  type EngineAdapter,
  type SqlEngineAdapter,
} from '../engine-adapter';
import { duckdbEngine } from './duckdb';
import { mlrunnerEngine } from './mlrunner';
import { karmaEngine } from './karma';
import { pgEngine } from './pg';
import { sparkEngine } from './spark';

/** Mapa TOTAL (`Record<Engine, …>`): añadir un valor a `Engine` sin registrar su
 *  adaptador rompe en tsc — el registry no puede quedarse corto en silencio. */
const REGISTRY: Record<Engine, EngineAdapter> = {
  duckdb: duckdbEngine,
  mlrunner: mlrunnerEngine,
  karma: karmaEngine,
  pg: pgEngine,
  spark: sparkEngine,
};

/** El adaptador de un motor. Total: nunca undefined. */
export function getEngineAdapter(engine: Engine): EngineAdapter {
  return REGISTRY[engine];
}

/** Todos los adaptadores (para introspección / diagnóstico / la futura selección). */
export function listEngines(): EngineAdapter[] {
  return Object.values(REGISTRY);
}

/**
 * El adaptador de un motor EXIGIENDO que acepte SQL de usuario y esté disponible.
 * Es la puerta de `runQuery`: falla LOUD y distinguiendo el porqué —
 *   · `EngineCapabilityError`  → el motor no hace SQL (mlrunner, pg): error de
 *      SELECCIÓN, reintentar con otro motor tiene sentido.
 *   · `EngineUnavailableError` → sí hace SQL pero no está cableado aquí (karma):
 *      error de DESPLIEGUE, reintentar con el mismo motor no.
 * Distinguirlos es lo que permitirá a la capa-3 degradar con criterio en vez de
 * tratar todo fallo como "el motor petó".
 */
export function getSqlEngine(engine: Engine): SqlEngineAdapter {
  const adapter = REGISTRY[engine];
  const caps = adapter.capabilities();
  if (!isSqlEngine(adapter)) {
    // Un motor cableable-pero-no-cableado (karma) reporta indisponibilidad, no
    // incapacidad: el mensaje debe decir "falta la env", no "no sabe SQL".
    if (!caps.available && caps.unavailableReason) {
      throw new EngineUnavailableError(engine, caps.unavailableReason);
    }
    throw new EngineCapabilityError(engine, 'SQL de usuario');
  }
  if (!caps.available) {
    throw new EngineUnavailableError(engine, caps.unavailableReason ?? 'sin configurar');
  }
  return adapter;
}

/** Los motores que HOY pueden servir una query SQL (aptos + cableados). */
export function availableSqlEngines(): SqlEngineAdapter[] {
  return listEngines().filter(
    (a): a is SqlEngineAdapter => isSqlEngine(a) && a.capabilities().available,
  );
}

export { duckdbEngine, mlrunnerEngine, karmaEngine, pgEngine, sparkEngine };
export type { EngineAdapter, SqlEngineAdapter };
