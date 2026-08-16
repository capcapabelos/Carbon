// lib/governance/copy-sql.test.ts
//
// C·5 · la gramática de la copia.
//
// ⚠️ El test que más vale de este fichero es el de la AMBIGÜEDAD: fija que
// `CREATE TABLE dst AS SELECT * FROM main.default.t` **también tiene la forma**, para
// que quede escrito que lo único que se lo devuelve al warehouse es la comprobación de
// existencia del ejecutor. Un test que sólo mirase las formas buenas dejaría creer que
// la desambiguación es sintáctica, que es exactamente el error que costó C·4.

import { describe, it, expect } from 'vitest';
import { puedeSerCopia, motivoDeProyeccion, type CopiaDeConexion } from './copy-sql';

const copia = (sql: string): CopiaDeConexion => {
  const r = puedeSerCopia(sql);
  expect(r, `«${sql}» no dio la forma de copia`).not.toBeNull();
  return r!;
};

describe('la forma que se admite', () => {
  it('reconoce la copia de tres segmentos', () => {
    const c = copia('CREATE TABLE ventas_2026 AS SELECT * FROM pg_ventas.public.ventas');
    expect(c.destino).toBe('ventas_2026');
    expect(c.conexion).toBe('pg_ventas');
    expect(c.esquemaOrigen).toBe('public');
    expect(c.tablaOrigen).toBe('ventas');
    expect(c.siNoExiste).toBe(false);
    expect(c.donde).toBeUndefined();
  });

  it('no depende de mayúsculas ni de cómo se reparta el espacio', () => {
    const c = copia('  create\n  table   ventas\n  as select  *  from  pg.public.v  ');
    expect(c.destino).toBe('ventas');
    expect(c.tablaOrigen).toBe('v');
  });

  it('admite `IF NOT EXISTS`, y no es un permiso: sólo dice si la ausencia es un error', () => {
    expect(copia('CREATE TABLE IF NOT EXISTS t AS SELECT * FROM c.s.o').siNoExiste).toBe(true);
  });

  it('desnuda los identificadores entrecomillados', () => {
    const c = copia('CREATE TABLE `mi tabla` AS SELECT * FROM `pg ventas`."public".ventas');
    expect(c.destino).toBe('mi tabla');
    expect(c.conexion).toBe('pg ventas');
    expect(c.esquemaOrigen).toBe('public');
  });

  it('⭐ conserva el `WHERE` — el sitio que se le deja al incremental (§7)', () => {
    expect(copia('CREATE TABLE t AS SELECT * FROM c.s.o WHERE anio > 2025').donde).toBe('anio > 2025');
  });

  it('el punto y coma final no cambia nada', () => {
    expect(copia('CREATE TABLE t AS SELECT * FROM c.s.o;').tablaOrigen).toBe('o');
  });
});

describe('⚠️ la AMBIGÜEDAD, que es de lo que va este carril', () => {
  it('⭐⭐ un CTAS del warehouse TAMBIÉN tiene la forma — sólo la existencia lo salva', () => {
    // Si esto diera `null`, la desambiguación sería sintáctica y este test sobraría.
    // Da la forma: es el ejecutor quien, al no encontrar una conexión «main», devuelve
    // `noEsConexion` y le devuelve la sentencia al warehouse.
    const c = copia('CREATE TABLE resumen AS SELECT * FROM main.default.ventas');
    expect(c.conexion).toBe('main');
  });

  it('con DOS segmentos no tiene ni la forma: es del warehouse sin consultar nada', () => {
    // ⭐ Éste es el filtro que hace barata la desambiguación: sin tres segmentos no se
    // llega ni a preguntarle a la base si existe una conexión.
    expect(puedeSerCopia('CREATE TABLE t AS SELECT * FROM default.ventas')).toBeNull();
  });

  it('con UN segmento tampoco', () => {
    expect(puedeSerCopia('CREATE TABLE t AS SELECT * FROM ventas')).toBeNull();
  });
});

describe("⛔ la proyección se juzga DESPUÉS, no en el parser", () => {
  // ⚠️ Esto lo cazó el ejecutor, no un test: si el parser rechazara aquí una lista de
  // columnas, `CREATE TABLE t AS SELECT id FROM main.default.x` —un CTAS legítimo del
  // warehouse con exactamente esta forma— moriría antes de que nadie comprobara si
  // «main» es una conexión. El parser entrega la proyección; el ejecutor la juzga
  // cuando YA sabe que la conexión existe.
  it('una lista de columnas SIGUE teniendo la forma (no se rechaza aquí)', () => {
    const c = copia('CREATE TABLE t AS SELECT id, nombre FROM c.s.o');
    expect(c.proyeccion).toBe('id, nombre');
  });

  it('`SELECT *` queda marcado como tal', () => {
    expect(copia('CREATE TABLE t AS SELECT * FROM c.s.o').proyeccion).toBe('*');
  });

  it('⭐ y el veredicto vive aparte, con motivo que dice QUÉ HACER', () => {
    expect(motivoDeProyeccion('*')).toBeNull();
    const m = motivoDeProyeccion('id, nombre');
    expect(m).toMatch(/SELECT \*/);
    expect(m).toMatch(/proyecta/i);
  });

  it('una función tampoco cuela por parecerse a `*`', () => {
    expect(motivoDeProyeccion('count(*)')).not.toBeNull();
  });
});

describe('⭐⭐ `LIKE` · sólo la estructura (metadata-only)', () => {
  it('reconoce la forma y la marca', () => {
    const c = copia('CREATE TABLE local LIKE pg_ventas.public.ventas');
    expect(c.soloEstructura).toBe(true);
    expect(c.destino).toBe('local');
    expect(c.conexion).toBe('pg_ventas');
    expect(c.tablaOrigen).toBe('ventas');
  });

  it('admite `IF NOT EXISTS`', () => {
    expect(copia('CREATE TABLE IF NOT EXISTS t LIKE c.s.o').siNoExiste).toBe(true);
  });

  it('la copia normal NO se marca como sólo estructura', () => {
    expect(copia('CREATE TABLE t AS SELECT * FROM c.s.o').soloEstructura).toBe(false);
  });

  it('⭐⭐ un `LIKE` del warehouse TAMBIÉN tiene la forma — sólo la existencia lo salva', () => {
    // `CREATE TABLE x LIKE main.default.t` es una forma legítima del warehouse. Si
    // esto devolviera `null`, se la habríamos quitado.
    expect(copia('CREATE TABLE x LIKE main.default.ventas').conexion).toBe('main');
  });

  it('con menos de tres segmentos no tiene ni la forma', () => {
    expect(puedeSerCopia('CREATE TABLE x LIKE default.ventas')).toBeNull();
    expect(puedeSerCopia('CREATE TABLE x LIKE ventas')).toBeNull();
  });
});

describe('lo que ni se mira', () => {
  it.each([
    'SELECT * FROM pg.public.ventas',
    'CREATE TABLE t (id INT)',
    'SHOW TABLES IN pg_ventas.public',
    'CREATE CONNECTION pg TYPE POSTGRESQL OPTIONS (host \'h\')',
    'INSERT INTO t SELECT * FROM c.s.o',
  ])('«%s» no tiene la forma de una copia', (sql) => {
    expect(puedeSerCopia(sql)).toBeNull();
  });
});
