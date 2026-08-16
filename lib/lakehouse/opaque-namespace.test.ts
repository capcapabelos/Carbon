// lib/lakehouse/opaque-namespace.test.ts
//
// N·1 · romper el espejo de nombres · N·4 · sacar al inquilino del namespace.
//
// Lo que se fija aquí no es «la función devuelve una cadena». Son tres propiedades,
// y cada una costó una medición:
//
//   ① el namespace no depende de la TAXONOMÍA (editable) — renombrar no mueve datos;
//   ② es de UN SOLO NIVEL — el multinivel impedía NACER;
//   ③ NO lleva al inquilino — el inquilino es el WAREHOUSE, un nivel más arriba.

import { describe, it, expect } from 'vitest';
import {
  OpaqueNamespaceError,
  environmentToken,
  opaqueNamespaceEnabled,
  opaqueNamespaceFor,
  workspaceSegment,
  type NamespaceEnv,
} from './opaque-namespace';

const WS = '38b26211-ad93-416d-a1ea-f66aa519b3c5';
const WS_SEG = 'w_38b26211ad93416da1eaf66aa519b3c5';
const ON = { LAKEHOUSE_ENV: 'prod', LAKEHOUSE_OPAQUE_NS_WORKSPACES: WS } as NamespaceEnv;

describe('la forma: {env} — el inquilino vive en el WAREHOUSE, no aquí', () => {
  it('⭐⭐⭐ el namespace es SÓLO el entorno', () => {
    // N·4 · medido: **2 de 2** workspaces tienen warehouse propio upstream
    // (`w_<hex>`), que es el `prefix` de Iceberg REST — el mecanismo de
    // multi-tenencia del estándar. Repetirlo aquí escribía el inquilino dos veces.
    expect(opaqueNamespaceFor(WS, ON)).toBe('prod');
  });

  it('⛔ y NO contiene al inquilino — si vuelve, vuelve la redundancia', () => {
    expect(opaqueNamespaceFor(WS, ON)).not.toContain('w_');
    expect(opaqueNamespaceFor(WS, ON)).not.toContain(WS.replace(/-/g, ''));
  });

  it('sigue normalizando el uuid — el warehouse se deriva de él', () => {
    expect(workspaceSegment(WS.toUpperCase())).toBe(WS_SEG);
    expect(workspaceSegment(WS)).toBe(WS_SEG);
  });

  it('⛔⛔ NO contiene un punto — un namespace multinivel impide NACER', () => {
    // Su motivo está MEDIDO (2026-08-16): el hook `createTable` → `importTable` →
    // `loadTable` de Gravitino **aplana** el namespace multinivel —crea en
    // `prod.w_<hex>.t` y relee en `prod.t`—, no se encuentra a sí mismo y devuelve
    // **500 con la tabla ya creada**. Verificado en las dos direcciones.
    //
    // ⭐ Y el 504 de 30 s del editor era el mismo fallo: un 5xx es reintentable para
    // el cliente Iceberg de Spark, que reintentaba hasta que el proxy cortaba.
    //
    // Con un solo nivel, `createTable` responde 200 en 0,8 s. Si alguien devuelve el
    // punto, vuelve a romperse NACER — y el síntoma aparecerá lejos de aquí.
    expect(opaqueNamespaceFor(WS, ON)).not.toContain('.');
  });

  it('la forma es exactamente un token de entorno — la misma que exige el trinquete', () => {
    expect(opaqueNamespaceFor(WS, ON)).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('sigue separando entornos — que es lo ÚNICO que ya no puede subir de nivel', () => {
    // ⚠️ Lo suyo sería un warehouse por entorno, pero la API de gestión de Gravitino
    // da **404** y no hay forma de crear uno. `test` y `prod` comparten warehouse, y
    // el namespace es lo único que los separa: quitarlo los haría colisionar.
    expect(opaqueNamespaceFor(WS, { ...ON, LAKEHOUSE_ENV: 'test' })).toBe('test');
    expect(opaqueNamespaceFor(WS, ON))
      .not.toBe(opaqueNamespaceFor(WS, { ...ON, LAKEHOUSE_ENV: 'test' }));
  });
});

describe('⭐ la propiedad que justifica N·1', () => {
  it('el namespace NO depende de catalog ni de schema — renombrar deja de mover datos', () => {
    // El régimen viejo era `{catalog.slug}.{schema.slug}`: cambiar cualquiera de los
    // dos cambiaba dónde viven los bytes. Aquí ni siquiera son entradas.
    const antes = opaqueNamespaceFor(WS, ON);
    const despues = opaqueNamespaceFor(WS, ON);
    expect(despues).toBe(antes);
    expect(antes).not.toMatch(/main|default|ventas|catalog|schema/);
  });

  it('⭐⭐ dos workspaces comparten namespace A PROPÓSITO — el aislamiento subió de nivel', () => {
    // ⚠️ Este test DECÍA lo contrario («dos workspaces nunca colisionan»), y darle la
    // vuelta es la esencia de N·4: la separación entre inquilinos no la hace la cadena
    // del namespace, la hace el **warehouse** (`w_<hex>`, el `prefix` de Iceberg REST).
    // Dos inquilinos con namespace `prod` viven en warehouses distintos y no se ven.
    //
    // ⭐ Y aunque cayeran los dos en el warehouse compartido tampoco colisionarían: la
    // tabla se llama `ds_<uuid>`, que es único, y la cara NIEGA cuando la tabla
    // contradice el prefijo del inquilino declarado. El namespace nunca fue lo que
    // aislaba — sólo lo parecía.
    const otro = '00000000-1111-2222-3333-444444444444';
    expect(opaqueNamespaceFor(otro, { ...ON, LAKEHOUSE_OPAQUE_NS_WORKSPACES: otro }))
      .toBe(opaqueNamespaceFor(WS, ON));
  });
});

describe('⭐ hacen falta DOS interruptores (se pinea para siempre)', () => {
  it('sin canary no se acuña nada, aunque haya entorno', () => {
    expect(opaqueNamespaceFor(WS, { LAKEHOUSE_ENV: 'prod' })).toBeNull();
  });

  it('sin entorno no se acuña nada, aunque el canary esté encendido', () => {
    expect(opaqueNamespaceFor(WS, { LAKEHOUSE_OPAQUE_NS_WORKSPACES: '*' })).toBeNull();
  });

  it('sin workspace tampoco', () => {
    expect(opaqueNamespaceFor(null, ON)).toBeNull();
    expect(opaqueNamespaceFor(undefined, ON)).toBeNull();
  });
});

describe('el canary es POR WORKSPACE', () => {
  it('sólo alcanza a los declarados', () => {
    expect(opaqueNamespaceEnabled(WS, ON)).toBe(true);
    expect(opaqueNamespaceEnabled('otro-ws', ON)).toBe(false);
  });

  it('acepta lista separada por comas, con espacios', () => {
    const env = { LAKEHOUSE_OPAQUE_NS_WORKSPACES: ` a , ${WS} ,b ` } as NamespaceEnv;
    expect(opaqueNamespaceEnabled(WS, env)).toBe(true);
    expect(opaqueNamespaceEnabled('c', env)).toBe(false);
  });

  it('`*` alcanza a todos — el escalón final del despliegue', () => {
    expect(opaqueNamespaceEnabled('cualquiera', { LAKEHOUSE_OPAQUE_NS_WORKSPACES: '*' })).toBe(true);
  });

  it('vacío o ausente = apagado (el default es no tocar nada)', () => {
    expect(opaqueNamespaceEnabled(WS, {})).toBe(false);
    expect(opaqueNamespaceEnabled(WS, { LAKEHOUSE_OPAQUE_NS_WORKSPACES: '   ' })).toBe(false);
  });
});

describe('falla RUIDOSO, nunca a un default', () => {
  // El namespace se pinea al commitear, así que un valor mal acuñado es PERMANENTE
  // para esa tabla. Un fallback silencioso aquí es cómo se acuña basura para siempre.
  it.each(['PROD', 'prod-1', '1prod', 'pro d', 'prod.default', ''])(
    'rechaza el token de entorno %o',
    (bad) => {
      const env = { LAKEHOUSE_ENV: bad, LAKEHOUSE_OPAQUE_NS_WORKSPACES: WS } as NamespaceEnv;
      if (bad === '') {
        expect(opaqueNamespaceFor(WS, env)).toBeNull(); // ausente ≠ inválido
      } else {
        expect(() => opaqueNamespaceFor(WS, env)).toThrow(OpaqueNamespaceError);
      }
    },
  );

  it('⭐ sigue rechazando un workspaceId que no es un uuid, aunque ya no se escriba', () => {
    // El workspace se VALIDA aunque no aparezca en el resultado: el canary es por
    // workspace y el warehouse se deriva de él, así que un id irreconocible tiene que
    // fallar aquí y no más adelante, cuando ya se haya pineado algo.
    const env = { ...ON, LAKEHOUSE_OPAQUE_NS_WORKSPACES: 'no-soy-un-uuid' } as NamespaceEnv;
    expect(() => opaqueNamespaceFor('no-soy-un-uuid', env)).toThrow(OpaqueNamespaceError);
  });

  it('«ausente» y «mal configurado» son estados DISTINTOS', () => {
    expect(environmentToken({})).toBeNull();
    expect(() => environmentToken({ LAKEHOUSE_ENV: 'Prod!' })).toThrow(OpaqueNamespaceError);
  });
});
