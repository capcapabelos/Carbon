// lib/warehouse/query/dml-target.test.ts
//
// F4b — reconocer el destino DECLARADO de un DML.
//
// La superficie DECLARA, la puerta AUTORIZA, el motor IMPONE. Esto es lo primero
// de esa cadena, y por eso su regla es **fail-closed**: ante cualquier
// ambigüedad devuelve null y la query cae al gate de solo-lectura. Devolver un
// destino equivocado no es inseguro (duck-server rechaza si el DML escribe otra
// tabla), pero devolver uno cuando no lo hay abriría una escritura que nadie pidió.

import { describe, it, expect } from 'vitest';
import { extractDmlTarget } from './sql-parse';

describe('reconoce el destino', () => {
  it('en los cuatro verbos y en el CTAS', () => {
    const casos: Array<[string, string]> = [
      ['INSERT INTO ventas VALUES (1)', 'ventas'],
      ['insert into ventas select * from otra', 'ventas'],
      ['UPDATE ventas SET a = 1 WHERE b = 2', 'ventas'],
      ['DELETE FROM ventas WHERE id = 1', 'ventas'],
      ['MERGE INTO ventas USING otra ON 1=1', 'ventas'],
      ['CREATE TABLE ventas AS SELECT 1', 'ventas'],
      ['CREATE OR REPLACE TABLE ventas AS SELECT 1', 'ventas'],
    ];
    for (const [sql, esperado] of casos) expect(extractDmlTarget(sql), sql).toBe(esperado);
  });

  it('con el nombre entrecomillado o cualificado', () => {
    expect(extractDmlTarget('INSERT INTO "mis ventas" VALUES (1)')).toBe('mis ventas');
    expect(extractDmlTarget('INSERT INTO main.test.ventas VALUES (1)')).toBe('main.test.ventas');
  });

  it('⭐ tras un WITH — la escritura no tiene por qué abrir la sentencia', () => {
    // El caso que F4a ya cazó una vez en el clasificador: `WITH … INSERT` es una
    // escritura aunque el texto empiece por WITH.
    expect(extractDmlTarget('WITH x AS (SELECT 1) INSERT INTO ventas SELECT * FROM x')).toBe('ventas');
  });
});

describe('fail-closed', () => {
  it('un SELECT no tiene destino', () => {
    expect(extractDmlTarget('SELECT * FROM ventas')).toBeNull();
    expect(extractDmlTarget('WITH x AS (SELECT 1) SELECT * FROM x')).toBeNull();
  });

  it('⭐ un verbo DENTRO de un literal no cuenta', () => {
    // Si esto devolviera 'ventas', un SELECT inocente abriría la rama de escritura.
    expect(extractDmlTarget("SELECT 'INSERT INTO ventas' AS texto")).toBeNull();
  });

  it('⭐ un verbo dentro de un subquery (profundidad > 0) no es el destino', () => {
    expect(extractDmlTarget('SELECT (SELECT 1) FROM ventas')).toBeNull();
  });

  it('un DML sin nombre reconocible devuelve null en vez de adivinar', () => {
    expect(extractDmlTarget('INSERT INTO (SELECT 1)')).toBeNull();
    expect(extractDmlTarget('DELETE FROM ')).toBeNull();
  });
});
