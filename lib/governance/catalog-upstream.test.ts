// lib/governance/catalog-upstream.test.ts
//
// C5 · La mitad de la puerta que mira hacia dentro. Lo que se fija aquí son las
// dos formas de romperla en silencio, y las dos se midieron en vivo antes de
// existir este fichero: reenviar SIN credencial (Lakekeeper contesta 401 y el
// motor cree que no le dejan) y reenviar SIN prefijo (contesta 404 y el motor
// cree que la tabla no existe).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  prefixFromConfig,
  upstreamBase,
  upstreamPrefix,
  upstreamToken,
  upstreamUrl,
  UpstreamError,
  __resetUpstreamCache,
} from './catalog-upstream';

const ENV = {
  // 🏁 E·4 · el catálogo es Gravitino; las variables de Lakekeeper ya no las lee nadie aquí.
  GRAVITINO_CATALOG_URI: 'https://cat.example/iceberg',
  GRAVITINO_CATALOG_CREDENTIAL: 'carbon-catalog-face:s3cr3t',
  LAKEHOUSE_REST_WAREHOUSE: 'lakehouse',
  LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI: 'https://kc.example/token',
} as unknown as NodeJS.ProcessEnv;

beforeEach(() => __resetUpstreamCache());
afterEach(() => vi.unstubAllGlobals());

describe('upstreamUrl · el prefijo se estampa al salir', () => {
  it('lo antepone cuando lo hay', () => {
    expect(upstreamUrl('https://c/catalog', 'wh-123', ['namespaces', 'main', 'tables']))
      .toBe('https://c/catalog/v1/wh-123/namespaces/main/tables');
  });

  it('sin prefijo la ruta queda tal cual — un catálogo que no lo use sigue sirviendo', () => {
    expect(upstreamUrl('https://c/catalog', '', ['namespaces'])).toBe('https://c/catalog/v1/namespaces');
  });

  it('arrastra la query — `?parent=` y la paginación son de la spec', () => {
    expect(upstreamUrl('https://c/catalog', 'wh', ['namespaces'], '?parent=main'))
      .toBe('https://c/catalog/v1/wh/namespaces?parent=main');
  });
});

describe('prefixFromConfig', () => {
  // Lakekeeper 0.13 lo devuelve en `defaults`; la spec permite ambos.
  it('lo lee de `defaults` y de `overrides`, y gana `overrides`', () => {
    expect(prefixFromConfig({ defaults: { prefix: 'a' } })).toBe('a');
    expect(prefixFromConfig({ overrides: { prefix: 'b' }, defaults: { prefix: 'a' } })).toBe('b');
  });

  it('sin prefijo devuelve cadena vacía, no `undefined`', () => {
    expect(prefixFromConfig({ defaults: {} })).toBe('');
    expect(prefixFromConfig(null)).toBe('');
  });

  it('quita las barras — el que las trae acaba en `//v1//`', () => {
    expect(prefixFromConfig({ defaults: { prefix: '/wh-1/' } })).toBe('wh-1');
  });
});

describe('upstreamToken', () => {
  it('⭐ sin credencial LANZA — no devuelve vacío para que se reenvíe sin cabecera', async () => {
    await expect(upstreamToken({} as NodeJS.ProcessEnv)).rejects.toBeInstanceOf(UpstreamError);
  });

  it('un token estático manda: es la vía de escape de un incidente', async () => {
    const env = { ...ENV, LAKEHOUSE_CATALOG_TOKEN: 'tok-fijo' } as NodeJS.ProcessEnv;
    expect(await upstreamToken(env)).toBe('tok-fijo');
  });

  it('pide el token con client_credentials y lo CACHEA', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 300 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await upstreamToken(ENV)).toBe('tok-1');
    expect(await upstreamToken(ENV)).toBe('tok-1');
    // Una petición de token por cada loadTable multiplicaría la latencia del
    // camino caliente por el viaje al emisor.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const body = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams;
    expect(body.get('grant_type')).toBe('client_credentials');
    expect(body.get('client_id')).toBe('carbon-catalog-face');
    // El secreto puede llevar `:` — sólo parte por el primero.
    expect(body.get('client_secret')).toBe('s3cr3t');
  });

  it('un secreto con `:` no se parte por la mitad', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ access_token: 't', expires_in: 300 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await upstreamToken({ ...ENV, GRAVITINO_CATALOG_CREDENTIAL: 'cli:a:b:c' } as NodeJS.ProcessEnv);
    const body = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams;
    expect(body.get('client_secret')).toBe('a:b:c');
  });

  it('si el emisor rechaza, LANZA — no se reenvía a ciegas', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 401 })));
    await expect(upstreamToken(ENV)).rejects.toThrow(/rechazó la credencial/);
  });
});

describe('upstreamPrefix', () => {
  it('se lo pregunta al catálogo y lo cachea', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('/token')
        ? new Response(JSON.stringify({ access_token: 'tok', expires_in: 300 }), { status: 200 })
        : new Response(JSON.stringify({ defaults: { prefix: 'wh-abc' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await upstreamPrefix(ENV)).toBe('wh-abc');
    expect(await upstreamPrefix(ENV)).toBe('wh-abc');
    // token + config, y nada más: el segundo pase sale de la caché.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]![0])).toContain('/v1/config?warehouse=lakehouse');
  });

  it('sin catálogo destino LANZA', async () => {
    await expect(upstreamPrefix({} as NodeJS.ProcessEnv)).rejects.toThrow(/sin configurar/);
  });
});

describe('upstreamBase', () => {
  it('quita la barra final para que no salga `//v1`', () => {
    expect(upstreamBase({ GRAVITINO_CATALOG_URI: 'https://c/iceberg/' } as unknown as NodeJS.ProcessEnv)).toBe('https://c/iceberg');
    expect(upstreamBase({} as NodeJS.ProcessEnv)).toBe('');
  });
});

