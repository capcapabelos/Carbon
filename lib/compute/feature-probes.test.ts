// lib/compute/feature-probes.test.ts
//
// F3.1 — el corpus de sondas y el capability-check.
//
// El corpus no se puede "probar" contra un motor sin red (eso es F3.3), pero SÍ se
// pueden blindar las propiedades que lo hacen utilizable: sondas autónomas (sin
// tablas del catálogo), identificadores estables y únicos, y un capability-check
// que NO mienta cuando la whitelist todavía no se ha derivado.

import { describe, it, expect } from 'vitest';

import { SQL_FEATURE_PROBES, PROBE_BY_FEATURE, supportsFeatures } from './feature-probes';

describe('F3.1 · el corpus de sondas', () => {
  it('no está vacío y cada feature aparece UNA sola vez', () => {
    expect(SQL_FEATURE_PROBES.length).toBeGreaterThan(15);
    const names = SQL_FEATURE_PROBES.map((p) => p.feature);
    expect(new Set(names).size).toBe(names.length);
    expect(PROBE_BY_FEATURE.size).toBe(names.length);
  });

  it('cada sonda es AUTÓNOMA: no referencia ninguna tabla del Warehouse', () => {
    // Si una sonda leyera `lake."ns"."ds_x"`, dejaría de poder correr contra un motor
    // recién levantado, o mediría permisos de tenencia en vez de capacidad SQL.
    for (const p of SQL_FEATURE_PROBES) {
      expect(p.sql, `la sonda "${p.feature}" referencia el catálogo`).not.toMatch(/\blake\s*\./i);
      expect(p.sql, `la sonda "${p.feature}" referencia una tabla de dataset`).not.toMatch(/\bds_[0-9a-f]/i);
    }
  });

  it('cada sonda declara el resultado CORRECTO, no solo que parsea', () => {
    // Una sonda sin `expected` solo verificaría "no lanzó" — dejaría pasar un motor
    // que acepta la sintaxis y computa mal, que es el fallo más caro.
    for (const p of SQL_FEATURE_PROBES) {
      expect(p.expected.columns.length, `sonda "${p.feature}" sin columnas esperadas`).toBeGreaterThan(0);
      expect(Array.isArray(p.expected.rows)).toBe(true);
      expect(p.why.length, `sonda "${p.feature}" sin justificación`).toBeGreaterThan(10);
    }
  });

  it('las columnas esperadas concuerdan con las claves de las filas esperadas', () => {
    for (const p of SQL_FEATURE_PROBES) {
      const cols = new Set(p.expected.columns.map((c) => c.name));
      for (const row of p.expected.rows) {
        for (const k of Object.keys(row)) {
          expect(cols.has(k), `sonda "${p.feature}": la fila trae "${k}" fuera de columns`).toBe(true);
        }
      }
    }
  });

  it('toda sonda con LIMIT trae ORDER BY (si no, sería UNCOMPARABLE por diseño)', () => {
    // Una sonda no-determinista nunca podría entrar en la whitelist: sería inútil.
    for (const p of SQL_FEATURE_PROBES) {
      if (/\blimit\b/i.test(p.sql)) {
        expect(/\border\s+by\b/i.test(p.sql), `sonda "${p.feature}": LIMIT sin ORDER BY`).toBe(true);
      }
    }
  });

  it('cubre las features que junction.md §10 marcó como frágiles en Substrait', () => {
    // Son justo las que deciden si la capa-1 con IR portable es viable algún día.
    for (const f of ['cte-recursive', 'exists-predicate', 'grouping-sets'] as const) {
      expect(PROBE_BY_FEATURE.has(f), `falta la sonda de "${f}"`).toBe(true);
    }
  });
});

describe('F3.1 · supportsFeatures (capability-check determinista)', () => {
  it('con whitelist DERIVADA responde que sí (duckdb, tras el harness de F3)', () => {
    const r = supportsFeatures('duckdb', ['cte', 'window-function', 'grouping-sets']);
    expect(r.supported).toBe(true);
    expect(r.undeclared).toBe(false);
    expect(r.missing).toEqual([]);
  });

  it('una feature FUERA de la whitelist derivada se reporta como faltante', () => {
    // 'cte-recursive' sí está; una inventada no puede colarse por omisión.
    const r = supportsFeatures('duckdb', ['cte-recursive', 'no-existe' as never]);
    expect(r.supported).toBe(false);
    expect(r.missing).toEqual(['no-existe']);
    expect(r.undeclared).toBe(false); // consta que NO, distinto de no constar
  });

  it('sin exigencias es soportado trivialmente', () => {
    const r = supportsFeatures('mlrunner', []);
    expect(r.supported).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it('distingue "no consta" de "consta que NO"', () => {
    // Es la distinción que permite a la capa-3 degradar con criterio en vez de
    // tratar todo negativo como el mismo caso. mlrunner aún no tiene whitelist.
    const sin = supportsFeatures('mlrunner', ['cte']);
    expect(sin.undeclared).toBe(true);   // whitelist vacía → NO CONSTA
    expect(sin.supported).toBe(false);

    const consta = supportsFeatures('duckdb', ['no-existe' as never]);
    expect(consta.undeclared).toBe(false); // whitelist derivada → CONSTA QUE NO
    expect(consta.supported).toBe(false);
  });

  it('un motor sin adaptador no existe: el registry es total', () => {
    // Blindaje del acoplamiento con F2 (Record<Engine,…>).
    for (const e of ['duckdb', 'mlrunner', 'karma', 'pg'] as const) {
      expect(() => supportsFeatures(e, [])).not.toThrow();
    }
  });
});
