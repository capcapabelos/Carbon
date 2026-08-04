// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-upstream.ts
//
// C5 · CÓMO HABLA LA CARA CON LAKEKEEPER — la mitad de la puerta que mira hacia
// dentro. Autorizar bien y luego no saber reenviar deja una puerta que decide
// que sí y contesta que no.
//
// Dos cosas que se midieron en vivo contra Lakekeeper 0.13 (2026-08-03), y las
// dos rompían la cara ANTES de que llegara a gobernar nada:
//
//  ① **Lakekeeper exige credencial.** `GET /v1/config` sin `Authorization`
//     devuelve `401 MissingAuthorizationHeader`. La cara leía
//     `LAKEHOUSE_CATALOG_TOKEN` — una variable que **no existe en Carbon**: todos
//     los servicios de la Fase A hablan con `LAKEHOUSE_CATALOG_CREDENTIAL`
//     (`client_id:secret`) y piden el token a Keycloak. Reenviar sin cabecera no
//     falla en la cara: falla en el motor, con un 401 que parece suyo.
//
//  ② **La spec direcciona con `prefix`, y Lakekeeper lo usa.** Su
//     `/v1/config` devuelve `defaults.prefix = <warehouse-id>`, y **sólo** sirve
//     `/v1/{prefix}/namespaces/…`. Sin él, todo devuelve 404 con cuerpo vacío —
//     que es exactamente lo que devolvía nuestra cara, y se lee como «la tabla no
//     existe» cuando lo que pasa es que la URL no existía.
//
// ── LA DECISIÓN: EL PREFIX ES ASUNTO NUESTRO, NO DEL MOTOR ─────────
// La cara conserva su propio espacio de direcciones (`/v1/namespaces/…`) y
// **estampa el prefijo del warehouse al salir**. Un motor configurado contra
// Index no debe saber el id interno del warehouse de Lakekeeper: si mañana se
// re-crea, cambia una variable aquí y ningún motor se entera. Es la misma razón
// por la que `ds_<uuid>` es opaco.
//
// ⚠️ Todo lo de aquí **falla ruidoso**. Un token que no se pudo pedir se convierte
// en un 502 de la cara, no en un reenvío sin credencial: un fallo de nuestra
// configuración no puede disfrazarse de negativa del catálogo.
// ═══════════════════════════════════════════════════════════════════

export class UpstreamError extends Error {
  readonly code = 'CATALOG_UPSTREAM';
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

/** La base del catálogo destino, sin barra final. */
export function upstreamBase(env: NodeJS.ProcessEnv = process.env): string {
  return (env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
}

// ── ① La credencial ────────────────────────────────────────────────

interface TokenCache {
  token: string;
  /** Epoch ms en el que deja de servir. */
  expiresAt: number;
}

let cache: TokenCache | null = null;

/** Para los tests y para un cambio de credencial en caliente. */
export function __resetUpstreamCache(): void {
  cache = null;
  prefixCache = null;
}

/**
 * El token con el que la cara habla con Lakekeeper.
 *
 * Orden deliberado: si hay un token estático puesto a mano (`_TOKEN`) se usa —
 * es la vía de escape para un incidente. Si no, se pide a Keycloak con la
 * credencial del servicio, **y se cachea hasta 60 s antes de expirar**: una
 * petición de token por cada `loadTable` multiplicaría la latencia del camino
 * caliente por el viaje al emisor.
 */
export async function upstreamToken(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const estatico = env.LAKEHOUSE_CATALOG_TOKEN;
  if (estatico) return estatico;

  const ahora = Date.now();
  if (cache && cache.expiresAt > ahora) return cache.token;

  const uri = env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  const cred = env.LAKEHOUSE_CATALOG_CREDENTIAL;
  if (!uri || !cred) {
    throw new UpstreamError(
      'la cara no tiene con qué hablar con el catálogo: falta LAKEHOUSE_CATALOG_CREDENTIAL ' +
        '(o LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI). Sin credencial, Lakekeeper responde 401 a todo.',
    );
  }
  const sep = cred.indexOf(':');
  if (sep < 1) {
    throw new UpstreamError('LAKEHOUSE_CATALOG_CREDENTIAL debe tener la forma `client_id:secret`');
  }

  const res = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, sep),
      client_secret: cred.slice(sep + 1),
      scope: env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!res.ok) {
    throw new UpstreamError(`el emisor rechazó la credencial de la cara: ${res.status}`);
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new UpstreamError('el emisor no devolvió `access_token`');

  // Sin `expires_in` se asume el mínimo prudente: un minuto de caché es mejor que
  // suponer una hora y servir un token muerto durante 59.
  const vida = Math.max(0, (body.expires_in ?? 120) - 60);
  cache = { token: body.access_token, expiresAt: ahora + vida * 1000 };
  return body.access_token;
}

// ── ② El prefijo del warehouse ─────────────────────────────────────

let prefixCache: { prefix: string; expiresAt: number } | null = null;

/** Lo que la spec deja poner en `defaults` u `overrides`; Lakekeeper usa `defaults`. */
export function prefixFromConfig(config: unknown): string {
  if (!config || typeof config !== 'object') return '';
  const c = config as { overrides?: Record<string, unknown>; defaults?: Record<string, unknown> };
  const v = c.overrides?.prefix ?? c.defaults?.prefix;
  return typeof v === 'string' ? v.replace(/^\/|\/$/g, '') : '';
}

/**
 * El prefijo que Lakekeeper exige en la ruta, resuelto **preguntándoselo a él**.
 *
 * No se configura a mano a propósito: el id del warehouse es suyo y puede
 * cambiar, y una constante nuestra que lo copie es un 404 esperando el día que
 * se re-cree. Se cachea 10 minutos — cambia con la vida del warehouse, no con la
 * de una petición.
 */
export async function upstreamPrefix(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const ahora = Date.now();
  if (prefixCache && prefixCache.expiresAt > ahora) return prefixCache.prefix;

  const base = upstreamBase(env);
  if (!base) throw new UpstreamError('catálogo destino sin configurar (LAKEHOUSE_REST_URI)');
  const warehouse = env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse';
  const token = await upstreamToken(env);

  const res = await fetch(`${base}/v1/config?warehouse=${encodeURIComponent(warehouse)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new UpstreamError(`el catálogo destino no contestó a /v1/config: ${res.status}`);
  }
  const prefix = prefixFromConfig(await res.json());
  prefixCache = { prefix, expiresAt: ahora + 10 * 60_000 };
  return prefix;
}

/** La URL de destino de una petición ya autorizada. Función PURA. */
export function upstreamUrl(base: string, prefix: string, path: readonly string[], search = ''): string {
  const tramos = prefix ? [prefix, ...path] : [...path];
  return `${base}/v1/${tramos.join('/')}${search}`;
}
