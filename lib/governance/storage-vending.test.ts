// lib/governance/storage-vending.test.ts
//
// Lo que se fija aquí es el acotado. Una credencial que abre de más **no da
// error**: el motor funciona, la consulta va, y nadie se entera de que esa llave
// también abría la tabla del vecino. Por eso las pruebas negativas son la mitad
// del fichero.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  mintTableCredential,
  tableLocationFromMetadata,
  withVendedCredential,
  VendingError,
  __resetVendingCache,
} from './storage-vending';

const ENV = {
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  CLOUDFLARE_API_TOKEN: 'cfat_x',
  R2_PARENT_ACCESS_KEY_ID: 'parent-key',
  R2_S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
} as unknown as NodeJS.ProcessEnv;

const LOC = { bucket: 'lakehouse', prefix: 'warehouse/019f1982-ce86/' };
const CRED = { accessKeyId: 'ak', secretAccessKey: 'sk', sessionToken: 'st', expiresAt: 0 };

beforeEach(() => __resetVendingCache());
afterEach(() => vi.unstubAllGlobals());

describe('tableLocationFromMetadata', () => {
  it('corta en el DIRECTORIO de la tabla, no en `metadata/`', () => {
    // El motor tiene que poder leer los ficheros de datos, no sólo el manifiesto.
    expect(tableLocationFromMetadata('s3://lakehouse/warehouse/019f/metadata/00003-x.gz.metadata.json'))
      .toEqual({ bucket: 'lakehouse', prefix: 'warehouse/019f/' });
  });

  it('respeta buckets y rutas anidadas', () => {
    expect(tableLocationFromMetadata('s3://carbon-w-abc/tenant/x/y/metadata/1.json'))
      .toEqual({ bucket: 'carbon-w-abc', prefix: 'tenant/x/y/' });
  });

  it('⭐ lo que no reconoce devuelve `null` — y ese null NIEGA la llave', () => {
    expect(tableLocationFromMetadata('')).toBeNull();
    expect(tableLocationFromMetadata('https://lakehouse/warehouse/x/metadata/1.json')).toBeNull();
    expect(tableLocationFromMetadata('s3://lakehouse/sin-metadata.json')).toBeNull();
    // Sin directorio de tabla por delante no hay nada que acotar: acotar a `/`
    // sería entregar el bucket entero.
    expect(tableLocationFromMetadata('s3://lakehouse/metadata/1.json')).toBeNull();
  });
});

describe('mintTableCredential', () => {
  it('pide el acotado por prefijo, y sólo lectura por defecto', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const cred = await mintTableCredential(LOC, { env: ENV, ttlSeconds: 900 });
    expect(cred.accessKeyId).toBe('a');

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.prefixes).toEqual(['warehouse/019f1982-ce86/']);
    expect(body.permission).toBe('object-read-only');
    expect(body.parentAccessKeyId).toBe('parent-key');
    expect(body.ttlSeconds).toBe(900);
  });

  it('cachea por prefijo: acuñar cuesta una llamada en el camino caliente', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await mintTableCredential(LOC, { env: ENV });
    await mintTableCredential(LOC, { env: ENV });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // …pero otra tabla es otra llave: la caché no puede difuminar el acotado.
    await mintTableCredential({ bucket: 'lakehouse', prefix: 'warehouse/otra/' }, { env: ENV });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('⭐ una credencial de ESCRITURA no reusa la de lectura', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ result: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await mintTableCredential(LOC, { env: ENV });
    await mintTableCredential(LOC, { env: ENV, write: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sin configuración LANZA — no devuelve nada «por si acaso»', async () => {
    await expect(mintTableCredential(LOC, { env: {} as NodeJS.ProcessEnv })).rejects.toBeInstanceOf(VendingError);
  });

  it('si Cloudflare rechaza, LANZA', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ errors: [{ message: 'nope' }] }), { status: 400 })));
    await expect(mintTableCredential(LOC, { env: ENV })).rejects.toThrow(/no acuñó la credencial/);
  });

  it('una respuesta 200 SIN credencial también lanza', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ result: {} }), { status: 200 })));
    await expect(mintTableCredential(LOC, { env: ENV })).rejects.toBeInstanceOf(VendingError);
  });
});

describe('withVendedCredential', () => {
  it('emite las DOS formas de la spec — la vieja y la nueva', () => {
    const out = withVendedCredential({ 'metadata-location': 's3://x' }, LOC, CRED, ENV) as any;
    // `config`: lo que leen los motores desplegados hoy, Trino incluido.
    expect(out.config['s3.access-key-id']).toBe('ak');
    expect(out.config['s3.session-token']).toBe('st');
    expect(out.config['s3.endpoint']).toBe('https://acct.r2.cloudflarestorage.com');
    // `storage-credentials`: la forma nueva, con su prefijo.
    expect(out['storage-credentials'][0].prefix).toBe('s3://lakehouse/warehouse/019f1982-ce86/');
  });

  it('conserva el resto del cuerpo — la metadata de la tabla viaja ahí', () => {
    const out = withVendedCredential({ 'metadata-location': 's3://x', metadata: { 'format-version': 2 } }, LOC, CRED, ENV) as any;
    expect(out['metadata-location']).toBe('s3://x');
    expect(out.metadata['format-version']).toBe(2);
  });

  it('no pisa el `config` que ya venía del catálogo', () => {
    const out = withVendedCredential({ config: { 'write.parquet.compression-codec': 'zstd' } }, LOC, CRED, ENV) as any;
    expect(out.config['write.parquet.compression-codec']).toBe('zstd');
    expect(out.config['s3.access-key-id']).toBe('ak');
  });
});
