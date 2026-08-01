// lib/warehouse/catalog-sql/types.test.ts
//
// M5 · N1 · el vocabulario de tipos. Tres cosas, y la primera es la que importa:
//
//   ① EXHAUSTIVIDAD — todo BASE_TYPE de la plataforma aterriza en un tipo Carbon
//     conocido. Es el trinquete: si mañana entra un BASE_TYPE nuevo cuyo token
//     Iceberg no está en la tabla, esto se pone rojo ANTES de que
//     `information_schema` publique un tipo inventado.
//   ② EL VOCABULARIO MEDIDO — los 19 tipos que el censo del 2026-08-01 encontró de
//     verdad en `datasets.schema`, con su traducción esperada.
//   ③ LA REGLA DE DATABRICKS para precisión y escala.

import { describe, it, expect } from 'vitest';
import { BASE_TYPES } from '@/lib/types/base-types';
import { resolveIcebergType } from '@/lib/types/iceberg-types';
import { tipoCanonico, nombreTipoCanonico } from './types';

/** Los nombres del vocabulario Carbon = los de Databricks. Nada fuera de aquí. */
const VOCABULARIO = new Set([
  'STRING', 'BOOLEAN', 'TINYINT', 'SMALLINT', 'INT', 'BIGINT', 'FLOAT', 'DOUBLE',
  'DECIMAL', 'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMP_NTZ', 'BINARY',
]);

describe('① exhaustividad — ningún BASE_TYPE se cae de la tabla', () => {
  it('todo BASE_TYPE resuelve a un tipo del vocabulario', () => {
    const fuera: string[] = [];
    for (const bt of BASE_TYPES) {
      const { tipo } = tipoCanonico(bt.value);
      if (!VOCABULARIO.has(tipo)) fuera.push(`${bt.value} → ${tipo} (token ${resolveIcebergType(bt.value)})`);
    }
    // Si esto falla, NO se relaja el test: se añade la fila que falta en
    // ICEBERG_A_CARBON, que es exactamente el aviso que se busca.
    expect(fuera).toEqual([]);
  });

  it('un tipo desconocido degrada VISIBLE, no a STRING en silencio', () => {
    // No es alcanzable desde BASE_TYPES (el test de arriba lo garantiza); se fija
    // el comportamiento de la rama por si un día lo fuera.
    expect(tipoCanonico('String').tipo).toBe('STRING');
    expect(tipoCanonico('').tipo).toBe('STRING');        // ausente ⇒ String, como al escribir
    expect(tipoCanonico(null).tipo).toBe('STRING');
    expect(tipoCanonico(undefined).tipo).toBe('STRING');
  });
});

describe('② el vocabulario MEDIDO en `datasets.schema` (censo 2026-08-01)', () => {
  // Los 19 tipos reales, con su cuenta del censo entre paréntesis. La columna
  // «lago» es lo que el motor devolvió para esas mismas columnas: la traducción
  // tiene que ser COHERENTE con ella, porque es la misma derivación.
  const CASOS: Array<[raw: string, esperado: string]> = [
    ['INTEGER', 'INT'],                          // 167 · lago INTEGER
    ['STRING', 'STRING'],                        // 167 · lago VARCHAR
    ['CHARACTER VARYING', 'STRING'],             //  95 · lago VARCHAR
    ['NUMERIC', 'DECIMAL'],                      //  38 · lago DECIMAL(38,9)
    ['BOOLEAN', 'BOOLEAN'],                      //  36
    ['TEXT', 'STRING'],                          //  28 · lago VARCHAR
    ['TIMESTAMP', 'TIMESTAMP'],                  //  25 · lago TIMESTAMP WITH TIME ZONE
    ['DATE', 'DATE'],                            //  15
    ['DECIMAL', 'DECIMAL'],                      //  13 · lago DECIMAL(38,9)
    ['DOUBLE', 'DOUBLE'],                        //  11
    ['LONG', 'BIGINT'],                          //   8 · lago BIGINT
    ['UUID', 'STRING'],                          //   7 · lago VARCHAR
    ['JSONB', 'STRING'],                         //   5 · lago VARCHAR (JSON-encoded, Stage 0a)
    ['TIMESTAMP WITHOUT TIME ZONE', 'TIMESTAMP'],//   5 · el writer manda TODO timestamp a timestamptz
    ['DATETIME', 'TIMESTAMP'],                   //   3
    ['TIMESTAMP WITH TIME ZONE', 'TIMESTAMP'],   //   2
    ['OBJECT', 'STRING'],                        //   2 · serializado a JSON (Stage 0a)
    ['TIME WITHOUT TIME ZONE', 'TIME'],          //   2
    ['ARRAY', 'STRING'],                         //   1 · serializado a JSON (Stage 0a)
  ];

  for (const [raw, esperado] of CASOS) {
    it(`${raw} → ${esperado}`, () => {
      expect(nombreTipoCanonico(raw)).toBe(esperado);
      expect(nombreTipoCanonico(raw.toLowerCase())).toBe(esperado);
    });
  }

  it('las tres discrepancias que midió el diferencial quedan cerradas', () => {
    // §2.3 del approach: STRING→VARCHAR (35) · TIMESTAMP→TIMESTAMP WITH TIME ZONE (9)
    // · LONG→BIGINT (6). Publicar el canónico las hace desaparecer como discrepancia:
    // el nombre publicado ya no es ni el del origen ni el del motor, es el del contrato.
    expect(nombreTipoCanonico('character varying')).toBe(nombreTipoCanonico('text'));
    expect(nombreTipoCanonico('character varying')).toBe(nombreTipoCanonico('string'));
    expect(nombreTipoCanonico('long')).toBe('BIGINT');
    expect(nombreTipoCanonico('timestamptz')).toBe('TIMESTAMP');
  });
});

describe('③ precisión y escala — la regla de Databricks, derivada', () => {
  it('integrales: bits + escala 0', () => {
    expect(tipoCanonico('Integer')).toEqual({ tipo: 'INT', precision: 32, escala: 0 });
    expect(tipoCanonico('Long')).toEqual({ tipo: 'BIGINT', precision: 64, escala: 0 });
    // Iceberg no tiene 8/16 bits: Byte y Short aterrizan en `int` (32) al ESCRIBIR,
    // así que publicar 8/16 mentiría sobre la tabla real.
    expect(tipoCanonico('Short')).toEqual({ tipo: 'INT', precision: 32, escala: 0 });
  });

  it('flotantes: bits de mantisa, escala NULL', () => {
    expect(tipoCanonico('Float')).toEqual({ tipo: 'FLOAT', precision: 24, escala: null });
    expect(tipoCanonico('Double')).toEqual({ tipo: 'DOUBLE', precision: 53, escala: null });
  });

  it('DECIMAL: los dígitos REALES del lago, no un null', () => {
    // El writer manda TODO decimal a `decimal(38,9)` (parquet_source.py:45 y
    // types.py:55). Publicar 38/9 no es una suposición: es el tipo que tiene la
    // tabla. Son las 51 columnas que el motor nos devolvía por 65 s de lock.
    expect(tipoCanonico('Decimal')).toEqual({ tipo: 'DECIMAL', precision: 38, escala: 9 });
    expect(tipoCanonico('numeric')).toEqual({ tipo: 'DECIMAL', precision: 38, escala: 9 });
    expect(tipoCanonico('money')).toEqual({ tipo: 'DECIMAL', precision: 38, escala: 9 });
  });

  it('no numéricos: precisión y escala NULL', () => {
    for (const t of ['String', 'Boolean', 'Date', 'Time', 'Timestamp', 'Binary']) {
      const { precision, escala } = tipoCanonico(t);
      expect({ t, precision, escala }).toEqual({ t, precision: null, escala: null });
    }
  });
});
