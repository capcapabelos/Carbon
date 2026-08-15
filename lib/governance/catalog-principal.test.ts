// ═══════════════════════════════════════════════════════════════════
// K·1 · Persona o servicio — el discriminante que sustituye a una suposición.
//
// Lo que se vigila aquí es que **falle hacia SERVICIO**. Confundir un servicio con una
// persona le daría los grants de alguien; al revés sólo deniega de más. Por eso casi todos
// los casos dudosos de abajo comprueban que se clasifica como servicio.
//
// Las formas de token son las MEDIDAS el 2026-08-15 contra el realm `lakehouse`
// (`k2-gate-sujeto-humano.ts`), no inventadas.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';

// `jwtVerify` verifica firma contra el JWKS remoto; aquí se sustituye para poder probar la
// DECISIÓN sin red. Lo que se prueba es qué principal sale de unos claims dados —
// la verificación de firma es de `jose` y no se reimplementa.
const verify = vi.hoisted(() => vi.fn());
vi.mock('jose', () => ({
  createRemoteJWKSet: () => ({}),
  jwtVerify: verify,
}));

import { principalFromRequest } from './catalog-principal';

/** Un token de PERSONA, tal como lo emite Keycloak (medido). */
const PERSONA = {
  sub: 'ec1ab371-b502-4d9e-b9ba-9c34e1fb6c07',
  azp: 'carbon-app',
  preferred_username: 'carbon-qa-humano',
  typ: 'Bearer',
  realm_access: { roles: ['ws-viewer', 'default-roles-lakehouse', 'offline_access'] },
};

/** Un token de SERVICIO, tal como lo emite Keycloak (medido). */
const SERVICIO = {
  sub: '9f0f0b3e-0000-0000-0000-000000000000',
  azp: 'lakekeeper-spark-editor',
  preferred_username: 'service-account-lakekeeper-spark-editor',
  typ: 'Bearer',
};

beforeEach(() => {
  process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI = 'https://kc.example/realms/lakehouse/protocol/openid-connect/token';
  verify.mockReset();
});

const conClaims = (payload: Record<string, unknown>) => {
  verify.mockResolvedValue({ payload });
  return principalFromRequest('Bearer x.y.z');
};

describe('⭐⭐⭐ persona vs servicio', () => {
  it('un token de PERSONA da un principal de tipo `user`', async () => {
    const r = await conClaims(PERSONA);
    expect(r?.principal.kind).toBe('user');
  });

  it('⭐ y su id es el `sub`, NO el client por el que entró', async () => {
    // `carbon-app` es POR DÓNDE entró, no QUIÉN es. Autorizar al client fue justo el
    // primer 403 medido: «carbon-app no puede loadTable».
    const r = await conClaims(PERSONA);
    expect(r?.principal.id).toBe(PERSONA.sub);
    expect(r?.principal.id).not.toBe('carbon-app');
    expect(r?.clientId).toBe('carbon-app'); // el origen se conserva para explicar
  });

  it('⭐⭐ los roles de realm viajan con la persona', async () => {
    const r = await conClaims(PERSONA);
    expect(r?.roles).toContain('ws-viewer');
  });

  it('un service account sigue siendo `service`, con el client como id', async () => {
    const r = await conClaims(SERVICIO);
    expect(r?.principal.kind).toBe('service');
    expect(r?.principal.id).toBe('lakekeeper-spark-editor');
  });

  it('⭐ y un servicio NO arrastra roles de usuario', async () => {
    // Aunque el token los trajera: un servicio autoriza por sus grants.
    const r = await conClaims({ ...SERVICIO, realm_access: { roles: ['ws-admin'] } });
    expect(r?.roles).toEqual([]);
  });
});

describe('⭐⭐⭐ F·1 · la identidad FEDERADA manda sobre la del realm', () => {
  // Una persona tiene dos ids: el `sub` del realm (quien emitió el token) y el `user_…` de
  // Clerk (quien es miembro del workspace). Los grants se derivan de la membresía, así que
  // autorizar por el del realm es preguntar por alguien que no está en ninguna.
  const FEDERADA = { ...PERSONA, clerk_user_id: 'user_3AaI8oSNZdw66cAiJlCyyAximhe' };

  it('el principal es el `user_…` de Clerk, NO el uuid del realm', async () => {
    const r = await conClaims(FEDERADA);
    expect(r?.principal.id).toBe('user_3AaI8oSNZdw66cAiJlCyyAximhe');
    expect(r?.principal.id).not.toBe(PERSONA.sub);
    expect(r?.federado).toBe(true);
  });

  it('⚠️ sin el claim sigue valiendo el `sub` del realm — y eso NO es un error', async () => {
    // Una persona no federada sigue siendo una persona; simplemente no es nadie conocido,
    // y no tener grants es el resultado correcto.
    const r = await conClaims(PERSONA);
    expect(r?.principal.id).toBe(PERSONA.sub);
    expect(r?.federado).toBe(false);
  });

  it('un claim vacío o en blanco no asciende a federado', async () => {
    expect((await conClaims({ ...PERSONA, clerk_user_id: '   ' }))?.federado).toBe(false);
    expect((await conClaims({ ...PERSONA, clerk_user_id: 42 }))?.federado).toBe(false);
  });

  it('⭐ un SERVICIO con ese claim no se convierte en persona', async () => {
    // Si un service account trajera el claim, seguiría siendo un servicio: el
    // discriminante es `preferred_username`, y el orden importa.
    const r = await conClaims({ ...SERVICIO, clerk_user_id: 'user_algo' });
    expect(r?.principal.kind).toBe('service');
    expect(r?.principal.id).toBe('lakekeeper-spark-editor');
    expect(r?.federado).toBe(false);
  });
});

describe('⚠️ los casos dudosos fallan hacia SERVICIO', () => {
  it('sin `preferred_username` no se asciende a persona', async () => {
    const r = await conClaims({ sub: 'abc', azp: 'algun-client' });
    expect(r?.principal.kind).toBe('service');
  });

  it('sin `sub` tampoco, aunque traiga nombre de persona', async () => {
    const r = await conClaims({ azp: 'carbon-app', preferred_username: 'alguien' });
    expect(r?.principal.kind).toBe('service');
  });

  it('el prefijo se compara sin distinguir mayúsculas', async () => {
    const r = await conClaims({ ...SERVICIO, preferred_username: 'Service-Account-Algo' });
    expect(r?.principal.kind).toBe('service');
  });

  it('⭐ un nombre que CONTIENE «service-account» pero no empieza por ahí ES persona', async () => {
    // Si no, un usuario llamado `ana-service-account-x` quedaría degradado en silencio.
    const r = await conClaims({ ...PERSONA, preferred_username: 'ana-service-account-x' });
    expect(r?.principal.kind).toBe('user');
  });

  it('`realm_access` ausente o mal formado no rompe: roles vacíos', async () => {
    const r = await conClaims({ ...PERSONA, realm_access: { roles: 'ws-viewer' } });
    expect(r?.principal.kind).toBe('user');
    expect(r?.roles).toEqual([]);
  });

  it('un token que no verifica es «no autenticado», sin distinguir por qué', async () => {
    verify.mockRejectedValue(new Error('firma inválida'));
    expect(await principalFromRequest('Bearer x.y.z')).toBeNull();
  });

  it('sin cabecera, null', async () => {
    expect(await principalFromRequest(null)).toBeNull();
    expect(await principalFromRequest('')).toBeNull();
  });
});
