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
import { extractDmlTarget, splitCtas } from './sql-parse';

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

// ═══════════════════════════════════════════════════════════════════
// ⭐ W4·4 — partir un CTAS en cabecera y cuerpo.
// Spec: docs/architecture/w4-create-table.md §D-W4·4
//
// El plan de lectura antepone su prólogo (`WITH tabla AS (…)`), y delante de un CTAS
// eso NO PARSEA en Spark; dentro, después del `AS`, sí. Medido:
//     WITH … CREATE TABLE x AS SELECT …  →  ParseException
//     CREATE TABLE x AS WITH … SELECT …  →  SUCCEEDED
// ⇒ Se planifica sólo el CUERPO y se recompone.
//
// Partir mal no da un error: da un SQL MUTILADO que el motor recibe y rechaza con un
// mensaje que no apunta aquí. Por eso los casos raros son la mitad de estos tests.
// ═══════════════════════════════════════════════════════════════════
describe('W4·4 · splitCtas', () => {
  it('parte por el `AS` del CTAS', () => {
    const r = splitCtas('CREATE TABLE ventas AS SELECT * FROM origen');
    expect(r?.head).toBe('CREATE TABLE ventas AS ');
    expect(r?.body).toBe('SELECT * FROM origen');
  });

  it('⭐ NO se confunde con un alias de columna del cuerpo', () => {
    // `c AS alias` viene DESPUÉS y también está a profundidad 0. Gana el primero que
    // va seguido de SELECT/WITH — partir por el alias dejaría al motor sin su SELECT.
    const r = splitCtas('CREATE TABLE v AS SELECT c AS alias FROM o');
    expect(r?.body).toBe('SELECT c AS alias FROM o');
  });

  it('⭐ NO se confunde con la definición de columnas ni con `USING`', () => {
    const r = splitCtas('CREATE TABLE v (a INT) USING iceberg AS SELECT 1 AS a');
    expect(r?.head).toContain('USING iceberg AS ');
    expect(r?.body).toBe('SELECT 1 AS a');
  });

  it('admite que el cuerpo empiece por WITH o por paréntesis', () => {
    expect(splitCtas('CREATE TABLE v AS WITH c AS (SELECT 1) SELECT * FROM c')?.body)
      .toBe('WITH c AS (SELECT 1) SELECT * FROM c');
    expect(splitCtas('CREATE TABLE v AS (SELECT 1)')?.body).toBe('(SELECT 1)');
  });

  it('un `AS` dentro de un literal no parte nada', () => {
    const r = splitCtas("CREATE TABLE v AS SELECT 'x AS SELECT y' AS s");
    expect(r?.body).toBe("SELECT 'x AS SELECT y' AS s");
  });

  it('⛔ lo que NO es un CTAS devuelve null — el llamante manda el SQL tal cual', () => {
    expect(splitCtas('CREATE TABLE v (a INT) USING iceberg')).toBeNull();
    expect(splitCtas('SELECT 1')).toBeNull();
    expect(splitCtas('DELETE FROM v WHERE 1=0')).toBeNull();
  });

  it('⛔ un cuerpo VACÍO no es un CTAS: partirlo dejaría al motor sin su SELECT', () => {
    expect(splitCtas('CREATE TABLE v AS SELECT   '.replace('SELECT   ', 'SELECT'))).not.toBeNull();
    expect(splitCtas('CREATE TABLE v AS ')).toBeNull();
  });
});
