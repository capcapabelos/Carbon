// lib/lakehouse/read-router.ts
//
// The Stage 0b read seam (doc 02 §4). Every dataset-row reader stops hand-rolling
// `from('dataset_rows')` and instead resolves through resolveDatasetRowSource(),
// which decides — per reader and per dataset — whether to serve from Postgres
// (today) or Iceberg (via ml-runner), enforcing the freshness oracle and a
// per-reader, DB-flippable mode with an always-warm Postgres fallback.
//
// P0 scope: the seam, the corrected freshness gate, mode resolution, and the
// run() helper with fallback semantics. The Iceberg executor itself (the call
// to ml-runner POST /lakehouse/read) is wired by each reader in P1+; P0 readers
// pass only a `postgres` closure, so the seam is inert-but-ready until a reader
// is flipped via lakehouse_read_flags.

import {
  getReaderSpec,
  type ReadMode,
  type Freshness,
  type FlagRow,
} from './port-registry';
// El vocabulario de los DOS EJES vive en la piedra del contrato (Junction). El
// router resuelve el SUBSTRATO; el MOTOR viaja en el resuelto (F2, inerte hasta que
// `runQuery` despache por EngineAdapter). Import type-only → cero ciclo en runtime.
import type { Substrate, Engine } from '../compute/contract';

export interface ResolveOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
  /** Override the registry's freshness policy for this call (rare). */
  freshness?: Freshness;
}

/** Injectable seams for testing (defaults hit Supabase + the oracle). */
export interface RouterDeps {
  /** D·4 · Conservados por firma; ya no se consultan (ni flags ni oráculo). */
  loadFlags?: (readerId: string) => Promise<FlagRow<ReadMode>[]>;
}

export interface ReadExecutors<T> {
  /**
   * The existing Postgres read (untouched). Always required — it is the
   * fallback. Typed as `PromiseLike<T>` (not `Promise<T>`) so callers can
   * pass a Supabase query builder directly — `PostgrestBuilder` is thenable
   * but isn't a native `Promise` (no `catch`/`finally`/`Symbol.toStringTag`).
   */
  postgres: () => PromiseLike<T>;
  /** The Iceberg read (proxy to ml-runner POST /lakehouse/read). Optional in P0. */
  iceberg?: (src: DatasetRowSource) => Promise<T>;
}

export interface DatasetRowSource {
  readerId: string;
  datasetId: string;
  /** The SUBSTRATE resolved for THIS read after mode + freshness gating — where the
   *  bytes live. Orthogonal to `engine` (who computes). */
  source: Substrate;
  /** The ENGINE that will execute on that substrate (F2). Today it is stamped for
   *  observability + so `runQuery` knows which `EngineAdapter` to dispatch to; the
   *  `run<T>` closures below are unchanged, so this is inert. Substrate `pg` always
   *  means the caller's own JSONB query (`pg`); substrate `iceberg` defaults to
   *  `mlrunner` (the read-client proxy) unless the port declares otherwise. */
  engine: Engine;
  mode: ReadMode;
  freshness: Freshness;
  caughtUp: boolean;
  hasSnapshot: boolean;
  icebergSnapshotId: number | null;
  /** Human-readable why, for logging/observability. */
  reason: string;
  /** Run the right executor with fallback semantics (see resolveDatasetRowSource). */
  run<T>(executors: ReadExecutors<T>): Promise<T>;
}

// D·4 · Aquí vivía el loader de `lakehouse_read_flags`. Se fue con la elección de
// substrato: la tabla es andamiaje y se suelta en la migración 20261257.

/**
 * Resuelve la fuente de lectura de un puerto.
 *
 * ══════════════════════════════════════════════════════════════════════════════
 * D·4 · YA NO SE ELIGE SUBSTRATO, PORQUE SÓLO QUEDA UNO.
 *
 * Aquí vivía la maquinaria de la migración: un modo por puerto
 * (off/shadow/iceberg/iceberg_only) resuelto desde `lakehouse_read_flags` con scope
 * dataset > workspace > global, y un ORÁCULO DE FRESCURA (`iceberg_freshness()`) que
 * comparaba dos tablas de Postgres para autorizar —o no— una lectura del lakehouse.
 * Ese oráculo es el eslabón que §0 del entregable señala como el más grave: **la
 * autoridad sobre el lakehouse no estaba en el lakehouse**.
 *
 * Con el plano de datos de Postgres demolido no hay segundo substrato al que caerse,
 * así que no hay nada que autorizar ni contra qué estar fresco: la lectura ES la
 * verdad. Se van con ello el modo, el oráculo, el fallback transparente y el brazo
 * `postgres` de los ejecutores.
 * ══════════════════════════════════════════════════════════════════════════════
 */
export async function resolveDatasetRowSource(
  readerId: string,
  datasetId: string,
  opts: ResolveOpts = {},
  deps: RouterDeps = {},
): Promise<DatasetRowSource> {
  const spec = getReaderSpec(readerId);
  if (!spec) {
    throw new Error(
      `[read-router] unknown readerId "${readerId}" — register it in lib/lakehouse/port-registry.ts`,
    );
  }

  const freshness = opts.freshness ?? spec.freshness;
  const source: Substrate = 'iceberg';
  // Motor por substrato: sobre `iceberg` el ejecutor de HOY es ml-runner, salvo que el
  // puerto declare otro (F2).
  const engine: Engine = spec.engine ?? 'mlrunner';

  const resolved: DatasetRowSource = {
    readerId,
    datasetId,
    source,
    engine,
    mode: 'iceberg_only',
    freshness,
    // Sin oráculo: no hay dos substratos que comparar, así que «estar al día» dejó de
    // ser una pregunta. Se conservan los campos por firma, con el único valor honesto.
    caughtUp: true,
    hasSnapshot: true,
    icebergSnapshotId: null,
    reason: 'substrato-unico',
    async run<T>(executors: ReadExecutors<T>): Promise<T> {
      if (!executors.iceberg) {
        throw new Error(
          `[read-router] ${readerId}: este puerto lee del lakehouse, pero el call-site ` +
            `sólo trae brazo Postgres. El plano de datos PG está demolido ` +
            `(docs/architecture/legacy-plane-removal.md §D·4).`,
        );
      }
      // Sin fallback: caerse a Postgres era correcto mientras hubiera un Postgres con
      // los mismos datos. Ahora serviría vacío, que es peor que fallar.
      return executors.iceberg(resolved);
    },
  };

  return resolved;
}
