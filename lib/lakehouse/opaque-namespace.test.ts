// lib/lakehouse/opaque-namespace.test.ts
//
// N·1 · romper el espejo de nombres.
//
// Lo que se fija aquí no es «la función devuelve una cadena»: es que el namespace
// físico deje de depender de la TAXONOMÍA (editable) y pase a depender del TENANT
// (inmutable). De ahí salen las dos propiedades que de verdad importan y que están
// abajo con nombre propio: renombrar no mueve datos, y hacen falta DOS interruptores
// para acuñar algo que se pinea para siempre.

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

describe('la forma: {env}_w_{workspace} — UN SOLO NIVEL', () => {
  it('acuña el namespace del tenant', () => {
    expect(opaqueNamespaceFor(WS, ON)).toBe(`prod_${WS_SEG}`);
  });

  it('normaliza el uuid (sin guiones, minúsculas) para que sea un identificador válido', () => {
    expect(workspaceSegment(WS.toUpperCase())).toBe(WS_SEG);
    expect(workspaceSegment(WS)).toBe(WS_SEG);
  });

  it('⛔⛔ NO contiene un punto — un namespace multinivel impide NACER', () => {
    // Éste es el test que importa, y su motivo está MEDIDO (2026-08-16):
    //
    // El hook `createTable` → `importTable` → `loadTable` de Gravitino **aplana** el
    // namespace multinivel: crea en `prod.w_<hex>.t` y relee en `prod.t`. No se
    // encuentra a sí mismo y devuelve **500 con la tabla ya creada**. Verificado en
    // las dos direcciones: existe en el namespace real (200), no en el aplanado (404).
    //
    // ⭐ Y el 504 de 30 s del editor era el mismo fallo: un 5xx es reintentable para el
    // cliente Iceberg de Spark, que reintentaba hasta que el proxy cortaba.
    //
    // Con un solo nivel, `createTable` responde 200 en 0,8 s. Si alguien devuelve el
    // punto, vuelve a romperse NACER — y el síntoma aparecerá lejos de aquí.
    expect(opaqueNamespaceFor(WS, ON)).not.toContain('.');
  });

  it('la forma es exactamente `{env}_w_<32 hex>` — la misma que afirma el gate en vivo', () => {
    expect(opaqueNamespaceFor(WS, ON)).toMatch(/^[a-z][a-z0-9_]*_w_[0-9a-f]{32}$/);
  });

  it('sigue separando entornos — lo único que se le pedía al prefijo', () => {
    // ⚠️ `{env}` deja de ser un nodo PADRE en el catálogo (ya no agrupa), pero sigue
    // siendo un prefijo del identificador: `prod_…` no puede colisionar con `test_…`.
    expect(opaqueNamespaceFor(WS, { ...ON, LAKEHOUSE_ENV: 'test' })).toBe(`test_${WS_SEG}`);
    expect(opaqueNamespaceFor(WS, ON)).not.toBe(opaqueNamespaceFor(WS, { ...ON, LAKEHOUSE_ENV: 'test' }));
  });
});

describe('⭐ la propiedad que justifica N·1', () => {
  it('el namespace NO depende de catalog ni de schema — renombrar deja de mover datos', () => {
    // El régimen viejo era `{catalog.slug}.{schema.slug}`: cambiar cualquiera de
    // los dos cambiaba dónde viven los bytes. Aquí la única entrada es el tenant.
    const antes = opaqueNamespaceFor(WS, ON);
    // Da igual lo que pase con la taxonomía: la entrada ni siquiera existe.
    const despues = opaqueNamespaceFor(WS, ON);
    expect(despues).toBe(antes);
    expect(antes).not.toMatch(/main|default|ventas|catalog|schema/);
  });

  it('dos workspaces nunca colisionan', () => {
    const otro = '00000000-1111-2222-3333-444444444444';
    expect(opaqueNamespaceFor(otro, { ...ON, LAKEHOUSE_OPAQUE_NS_WORKSPACES: otro }))
      .not.toBe(opaqueNamespaceFor(WS, ON));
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

  it('rechaza un workspaceId que no es un uuid', () => {
    const env = { ...ON, LAKEHOUSE_OPAQUE_NS_WORKSPACES: 'no-soy-un-uuid' } as NamespaceEnv;
    expect(() => opaqueNamespaceFor('no-soy-un-uuid', env)).toThrow(OpaqueNamespaceError);
  });

  it('«ausente» y «mal configurado» son estados DISTINTOS', () => {
    // Ausente → null, y el llamante cae al espejo de siempre (estado normal).
    expect(environmentToken({})).toBeNull();
    // Mal configurado → lanza (hay que verlo, no absorberlo).
    expect(() => environmentToken({ LAKEHOUSE_ENV: 'Prod!' })).toThrow(OpaqueNamespaceError);
  });
});
