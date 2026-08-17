// lib/warehouse/query/refs-cualificadas.test.ts
//
// F·1 · localizar y reescribir referencias cualificadas.
//
// ⚠️ Este fichero existe por una cicatriz concreta. M2c sustituía un nombre de tabla
// por todo el SQL, así que `SELECT 'ventas' FROM ventas` reescribía **también el
// literal**: no fallaba, MENTÍA — y se descubrió en producción. La federación necesita
// reescribir referencias, así que hereda ese riesgo entero.
//
// ⇒ Los tests que de verdad importan aquí son los NEGATIVOS: que un literal, un
// comentario y una coordenada que no está en posición de tabla **no se toquen**.

import { describe, it, expect } from 'vitest';
import { refsCualificadas, reemplazarRangos } from './sql-parse';

/** Reescribe toda referencia cualificada a `V`, que es lo que hace la federación. */
const aV = (sql: string): string => {
  const refs = refsCualificadas(sql);
  return reemplazarRangos(sql, refs.map((r) => ({ inicio: r.inicio, fin: r.fin, texto: 'V' })));
};

const coords = (sql: string): string[][] => refsCualificadas(sql).map((r) => r.segmentos);

describe('localiza la coordenada ENTERA', () => {
  it('tres segmentos', () => {
    expect(coords('SELECT * FROM pg_ventas.public.ventas')).toEqual([['pg_ventas', 'public', 'ventas']]);
  });

  it('⭐ NO la colapsa al último segmento — que es lo que hace `scanTableRefs`', () => {
    // `scanTableRefs` devuelve `['ventas']` porque corre después de
    // `rewriteDottedFromRefs`. La federación necesita el PRIMER segmento, que es el
    // que puede ser una conexión, así que no puede usar aquél.
    const r = refsCualificadas('SELECT * FROM pg_ventas.public.ventas')[0]!;
    expect(r.segmentos[0]).toBe('pg_ventas');
    expect(r.texto).toBe('pg_ventas.public.ventas');
  });

  it('varias referencias, incluidas las de un JOIN', () => {
    expect(coords('SELECT 1 FROM a.b.c x JOIN d.e.f y ON x.i = y.i'))
      .toEqual([['a', 'b', 'c'], ['d', 'e', 'f']]);
  });

  it('desnuda los segmentos citados sin perder el texto original', () => {
    const r = refsCualificadas('SELECT * FROM `pg ventas`."public".ventas')[0]!;
    expect(r.segmentos).toEqual(['pg ventas', 'public', 'ventas']);
    expect(r.texto).toBe('`pg ventas`."public".ventas');
  });

  it('dos segmentos también se ven (el ejecutor decide si le valen)', () => {
    expect(coords('SELECT * FROM main.default')).toEqual([['main', 'default']]);
  });
});

describe('⛔⛔ lo que NO se toca — la cicatriz de M2c', () => {
  it('⭐⭐⭐ una coordenada dentro de un LITERAL queda intacta', () => {
    const sql = "SELECT 'pg.public.ventas' AS s FROM main.default.t";
    expect(coords(sql)).toEqual([['main', 'default', 't']]);
    expect(aV(sql)).toBe("SELECT 'pg.public.ventas' AS s FROM V");
  });

  it('⭐ y aunque el literal sea LO ÚNICO que hay, no se inventa una referencia', () => {
    expect(refsCualificadas("SELECT 'a.b.c'")).toEqual([]);
  });

  it('un comentario con una coordenada no cuenta', () => {
    const sql = 'SELECT 1 -- FROM a.b.c\nFROM main.default.t';
    expect(coords(sql)).toEqual([['main', 'default', 't']]);
  });

  it('una coordenada que NO está en posición de tabla no cuenta', () => {
    // `a.b.c` aquí es una referencia a columna cualificada, no una tabla.
    expect(coords('SELECT a.b.c FROM main.default.t')).toEqual([['main', 'default', 't']]);
  });

  it('un literal con comilla escapada no descoloca las posiciones', () => {
    // `maskNoise` conserva las posiciones, y de eso depende que el rango sea exacto.
    const sql = "SELECT 'it''s a.b.c' AS s FROM main.default.t";
    expect(aV(sql)).toBe("SELECT 'it''s a.b.c' AS s FROM V");
  });
});

describe('⭐ el backtick DOBLE — un bug latente que ya estaba aquí', () => {
  // `descitar` sabía deshacer el escape (`.replace(/``/g, …)`) pero `SEGMENTO` no sabía
  // CASARLO, así que un nombre con backtick **partía la referencia por la mitad** y el
  // escáner registraba un prefijo como si fuera la tabla. No lo encontró un usuario:
  // lo encontró un test que generaba SQL y se lo daba a este parser.
  it('un nombre con backtick escapado no parte la coordenada', () => {
    const r = refsCualificadas('SELECT * FROM `a``b`.`public`.`t`');
    expect(r).toHaveLength(1);
    expect(r[0]!.segmentos).toEqual(['a`b', 'public', 't']);
  });

  it('y el rango cubre la referencia entera', () => {
    const sql = 'SELECT * FROM `a``b`.`public`.`t`';
    const r = refsCualificadas(sql)[0]!;
    expect(sql.slice(r.inicio, r.fin)).toBe('`a``b`.`public`.`t`');
  });
});

describe('el reemplazo es POR RANGO, no por búsqueda', () => {
  it('reescribe cada referencia una vez, aunque se repitan', () => {
    expect(aV('SELECT 1 FROM a.b.c x JOIN a.b.c y ON x.i = y.i'))
      .toBe('SELECT 1 FROM V x JOIN V y ON x.i = y.i');
  });

  it('⭐ de atrás hacia delante: un reemplazo no desplaza los siguientes', () => {
    // Con textos de longitudes MUY distintas, un reemplazo hacia delante corrompería
    // los rangos posteriores. Éste es el test que lo fija.
    const sql = 'SELECT 1 FROM a.b.c JOIN d.e.f ON 1=1';
    const refs = refsCualificadas(sql);
    const out = reemplazarRangos(sql, [
      { inicio: refs[0]!.inicio, fin: refs[0]!.fin, texto: 'UNA_VISTA_MUCHO_MAS_LARGA' },
      { inicio: refs[1]!.inicio, fin: refs[1]!.fin, texto: 'X' },
    ]);
    expect(out).toBe('SELECT 1 FROM UNA_VISTA_MUCHO_MAS_LARGA JOIN X ON 1=1');
  });

  it('sin cambios, el SQL sale idéntico', () => {
    const sql = 'SELECT * FROM main.default.t';
    expect(reemplazarRangos(sql, [])).toBe(sql);
  });
});
