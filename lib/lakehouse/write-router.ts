// lib/lakehouse/write-router.ts
//
// El seam de escritura. Resuelve, por puerto, DÓNDE aterriza una escritura de filas.
//
// ══════════════════════════════════════════════════════════════════════════════
// D·2 · EL SUBSTRATO YA NO SE ELIGE: LO DECIDE LA CAPACIDAD DEL PUERTO.
//
// Hasta aquí el destino salía de un flag en `lakehouse_write_flags`, con scope por
// dataset > workspace > global > defecto del registry. Ese mecanismo existía para
// MIGRAR gradualmente entre dos substratos. Esta spec no migra: demuele el plano de
// datos de Postgres, y el final tiene un solo substrato — así que no hay nada que
// elegir y los flags son andamiaje (se borran con el resto en D·4).
//
// La regla, ahora:
//   · `maxMode: 'iceberg_native'` → SIEMPRE iceberg. El puerto sabe hacerlo; el flag
//     que lo mantenía en Postgres ya no se consulta. Aquí es donde 40 pins por dataset
//     («F4 pipeline-input pin») dejan de significar nada, sin tocarlos.
//   · `maxMode: 'pg'`            → el puerto SÓLO sabe escribir el plano legacy. No es
//     una opción, es una capacidad que se cierra: `ingest.stream` y `row.edit` fallan
//     en voz alta; `dataset.manifest` es control-plane (punteros a fichero, no dato
//     tabular) y se muda a una tabla de Index — ver §D·2 de
//     docs/architecture/legacy-plane-removal.md.
//
// Sigue sin haber fallback silencioso: una lectura puede caerse a otro substrato y
// seguir siendo correcta; una ESCRITURA no —volver a `dataset_rows` tras haber (o no
// haber) commiteado un snapshot partiría la fuente de verdad en dos—. Un puerto capaz
// cuyo call-site no traiga brazo iceberg LANZA.
// ══════════════════════════════════════════════════════════════════════════════

import { getWriterSpec, type SinkMode, type FlagRow } from './port-registry';
// Mismo vocabulario de ejes que el read seam (la piedra del contrato de Junction):
// el router resuelve el SUBSTRATO; el MOTOR viaja en el resuelto. Type-only.
import type { Substrate, Engine } from '../compute/contract';

export interface ResolveSinkOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
}

/** Seam inyectable, conservado por firma. D·2 · ya no se consultan flags, así que no
 *  se usa; desaparece con el resto del andamiaje en D·4. */
export interface SinkRouterDeps {
  loadFlags?: (writerId: string) => Promise<FlagRow<SinkMode>[]>;
}

export interface WriteExecutors<T> {
  /** La escritura al plano legacy. D·2 · OPCIONAL: sólo la ejecutan los puertos que
   *  únicamente saben escribir Postgres, y ésos están en cierre. */
  postgres?: () => Promise<T>;
  /** La escritura Iceberg-nativa. Obligatoria de hecho para todo puerto con
   *  `maxMode: 'iceberg_native'` — sin ella, `run()` lanza. */
  iceberg?: (sink: DatasetRowSink) => Promise<T>;
}

export interface DatasetRowSink {
  writerId: string;
  datasetId: string;
  /** The SUBSTRATE resolved for THIS write after mode resolution + capability clamp
   *  — where the bytes land. Orthogonal to `engine` (who writes them). */
  sink: Substrate;
  /** The ENGINE that will perform the write on that substrate (F2). Inert today:
   *  the `run<T>` closures are unchanged; this is observability + the input that
   *  lets `runQuery`'s DML path pick an `EngineAdapter`. Substrate `pg` → the
   *  caller's own writer (`pg`); substrate `iceberg` → `mlrunner` (the native
   *  control-plane) unless the port declares otherwise. */
  engine: Engine;
  /** El modo efectivo = la capacidad declarada del puerto (D·2: ya no hay resolución
   *  de flags, así que `mode` y la capacidad son la misma cosa). */
  mode: SinkMode;
  /** Human-readable why, for logging/observability. */
  reason: string;
  /** Run the right executor (no fallback for iceberg — see module header). */
  run<T>(executors: WriteExecutors<T>): Promise<T>;
}

// D·2 · Aquí vivía el loader de `lakehouse_write_flags` (con cache TTL). Se fue con la
// resolución por flags: el destino lo decide la capacidad del puerto.

/**
 * Resolve the write sink for a writer+dataset.
 *
 * Decision:
 *   1. Resolve the requested mode from flags (dataset > workspace > global >
 *      the writer's compile-time defaultMode).
 *   2. Clamp it down to the writer's maxMode (capability ceiling) — this is how
 *      oleada-2 surfaces stay pinned to Postgres regardless of a flag.
 *   3. iceberg_native → substrate 'iceberg'; pg | dual → substrate 'pg'.
 */
export async function resolveDatasetRowSink(
  writerId: string,
  datasetId: string,
  opts: ResolveSinkOpts = {},
  deps: SinkRouterDeps = {},
): Promise<DatasetRowSink> {
  const spec = getWriterSpec(writerId);
  if (!spec) {
    throw new Error(
      `[write-router] unknown writerId "${writerId}" — register it in lib/lakehouse/port-registry.ts`,
    );
  }

  // D·2 · El destino es la CAPACIDAD del puerto, no un flag. `lakehouse_write_flags`
  // ya no se lee: era el mando de una migración gradual entre dos substratos, y aquí
  // sólo va a quedar uno.
  const mode: SinkMode = spec.maxMode;
  const sink: Substrate = mode === 'iceberg_native' ? 'iceberg' : 'pg';
  // Motor por substrato (F2): sobre `pg` escribe el writer del propio caller; sobre
  // `iceberg` el ejecutor de HOY es el control-plane nativo (ml-runner).
  const engine: Engine = sink === 'pg' ? 'pg' : (spec.engine ?? 'mlrunner');
  const reason = `capacidad=${mode}`;

  const resolved: DatasetRowSink = {
    writerId,
    datasetId,
    sink,
    engine,
    mode,
    reason,
    async run<T>(executors: WriteExecutors<T>): Promise<T> {
      if (sink === 'iceberg') {
        // Sin fallback, nunca: volver a Postgres tras haber (o no haber) commiteado un
        // snapshot partiría la fuente de verdad. Un puerto capaz sin brazo iceberg es
        // un call-site sin migrar, y se dice en voz alta.
        if (!executors.iceberg) {
          throw new Error(
            `[write-router] ${writerId}: este puerto escribe Iceberg, pero el call-site ` +
              `sólo trae brazo Postgres. El plano de datos PG está en demolición ` +
              `(docs/architecture/legacy-plane-removal.md §D·2).`,
          );
        }
        return executors.iceberg(resolved);
      }

      // ⛔ substrato `pg` — el puerto SÓLO sabe escribir el plano legacy.
      if (!executors.postgres) {
        throw new Error(
          `[write-router] ${writerId}: sin brazo de escritura disponible.`,
        );
      }
      return executors.postgres();
    },
  };

  return resolved;
}
