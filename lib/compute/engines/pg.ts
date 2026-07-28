// lib/compute/engines/pg.ts
//
// Adaptador del motor Postgres — el motor del substrato LEGACY (`dataset_rows`,
// JSONB), en retiro. No es un servicio al que se le manda SQL: es la query que el
// propio caller ejecuta (el closure `postgres` de `run<T>`, o el `pgReadPage` /
// `pgAggregate` del composer). Por eso NO implementa `SqlEngineAdapter`: SQL de
// usuario sobre filas JSONB no significa nada — ese fue precisamente el shim que
// F3-RETIRO borró (dialect.ts / translateQuery / jsonbCast).
//
// Existe en el registry para que el eje MOTOR sea total: cada substrato resuelto
// tiene un motor nombrado, incluido el que se está retirando. Cuando el último
// writer rezagado enrute por la puerta y el brazo PG de `write()` desaparezca
// (junction.md §8 · F5), este fichero se va con él.

import type { EngineAdapter, EngineCapabilities } from '../engine-adapter';

export const pgEngine: EngineAdapter = {
  engine: 'pg',

  capabilities(): EngineCapabilities {
    return {
      substrate: 'pg',
      // El caller ejecuta su propia query; no hay frontera SQL que ofrecer.
      sql: false,
      read: true,
      write: true,
      dialect: 'none',
      // Siempre presente: es el substrato de la propia BD de control.
      available: true,
      features: [],
    };
  },
};
