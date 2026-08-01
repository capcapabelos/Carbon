// lib/warehouse/catalog-sql/tokens.test.ts
// ═══════════════════════════════════════════════════════════════════
// M3 · F2 — el tokenizador, y las tres piezas que se apoyan en él.
//
// Lo que se fija aquí es UNA idea: **un literal es dato, no código**. Los cuatro
// defectos que F2 cierra son la misma causa —reconocedores que miran texto crudo— y es
// literalmente el bug que M2c encontró en producción («la sustitución por texto
// reescribe dentro de las cadenas literales… no falla, miente»), en la otra mitad.
//
// La matriz completa la genera el harness (`npm run check:catalog-sql`); esto fija los
// casos uno a uno y los bordes que una matriz de formas no cubre.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { tokenize, quitarComentarios, partirSentencias, contieneSecuencia, TokenizeError } from './tokens';
import { globToRegex, reconocerCatalogo } from './grammar';

describe('tokenize', () => {
  it('separa palabra, identificador citado, literal, número y operador', () => {
    const t = tokenize(`SELECT "mi col", 'txt', 42 FROM t WHERE a <> 1`);
    expect(t.map((x) => x.kind)).toEqual([
      'word', 'ident', 'op', 'string', 'op', 'number', 'word', 'word', 'word', 'word', 'op', 'number',
    ]);
    expect(t[1].value).toBe('mi col');
    expect(t[3].value).toBe('txt');
    expect(t[10].value).toBe('<>');
  });

  it('des-escapa las comillas dobladas', () => {
    expect(tokenize(`'a''b'`)[0].value).toBe("a'b");
    expect(tokenize(`"a""b"`)[0].value).toBe('a"b');
  });

  it('los comentarios no producen tokens, ni siquiera anidados', () => {
    expect(tokenize('SELECT /* uno /* dos */ tres */ 1 -- cola\n').map((x) => x.value))
      .toEqual(['SELECT', '1']);
  });

  it('lo que no cierra LANZA — el reconocedor decide qué hacer, no se lo inventa', () => {
    expect(() => tokenize(`SELECT 'sin cerrar`)).toThrow(TokenizeError);
    expect(() => tokenize('SELECT "sin cerrar')).toThrow(TokenizeError);
    expect(() => tokenize('SELECT /* sin cerrar')).toThrow(TokenizeError);
  });
});

describe('quitarComentarios — defectos nº1 y nº2', () => {
  it('un literal con `--` dentro sale INTACTO', () => {
    const sql = `SELECT * FROM t WHERE code = 'A--B'`;
    expect(quitarComentarios(sql)).toBe(sql);
  });

  it('literales con `/*` y `*/` no se comen la query', () => {
    const sql = `SELECT '/*' AS a, x FROM t WHERE y = '*/'`;
    expect(quitarComentarios(sql)).toBe(sql);
  });

  it('un comentario de verdad sí se va', () => {
    expect(quitarComentarios('-- nota\nSELECT 1').trim()).toBe('SELECT 1');
    // El comentario deja su espacio Y se conservan los que lo rodeaban: aquí, tres.
    // Se afirma el valor EXACTO a propósito — «colapsa espacios» sería otra decisión,
    // y no es la nuestra: esto quita comentarios, no reformatea SQL.
    expect(quitarComentarios('SELECT /* x */ 1')).toBe('SELECT   1');
  });

  it('cada comentario deja UN espacio: `a/*x*/b` son dos tokens, no uno', () => {
    expect(quitarComentarios('a/*x*/b')).toBe('a b');
  });

  it('un identificador citado con `--` dentro tampoco se toca', () => {
    const sql = 'SELECT * FROM "raro--nombre"';
    expect(quitarComentarios(sql)).toBe(sql);
  });

  it('sin cerrar NO lanza: copia el resto y que el motor dé su error', () => {
    // Corre sobre TODA query interna — reventar aquí sería peor que no entender.
    expect(() => quitarComentarios(`SELECT 'abierto`)).not.toThrow();
    expect(() => quitarComentarios('SELECT /* abierto')).not.toThrow();
  });

  it('un `--` dentro de un literal ya no rompe el reconocimiento del comando', () => {
    expect(reconocerCatalogo(`SELECT * FROM t WHERE code = 'A--B'`).tipo).toBe('ninguno');
  });
});

describe('partirSentencias — defecto nº10', () => {
  it('el `;` de dentro de un identificador citado NO separa', () => {
    expect(partirSentencias('ALTER TABLE "a;b" RENAME TO c'))
      .toEqual(['ALTER TABLE "a;b" RENAME TO c']);
  });

  it('el `;` de dentro de un literal tampoco', () => {
    expect(partirSentencias(`SELECT 'a;b'`)).toEqual([`SELECT 'a;b'`]);
  });

  it('el que separa, separa', () => {
    expect(partirSentencias('ALTER TABLE a RENAME TO b; ALTER TABLE c RENAME TO d'))
      .toEqual(['ALTER TABLE a RENAME TO b', 'ALTER TABLE c RENAME TO d']);
  });

  it('ignora vacíos y `;` final', () => {
    expect(partirSentencias('SELECT 1;;  ;')).toEqual(['SELECT 1']);
  });

  it('el reconocedor ve la tabla con `;` en el nombre', () => {
    const cmd = reconocerCatalogo('ALTER TABLE "a;b" RENAME TO c');
    expect(cmd).toEqual({ tipo: 'rename', lote: [{ oldRef: 'a;b', newTable: 'c' }] });
  });
});

describe('la coordenada de un SHOW — defecto nº9', () => {
  const show = (sql: string) => {
    const cmd = reconocerCatalogo(sql);
    if (cmd.tipo !== 'show') throw new Error(`no es un SHOW: ${cmd.tipo}`);
    return cmd.parsed;
  };

  it('no saca un catálogo de DENTRO del patrón', () => {
    expect(show(`SHOW TABLES LIKE 'IN ventas'`))
      .toEqual({ kind: 'tables', catalog: undefined, schema: undefined, like: 'IN ventas', extended: false });
  });

  it('lee la coordenada real', () => {
    expect(show(`SHOW TABLES IN main.default LIKE 'v*'`))
      .toMatchObject({ kind: 'tables', catalog: 'main', schema: 'default', like: 'v*' });
  });

  it('acepta identificadores citados', () => {
    expect(show('SHOW TABLES FROM "mi cat"."mi sch"'))
      .toMatchObject({ catalog: 'mi cat', schema: 'mi sch' });
  });
});

describe('globToRegex', () => {
  it('`*` y `%` son cualquier cosa', () => {
    expect(globToRegex('v*').test('ventas')).toBe(true);
    expect(globToRegex('%tas').test('ventas')).toBe(true);
    expect(globToRegex('v*').test('otra')).toBe(false);
  });

  it('`?` es UN carácter — ni cuantificador ni literal', () => {
    expect(globToRegex('venta?').test('ventas')).toBe(true);
    expect(globToRegex('venta?').test('venta')).toBe(false);
    expect(globToRegex('venta?').test('ventass')).toBe(false);
  });

  it('el `.` es literal y está anclado', () => {
    expect(globToRegex('a.b').test('a.b')).toBe(true);
    expect(globToRegex('a.b').test('axb')).toBe(false);
    expect(globToRegex('ventas').test('mis_ventas')).toBe(false);
  });

  it('es insensible a la caja, como Databricks', () => {
    expect(globToRegex('VEN*').test('ventas')).toBe(true);
  });
});

describe('contieneSecuencia', () => {
  it('ve la secuencia en código', () => {
    expect(contieneSecuencia(tokenize('SELECT * FROM information_schema.columns'), ['information_schema', '.']))
      .toBe(true);
  });

  it('no la ve dentro de un literal', () => {
    expect(contieneSecuencia(tokenize(`SELECT 'information_schema.columns'`), ['information_schema', '.']))
      .toBe(false);
  });

  it('un identificador citado SÍ cuenta: nombra, no es dato', () => {
    expect(contieneSecuencia(tokenize('SELECT * FROM "information_schema"."columns"'), ['information_schema', '.']))
      .toBe(true);
  });
});
