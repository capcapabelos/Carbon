// ═══════════════════════════════════════════════════════════════════
// P·2 · El requisito de partición, dicho antes de leer.
//
// Lo que se vigila aquí es que el diagnóstico **no sea optimista**. Un aviso que diga
// «servible» sobre una tabla que luego deniega es peor que no avisar: manda a nadie a
// arreglar nada y deja la lectura rota igual. Por eso casi todos los casos de abajo
// comprueban que se dice NO, y con la palabra exacta.
//
// Las formas de `partition-spec` son las medidas el 2026-08-14 contra Gravitino 1.2.0
// (P·0 y P·0·b), no inventadas.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import {
  columnasDeExpresion,
  columnasDeterminadasPorParticion,
  diagnosticarServibilidad,
} from './partition-fit';

/** El esquema de `p0_part_clientes`, tal cual. */
const ESQUEMA = {
  fields: [
    { id: 1, name: 'cliente_id' },
    { id: 2, name: 'nombre' },
    { id: 3, name: 'importe' },
  ],
};

/** Medido en P·0: `PARTITIONED BY (cliente_id)`. */
const IDENTITY = [{ name: 'cliente_id', transform: 'identity', 'source-id': 1, 'field-id': 1000 }];
/** Medido en P·0·b: `PARTITIONED BY (bucket(4, cliente_id))`. */
const BUCKET = [{ name: 'cliente_id_bucket', transform: 'bucket[4]', 'source-id': 1, 'field-id': 1000 }];

const EQ = { type: 'eq', term: 'cliente_id', value: 1 };

describe('qué columnas restringe una expresión', () => {
  it('un predicado simple', () => {
    expect(columnasDeExpresion(EQ)).toEqual(['cliente_id']);
  });

  it('baja por los combinadores — una conjunción restringe las dos', () => {
    const expr = { type: 'and', left: EQ, right: { type: 'gt', term: 'importe', value: 0 } };
    expect(columnasDeExpresion(expr).sort()).toEqual(['cliente_id', 'importe']);
  });

  it('y por un `not`', () => {
    expect(columnasDeExpresion({ type: 'not', child: EQ })).toEqual(['cliente_id']);
  });

  it('un término transformado cuenta la columna de origen — para poder nombrarla', () => {
    const expr = { type: 'eq', term: { type: 'transform', transform: 'day', term: 'ts' }, value: 1 };
    expect(columnasDeExpresion(expr)).toEqual(['ts']);
  });

  it('lo que no se sabe leer no inventa columnas', () => {
    expect(columnasDeExpresion(null)).toEqual([]);
    expect(columnasDeExpresion('cliente_id = 1')).toEqual([]);
  });
});

describe('⭐⭐ qué partición DETERMINA el valor', () => {
  it('`identity` sí', () => {
    expect(columnasDeterminadasPorParticion(IDENTITY, ESQUEMA)).toEqual(['cliente_id']);
  });

  it('⭐⭐⭐ `bucket` NO — poda, pero no determina (medido en P·0·b)', () => {
    expect(columnasDeterminadasPorParticion(BUCKET, ESQUEMA)).toEqual([]);
  });

  it('`truncate` tampoco', () => {
    const spec = [{ transform: 'truncate[2]', 'source-id': 2 }];
    expect(columnasDeterminadasPorParticion(spec, ESQUEMA)).toEqual([]);
  });

  it('sin partición, ninguna', () => {
    expect(columnasDeterminadasPorParticion([], ESQUEMA)).toEqual([]);
    expect(columnasDeterminadasPorParticion(undefined, ESQUEMA)).toEqual([]);
  });

  it('⭐ se resuelve por `source-id`, NO por el nombre del campo de partición', () => {
    // Un alias: el campo se llama `cid`, pero apunta a `cliente_id`. Fiarse del texto
    // habría dado `cid`, que no es ninguna columna de la tabla — y el cruce con las
    // columnas de la política habría fallado en silencio.
    const spec = [{ name: 'cid', transform: 'identity', 'source-id': 1 }];
    expect(columnasDeterminadasPorParticion(spec, ESQUEMA)).toEqual(['cliente_id']);
  });

  it('un `source-id` que el esquema no conoce no se cuenta', () => {
    const spec = [{ transform: 'identity', 'source-id': 99 }];
    expect(columnasDeterminadasPorParticion(spec, ESQUEMA)).toEqual([]);
  });
});

describe('⭐⭐⭐ el diagnóstico', () => {
  it('particionada por la columna de la política ⇒ SERVIBLE', () => {
    const d = diagnosticarServibilidad(EQ, IDENTITY, ESQUEMA);
    expect(d.servible).toBe(true);
    expect(d.faltan).toEqual([]);
    expect(d.consejo).toBe('');
  });

  it('sin partición ⇒ no servible, y nombra la columna que falta', () => {
    const d = diagnosticarServibilidad(EQ, [], ESQUEMA);
    expect(d.servible).toBe(false);
    expect(d.faltan).toEqual(['cliente_id']);
    expect(d.consejo).toContain('cliente_id');
  });

  it('⭐⭐ con `bucket` ⇒ no servible — y el consejo lo desaconseja por su nombre', () => {
    const d = diagnosticarServibilidad(EQ, BUCKET, ESQUEMA);
    expect(d.servible).toBe(false);
    // Es el error que el consejo tiene que prevenir: cumplirlo con `bucket` deja la
    // tabla igual de muerta.
    expect(d.consejo).toContain('bucket');
    expect(d.consejo).toContain('PARTITIONED BY (cliente_id)');
  });

  it('una política sobre DOS columnas necesita las dos particionadas', () => {
    const expr = { type: 'and', left: EQ, right: { type: 'eq', term: 'importe', value: 10 } };
    const d = diagnosticarServibilidad(expr, IDENTITY, ESQUEMA);
    expect(d.servible).toBe(false);
    expect(d.faltan).toEqual(['importe']);
  });

  it('⭐ un filtro ilegible NO se da por servible — fallar cerrado', () => {
    const d = diagnosticarServibilidad(null, IDENTITY, ESQUEMA);
    expect(d.servible).toBe(false);
    expect(d.consejo).toContain('no se pudo leer');
  });
});
