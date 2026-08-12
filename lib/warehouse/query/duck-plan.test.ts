// lib/warehouse/query/duck-plan.test.ts
// ═══════════════════════════════════════════════════════════════════
// Builder del plan de lectura DuckDB (vistas → CTE, bases → DESCUBIERTAS). Unit
// puro (sin DB / sin duck-server). Desde M2c el plan ya NO sustituye texto: lo
// que se fija aquí es el DESCUBRIMIENTO —qué tablas toca la query, que la puerta
// autoriza antes de enviar— y la expansión de vistas. La
// paridad e2e sobre el motor real la da scripts/duckdb/f3-views-explain-harness.ts.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { buildDuckReadPlan, duckExplainPrefix, type DuckCatalogEntry } from './duck-plan';

/** Catálogo de prueba: bases + vistas, indexado por nombre lower-case. */
function makeCatalog(entries: Record<string, DuckCatalogEntry>): Map<string, DuckCatalogEntry> {
  const m = new Map<string, DuckCatalogEntry>();
  for (const [k, v] of Object.entries(entries)) m.set(k.toLowerCase(), v);
  return m;
}

const ventas: DuckCatalogEntry = {
  id: '11111111-2222-3333-4444-555555555555',
  schema: [{ name: 'importe', type: 'Double' }, { name: 'ciudad', type: 'String' }],
  iceberg_namespace: 'main.default',
  workspace_id: 'ws-1',
};

const clientes: DuckCatalogEntry = {
  id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  schema: [{ name: 'id', type: 'Long' }, { name: 'ciudad', type: 'String' }],
  iceberg_namespace: null, // → namespace default 'datasets'
  workspace_id: 'ws-1',
};

const fqnVentas = 'lake."main.default"."ds_11111111222233334444555555555555"';
const fqnClientes = 'lake."datasets"."ds_aaaaaaaabbbbccccddddeeeeeeeeeeee"';

describe('buildDuckReadPlan · tablas base', () => {
  it('DESCUBRE la tabla base y conserva su nombre lógico en el SQL', () => {
    const cat = makeCatalog({ ventas });
    const r = buildDuckReadPlan('SELECT ciudad, importe FROM ventas WHERE importe > 10', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // M2c · ya NO se sustituye texto. El invariante se mudó de sitio: lo que importa
    // no es «el nombre quedó reemplazado» sino «la tabla quedó DESCUBIERTA y
    // autorizada», que es lo que consume la gobernanza y lo que viaja en la rebanada.
    // El SQL conserva el nombre lógico; lo resuelve el AST del motor, que —a
    // diferencia de la sustitución— no reescribe dentro de las cadenas literales.
    expect(r.plan.sql).toMatch(/\bFROM ventas\b/);
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
    expect(r.plan.workspaceId).toBe('ws-1');
    expect(r.plan.hasViews).toBe(false);
    expect(r.plan.overlaySchema.map(c => c.name)).toEqual(['importe', 'ciudad']);
  });

  it('resuelve el token cualificado y CITADO (main.default.ventas)', () => {
    const cat = makeCatalog({ ventas, 'main.default.ventas': ventas });
    const r = buildDuckReadPlan('SELECT * FROM "main.default.ventas"', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
  });

  it('colapsa un FQN Databricks SIN comillas (main.default.ventas) al bare resoluble', () => {
    const cat = makeCatalog({ ventas });
    const r = buildDuckReadPlan('SELECT * FROM main.default.ventas', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
  });

  it('error si la tabla no existe', () => {
    const cat = makeCatalog({ ventas });
    const r = buildDuckReadPlan('SELECT * FROM inexistente', cat);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/inexistente/);
  });

  it('no trata un CTE del usuario como tabla del warehouse', () => {
    const cat = makeCatalog({ ventas });
    const r = buildDuckReadPlan('WITH t AS (SELECT * FROM ventas) SELECT * FROM t', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
    // `t` NO se intenta resolver como tabla → no lanza "not found".
  });
});

describe('buildDuckReadPlan · vistas', () => {
  it('expande una vista simple a una CTE y descubre su base', () => {
    const vTop: DuckCatalogEntry = { id: 'v', viewSql: 'SELECT ciudad, importe FROM ventas WHERE importe > 100' };
    const cat = makeCatalog({ ventas, v_top: vTop });
    const r = buildDuckReadPlan('SELECT ciudad FROM v_top', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // CTE homónima antepuesta + base FQN dentro del cuerpo.
    expect(r.plan.sql).toMatch(/^WITH "v_top" AS \(/);
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
    // El token de la vista se deja intacto en el SELECT exterior → resuelve a la CTE.
    expect(r.plan.sql).toMatch(/FROM v_top\s*$/);
    expect(r.plan.hasViews).toBe(true);
    // La base aporta el workspace y el overlay.
    expect(r.plan.workspaceId).toBe('ws-1');
    expect(r.plan.overlaySchema.map(c => c.name)).toEqual(['importe', 'ciudad']);
  });

  it('expande vistas anidadas en orden topológico (dependencia primero)', () => {
    const inner: DuckCatalogEntry = { id: 'vi', viewSql: 'SELECT * FROM ventas' };
    const outer: DuckCatalogEntry = { id: 'vo', viewSql: 'SELECT ciudad FROM v_inner' };
    const cat = makeCatalog({ ventas, v_inner: inner, v_outer: outer });
    const r = buildDuckReadPlan('SELECT * FROM v_outer', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const iInner = r.plan.sql.indexOf('"v_inner" AS (');
    const iOuter = r.plan.sql.indexOf('"v_outer" AS (');
    expect(iInner).toBeGreaterThanOrEqual(0);
    expect(iOuter).toBeGreaterThanOrEqual(0);
    expect(iInner).toBeLessThan(iOuter); // la dependencia se define ANTES
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
  });

  it('detecta una definición cíclica de vistas', () => {
    const a: DuckCatalogEntry = { id: 'a', viewSql: 'SELECT * FROM v_b' };
    const b: DuckCatalogEntry = { id: 'b', viewSql: 'SELECT * FROM v_a' };
    const cat = makeCatalog({ v_a: a, v_b: b });
    const r = buildDuckReadPlan('SELECT * FROM v_a', cat);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/cyclic/i);
  });

  it('emite una vista compartida (diamante) UNA sola vez', () => {
    const base: DuckCatalogEntry = { id: 'vb', viewSql: 'SELECT * FROM ventas' };
    const l: DuckCatalogEntry = { id: 'vl', viewSql: 'SELECT ciudad FROM v_base' };
    const r_: DuckCatalogEntry = { id: 'vr', viewSql: 'SELECT importe FROM v_base' };
    const cat = makeCatalog({ ventas, v_base: base, v_left: l, v_right: r_ });
    const r = buildDuckReadPlan('SELECT * FROM v_left JOIN v_right ON true', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const occurrences = r.plan.sql.match(/"v_base" AS \(/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('propaga un error de tabla desconocida desde el cuerpo de la vista', () => {
    const bad: DuckCatalogEntry = { id: 'vbad', viewSql: 'SELECT * FROM fantasma' };
    const cat = makeCatalog({ v_bad: bad });
    const r = buildDuckReadPlan('SELECT * FROM v_bad', cat);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/fantasma/);
  });

  it('funde el overlay de un JOIN base+vista sin duplicar columnas homónimas', () => {
    const vClientes: DuckCatalogEntry = { id: 'vc', viewSql: 'SELECT id, ciudad FROM clientes' };
    const cat = makeCatalog({ ventas, clientes, v_clientes: vClientes });
    const r = buildDuckReadPlan('SELECT * FROM ventas JOIN v_clientes ON ventas.ciudad = v_clientes.ciudad', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnClientes);
    // `ciudad` aparece en ambas pero el overlay la lista una vez.
    const names = r.plan.overlaySchema.map(c => c.name);
    expect(names.filter(n => n === 'ciudad').length).toBe(1);
  });
});

describe('duckExplainPrefix', () => {
  it('EXPLAIN simple', () => {
    expect(duckExplainPrefix('EXPLAIN')).toBe('EXPLAIN');
  });
  it('preserva ANALYZE', () => {
    expect(duckExplainPrefix('EXPLAIN ANALYZE')).toBe('EXPLAIN ANALYZE');
  });
  it('descarta las opciones PG-específicas', () => {
    expect(duckExplainPrefix('EXPLAIN (FORMAT JSON)')).toBe('EXPLAIN');
    expect(duckExplainPrefix('EXPLAIN VERBOSE')).toBe('EXPLAIN');
  });
});

// ═══════════════════════════════════════════════════════════════════
// H5 · la puerta rechaza lo que ocupa una posición de tabla y no es una
// tabla del Warehouse. El escáner se prueba aparte (table-refs.test.ts);
// aquí se fija que el RECHAZO llega, que es lo que cierra el vector.
// ═══════════════════════════════════════════════════════════════════

describe('buildDuckReadPlan · H5 · funciones de tabla', () => {
  const cat = () => makeCatalog({ ventas, clientes });

  it('rechaza read_parquet tras una coma — el punto ciego original', () => {
    const r = buildDuckReadPlan(
      `SELECT * FROM ventas, read_parquet('s3://lakehouse/otro/**/*.parquet')`, cat());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/read_parquet/);
    expect(r.error).toMatch(/not allowed/i);
  });

  it('rechaza duckdb_tables(), que es cómo se enumeran las tablas ajenas', () => {
    const r = buildDuckReadPlan('SELECT count(*) FROM ventas, duckdb_tables()', cat());
    expect(r.ok).toBe(false);
  });

  it('rechaza la función dentro de una subconsulta', () => {
    const r = buildDuckReadPlan(`SELECT * FROM (SELECT * FROM glob('s3://x/**')) q`, cat());
    expect(r.ok).toBe(false);
  });

  it('el comma-join de dos tablas del Warehouse ahora SÍ se cualifica (antes se rompía)', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas, clientes WHERE ventas.ciudad = clientes.ciudad', cat());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnVentas);
    expect(r.plan.baseTables.map((b) => b.fqn)).toContain(fqnClientes);
    expect(r.plan.baseTables.map((b) => b.token).sort()).toEqual(['clientes', 'ventas']);
  });

  it('un comma-join contra un nombre desconocido se rechaza por nombre, no en silencio', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas, fantasma', cat());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missingToken).toBe('fantasma');
  });

  it('un generador puro de la lista blanca sigue pasando', () => {
    const r = buildDuckReadPlan('SELECT * FROM generate_series(1, 10)', cat());
    expect(r.ok).toBe(true);
  });
});

// ── M4 · DEFINER — la vista se resuelve con SUS ataduras ─────────────────────
//
// Medido el 2026-08-01: dos `bronze_customers` (main.test 99.441 filas · main.default
// 30), y el nombre pelado resuelve al que se actualizó más tarde. Una vista atada no se
// entera de ese desempate. Es lo que hacen Trino y Databricks con SECURITY DEFINER.

describe('M4 · vistas atadas (DEFINER)', () => {
  const catalogoConDosHomonimos = (): Map<string, DuckCatalogEntry> => {
    const buena: DuckCatalogEntry = { id: 'ds-buena', iceberg_namespace: 'main.test', workspace_id: 'ws' };
    const otra: DuckCatalogEntry = { id: 'ds-otra', iceberg_namespace: 'main.default', workspace_id: 'ws' };
    const vista: DuckCatalogEntry = {
      id: 'ds-vista', iceberg_namespace: 'main.test', workspace_id: 'ws',
      viewSql: 'SELECT * FROM clientes',
      viewBindings: { clientes: 'ds-buena' },
    };
    // El catálogo del LECTOR resuelve `clientes` a la OTRA (es la que ganó por fecha).
    return new Map<string, DuckCatalogEntry>([
      ['clientes', otra],
      ['main.default.clientes', otra],
      ['main.test.clientes', buena],
      ['mi_vista', vista],
    ]);
  };

  it('el cuerpo se resuelve por la ATADURA, no por lo que el lector llama `clientes`', () => {
    const r = buildDuckReadPlan('SELECT * FROM mi_vista', catalogoConDosHomonimos());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // La base que ejecuta el motor es la ATADA, no la que gana por nombre.
    expect(r.plan.baseTables.map((b) => b.datasetId)).toEqual(['ds-buena']);
    expect(r.plan.hasViews).toBe(true);
  });

  it('y una lectura DIRECTA del mismo nombre sigue resolviendo como siempre', () => {
    // La atadura es de la vista, no del catálogo: no cambia lo que significa un
    // `FROM clientes` que escriba el usuario.
    const r = buildDuckReadPlan('SELECT * FROM clientes', catalogoConDosHomonimos());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.datasetId)).toEqual(['ds-otra']);
  });

  it('una vista SIN ataduras (anterior a M4) se resuelve como antes', () => {
    const cat = catalogoConDosHomonimos();
    const vieja = { ...cat.get('mi_vista')!, viewBindings: null };
    cat.set('mi_vista', vieja);
    const r = buildDuckReadPlan('SELECT * FROM mi_vista', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.datasetId)).toEqual(['ds-otra']);
  });

  it('si la atadura apunta a algo que el lector NO ve, se DICE — no se re-ata', () => {
    const cat = catalogoConDosHomonimos();
    cat.set('mi_vista', { ...cat.get('mi_vista')!, viewBindings: { clientes: 'ds-invisible' } });
    const r = buildDuckReadPlan('SELECT * FROM mi_vista', cat);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/atada a una tabla que no está en tu Warehouse/i);
  });
});

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ 2026-08-10 · EL DIALECTO DE CUALIFICACIÓN
//
// `rewriteDottedFromRefs` colapsa `main.default.ventas` a `ventas` porque el
// namespace Iceberg lleva punto y DuckDB no parsea una FQN de cuatro niveles. Eso
// NUNCA fue neutral: era una adaptación a duck-server, que resuelve el nombre
// pelado con su propio AST (M2c). Spark no lo hace, y recibía `FROM ventas` →
// `UnresolvedRelation`. Medido en vivo con la query de un usuario.
//
// Lo que se fija aquí es que el plan produce el SQL del motor que lo va a ejecutar
// — y que DuckDB no cambia ni un carácter.
// ═══════════════════════════════════════════════════════════════════
describe('el dialecto de cualificación (duckdb vs spark)', () => {
  const cat = makeCatalog({ ventas, clientes });

  it('⛔ duckdb: NADA cambia — el nombre va pelado y lo resuelve duck-server', () => {
    const r = buildDuckReadPlan('SELECT * FROM main.default.ventas LIMIT 10', cat, { dialect: 'duckdb' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toBe('SELECT * FROM ventas LIMIT 10');
  });

  it('el dialecto por defecto es duckdb — nadie cambia de motor por omisión', () => {
    const a = buildDuckReadPlan('SELECT * FROM ventas', cat);
    const b = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'duckdb' });
    expect(a.ok && b.ok && a.plan.sql).toBe(b.ok ? b.plan.sql : null);
  });

  // ⭐⭐⭐ N·5 (2026-08-12) · ESTE TEST FIJABA EL COLAPSO, que es lo que se retira.
  //
  // Antes esperaba `` `ventas` AS (…) `` y `FROM ventas`: la coordenada del usuario se
  // tiraba y el CTE se llamaba como el nombre pelado. Con dos tablas homónimas eso
  // hacía IMPOSIBLE direccionar (medido en `n4-la-coordenada-desambigua.ts`). Ahora el
  // alias es el token ENTERO citado —que es lo que casa con la referencia del usuario—
  // y el cuerpo lleva `ns` + el nombre LÓGICO, que es lo que la cara sabe traducir.
  it('⭐ spark: el CTE conserva la COORDENADA, y su cuerpo lleva el nombre lógico', () => {
    const r = buildDuckReadPlan('SELECT * FROM main.default.ventas LIMIT 10', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('`main.default.ventas` AS (SELECT * FROM main.default.`ventas`)');
    expect(r.plan.sql).toContain('SELECT * FROM `main.default.ventas` LIMIT 10');
    // ⚠️ Y el cuerpo NO puede repetir la coordenada: `main.default.`main.default.ventas``
    // fue el defecto real — vinculaba bien y emitía una tabla inexistente.
    expect(r.plan.sql).not.toContain('main.default.`main.default.ventas`');
  });

  // ═══════════════════════════════════════════════════════════════════
  // ⭐⭐⭐ N·5 · LOS GEMELOS — el control negativo que no existía.
  //
  // En el workspace del owner hay NUEVE nombres duplicados en esquemas distintos
  // (`diets`, `animal_events`, `detalles_pedido`…). Hasta hoy nada fallaba si una
  // coordenada devolvía la tabla equivocada: el escáner nunca la veía. La prueba de
  // que el arreglo sirve es que **el resultado no dependa del orden del Map**, así
  // que se construye dos veces con la clave pelada ganada por cada gemelo.
  // ═══════════════════════════════════════════════════════════════════
  describe('⭐⭐⭐ N·5 · dos tablas homónimas en esquemas distintos', () => {
    const enTest = { ...ventas, id: 'aaaaaaaa-0000-0000-0000-000000000001', iceberg_namespace: 'main.test' };
    const enDefault = { ...ventas, id: 'bbbbbbbb-0000-0000-0000-000000000002', iceberg_namespace: 'main.default' };

    /** `ultimoGana` ocupa la clave PELADA — el orden de inserción decide quién. */
    const gemelos = (ultimoGana: typeof enTest) => {
      const c = makeCatalog({});
      c.set('main.test.diets', enTest as never);
      c.set('main.default.diets', enDefault as never);
      c.set('diets', (ultimoGana === enTest ? enDefault : enTest) as never);
      c.set('diets', ultimoGana as never);
      return c;
    };

    const idDe = (sql: string, cat: ReturnType<typeof gemelos>) => {
      const r = buildDuckReadPlan(sql, cat, { dialect: 'spark' });
      return r.ok ? r.plan.baseTables.map((b) => b.datasetId).join(',') : `⛔ ${r.error}`;
    };

    for (const [etiqueta, cat] of [
      ['la pelada la gana main.default', gemelos(enDefault)],
      ['la pelada la gana main.test', gemelos(enTest)],
    ] as const) {
      it(`cada coordenada lee SU tabla — ${etiqueta}`, () => {
        expect(idDe('SELECT * FROM main.default.diets', cat)).toBe(enDefault.id);
        expect(idDe('SELECT * FROM main.test.diets', cat)).toBe(enTest.id);
      });
    }

    it('y el JOIN de los dos gemelos lee las DOS tablas, no una dos veces', () => {
      const cat = gemelos(enDefault);
      const r = buildDuckReadPlan(
        'SELECT * FROM main.default.diets a JOIN main.test.diets b ON a.x = b.x',
        cat, { dialect: 'spark' },
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(new Set(r.plan.baseTables.map((b) => b.datasetId))).toEqual(
        new Set([enDefault.id, enTest.id]),
      );
    });
  });

  it('⭐ spark: un nombre PELADO también se cualifica — si no, Spark no lo encuentra', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('main.default.`ventas`');
  });

  it('⭐ spark: el CTE apunta al nombre LÓGICO, NUNCA a `ds_<uuid>`', () => {
    // Desde 2026-08-10 quien resuelve nombres es la CARA (patrón Unity Catalog).
    // Si aquí se colara el id físico, la traducción volvería a estar en dos sitios.
    const r = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).not.toMatch(/ds_[0-9a-f]{32}/i);
  });

  it('spark: sin `iceberg_namespace` se cae al namespace por defecto, no a nada', () => {
    const r = buildDuckReadPlan('SELECT * FROM clientes', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // `clientes` tiene iceberg_namespace null → defaultIcebergNamespace()
    expect(r.plan.sql).toMatch(/AS \(SELECT \* FROM [^.]+\.`clientes`\)/);
  });

  it('⛔ spark: los LITERALES no se tocan — la razón por la que es un CTE y no un replace', () => {
    // M2c quitó la sustitución textual porque reescribía dentro de las cadenas:
    // `SELECT 'ventas' FROM ventas` devolvía la FQN física en el literal. No
    // fallaba: MENTÍA. Un CTE es una relación con nombre, no un reemplazo.
    const r = buildDuckReadPlan("SELECT 'ventas' AS etiqueta FROM ventas", cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain("'ventas' AS etiqueta");
  });

  it('spark: dos referencias a la misma tabla emiten UN solo CTE', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas a JOIN ventas b ON a.ciudad = b.ciudad', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql.match(/`ventas` AS \(/g) ?? []).toHaveLength(1);
  });

  it('el descubrimiento de tablas base NO depende del dialecto — la gobernanza es una', () => {
    const d = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'duckdb' });
    const s = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'spark' });
    expect(d.ok && s.ok).toBe(true);
    if (!d.ok || !s.ok) return;
    expect(s.plan.baseTables.map((b) => b.datasetId)).toEqual(d.plan.baseTables.map((b) => b.datasetId));
  });
});

// ============================================================================
// ⭐⭐ P·5·b·2·b · EL PRÓLOGO, SÓLO DONDE HACE FALTA
// ============================================================================
//
// Desde P·5·b la sesión del inquilino nace con su namespace de RESOLUCIÓN, así que una
// tabla que viva ahí **resuelve sola** por su nombre pelado y su CTE sobra. Y no era
// gratis: la forma homónima del destino fue lo que hizo IMPOSIBLE el único rodeo seguro
// del corruptor del `DELETE` (P·6), y el origen de tres de los seis fallos de la semana.
//
// ⚠️ Lo que este bloque protege de verdad es la condición POR TABLA. `rewriteDottedFromRefs`
// colapsa toda coordenada al último segmento, así que una tabla de OTRO namespace sin su
// CTE resolvería contra el de la sesión — **la tabla equivocada, en silencio**.

describe('P·5·b·2·b · el prólogo sólo donde hace falta', () => {
  const cat = makeCatalog({ ventas, clientes });

  it('⭐ MISMO namespace que la sesión ⇒ SIN CTE (el nombre pelado resuelve solo)', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas', cat, {
      dialect: 'spark', sessionNamespace: 'main.default',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).not.toContain('`ventas` AS (');
    expect(r.plan.sql.trim()).toBe('SELECT * FROM ventas');
    // ⚠️ Y la gobernanza no pierde nada: la tabla base sigue descubierta.
    expect(r.plan.baseTables.map((b) => b.token)).toEqual(['ventas']);
  });

  it('⛔⛔ OTRO namespace ⇒ el CTE SE MANTIENE (o resolvería la tabla equivocada)', () => {
    // `clientes` vive en el namespace por defecto (`datasets`), no en `main.default`.
    const r = buildDuckReadPlan('SELECT * FROM clientes', cat, {
      dialect: 'spark', sessionNamespace: 'main.default',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('`clientes` AS (');
  });

  it('⭐ una query MIXTA: salta el de la sesión y conserva el de fuera', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas v JOIN clientes c ON v.ciudad = c.ciudad', cat, {
      dialect: 'spark', sessionNamespace: 'main.default',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).not.toContain('`ventas` AS (');
    expect(r.plan.sql).toContain('`clientes` AS (');
  });

  it('⚠️ SIN `sessionNamespace` no se salta nada — el default seguro es el de siempre', () => {
    // Una optimización que se activa por AUSENCIA de dato es la forma más silenciosa
    // de romper algo: si la sesión no declara namespace, el prólogo se queda.
    const r = buildDuckReadPlan('SELECT * FROM ventas', cat, { dialect: 'spark' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql).toContain('`ventas` AS (');
  });

  it('⛔ el NEGATIVO · en DuckDB no cambia nada: nunca hubo prólogo que saltar', () => {
    const r = buildDuckReadPlan('SELECT * FROM ventas', cat, {
      dialect: 'duckdb', sessionNamespace: 'main.default',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sql.trim()).toBe('SELECT * FROM ventas');
  });
});
