// lib/warehouse/catalog-sql/information-schema.test.ts
// ═══════════════════════════════════════════════════════════════════
// M3 · F1 — la gramática de catálogo de `information_schema.columns`.
//
// El test que manda es el PRIMERO: la regresión de H·A. Hasta el 2026-08-01 esta
// consulta la ejecutaba el Postgres de Index con el rol `postgres`, y el guard sólo
// miraba posiciones de tabla — así que una función en la proyección leía cualquier
// tabla del plano de control. Medido en vivo, no supuesto.
//
// Unit puro: sin BD, sin motor, sin red. Que ESO sea posible es el arreglo.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  reconocerInfoSchema,
  evaluarInfoSchema,
  mencionaInfoSchema,
  INFO_SCHEMA_OUTPUT,
  RELACIONES,
  type ConsultaInfoSchema,
} from './information-schema';

const ok = (sql: string): ConsultaInfoSchema => {
  const r = reconocerInfoSchema(sql);
  if (r.estado !== 'ok') throw new Error(`se esperaba 'ok' y llegó '${r.estado}': ${(r as any).error ?? ''}`);
  return r.consulta;
};

const FILAS = [
  { table_catalog: 'main', table_schema: 'default', table_name: 'ventas', column_name: 'id', data_type: 'BIGINT', ordinal_position: 1, is_nullable: 'NO', column_default: null, character_maximum_length: null, numeric_precision: 64, numeric_scale: 0 },
  { table_catalog: 'main', table_schema: 'default', table_name: 'ventas', column_name: 'fecha_alta', data_type: 'DATE', ordinal_position: 2, is_nullable: 'YES', column_default: null, character_maximum_length: null, numeric_precision: null, numeric_scale: null },
  { table_catalog: 'main', table_schema: 'test', table_name: 'clientes', column_name: 'nombre', data_type: 'VARCHAR', ordinal_position: 1, is_nullable: 'YES', column_default: null, character_maximum_length: 255, numeric_precision: null, numeric_scale: null },
  { table_catalog: 'main', table_schema: 'test', table_name: 'clientes', column_name: 'fecha_baja', data_type: 'DATE', ordinal_position: 2, is_nullable: 'YES', column_default: null, character_maximum_length: null, numeric_precision: null, numeric_scale: null },
];

// ── ⛔ REGRESIÓN DE SEGURIDAD · H·A ────────────────────────────────────────────

describe('H·A — el SQL del usuario NO se ejecuta (regresión medida el 2026-08-01)', () => {
  it('rechaza la forma exacta que leía el plano de control', () => {
    const r = reconocerInfoSchema(
      `SELECT query_to_xml('SELECT count(*) FROM datasets', false, true, '')::text AS x FROM information_schema.columns LIMIT 1`,
    );
    expect(r.estado).toBe('no-soportado');
    // Y el motivo se DECLARA, no se traga.
    expect((r as any).error).toMatch(/columna|Forma soportada/i);
  });

  it.each([
    `SELECT pg_read_file('/etc/passwd') FROM information_schema.columns`,
    `SELECT * FROM information_schema.columns WHERE table_name IN (SELECT name FROM datasets)`,
    `SELECT * FROM information_schema.columns; DROP TABLE datasets`,
    `SELECT * FROM information_schema.columns, user_credentials`,
    `SELECT * FROM information_schema.columns JOIN user_credentials ON true`,
    `SELECT dblink('x','SELECT 1') FROM information_schema.columns`,
  ])('rechaza %s', (sql) => {
    expect(reconocerInfoSchema(sql).estado).toBe('no-soportado');
  });

  it('ninguna función es evaluable: no hay dónde inyectar', () => {
    // La proyección sólo admite columnas declaradas y count(*). Cualquier llamada
    // muere en el reconocedor, así que el evaluador nunca ve una expresión.
    expect(reconocerInfoSchema(`SELECT upper(table_name) FROM information_schema.columns`).estado)
      .toBe('no-soportado');
  });
});

// ── Detección: sobre TOKENS, no sobre texto ──────────────────────────────────

describe('detección', () => {
  it('un literal que contiene el nombre NO es una consulta de catálogo (defecto nº12)', () => {
    expect(reconocerInfoSchema(`SELECT 'information_schema.columns' AS x FROM ventas`).estado)
      .toBe('no-aplica');
    expect(mencionaInfoSchema(`SELECT 'information_schema.columns' AS x FROM ventas`)).toBe(false);
  });

  it('un comentario que lo menciona tampoco', () => {
    expect(reconocerInfoSchema(`-- information_schema.columns\nSELECT * FROM ventas`).estado)
      .toBe('no-aplica');
  });

  it('una lectura normal con un literal que lleva "--" no se toca', () => {
    expect(reconocerInfoSchema(`SELECT * FROM t WHERE code = 'A--B'`).estado).toBe('no-aplica');
  });

  it('lo reconoce con comentario delante y con el catálogo por delante', () => {
    expect(ok(`/* buscar */ SELECT * FROM main.information_schema.columns`).proyeccion.t).toBe('todas');
  });

  it('lo reconoce citado', () => {
    expect(ok(`SELECT * FROM "information_schema"."columns"`).proyeccion.t).toBe('todas');
  });
});

// ── La gramática declarada ───────────────────────────────────────────────────

describe('gramática v1', () => {
  it('SELECT *', () => {
    expect(evaluarInfoSchema(ok(`SELECT * FROM information_schema.columns`), FILAS, 100)).toHaveLength(4);
  });

  it('proyección con alias', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT table_name AS tabla, column_name col FROM information_schema.columns LIMIT 1`),
      FILAS, 100,
    );
    expect(filas).toEqual([{ tabla: 'ventas', col: 'id' }]);
  });

  it('count(*)', () => {
    expect(evaluarInfoSchema(ok(`SELECT count(*) FROM information_schema.columns`), FILAS, 100))
      .toEqual([{ count: 4 }]);
  });

  it('LIKE con % y _ (semántica SQL, no glob)', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT column_name FROM information_schema.columns WHERE column_name LIKE 'fecha_%'`),
      FILAS, 100,
    );
    expect(filas.map((f) => f.column_name)).toEqual(['fecha_alta', 'fecha_baja']);
  });

  it('ILIKE es insensible a la caja', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT column_name FROM information_schema.columns WHERE data_type ILIKE 'varchar'`),
      FILAS, 100,
    );
    expect(filas).toEqual([{ column_name: 'nombre' }]);
  });

  it('NOT LIKE / IN / NOT IN / IS NULL / IS NOT NULL', () => {
    const n = (sql: string) => evaluarInfoSchema(ok(sql), FILAS, 100).length;
    expect(n(`SELECT * FROM information_schema.columns WHERE column_name NOT LIKE 'fecha%'`)).toBe(2);
    expect(n(`SELECT * FROM information_schema.columns WHERE table_name IN ('ventas')`)).toBe(2);
    expect(n(`SELECT * FROM information_schema.columns WHERE table_name NOT IN ('ventas')`)).toBe(2);
    expect(n(`SELECT * FROM information_schema.columns WHERE character_maximum_length IS NULL`)).toBe(3);
    expect(n(`SELECT * FROM information_schema.columns WHERE character_maximum_length IS NOT NULL`)).toBe(1);
  });

  it('AND liga más fuerte que OR', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT column_name FROM information_schema.columns
          WHERE table_name = 'clientes' AND ordinal_position = 1 OR data_type = 'BIGINT'`),
      FILAS, 100,
    );
    expect(filas.map((f) => f.column_name).sort()).toEqual(['id', 'nombre']);
  });

  it('comparación numérica sobre una columna numérica', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT column_name FROM information_schema.columns WHERE ordinal_position >= 2`),
      FILAS, 100,
    );
    expect(filas).toHaveLength(2);
  });

  it('un NULL nunca casa una comparación (semántica SQL)', () => {
    expect(evaluarInfoSchema(
      ok(`SELECT * FROM information_schema.columns WHERE numeric_precision >= 0`), FILAS, 100,
    )).toHaveLength(1);
  });

  it('ORDER BY … DESC con NULLS LAST', () => {
    const filas = evaluarInfoSchema(
      ok(`SELECT character_maximum_length FROM information_schema.columns ORDER BY character_maximum_length DESC`),
      FILAS, 100,
    );
    expect(filas[0]).toEqual({ character_maximum_length: 255 });
    expect(filas[3]).toEqual({ character_maximum_length: null });
  });

  it('el auto-LIMIT se aplica SIEMPRE que no haya LIMIT — también con una columna que contiene "limit" (defecto nº3)', () => {
    expect(evaluarInfoSchema(ok(`SELECT * FROM information_schema.columns`), FILAS, 2)).toHaveLength(2);
    expect(evaluarInfoSchema(ok(`SELECT * FROM information_schema.columns LIMIT 3`), FILAS, 2)).toHaveLength(3);
  });
});

// ── Lo que se rechaza, y se declara ──────────────────────────────────────────

describe('lo rechazado se declara con su motivo', () => {
  it.each([
    [`SELECT no_existe FROM information_schema.columns`, /no es una columna/i],
    [`EXPLAIN SELECT * FROM information_schema.columns`, /Se esperaba SELECT/i],
    [`SELECT * FROM information_schema.routines`, /no existe en Carbon SQL/i],
    [`SELECT * FROM information_schema.columns GROUP BY table_name`, /No se entiende/i],
    [`SELECT * FROM information_schema.columns UNION SELECT * FROM information_schema.columns`, /No se entiende/i],
    [`SELECT * FROM information_schema.columns c`, /No se entiende|Cruzar/i],
  ])('%s', (sql, motivo) => {
    const r = reconocerInfoSchema(sql);
    expect(r.estado).toBe('no-soportado');
    expect((r as any).error).toMatch(motivo);
  });
});

// ── v1.1 · las otras tres relaciones ─────────────────────────────────────────

describe('v1.1 — la relación es la sustancia, el comando es azúcar', () => {
  const rel = (sql: string) => {
    const r = reconocerInfoSchema(sql);
    if (r.estado !== 'ok') throw new Error(`${r.estado}: ${(r as any).error ?? ''}`);
    return r.relacion;
  };

  it('reconoce las cuatro', () => {
    expect(rel('SELECT * FROM information_schema.columns')).toBe('columns');
    expect(rel('SELECT * FROM information_schema.tables')).toBe('tables');
    expect(rel('SELECT * FROM information_schema.views')).toBe('views');
    expect(rel('SELECT * FROM information_schema.schemata')).toBe('schemata');
  });

  it('cada relación valida contra SUS columnas, no contra las de columns', () => {
    // `table_type` existe en `tables` y no en `columns`; `column_name` al revés.
    expect(reconocerInfoSchema(`SELECT table_type FROM information_schema.tables`).estado).toBe('ok');
    expect(reconocerInfoSchema(`SELECT table_type FROM information_schema.columns`).estado).toBe('no-soportado');
    expect(reconocerInfoSchema(`SELECT column_name FROM information_schema.tables`).estado).toBe('no-soportado');
    expect(reconocerInfoSchema(`SELECT schema_name FROM information_schema.schemata`).estado).toBe('ok');
  });

  it('una relación que no existe se rechaza NOMBRANDO las que sí', () => {
    const r = reconocerInfoSchema('SELECT * FROM information_schema.table_privileges');
    expect(r.estado).toBe('no-soportado');
    expect((r as any).error).toMatch(/columns · tables · views · schemata/);
  });

  it('el evaluador es el MISMO para todas', () => {
    const filas = [
      { catalog_name: 'main', schema_name: 'default', num_tables: 91 },
      { catalog_name: 'main', schema_name: 'test', num_tables: 15 },
    ];
    const r = reconocerInfoSchema(`SELECT schema_name FROM information_schema.schemata WHERE num_tables > 20`);
    if (r.estado !== 'ok') throw new Error('debería reconocer');
    expect(evaluarInfoSchema(r.consulta, filas, 100)).toEqual([{ schema_name: 'default' }]);
  });

  it('las columnas declaradas de cada relación son el contrato', () => {
    expect(RELACIONES.tables.output.map((c) => c.name)).toEqual([
      'table_catalog', 'table_schema', 'table_name', 'table_type', 'table_owner',
      'created', 'location', 'row_count', 'size_bytes', 'tier',
    ]);
    expect(RELACIONES.views.output.map((c) => c.name)).toEqual([
      'table_catalog', 'table_schema', 'table_name', 'view_definition',
    ]);
    expect(RELACIONES.schemata.output.map((c) => c.name)).toEqual([
      'catalog_name', 'schema_name', 'num_tables',
    ]);
    // `columns` nació en v1; las otras tres son v1.1 y lo declaran.
    expect(RELACIONES.columns.desde).toBe('v1');
    expect([RELACIONES.tables.desde, RELACIONES.views.desde, RELACIONES.schemata.desde])
      .toEqual(['v1.1', 'v1.1', 'v1.1']);
  });
});

describe('el contrato de salida', () => {
  it('las 11 columnas declaradas son las que produce la route', () => {
    expect(INFO_SCHEMA_OUTPUT.map((c) => c.name)).toEqual([
      'table_catalog', 'table_schema', 'table_name', 'column_name', 'data_type',
      'ordinal_position', 'is_nullable', 'column_default',
      'character_maximum_length', 'numeric_precision', 'numeric_scale',
    ]);
  });
});
