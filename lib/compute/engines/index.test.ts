// lib/compute/engines/index.test.ts
//
// F2 — el registry de motores. Lo que se prueba NO es "los motores funcionan"
// (eso es el harness diferencial de F3, contra los servicios reales), sino que el
// eje MOTOR es total y HONESTO: cada motor se identifica, declara lo que puede, y
// la puerta `getSqlEngine` distingue "no sabe hacerlo" de "no está desplegado".

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import type { Engine } from '../contract';
import { SQL_FEATURE_PROBES } from '../feature-probes';
import { isSqlEngine, EngineCapabilityError, EngineUnavailableError } from '../engine-adapter';
import {
  getEngineAdapter,
  getSqlEngine,
  listEngines,
  availableSqlEngines,
} from './index';
import { namespaceOfFqn } from './duckdb';

const ALL_ENGINES: Engine[] = ['duckdb', 'karma', 'mlrunner', 'pg', 'trino'];

const ENV_KEYS = [
  'DUCK_SERVER_URL', 'KARMA_SQL_URL', 'ML_RUNNER_URL', 'ML_RUNNER_TOKEN', 'TRINO_URL',
] as const;
let saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k]!;
  }
});

describe('registry de motores (F2)', () => {
  it('es TOTAL: cada valor de `Engine` tiene adaptador y se auto-identifica', () => {
    for (const engine of ALL_ENGINES) {
      const adapter = getEngineAdapter(engine);
      expect(adapter, `falta adaptador para "${engine}"`).toBeDefined();
      // El adaptador no puede mentir sobre quién es (la clave del mapa == su id).
      expect(adapter.engine).toBe(engine);
    }
    expect(listEngines()).toHaveLength(ALL_ENGINES.length);
  });

  it('cada motor declara un substrato coherente con lo que es', () => {
    // La PLURALIDAD vive en el substrato iceberg; pg es el legacy con su propio motor.
    expect(getEngineAdapter('duckdb').capabilities().substrate).toBe('iceberg');
    expect(getEngineAdapter('mlrunner').capabilities().substrate).toBe('iceberg');
    expect(getEngineAdapter('karma').capabilities().substrate).toBe('iceberg');
    expect(getEngineAdapter('trino').capabilities().substrate).toBe('iceberg');
    expect(getEngineAdapter('pg').capabilities().substrate).toBe('pg');
  });

  // ── P3 · Trino, registrado e INERTE ─────────────────────────────────────────

  it('trino nace INERTE — y dice por qué, sin fingir que no sabe SQL', () => {
    delete process.env.TRINO_URL;
    const caps = getEngineAdapter('trino').capabilities();
    expect(caps.available).toBe(false);
    expect(caps.sql).toBe(false);
    // La distinción que importa: es un problema de DESPLIEGUE, no de capacidad.
    // Trino no publica puerto todavía; el runbook de acceso externo está sin correr.
    expect(caps.unavailableReason).toMatch(/TRINO_URL/);
    expect(() => getSqlEngine('trino')).toThrow(EngineUnavailableError);
    expect(availableSqlEngines().map((a) => a.engine)).not.toContain('trino');
  });

  it('trino NO se anuncia como escritor — el escritor del Warehouse es uno y sólo uno', () => {
    process.env.TRINO_URL = 'https://trino.example/';
    const caps = getEngineAdapter('trino').capabilities();
    expect(caps.available).toBe(true);
    expect(caps.write).toBe(false);
    expect(caps.dialect).toBe('trino');
  });

  it('trino no declara NINGUNA feature mientras no esté cableado', () => {
    delete process.env.TRINO_URL;
    // Una lista de features sobre un motor que no responde es peor que una vacía:
    // invita a enrutarle una query que nadie va a ejecutar.
    expect(getEngineAdapter('trino').capabilities().features).toEqual([]);
  });

  it('las features de trino son MEDIDAS: ninguna de las 8 que el diferencial descartó', () => {
    process.env.TRINO_URL = 'https://trino.example/';
    const features = getEngineAdapter('trino').capabilities().features;

    // 🏁 F7 · el tercer brazo YA existe (`scripts/duckdb/f3-equivalence-harness.ts`)
    // y midió 17/25 el 2026-08-07. Este test es lo que impide que la lista vuelva a
    // ser fe: si alguien añade a mano una de las 8 que el harness descartó, salta.
    expect(features.length).toBeGreaterThan(0);

    // Las 8 divergencias MEDIDAS frente a DuckDB. Las 7 primeras fallan ruidosas
    // (sintaxis o función no registrada); `timestamp-arithmetic` es la cara: Trino
    // devuelve "1 00:00:00.000" donde DuckDB devuelve 1 — misma sintaxis, otro
    // valor, sin error. Declarar cualquiera de estas rompería una query al cambiar
    // de motor, y el usuario no elige el motor.
    const divergenciasMedidas = [
      'qualify',
      'distinct-on',
      'regex',
      'json-access',
      'array-functions',
      'struct-access',
      'timestamp-arithmetic',
      'limit-offset',
    ] as const;
    for (const f of divergenciasMedidas) {
      expect(features).not.toContain(f);
    }

    // Y ninguna inventada: toda feature declarada tiene que existir en el corpus,
    // o no hay forma de haberla medido.
    const corpus = new Set(SQL_FEATURE_PROBES.map((p) => p.feature));
    for (const f of features) expect(corpus.has(f)).toBe(true);
  });

  it('mlrunner y pg NO se anuncian como motores SQL (no lo son)', () => {
    // ml-runner solo expone ops estructuradas (/lakehouse/read|aggregate|ingest…);
    // pg es la query JSONB del propio caller. Fingir `sql:true` aquí sería la capa
    // hueca que F2 evita a propósito.
    for (const engine of ['mlrunner', 'pg'] as const) {
      const adapter = getEngineAdapter(engine);
      expect(adapter.capabilities().sql).toBe(false);
      expect(adapter.capabilities().dialect).toBe('none');
      expect(isSqlEngine(adapter)).toBe(false);
    }
  });

  it('pedirles SQL falla por CAPACIDAD, no por despliegue', () => {
    for (const engine of ['mlrunner', 'pg'] as const) {
      // pg/mlrunner con env presente → el fallo es "no sabe", no "no está".
      process.env.ML_RUNNER_URL = 'http://runner';
      process.env.ML_RUNNER_TOKEN = 'tok';
      expect(() => getSqlEngine(engine)).toThrow(EngineCapabilityError);
    }
  });

  it('duckdb es un motor SQL de lectura Y escritura', () => {
    const caps = getEngineAdapter('duckdb').capabilities();
    expect(caps.sql).toBe(true);
    expect(caps.read).toBe(true);
    expect(caps.write).toBe(true);
    expect(caps.dialect).toBe('duckdb');
    expect(isSqlEngine(getEngineAdapter('duckdb'))).toBe(true);
  });

  it('duckdb sin DUCK_SERVER_URL falla por DESPLIEGUE, no por capacidad', () => {
    delete process.env.DUCK_SERVER_URL;
    expect(getEngineAdapter('duckdb').capabilities().available).toBe(false);
    expect(() => getSqlEngine('duckdb')).toThrow(EngineUnavailableError);

    process.env.DUCK_SERVER_URL = 'https://duck.example';
    expect(getEngineAdapter('duckdb').capabilities().available).toBe(true);
    expect(() => getSqlEngine('duckdb')).not.toThrow();
  });

  it('karma distingue "puede leer SQL" de "está cableado" (hoy: inerte)', () => {
    delete process.env.KARMA_SQL_URL;
    const off = getEngineAdapter('karma').capabilities();
    expect(off.available).toBe(false);
    expect(off.unavailableReason).toMatch(/KARMA_SQL_URL/);
    // Sin cablear NO se anuncia seleccionable, y el error dice despliegue.
    expect(() => getSqlEngine('karma')).toThrow(EngineUnavailableError);

    process.env.KARMA_SQL_URL = 'https://karma.example';
    const on = getEngineAdapter('karma').capabilities();
    expect(on.available).toBe(true);
    expect(on.sql).toBe(true);
    // Karma es acelerador de LECTURA: nunca escribe.
    expect(on.write).toBe(false);
  });

  it('availableSqlEngines refleja el cableado real del deployment', () => {
    delete process.env.DUCK_SERVER_URL;
    delete process.env.KARMA_SQL_URL;
    expect(availableSqlEngines()).toHaveLength(0);

    process.env.DUCK_SERVER_URL = 'https://duck.example';
    expect(availableSqlEngines().map((a) => a.engine)).toEqual(['duckdb']);
  });

  it('solo declara `features` el motor cuya whitelist DERIVÓ el harness', () => {
    // duckdb: 25 features derivadas por scripts/duckdb/f3-equivalence-harness.ts
    // contra duck-server real (2026-07-28). Los demás siguen vacíos — y deben
    // seguirlo hasta que su propio harness los pueble: heredar la whitelist de
    // DuckDB sería declarar por fe, que es justo lo que F3 existe para evitar
    // (el corpus está en dialecto DuckDB, no es portable sin traducir).
    const duck = getEngineAdapter('duckdb').capabilities().features;
    expect(duck.length).toBeGreaterThan(20);
    expect(duck).toContain('cte');
    expect(duck).toContain('grouping-sets');

    for (const engine of ['mlrunner', 'karma', 'pg'] as const) {
      expect(
        getEngineAdapter(engine).capabilities().features,
        `"${engine}" declara features sin haberlas derivado`,
      ).toEqual([]);
    }
  });
});

describe('namespaceOfFqn (derivación del destino de escritura)', () => {
  it('extrae namespaces multi-nivel citados', () => {
    expect(namespaceOfFqn('lake."main.default"."ds_abc"')).toBe('main.default');
  });

  it('extrae namespaces simples, citados o no', () => {
    expect(namespaceOfFqn('lake."datasets"."ds_abc"')).toBe('datasets');
    expect(namespaceOfFqn('lake.datasets.ds_abc')).toBe('datasets');
  });

  it('devuelve undefined si no hay namespace reconocible', () => {
    expect(namespaceOfFqn('ds_abc')).toBeUndefined();
  });
});
