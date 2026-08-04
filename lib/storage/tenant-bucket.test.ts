// lib/storage/tenant-bucket.test.ts
//
// Lo que se fija aquí es casi todo NEGATIVO, y por una razón concreta: el nombre
// del bucket es **permanente** para las tablas que nazcan dentro. Un nombre mal
// acuñado no da un error — da un inquilino escribiendo en el espacio de otro,
// que es el fallo que este módulo existe para hacer imposible.

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  provisionTenantBucket,
  tenantBucketName,
  workspaceFromBucketName,
  TenantBucketError,
} from './tenant-bucket';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const HEX = '7b500f4dcd7b44be8850f44eaae192d7';
const ENV = { LAKEHOUSE_ENV: 'prod' } as unknown as NodeJS.ProcessEnv;
const PROD = {
  LAKEHOUSE_ENV: 'prod',
  CLOUDFLARE_ACCOUNT_ID: 'acc',
  CLOUDFLARE_API_TOKEN: 'tok',
} as unknown as NodeJS.ProcessEnv;

afterEach(() => vi.unstubAllGlobals());

describe('tenantBucketName', () => {
  it('acuña `carbon-<env>-w-<workspace>`', () => {
    expect(tenantBucketName(WS, ENV)).toBe(`carbon-prod-w-${HEX}`);
  });

  it('⭐ el ENTORNO forma parte del nombre — dev y prod comparten cuenta de Cloudflare', () => {
    const prod = tenantBucketName(WS, { LAKEHOUSE_ENV: 'prod' } as unknown as NodeJS.ProcessEnv);
    const test = tenantBucketName(WS, { LAKEHOUSE_ENV: 'test' } as unknown as NodeJS.ProcessEnv);
    // Sin esto, el despliegue de test escribiría DENTRO del bucket de producción
    // y ninguna de las dos partes fallaría.
    expect(prod).not.toBe(test);
  });

  it('sin LAKEHOUSE_ENV LANZA, no cae a un default', () => {
    expect(() => tenantBucketName(WS, {} as NodeJS.ProcessEnv)).toThrow(TenantBucketError);
  });

  it('rechaza un entorno que no cabe en un nombre de bucket', () => {
    // Los guiones bajos son válidos en un namespace y NO en un bucket: el mismo
    // token no sirve en los dos sitios, y aquí se comprueba.
    expect(() => tenantBucketName(WS, { LAKEHOUSE_ENV: 'pre_prod' } as unknown as NodeJS.ProcessEnv))
      .toThrow(/inválido/);
    expect(() => tenantBucketName(WS, { LAKEHOUSE_ENV: 'PROD' } as unknown as NodeJS.ProcessEnv))
      .toThrow(/inválido/);
  });

  it('rechaza lo que no es un uuid', () => {
    expect(() => tenantBucketName('mi-organizacion', ENV)).toThrow(/no es un uuid/);
    expect(() => tenantBucketName('', ENV)).toThrow(/no es un uuid/);
  });

  it('tolera mayúsculas y ausencia de guiones en el uuid', () => {
    expect(tenantBucketName(WS.toUpperCase(), ENV)).toBe(`carbon-prod-w-${HEX}`);
    expect(tenantBucketName(HEX, ENV)).toBe(`carbon-prod-w-${HEX}`);
  });

  it('el nombre cabe en los 63 caracteres de R2', () => {
    expect(tenantBucketName(WS, ENV).length).toBeLessThanOrEqual(63);
  });
});

describe('workspaceFromBucketName', () => {
  it('va y vuelve', () => {
    expect(workspaceFromBucketName(tenantBucketName(WS, ENV))).toBe(WS);
  });

  it('lo que no tiene la forma no es de nadie', () => {
    expect(workspaceFromBucketName('lakehouse')).toBeNull();          // el bucket compartido
    expect(workspaceFromBucketName('carbon-prod-w-nope')).toBeNull();
    expect(workspaceFromBucketName('')).toBeNull();
  });
});

describe('provisionTenantBucket', () => {
  const ok = () => new Response(JSON.stringify({ success: true }), { status: 200 });

  it('crea el bucket con su región', async () => {
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);

    const r = await provisionTenantBucket(WS, { locationHint: 'weur', env: PROD });
    expect(r).toEqual({ bucket: `carbon-prod-w-${HEX}`, created: true, locationHint: 'weur', jurisdiction: undefined });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/r2/buckets');
    expect(JSON.parse(String(init.body))).toEqual({ name: `carbon-prod-w-${HEX}`, locationHint: 'weur' });
  });

  it('la jurisdicción viaja en la cabecera, no en el cuerpo', async () => {
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    await provisionTenantBucket(WS, { jurisdiction: 'eu', env: PROD });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['cf-r2-jurisdiction']).toBe('eu');
    expect(JSON.parse(String(init.body))).not.toHaveProperty('jurisdiction');
  });

  it('⭐ es IDEMPOTENTE: si ya existe, no es un fallo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ errors: [{ code: 10004, message: 'The bucket you tried to create already exists' }] }),
        { status: 400 })));
    const r = await provisionTenantBucket(WS, { env: PROD });
    expect(r.created).toBe(false);
    expect(r.bucket).toBe(`carbon-prod-w-${HEX}`);
  });

  it('⭐ pero un 403 por permisos NO pasa por «ya estaba»', async () => {
    // El modo de fallo que esto evita: un token sin `Workers R2 Storage Write`
    // haría creer que la provisión funcionó, y el bucket no existiría.
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 403 })));
    await expect(provisionTenantBucket(WS, { env: PROD })).rejects.toThrow(/403.*Authentication error/);
  });

  it('sin credenciales de Cloudflare LANZA antes de llamar a nadie', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(provisionTenantBucket(WS, { env: ENV })).rejects.toThrow(/Workers R2 Storage Write/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
