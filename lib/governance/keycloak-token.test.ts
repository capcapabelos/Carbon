// lib/governance/keycloak-token.test.ts
//
// H1 · El canje de la aserción por el token del realm.
//
// Lo que se fija aquí es lo que un caché de CREDENCIALES no puede permitirse: servir el
// token de otra persona. Todo lo demás —que el canje hable bien con Keycloak— lo prueba
// `k9-gate-canje-en-vivo.ts` contra el servidor de verdad, que es donde se puede probar.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { canjearAsercion, olvidarToken, vaciarCacheDeTokens } from './keycloak-token';

const ENTORNO = {
  LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI: 'https://kc.example/realms/lakehouse/protocol/openid-connect/token',
  KEYCLOAK_EXCHANGE_CLIENT_ID: 'carbon-server',
  KEYCLOAK_EXCHANGE_CLIENT_SECRET: 'secreto',
};

let llamadas: Array<Record<string, string>>;

function responder(accessToken: string, expiresIn = 300): void {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    llamadas.push(Object.fromEntries(new URLSearchParams(init.body as string)));
    return {
      ok: true,
      json: async () => ({ access_token: accessToken, expires_in: expiresIn }),
    } as Response;
  }));
}

beforeEach(() => {
  llamadas = [];
  vaciarCacheDeTokens();
  for (const [k, v] of Object.entries(ENTORNO)) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('el canje', () => {
  it('manda el grant type de RFC 7523 y la aserción', async () => {
    responder('tok-1');
    await canjearAsercion('la-asercion', 'user_a');
    expect(llamadas[0]!.grant_type).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(llamadas[0]!.assertion).toBe('la-asercion');
    expect(llamadas[0]!.client_id).toBe('carbon-server');
  });

  it('⭐ NO manda el sujeto: quien dice quién es la persona es la aserción firmada', async () => {
    responder('tok-1');
    await canjearAsercion('la-asercion', 'user_a');
    expect(Object.values(llamadas[0]!)).not.toContain('user_a');
  });

  it('propaga el MOTIVO del rechazo, no un «no autorizado» genérico', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 400,
      text: async () => '{"error_description":"user not linked to identity provider"}',
    } as Response)));
    await expect(canjearAsercion('a', 'user_a')).rejects.toThrow(/not linked to identity provider/);
  });

  it('dice QUÉ falta si no está configurado', async () => {
    vi.stubEnv('KEYCLOAK_EXCHANGE_CLIENT_SECRET', '');
    responder('tok-1');
    await expect(canjearAsercion('a', 'user_a')).rejects.toThrow(/KEYCLOAK_EXCHANGE_CLIENT_SECRET/);
  });
});

describe('⭐⭐ la caché de credenciales', () => {
  it('reutiliza el token del mismo sujeto: un viaje, no dos', async () => {
    responder('tok-1');
    const a = await canjearAsercion('a', 'user_a');
    const b = await canjearAsercion('a', 'user_a');
    expect(b.accessToken).toBe(a.accessToken);
    expect(llamadas).toHaveLength(1);
  });

  it('⛔⛔ NUNCA sirve el token de otra persona', async () => {
    responder('tok-de-A');
    const a = await canjearAsercion('asercion-A', 'user_a');
    responder('tok-de-B');
    const b = await canjearAsercion('asercion-B', 'user_b');
    expect(a.accessToken).toBe('tok-de-A');
    expect(b.accessToken).toBe('tok-de-B');
  });

  it('⭐ vuelve a canjear ANTES de que caduque — un token que expira en vuelo da un 401 que parece denegación', async () => {
    // 20s de vida: por debajo del margen de 30s, así que no debe reutilizarse nunca.
    responder('tok-corto', 20);
    await canjearAsercion('a', 'user_a');
    await canjearAsercion('a', 'user_a');
    expect(llamadas).toHaveLength(2);
  });

  it('un `expires_in` ausente o absurdo no produce un token eterno', async () => {
    responder('tok', 0);
    const t = await canjearAsercion('a', 'user_a');
    // Suelo conservador de 60s: sin dato, se prefiere canjear de más.
    expect(t.expiraEn).toBeGreaterThan(Date.now());
    expect(t.expiraEn).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it('olvidar el token obliga a canjear otra vez — un cacheado sobrevive al logout', async () => {
    responder('tok-1');
    await canjearAsercion('a', 'user_a');
    olvidarToken('user_a');
    await canjearAsercion('a', 'user_a');
    expect(llamadas).toHaveLength(2);
  });
});
