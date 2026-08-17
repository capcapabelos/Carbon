// lib/governance/federation-sql.test.ts
//
// ⭐⭐ El test que importa aquí es de IDA Y VUELTA: lo que la UI genera se le da al
// parser de F·1 y tiene que devolver **exactamente** los tres segmentos de entrada.
//
// Sin él, el citado sería un acuerdo tácito entre dos ficheros — y el día que uno
// cambiara, el botón produciría SQL que la puerta no entiende, con el síntoma en
// pantalla y la causa en otro sitio.

import { describe, it, expect } from 'vitest';
import { selectFederado, citar } from './federation-sql';
import { refsCualificadas } from '@/lib/warehouse/query/sql-parse';

/** Genera → parsea → devuelve los segmentos que el ejecutor usaría. */
const ida_y_vuelta = (c: { conexion: string; esquema: string; tabla: string }): string[] => {
  const refs = refsCualificadas(selectFederado(c));
  expect(refs, 'el SQL generado no produjo ninguna referencia cualificada').toHaveLength(1);
  return refs[0]!.segmentos;
};

describe('⭐⭐ ida y vuelta · lo que la UI genera, el parser lo entiende', () => {
  it('un caso simple', () => {
    expect(ida_y_vuelta({ conexion: 'pg_ventas', esquema: 'public', tabla: 'ventas' }))
      .toEqual(['pg_ventas', 'public', 'ventas']);
  });

  it('⭐⭐⭐ el nombre REAL que genera el asistente — espacios, guiones y dos puntos', () => {
    // `PostgreSQL - 2026-08-16T11:51:20Z` es literalmente lo que aparece en el Catalog
    // Explorer. Sin citar no parsea; con comillas dobles tampoco (ver la cabecera).
    expect(ida_y_vuelta({
      conexion: 'PostgreSQL - 2026-08-16T11:51:20Z', esquema: 'olist', tabla: 'order_items',
    })).toEqual(['PostgreSQL - 2026-08-16T11:51:20Z', 'olist', 'order_items']);
  });

  it('un punto DENTRO del nombre no parte la coordenada', () => {
    // Si el citado fallara, `a.b` contaría como dos segmentos y la referencia tendría
    // cuatro — el ejecutor la descartaría por no tener tres.
    expect(ida_y_vuelta({ conexion: 'mi.conexion', esquema: 'public', tabla: 'tabla.rara' }))
      .toEqual(['mi.conexion', 'public', 'tabla.rara']);
  });

  it('un backtick dentro del nombre se escapa y no rompe la cita', () => {
    expect(ida_y_vuelta({ conexion: 'a`b', esquema: 'public', tabla: 't' }))
      .toEqual(['a`b', 'public', 't']);
  });
});

describe('la forma de la sentencia', () => {
  it('⚠️ lleva LIMIT — esto corre contra el sistema del CLIENTE', () => {
    // Un botón que lanza un escaneo completo sin pedirlo es un botón que se pulsa una
    // vez y no se vuelve a pulsar.
    expect(selectFederado({ conexion: 'c', esquema: 's', tabla: 't' })).toMatch(/LIMIT 100;$/);
    expect(selectFederado({ conexion: 'c', esquema: 's', tabla: 't' }, 5)).toMatch(/LIMIT 5;$/);
  });

  it('⛔ NO usa comillas dobles: en este dialecto son una CADENA, no un identificador', () => {
    expect(selectFederado({ conexion: 'c', esquema: 's', tabla: 't' })).not.toContain('"');
  });

  it('cita siempre, aunque el nombre no lo necesite — una sola regla es más fácil de leer', () => {
    expect(citar('simple')).toBe('`simple`');
  });
});
