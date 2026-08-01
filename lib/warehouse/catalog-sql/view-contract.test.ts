// lib/warehouse/catalog-sql/view-contract.test.ts
// ═══════════════════════════════════════════════════════════════════
// M4 · El contrato de una vista, y la regla que ata sus referencias.
//
// El caso que da nombre a todo esto es REAL y está medido (2026-08-01): hay DOS
// `bronze_customers` —`main.test` con 99.441 filas y `main.default` con 30— y la única
// vista del sistema los pide por nombre pelado. Hoy gana el que se actualizó más tarde,
// así que la vista puede cambiar de significado sin que nadie la toque. Eso es lo que
// estas reglas impiden.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  atarReferencias, bindingsDe, problemasDe, construirContrato, type ObjetoAtable,
} from './view-contract';

const o = (datasetId: string, name: string, schemaName = 'default', catalog = 'main'): ObjetoAtable =>
  ({ datasetId, name, schemaName, catalog });

// El censo real, en miniatura.
const MUNDO = [
  o('ds-test-customers', 'bronze_customers', 'test'),
  o('ds-default-customers', 'bronze_customers', 'default'),
  o('ds-items', 'bronze_order_items', 'test'),
  o('ds-solo', 'solo_en_default', 'default'),
];

describe('⭐ el caso medido: dos objetos con el mismo nombre', () => {
  it('ata al del NAMESPACE de la vista, no al más reciente', () => {
    const a = atarReferencias(['bronze_customers'], MUNDO, ['main', 'test']);
    expect(a).toEqual([{ estado: 'atada', ref: 'bronze_customers', datasetId: 'ds-test-customers' }]);
  });

  it('y una vista del OTRO namespace ata al otro — la misma regla, distinto resultado', () => {
    const a = atarReferencias(['bronze_customers'], MUNDO, ['main', 'default']);
    expect(a[0]).toMatchObject({ estado: 'atada', datasetId: 'ds-default-customers' });
  });

  it('el orden del array NO influye: no se desempata por fecha', () => {
    const alReves = [...MUNDO].reverse();
    expect(atarReferencias(['bronze_customers'], alReves, ['main', 'test'])[0])
      .toMatchObject({ datasetId: 'ds-test-customers' });
  });
});

describe('las tres salidas de la regla', () => {
  it('① el namespace de la vista manda', () => {
    expect(atarReferencias(['bronze_order_items'], MUNDO, ['main', 'test'])[0])
      .toMatchObject({ estado: 'atada', datasetId: 'ds-items' });
  });

  it('② uno solo en todo el catálogo, aunque esté en otro namespace', () => {
    expect(atarReferencias(['solo_en_default'], MUNDO, ['main', 'test'])[0])
      .toMatchObject({ estado: 'atada', datasetId: 'ds-solo' });
  });

  it('③ varios y ninguno suyo → AMBIGUA, y NO se elige', () => {
    const a = atarReferencias(['bronze_customers'], MUNDO, ['main', 'otro']);
    expect(a[0]).toMatchObject({ estado: 'ambigua', candidatos: ['ds-test-customers', 'ds-default-customers'] });
    expect(bindingsDe(a)).toEqual({});                       // no se ata nada
    expect(problemasDe(a)[0]).toMatch(/ambigua/i);
  });

  it('lo que no existe se delata', () => {
    const a = atarReferencias(['no_existe'], MUNDO, ['main', 'test']);
    expect(a[0]).toMatchObject({ estado: 'sin-resolver' });
    expect(problemasDe(a)[0]).toMatch(/no existe/i);
  });
});

describe('una referencia CUALIFICADA desambigua por sí sola', () => {
  it('esquema.tabla', () => {
    expect(atarReferencias(['default.bronze_customers'], MUNDO, ['main', 'test'])[0])
      .toMatchObject({ estado: 'atada', datasetId: 'ds-default-customers' });
  });

  it('catalogo.esquema.tabla', () => {
    expect(atarReferencias(['main.test.bronze_customers'], MUNDO, ['main', 'default'])[0])
      .toMatchObject({ estado: 'atada', datasetId: 'ds-test-customers' });
  });
});

describe('el contrato que se persiste', () => {
  it('lleva los campos del Iceberg View Spec', () => {
    const ataduras = atarReferencias(['bronze_customers', 'bronze_order_items'], MUNDO, ['main', 'test']);
    const c = construirContrato({ ataduras, defaultNamespace: ['main', 'test'], versionId: 3, autor: 'u1' });
    expect(c).toEqual({
      dialect: 'duckdb',
      defaultCatalog: 'main',
      defaultNamespace: ['main', 'test'],
      bindings: { bronze_customers: 'ds-test-customers', bronze_order_items: 'ds-items' },
      versionId: 3,
      // ⭐ M5 · N4 — el spec pide también el ESQUEMA de salida y su `schema-id`. Sin
      // `esquemaSalida` el contrato lo dice en vez de callarlo: `schema: []` y
      // `schema-sin-calcular` en el summary. Una vista sin forma conocida no es un
      // fallo silencioso, es un hecho anotado.
      schema: [],
      schemaId: 3,
      summary: { 'engine-name': 'duckdb', autor: 'u1', 'schema-sin-calcular': true },
    });
  });

  // ── M5 · N4 · el esquema de salida ──────────────────────────────────────────
  it('sella el esquema de salida que le dio el motor', () => {
    const cols = [{ name: 'a', type: 'BIGINT', nullable: false }];
    const c = construirContrato({
      ataduras: [], defaultNamespace: ['main', 'test'], versionId: 1, autor: 'u',
      esquemaSalida: cols,
    });
    expect(c.schema).toEqual(cols);
    expect(c.schemaId).toBe(1);
    expect(c.summary['schema-sin-calcular']).toBeUndefined();
  });

  it('⭐ dos versiones con la MISMA salida COMPARTEN schema-id', () => {
    // Es la semántica del spec, y tiene un uso concreto: un `CREATE OR REPLACE` que
    // sólo toca el `WHERE` no debe invalidar a un consumidor pineado al esquema.
    const cols = [{ name: 'a', type: 'BIGINT', nullable: true }];
    const v2 = construirContrato({
      ataduras: [], defaultNamespace: ['main', 'test'], versionId: 2, autor: 'u',
      esquemaSalida: cols,
      esquemasPrevios: [{ schemaId: 1, schema: cols }],
    });
    expect(v2.versionId).toBe(2);
    expect(v2.schemaId).toBe(1);
  });

  it('…y si la salida CAMBIA, el schema-id es nuevo', () => {
    const v2 = construirContrato({
      ataduras: [], defaultNamespace: ['main', 'test'], versionId: 2, autor: 'u',
      esquemaSalida: [{ name: 'a', type: 'VARCHAR', nullable: true }],
      esquemasPrevios: [{ schemaId: 1, schema: [{ name: 'a', type: 'BIGINT', nullable: true }] }],
    });
    expect(v2.schemaId).toBe(2);
  });

  it('el ORDEN de las columnas cuenta: `SELECT a, b` no es `SELECT b, a`', () => {
    const a = [{ name: 'a', type: 'BIGINT', nullable: true }, { name: 'b', type: 'BIGINT', nullable: true }];
    const b = [a[1], a[0]];
    const v2 = construirContrato({
      ataduras: [], defaultNamespace: ['main', 'test'], versionId: 2, autor: 'u',
      esquemaSalida: b, esquemasPrevios: [{ schemaId: 1, schema: a }],
    });
    expect(v2.schemaId).toBe(2);
  });

  it('`default_namespace` es una LISTA de niveles, no una cadena con un punto', () => {
    const c = construirContrato({ ataduras: [], defaultNamespace: ['main', 'test'], versionId: 1, autor: 'u' });
    expect(Array.isArray(c.defaultNamespace)).toBe(true);
    expect(c.defaultNamespace).toHaveLength(2);
  });
});
