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
    const sql = sqlDeValores(['a', 'b'], [{ a: 'x', b: 1 }, { a: 'y', b: 2 }]);
    expect(sql).toContain("('x', 1)");
    expect(sql).toContain("('y', 2)");
    expect(sql).toContain('_t("a", "b")');
  });

  it('⭐ escapa las comillas — los nombres de tabla son DATOS del usuario', () => {
    // Sin duplicar el apóstrofo, un dataset llamado `O'Brien` inyectaría SQL en una
    // consulta que la puerta da por buena. Es la misma clase de fallo que M2c mató.
    const sql = sqlDeValores(['n'], [{ n: "O'Brien" }]);
    expect(sql).toContain("('O''Brien')");
    const raro = sqlDeValores(['n'], [{ n: "'); DROP TABLE x; --" }]);
    expect(raro).toContain("('''); DROP TABLE x; --')");
  });

  it('null, booleanos y no-finitos', () => {
    const sql = sqlDeValores(['a', 'b', 'c'], [{ a: null, b: true, c: Infinity }]);
    expect(sql).toContain('(NULL, TRUE, NULL)');   // un `inf` no es un literal SQL
  });

  it('② una relación VACÍA conserva su forma', () => {
    const sql = sqlDeValores(['x', 'y'], []);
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
