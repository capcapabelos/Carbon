// lib/compute/engines/karma.ts
//
// Adaptador del motor Karma — el ACELERADOR de lectura nativo (Rust, índice +
// pruning, frontera Substrait). Vive en un repo APARTE (C:\Karma); `karma-server`
// está desplegado, pero el acople a Carbon sigue INERTE: falta la env `KARMA_SQL_URL`
// y quedan dos bloqueantes conocidos (el índice fuera del path servido, y la ausencia
// de harness diferencial por query). Ver memoria [[karma-engine-repo]].
//
// Por eso este adaptador declara `available: false` mientras la env no exista, en vez
// de fingir capacidad. `available` es un eje SEPARADO de `sql`/`read`: Karma SÍ es un
// motor SQL de lectura; simplemente no está cableado en este deployment. El día que
// se cablee, esto es lo único que cambia — ningún call-site.
//
// `runQuery` queda deliberadamente sin implementar: `isSqlEngine()` lo excluye
// (capabilities().sql es false hoy), así que Junction nunca lo selecciona. Cuando
// aterrice el acople, este fichero gana el POST a `/sql` y el flag de capacidades.

import type { EngineAdapter, EngineCapabilities } from '../engine-adapter';

export const karmaEngine: EngineAdapter = {
  engine: 'karma',

  capabilities(): EngineCapabilities {
    const url = process.env.KARMA_SQL_URL ?? '';
    const wired = Boolean(url);
    return {
      substrate: 'iceberg',
      // Karma es read-only por diseño (la escritura es de DuckDB/ml-runner). `sql`
      // sigue el cableado real: mientras no haya endpoint alcanzable, no se anuncia
      // como motor SQL seleccionable.
      sql: wired,
      read: wired,
      write: false,
      dialect: wired ? 'substrait' : 'none',
      available: wired,
      unavailableReason: wired ? undefined : 'KARMA_SQL_URL no configurada (acople inerte)',
      features: [],
    };
  },
};
