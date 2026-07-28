// lib/compute/runquery-governance.test.ts
//
// F4a — la capa de GOBERNANZA que `runQuery` añade y que el bypass del SQL Editor
// no tenía. Se prueban las piezas PURAS (el clasificador de enrutado y la derivación
// del binding desde el plan); la paridad de resultado contra el motor real la cubre
// `scripts/duckdb/f4a-door-parity.ts`.
//
// Los dos primeros bloques existen porque el harness de F4a cazó ambos fallos en
// vivo: `WITH … INSERT` se clasificaba como lectura, y el binding se derivaba de un
// escaneo de tokens paralelo al plan (que no ve las bases dentro de una vista).

import { describe, it, expect } from 'vitest';

import { classifyForRouting } from './junction';
import { buildDuckReadPlan, type DuckCatalogEntry } from '@/lib/warehouse/query/duck-plan';

describe('F4a · clasificador de ENRUTADO (no de autorización)', () => {
  it('reconoce las lecturas normales', () => {
    for (const sql of [
      'SELECT * FROM t',
      'WITH x AS (SELECT 1) SELECT * FROM x',
      'EXPLAIN SELECT * FROM t',
      'select 1',
    ]) {
      expect(classifyForRouting(sql), sql).toBe('read');
    }
  });

  it('reconoce las escrituras evidentes', () => {
    for (const sql of [
      'INSERT INTO t VALUES (1)',
      'UPDATE t SET a=1',
      'DELETE FROM t',
      'CREATE TABLE t (a INT)',
      'DROP TABLE t',
      'MERGE INTO t USING s ON 1=1',
      'ATTACH \'x.db\'',
    ]) {
      expect(classifyForRouting(sql), sql).toBe('write');
    }
  });

  // El fallo que cazó el harness de F4a: el INSERT no está ni al principio ni tras
  // un `;`, así que una regla de frontera de sentencia lo daba por lectura.
  it('caza el write ESCONDIDO tras una lista de CTEs', () => {
    expect(classifyForRouting('WITH t AS (SELECT 1) INSERT INTO x SELECT * FROM t')).toBe('write');
    expect(classifyForRouting('WITH a AS (SELECT 1), b AS (SELECT 2) DELETE FROM x')).toBe('write');
  });

  it('caza un write tras `;` (multi-statement)', () => {
    expect(classifyForRouting('SELECT 1; DROP TABLE t')).toBe('write');
  });

  it('NO confunde un literal de string con un verbo', () => {
    // `'INSERT'` es un DATO. Clasificarlo como write bloquearía una lectura válida.
    expect(classifyForRouting("SELECT 'INSERT' AS s FROM t")).toBe('read');
    expect(classifyForRouting("SELECT * FROM t WHERE accion = 'DELETE FROM x'")).toBe('read');
  });

  it('NO confunde un comentario con un verbo', () => {
    expect(classifyForRouting('SELECT 1 -- DROP TABLE t')).toBe('read');
    expect(classifyForRouting('SELECT 1 /* INSERT INTO x */')).toBe('read');
  });

  it('NO confunde un verbo dentro de un paréntesis (subconsulta)', () => {
    // A profundidad > 0 no puede empezar la sentencia efectiva.
    expect(classifyForRouting('SELECT (SELECT 1) AS n FROM t')).toBe('read');
  });

  it('NO se dispara por un identificador que CONTIENE un verbo', () => {
    expect(classifyForRouting('SELECT created_at, updated_by FROM t')).toBe('read');
    expect(classifyForRouting('SELECT * FROM inserts')).toBe('read');
  });

  it('DENY-BY-DEFAULT: un verbo desconocido es escritura', () => {
    expect(classifyForRouting('VACUUM t')).toBe('write');
    expect(classifyForRouting('')).toBe('write');
    expect(classifyForRouting('¿?')).toBe('write');
  });
});

// ── El binding se deriva del PLAN, no de un escaneo paralelo ──────────────────

const WS_A = 'ws-aaaa';
const WS_B = 'ws-bbbb';
const DS = (id: string, name: string, ws: string, extra: Partial<DuckCatalogEntry> = {}): [string, DuckCatalogEntry] =>
  [name, { id, iceberg_namespace: 'main.default', workspace_id: ws, schema: [{ name: 'c', type: 'String' }], ...extra }];

function catalogOf(...pairs: Array<[string, DuckCatalogEntry]>) {
  return new Map(pairs.map(([k, v]) => [k.toLowerCase(), v]));
}

describe('F4a · `plan.baseTables` = las tablas que el motor REALMENTE lee', () => {
  it('recoge las bases de una query directa', () => {
    const cat = catalogOf(DS('id-1', 'ventas', WS_A), DS('id-2', 'clientes', WS_A));
    const r = buildDuckReadPlan('SELECT * FROM ventas JOIN clientes ON 1=1', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.datasetId).sort()).toEqual(['id-1', 'id-2']);
    expect(r.plan.baseTables.every((b) => b.fqn.includes('main.default'))).toBe(true);
  });

  // ESTE es el caso que motivó el cambio: con un escaneo de tokens paralelo, un
  // `SELECT * FROM vista` no habría producido NINGUNA base → la gobernanza habría
  // validado un conjunto vacío mientras el motor leía la tabla de dentro.
  it('recoge las bases que viven DENTRO del cuerpo de una vista', () => {
    const cat = catalogOf(
      DS('id-base', 'ventas', WS_A),
      DS('id-view', 'vista_ventas', WS_A, { viewSql: 'SELECT * FROM ventas' }),
    );
    const r = buildDuckReadPlan('SELECT * FROM vista_ventas', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.hasViews).toBe(true);
    expect(r.plan.baseTables.map((b) => b.datasetId)).toEqual(['id-base']);
  });

  it('atraviesa vistas ANIDADAS hasta la base real', () => {
    const cat = catalogOf(
      DS('id-base', 'ventas', WS_A),
      DS('id-v1', 'v1', WS_A, { viewSql: 'SELECT * FROM ventas' }),
      DS('id-v2', 'v2', WS_A, { viewSql: 'SELECT * FROM v1' }),
    );
    const r = buildDuckReadPlan('SELECT * FROM v2', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables.map((b) => b.datasetId)).toEqual(['id-base']);
  });

  it('expone los workspaces de TODAS las bases (input del gate cross-workspace)', () => {
    // Una vista de WS_A cuyo cuerpo lee una tabla de WS_B: el token exterior no
    // delata el cruce; `baseTables` sí. Es exactamente la fuga que F4a cierra.
    const cat = catalogOf(
      DS('id-otro', 'tabla_b', WS_B),
      DS('id-view', 'vista_a', WS_A, { viewSql: 'SELECT * FROM tabla_b' }),
      DS('id-a', 'tabla_a', WS_A),
    );
    const r = buildDuckReadPlan('SELECT * FROM vista_a JOIN tabla_a ON 1=1', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const workspaces = new Set(r.plan.baseTables.map((b) => b.workspaceId));
    expect(workspaces).toEqual(new Set([WS_A, WS_B]));
  });

  it('deduplica una base referenciada varias veces', () => {
    const cat = catalogOf(DS('id-1', 'ventas', WS_A));
    const r = buildDuckReadPlan('SELECT * FROM ventas a JOIN ventas b ON 1=1', cat);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.baseTables).toHaveLength(1);
  });

  it('distingue "ese nombre no existe" de un fallo de plan (motivos distintos)', () => {
    const cat = catalogOf(DS('id-1', 'ventas', WS_A));
    const missing = buildDuckReadPlan('SELECT * FROM no_existe', cat);
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.missingToken).toBe('no_existe');

    // Una vista cíclica NO es un nombre inexistente: sin `missingToken`.
    const cyc = catalogOf(DS('id-c', 'ciclo', WS_A, { viewSql: 'SELECT * FROM ciclo' }));
    const cycle = buildDuckReadPlan('SELECT * FROM ciclo', cyc);
    expect(cycle.ok).toBe(false);
    if (cycle.ok) return;
    expect(cycle.missingToken).toBeUndefined();
    expect(cycle.error).toMatch(/cyclic/i);
  });

  it('propaga el nombre inexistente hallado DENTRO de una vista', () => {
    const cat = catalogOf(DS('id-v', 'vista', WS_A, { viewSql: 'SELECT * FROM fantasma' }));
    const r = buildDuckReadPlan('SELECT * FROM vista', cat);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missingToken).toBe('fantasma');
  });
});
