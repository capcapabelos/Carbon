// lib/compute/engines/mlrunner.ts
//
// Adaptador del motor ml-runner (pyiceberg) — el "Spark-ish" de Carbon: el writer
// BULK del lakehouse y el lector estructurado de Iceberg. Es el motor que HOY está
// detrás de cada closure `iceberg` de `run<T>` (read-client / iceberg-native-write),
// hasta ahora de forma implícita y sin nombre.
//
// ⚠️ ESTE MOTOR NO ACEPTA SQL — y por eso NO implementa `SqlEngineAdapter`.
// Verificado en services/ml-runner/app/routers/lakehouse.py: su superficie son ops
// ESTRUCTURADAS (`/lakehouse/read`, `/aggregate`, `/ingest`, `/ingest-parquet`,
// `/checksum`, `/plan-files`, `/register`, …). No existe `/query` ni `/sql`. Darle un
// `runQuery` que lanzara sería una capa hueca; el tipo dice la verdad y `runQuery`
// (F4) sencillamente no lo selecciona.
//
// Su cara estructurada YA está consumida por el composer (`lib/compute/junction.ts`)
// a través de read-client / iceberg-native-write. Este adaptador NO la re-envuelve
// —eso sí sería una capa hueca sin consumidor—: declara la identidad y las
// capacidades del motor, que es lo que la selección (capa-3) necesita saber.

import type { EngineAdapter, EngineCapabilities } from '../engine-adapter';

export const mlrunnerEngine: EngineAdapter = {
  engine: 'mlrunner',

  capabilities(): EngineCapabilities {
    const url = process.env.ML_RUNNER_URL ?? '';
    const token = process.env.ML_RUNNER_TOKEN ?? '';
    const missing = !url ? 'ML_RUNNER_URL no configurada' : !token ? 'ML_RUNNER_TOKEN no configurado' : undefined;
    return {
      substrate: 'iceberg',
      // Ops estructuradas, no SQL de usuario (ver cabecera).
      sql: false,
      read: true,
      write: true,
      dialect: 'none',
      available: !missing,
      unavailableReason: missing,
      features: [],
    };
  },
};
