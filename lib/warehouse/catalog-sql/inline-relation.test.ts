// lib/warehouse/catalog-sql/inline-relation.test.ts
//
// M5 · N5 (F4b) · `information_schema` cruzable. Lo que se fija aquí:
//   ① el literal es CORRECTO y a prueba de comillas (los nombres son datos del usuario);
//   ② una relación VACÍA sigue teniendo forma (no revienta la sintaxis);
//   ③ el PLAN la trata como una vista de cuerpo literal — y no la cuenta como tabla base;
//   ④ convive con un `WITH` del usuario;
//   ⑤ una lectura normal no cambia.

import { describe, expect, it } from 'vitest';
import { sqlDeValores, TOPE_FILAS_INLINE } from './inline-relation';
import { buildDuckReadPlan } from '../query/duck-plan';

const entradaInline = (token: string, inlineSql: string) =>
  [token.toLowerCase(), { id: `inline:${token}`, inlineSql }] as const;

const tabla = (nombre: string) =>
  [nombre, { id: `ds-${nombre}`, iceberg_namespace: 'main.test', workspace_id: 'ws-1', legible: true }] as const;

describe('① el literal', () => {
  it('emite VALUES con las columnas declaradas', () => {
    const sql = sqlDeValores(['a', 'b'], [{ a: 'x', b: 1 }, { a: 'y', b: 2 }], 'duckdb');
    expect(sql).toContain("('x', 1)");
    expect(sql).toContain("('y', 2)");
    expect(sql).toContain('_t("a", "b")');
  });

  it('⭐ escapa las comillas — los nombres de tabla son DATOS del usuario', () => {
    // Sin duplicar el apóstrofo, un dataset llamado `O'Brien` inyectaría SQL en una
    // consulta que la puerta da por buena. Es la misma clase de fallo que M2c mató.
    const sql = sqlDeValores(['n'], [{ n: "O'Brien" }], 'duckdb');
    expect(sql).toContain("('O''Brien')");
    const raro = sqlDeValores(['n'], [{ n: "'); DROP TABLE x; --" }], 'duckdb');
    expect(raro).toContain("('''); DROP TABLE x; --')");
  });

  it('null, booleanos y no-finitos', () => {
    const sql = sqlDeValores(['a', 'b', 'c'], [{ a: null, b: true, c: Infinity }], 'duckdb');
    expect(sql).toContain('(NULL, TRUE, NULL)');   // un `inf` no es un literal SQL
  });

  it('② una relación VACÍA conserva su forma', () => {
    const sql = sqlDeValores(['x', 'y'], [], 'duckdb');
    expect(sql).toMatch(/SELECT NULL AS "x", NULL AS "y" WHERE false/);
  });

  it('el tope está declarado', () => {
    expect(TOPE_FILAS_INLINE).toBeGreaterThan(0);
  });
});

describe('③ el PLAN la trata como una vista de cuerpo literal', () => {
  const cat = new Map<string, any>([
    entradaInline('information_schema.tables', "SELECT * FROM (VALUES ('a')) AS _t(\"table_name\")"),
    tabla('ventas'),
  ] as any);

  it('la relación entra como CTE y NO cuenta como tabla base', () => {
    const r = buildDuckReadPlan('SELECT * FROM "information_schema.tables"', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toMatch(/WITH "information_schema\.tables" AS \(/);
    // ⭐ Lo que NO debe pasar: aparecer en `baseTables` haría que la gobernanza
    // intentara autorizar una tabla que no existe físicamente.
    expect(r.plan.baseTables).toHaveLength(0);
  });

  it('cruzada con una tabla real, la tabla real SÍ es base', () => {
    const r = buildDuckReadPlan(
      'SELECT * FROM "information_schema.tables" t JOIN ventas v ON true', cat,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.token)).toEqual(['ventas']);
    expect(r.plan.sql).toContain('WITH "information_schema.tables" AS (');
  });

  it('④ convive con un WITH del usuario', () => {
    const r = buildDuckReadPlan(
      'WITH mias AS (SELECT * FROM "information_schema.tables") SELECT count(*) FROM mias', cat,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // La CTE de la relación va PRIMERO, para que el WITH del usuario pueda usarla.
    expect(r.plan.sql.indexOf('"information_schema.tables" AS ('))
      .toBeLessThan(r.plan.sql.indexOf('mias AS ('));
  });

  it('⑤ una lectura normal no cambia', () => {
    const r = buildDuckReadPlan('SELECT count(*) FROM ventas', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).not.toContain('WITH');
    expect(r.plan.baseTables.map((b) => b.token)).toEqual(['ventas']);
  });
});

// ============================================================================
// ⭐ C1 (2026-08-11) · REGRESIÓN DE D1 — el dialecto manda el citado
// ============================================================================
//
// Medido contra Spark 4.1.2 el 2026-08-11: `spark.sql.ansi.doubleQuotedIdentifiers`
// es `false`, o sea que `"x"` es un LITERAL DE CADENA. Con comillas dobles,
//
//     WITH "information_schema.tables" AS (…)   →  ParseException
//
// y ése era el camino de TODA query del editor que tocara una vista o
// `information_schema`. Estas pruebas fijan que ni el nombre de la CTE ni el cuerpo
// vuelvan a salir citados con comillas dobles hacia Spark.
//
// ⚠️ Se prueban las DOS direcciones: que Spark lleve backtick **y** que DuckDB siga
// llevando comilla doble. Un test que sólo mirara Spark aprobaría un citador que
// hubiera roto el otro motor.

describe('⭐ C1 · el citado depende del DIALECTO (regresión de D1)', () => {
  const cuerpoSpark = sqlDeValores(['table_name'], [{ table_name: 'a' }], 'spark');
  const catSpark = new Map<string, any>([
    entradaInline('information_schema.tables', cuerpoSpark),
    tabla('ventas'),
  ] as any);

  it('el CUERPO de la relación cita las columnas con BACKTICK en Spark', () => {
    expect(cuerpoSpark).toContain('_t(`table_name`)');
    expect(cuerpoSpark).not.toContain('"table_name"');
  });

  it('…y con COMILLA DOBLE en DuckDB', () => {
    const d = sqlDeValores(['table_name'], [{ table_name: 'a' }], 'duckdb');
    expect(d).toContain('_t("table_name")');
    expect(d).not.toContain('`table_name`');
  });

  it('una relación VACÍA también respeta el dialecto', () => {
    expect(sqlDeValores(['x'], [], 'spark')).toContain('NULL AS `x`');
    expect(sqlDeValores(['x'], [], 'duckdb')).toContain('NULL AS "x"');
  });

  it('⭐ el NOMBRE de la CTE de la relación inline sale con backtick en Spark', () => {
    const r = buildDuckReadPlan(
      'SELECT * FROM information_schema.tables', catSpark, { dialect: 'spark' },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('`information_schema.tables` AS (');
    // ⛔ lo que rompía: el mismo nombre entre comillas dobles.
    expect(r.plan.sql).not.toContain('"information_schema.tables" AS (');
  });

  it('⭐⭐ el NOMBRE de la CTE de una VISTA sale con backtick en Spark', () => {
    const catVista = new Map<string, any>([
      tabla('ventas'),
      ['mi_vista', { id: 'ds-v', viewSql: 'SELECT * FROM ventas', workspace_id: 'ws-1', legible: true }],
    ] as any);
    const r = buildDuckReadPlan('SELECT * FROM mi_vista', catVista, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('`mi_vista` AS (');
    expect(r.plan.sql).not.toContain('"mi_vista" AS (');
  });

  it('…y con comilla doble cuando el dialecto es DuckDB', () => {
    const catVista = new Map<string, any>([
      tabla('ventas'),
      ['mi_vista', { id: 'ds-v', viewSql: 'SELECT * FROM ventas', workspace_id: 'ws-1', legible: true }],
    ] as any);
    const r = buildDuckReadPlan('SELECT * FROM mi_vista', catVista, { dialect: 'duckdb' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('"mi_vista" AS (');
  });
});
