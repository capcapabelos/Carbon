// lib/warehouse/query/table-refs.test.ts
//
// H5 · La puerta era ciega a lo que hay tras una coma.
//
// `extractTableNames` sólo miraba tras FROM/JOIN, así que en
// `FROM ventas, read_parquet('s3://…')` extraía sólo `ventas`: el segundo item no
// entraba en `plan.baseTables` y la validación de tenencia no lo miraba nunca. Con
// la SECRET de R2 sin SCOPE, eso era leer el object store con la llave compartida
// por una query que la puerta daba por buena.
//
// La política ya era deny-by-default (`duck-plan.ts` rechaza todo token que no
// resuelve). Lo que faltaba era la VISIÓN. Aquí se fija.
//
// La mitad de abajo importa tanto como la de arriba: si el escáner es demasiado
// agresivo rompe el editor. Por eso hay tantas consultas legítimas como hostiles.

import { describe, it, expect } from 'vitest';
import { scanTableRefs, extractTableNames, ALLOWED_TABLE_FUNCTIONS } from './sql-parse';

describe('scanTableRefs · el vector de H5', () => {
  it('ve el item tras la coma, que era el punto ciego', () => {
    const sql = `SELECT * FROM ventas, read_parquet('s3://lakehouse/otro/**/*.parquet')`;
    // La prueba de que el hueco existía: el extractor viejo sólo veía `ventas`.
    expect(extractTableNames(sql)).toEqual(['ventas']);
    const scan = scanTableRefs(sql);
    expect(scan.names).toEqual(['ventas']);
    expect(scan.functions).toEqual(['read_parquet']);
  });

  it('ve `duckdb_tables()`, que es cómo se descubren rutas ajenas', () => {
    expect(scanTableRefs('SELECT count(*) FROM t, duckdb_tables()').functions).toEqual(['duckdb_tables']);
  });

  it('ve la función aunque sea el ÚNICO item', () => {
    expect(scanTableRefs(`SELECT * FROM read_csv('s3://x/y.csv')`).functions).toEqual(['read_csv']);
  });

  it('ve la función dentro del cuerpo de una subconsulta', () => {
    const sql = `SELECT * FROM (SELECT * FROM glob('s3://x/**')) q`;
    expect(scanTableRefs(sql).functions).toEqual(['glob']);
  });

  it('ve la función tras un JOIN', () => {
    expect(scanTableRefs(`SELECT * FROM a JOIN read_json('s3://x') b ON a.id=b.id`).functions)
      .toEqual(['read_json']);
  });

  it('ve la función cualificada por schema', () => {
    expect(scanTableRefs(`SELECT * FROM main.read_parquet('s3://x')`).functions).toEqual(['read_parquet']);
  });

  it('NO se deja engañar por un literal que dice FROM', () => {
    const scan = scanTableRefs(`SELECT 'FROM read_parquet(''s3://x'')' AS t FROM ventas`);
    expect(scan.names).toEqual(['ventas']);
    expect(scan.functions).toEqual([]);
  });

  it('NO se deja engañar por un comentario', () => {
    const scan = scanTableRefs(`SELECT * FROM ventas -- , read_parquet('s3://x')\n WHERE 1=1`);
    expect(scan.names).toEqual(['ventas']);
    expect(scan.functions).toEqual([]);
  });

  it('ve los comma-joins de N tablas (que además hoy estaban rotos)', () => {
    expect(scanTableRefs('SELECT * FROM a, b, c WHERE a.id=b.id').names).toEqual(['a', 'b', 'c']);
  });
});

describe('scanTableRefs · lo legítimo NO se rompe', () => {
  it('la coma de la lista de SELECT no abre una lista de tablas', () => {
    const scan = scanTableRefs('SELECT id, count(*), sum(x) FROM ventas GROUP BY id');
    expect(scan.names).toEqual(['ventas']);
    expect(scan.functions).toEqual([]);
  });

  it('las funciones escalares y de ventana no son funciones de tabla', () => {
    const sql = `SELECT upper(nombre), row_number() OVER (ORDER BY id), coalesce(a, b) FROM clientes`;
    const scan = scanTableRefs(sql);
    expect(scan.names).toEqual(['clientes']);
    expect(scan.functions).toEqual([]);
  });

  it('una función en el WHERE no cuenta', () => {
    const scan = scanTableRefs(`SELECT * FROM t WHERE date_trunc('day', ts) > now()`);
    expect(scan.names).toEqual(['t']);
    expect(scan.functions).toEqual([]);
  });

  it('subconsulta en el FROM', () => {
    const scan = scanTableRefs('SELECT * FROM (SELECT id FROM ventas WHERE x > 1) q');
    expect(scan.names).toEqual(['ventas']);
    expect(scan.functions).toEqual([]);
  });

  it('CTEs + join + alias', () => {
    const sql = `WITH reciente AS (SELECT * FROM ventas WHERE d > 1)
                 SELECT r.id FROM reciente r JOIN clientes c ON c.id = r.id`;
    const scan = scanTableRefs(sql);
    expect(scan.names).toEqual(['ventas', 'reciente', 'clientes']);
    expect(scan.functions).toEqual([]);
  });

  it('identificadores citados y FQN multi-nivel', () => {
    expect(scanTableRefs('SELECT * FROM "mi tabla"').names).toEqual(['mi tabla']);
    expect(scanTableRefs('SELECT * FROM lake."main.default"."ds_x"').names).toEqual(['ds_x']);
    expect(scanTableRefs('SELECT * FROM main.default.ventas').names).toEqual(['ventas']);
  });

  it('LEFT/INNER/CROSS JOIN y USING', () => {
    const scan = scanTableRefs('SELECT * FROM a LEFT JOIN b USING (id) INNER JOIN c ON c.id = a.id');
    expect(scan.names).toEqual(['a', 'b', 'c']);
    expect(scan.functions).toEqual([]);
  });

  it('UNION de dos SELECT', () => {
    expect(scanTableRefs('SELECT id FROM a UNION ALL SELECT id FROM b').names).toEqual(['a', 'b']);
  });

  it('los generadores puros están en la lista blanca', () => {
    const scan = scanTableRefs('SELECT * FROM generate_series(1, 10)');
    expect(scan.functions).toEqual(['generate_series']);
    expect(ALLOWED_TABLE_FUNCTIONS.has('generate_series')).toBe(true);
  });

  it('lo que NO está en la lista blanca es todo lo demás — sin enumerarlo', () => {
    for (const f of ['read_parquet', 'read_csv', 'glob', 'duckdb_tables', 'iceberg_scan', 'delta_scan', 'read_blob']) {
      expect(ALLOWED_TABLE_FUNCTIONS.has(f)).toBe(false);
    }
  });
});

describe('scanTableRefs · paridad con el extractor que sustituye', () => {
  // Si el escáner encontrara MENOS que el viejo en un caso legítimo, la puerta
  // dejaría de validar la tenencia de una tabla que sí lee. Eso sería peor que el
  // bug que arregla.
  const legitimas = [
    'SELECT * FROM ventas',
    'SELECT * FROM "ventas"',
    'SELECT * FROM a JOIN b ON a.id=b.id',
    'SELECT * FROM a LEFT JOIN b ON a.id=b.id WHERE b.x IS NULL',
    'SELECT * FROM (SELECT * FROM a) q JOIN b ON 1=1',
    'WITH c AS (SELECT * FROM a) SELECT * FROM c JOIN b ON 1=1',
  ];
  it.each(legitimas)('no pierde ninguna tabla en: %s', (sql) => {
    const viejo = new Set(extractTableNames(sql).map((s) => s.toLowerCase()));
    const nuevo = new Set(scanTableRefs(sql).names.map((s) => s.toLowerCase()));
    for (const t of viejo) expect(nuevo).toContain(t);
  });
});
