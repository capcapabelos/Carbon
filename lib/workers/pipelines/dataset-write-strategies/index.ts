// lib/workers/pipelines/dataset-write-strategies/index.ts
// ═══════════════════════════════════════════════════════════════════
// Public entry point for the dataset write-strategy family.
//
// `resolveStrategy(mode)` is the single seam between the materialiser
// and the per-mode write implementations. Adding a new mode = drop
// in a new file under this directory + add one line to the switch.
// Removing a mode = delete the file + drop the case (callers are
// type-checked, so the build catches stragglers).
//
// D·5 · qué es hoy una estrategia, y qué dejó de serlo.
//
// Mientras existió el plano de datos de Postgres, una estrategia era una
// SENTENCIA: `apply(ctx)` recibía un `PoolClient` y ejecutaba, en un solo
// statement, todo el modo —leer el target, deduplicar, borrar, insertar
// con su `row_index`—. Su corrección se probaba contra un planificador PG
// real (pglite, `./__tests__/*.behavior.test.ts`), porque el modo VIVÍA en
// el SQL.
//
// Ese brazo era inalcanzable desde D·2 —`pipeline.output` declara
// `iceberg_native`, y el substrato lo decide la capacidad del puerto— y se
// ha ido con el plano, sus pruebas de comportamiento incluidas. Lo que el
// modo hacía se ha PARTIDO EN DOS, y la partición es la que importa:
//
//   · lo que sigue siendo nuestro → el CÓMPUTO (`computeReplaceSql`): la
//     proyección, y la deduplicación DENTRO del lote.
//   · lo que pasó a ser del motor → la reconciliación con lo YA escrito:
//     `nativeReplayMode: 'upsert' | 'append'` (ml-runner mergea o acumula
//     server-side) y `nativeAppendNew` (el anti-join, que el materialiser
//     resuelve leyendo los PK del target POR LA PUERTA).
//
// Ver docs/architecture/legacy-plane-removal.md §D·5.
// ═══════════════════════════════════════════════════════════════════

import type { WriteMode } from '@/lib/pipelines/writeMode';
import type { WriteStrategy } from './types';
import { snapshotReplaceStrategy } from './snapshot-replace';
import { appendNewStrategy } from './append-new';
import { appendAlwaysStrategy } from './append-always';
import { defaultStrategy } from './default';

export type { WriteContext, WriteResult, WriteStrategy } from './types';

/** Return the strategy for the requested mode. Exhaustive switch so
 *  TypeScript fails the build when a new WriteMode is added without
 *  a corresponding strategy. The `never` cast in the default branch
 *  is the compile-time canary. */
export function resolveStrategy(mode: WriteMode): WriteStrategy {
  switch (mode) {
    case 'default':          return defaultStrategy;
    case 'snapshot_replace': return snapshotReplaceStrategy;
    case 'append_new':       return appendNewStrategy;
    case 'append_always':    return appendAlwaysStrategy;
    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unknown write mode: ${String(_exhaustive)}`);
    }
  }
}
