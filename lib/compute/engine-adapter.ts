// lib/compute/engine-adapter.ts
// ============================================================================
// F2 — LA ABSTRACCIÓN DE MOTOR (capa-2 del Furnace).
// ============================================================================
//
// Junction resuelve QUÉ se quiere (identidad, binding, gobernanza, frescura) y
// DÓNDE viven los bytes (el `Substrate`, que resuelven read-router/write-router).
// Lo que falta es QUIÉN computa. Hasta aquí eso era IMPLÍCITO: el closure `iceberg`
// que cada caller pasa a `run<T>` siempre llamaba a ml-runner, así que el nombre
// `iceberg` hacía doble trabajo (formato Y ejecutor). Este fichero rompe ese doble
// trabajo: el motor pasa a ser un ADAPTADOR intercambiable detrás de la puerta.
//
// PRINCIPIO: cero motor nuevo. Cada adaptador ENVUELVE un cliente que YA existe
// (duck-client, read-client, iceberg-native-write). Añadir un motor = un adaptador,
// no tocar cada call-site.
//
// ⚠️ CORRECCIÓN AL DISEÑO PREVIO (verificada contra el código, 2026-07-28): el plan
// original daba por hecho que los cuatro motores implementarían `runQuery(sql)`. Es
// FALSO y no se puede fingir:
//   · `mlrunner` NO expone ningún endpoint SQL — su superficie son ops ESTRUCTURADAS
//     (`/lakehouse/{read,aggregate,ingest,ingest-parquet,checksum,plan-files}`;
//     verificado en services/ml-runner/app/routers/lakehouse.py). No hay `/query`.
//   · `pg` no es un servicio al que mandar SQL: es la query JSONB que escribe el
//     propio caller sobre `dataset_rows`. SQL de usuario ahí no significa nada.
// Un `runQuery` universal que lanzara en dos de cuatro motores sería una capa hueca
// (justo lo que junction.md §9 principio 12 prohíbe). Por eso la capacidad SQL es una
// EXTENSIÓN declarada (`SqlEngineAdapter`), no un método del contrato base: el tipo
// dice la verdad sobre qué puede cada motor, y `runQuery` (F4) solo despacha a los
// que la tienen.
//
// Ver docs/architecture/junction.md §4 · junction-f2-engine-adapter.md.
// ============================================================================

import type { Engine, Substrate, QueryRequest, QueryResult } from './contract';

// ── Capacidades declaradas (el input de la capa-3, selección automática) ───────

/** Dialecto de la frontera de entrada del motor. `none` = el motor no acepta SQL de
 *  usuario (su superficie son ops estructuradas). */
export type EngineDialect = 'duckdb' | 'substrait' | 'trino' | 'none';

/**
 * Lo que un motor PUEDE hacer, declarado — no adivinado. Es lo que la capa-3
 * (selección automática) consumirá para elegir ejecutor sin intentar-y-fallar.
 *
 * `available` es DISTINTO de las capacidades: dice si este deployment concreto tiene
 * el motor configurado y alcanzable (env presente). Karma "puede" leer SQL nativo
 * pero HOY no está cableado; separar ambas cosas evita que un motor no desplegado
 * mienta sobre sí mismo.
 *
 * ⚠️ CONTRATO DE EVALUACIÓN: `capabilities()` se evalúa EN CADA LLAMADA, leyendo
 * `process.env`. NO se cachea y NO es estable a lo largo de un request. Es
 * deliberado —así un cambio de configuración se refleja sin reiniciar, y los tests
 * pueden ajustar el entorno— pero significa que un llamante que necesite un valor
 * consistente debe capturarlo UNA vez y pasarlo, no re-invocar `capabilities()`.
 */
export interface EngineCapabilities {
  /** Substrato sobre el que opera (dónde viven los bytes que computa). */
  substrate: Substrate;
  /** ¿Acepta SQL de usuario? (⇔ el adaptador implementa `SqlEngineAdapter`). */
  sql: boolean;
  /** ¿Ejecuta lecturas (SELECT / ops de lectura estructuradas)? */
  read: boolean;
  /** ¿Ejecuta escritura (DML o ingest)? */
  write: boolean;
  /** Dialecto de entrada; `none` cuando `sql` es false. */
  dialect: EngineDialect;
  /** ¿Está configurado y alcanzable en ESTE deployment? (env presente). */
  available: boolean;
  /** Lista blanca de features SQL cubiertas — el capability-check determinista de la
   *  capa-3 (junction.md §6). Vacía = sin declarar todavía (se puebla con el harness
   *  diferencial de F3, no por fe). */
  features: readonly string[];
  /** Por qué NO está disponible, cuando `available` es false (observabilidad). */
  unavailableReason?: string;
}

// ── El contrato base: todo motor se identifica y declara qué puede ─────────────

export interface EngineAdapter {
  readonly engine: Engine;
  capabilities(): EngineCapabilities;
}

/**
 * La EXTENSIÓN de los motores que sí ejecutan SQL de usuario (hoy: `duckdb`;
 * mañana: `karma` en lectura). `runQuery` de Junction despacha EXCLUSIVAMENTE aquí.
 *
 * El `QueryRequest` llega CERRADO: SQL ya cualificado a FQN física, binding de las N
 * tablas resuelto y `GovernanceContext` armado. El motor es un ejecutor CIEGO — no
 * resuelve nombres lógicos, no decide política, no ve credenciales.
 */
export interface SqlEngineAdapter extends EngineAdapter {
  runQuery(req: QueryRequest, opts?: { signal?: AbortSignal }): Promise<QueryResult>;
}

/** Narrowing: ¿este adaptador acepta SQL de usuario? */
export function isSqlEngine(adapter: EngineAdapter): adapter is SqlEngineAdapter {
  return adapter.capabilities().sql && typeof (adapter as SqlEngineAdapter).runQuery === 'function';
}

// ── Errores de frontera ───────────────────────────────────────────────────────

/** El motor existe pero no puede hacer lo que se le pide (p.ej. SQL a `mlrunner`,
 *  o un write a un motor read-only). Es un error de SELECCIÓN, no de ejecución. */
export class EngineCapabilityError extends Error {
  readonly code = 'ENGINE_CAPABILITY';
  constructor(
    readonly engine: Engine,
    readonly needed: string,
  ) {
    super(`[junction] el motor "${engine}" no soporta ${needed}`);
    this.name = 'EngineCapabilityError';
  }
}

/** El motor es apto pero no está configurado/desplegado en este entorno. */
export class EngineUnavailableError extends Error {
  readonly code = 'ENGINE_UNAVAILABLE';
  constructor(
    readonly engine: Engine,
    reason: string,
  ) {
    super(`[junction] el motor "${engine}" no está disponible: ${reason}`);
    this.name = 'EngineUnavailableError';
  }
}

// ── Helper compartido por los adaptadores ─────────────────────────────────────

/** Union de los schemas de las tablas del binding, primero-gana por nombre de
 *  columna. Es EXACTAMENTE la semántica del overlay que `buildDuckReadPlan` ya
 *  produce (duck-plan.ts:91-95) — se centraliza aquí para que todo motor que
 *  necesite decodificar tipos complejos derive el overlay del MISMO sitio. */
export function bindingOverlaySchema(
  entries: ReadonlyArray<{ schema?: Array<{ name: string }> }>,
): Array<{ name: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string }> = [];
  for (const e of entries) {
    for (const c of e.schema ?? []) {
      if (c?.name && !seen.has(c.name)) {
        seen.add(c.name);
        out.push(c);
      }
    }
  }
  return out;
}
