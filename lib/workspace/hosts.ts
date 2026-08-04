// lib/workspace/hosts.ts
/**
 * El censo de hosts de la plataforma, en un solo sitio.
 *
 * Antes vivía repartido: `classifyHost` y `APP_ORIGIN` en [proxy.ts], y otra
 * copia de `APP_ORIGIN` más un `isLandingHost` propio en [Navbar.tsx]. Durante
 * una migración de dominio esa duplicación es exactamente el fallo caro —basta
 * olvidar una copia para que el navbar se quede colgado o el middleware mande a
 * alguien al dominio viejo—, así que aquí hay **una sola lista** y el flip de la
 * Tanda 4 se reduce a este fichero.
 *
 * ⚠️ **Migración en curso** — ver `docs/runbooks/dominio-paladio-io.md`.
 *
 * Estado: **Tanda 4, el flip.** Clerk ya emite desde `clerk.paladio.io` y el
 * host viejo `clerk.nodeworkspace.com` dejó de servir certificado, así que la
 * app **no puede seguir viviendo en `nodeworkspace.com`**: allí clerk-js no
 * carga. Los roles se intercambian —`app.paladio.io` pasa de `parked` a `app`,
 * y los hosts viejos de `app` a `parked`— de modo que el dominio antiguo sigue
 * existiendo pero **reenvía** en vez de servir una app sin sesión posible.
 *
 * Los dominios viejos NO se retiran: siguen resolviendo, con TLS, y reenvían
 * conservando la ruta. Se borran de aquí en la Tanda 7, no antes.
 */

/**
 * El origen que sirve la app. Es a donde rebotan la landing y los hosts
 * aparcados, y de donde `lib/workspace/url.ts` deriva los enlaces absolutos.
 */
export const APP_ORIGIN = 'https://app.paladio.io';

/**
 * El origen de marketing. Hace falta **absoluto** en un caso concreto: mandar a
 * la landing a alguien que está dentro de la app. Un `redirect('/')` no vale —
 * `/` en el host de la app lo devuelve el middleware a `/dashboard`, y quien
 * venga de ahí entra en bucle.
 */
export const LANDING_ORIGIN = 'https://www.paladio.io';

/**
 * - `landing` — sólo marketing. Cualquier ruta de app se manda a `APP_ORIGIN`.
 * - `app`     — la aplicación. `/` salta al dashboard.
 * - `parked`  — el host existe pero su superficie aún no está encendida: todo
 *               se rebota a `APP_ORIGIN` conservando la ruta.
 * - `dev`     — localhost y previews: una sola superficie, sin reescrituras.
 */
export type HostRole = 'landing' | 'app' | 'parked' | 'dev';

/** Hosts que sirven SÓLO la landing. Ninguno está registrado en Clerk. */
const LANDING_HOSTS: ReadonlySet<string> = new Set([
  'node-web.com',
  'www.node-web.com',
  'paladio.io',
  'www.paladio.io',
]);

/** El dominio que sirve la app — subdominios incluidos. */
const APP_DOMAIN = 'app.paladio.io';

/**
 * El dominio **retirado**. Sigue resolviendo y con TLS, pero ya no puede servir
 * la app: Clerk dejó de emitir certificado para `clerk.nodeworkspace.com`, así
 * que clerk-js no carga y nadie podría iniciar sesión ahí. Reenvía a
 * `APP_ORIGIN` conservando la ruta. Desaparece de aquí en la Tanda 7.
 */
const RETIRED_APP_DOMAIN = 'nodeworkspace.com';

export function classifyHost(host: string | null | undefined): HostRole {
  if (!host) return 'app';
  const h = host.toLowerCase();

  if (LANDING_HOSTS.has(h)) return 'landing';

  if (h === APP_DOMAIN) return 'app';

  if (h === RETIRED_APP_DOMAIN || h.endsWith(`.${RETIRED_APP_DOMAIN}`)) {
    return 'parked';
  }

  return 'dev';
}

/**
 * True en los hosts donde **Clerk no es alcanzable**, porque no son el dominio
 * registrado de la instancia. Ahí no se puede llamar a `useUser()`: se quedaría
 * en `isLoaded=false` para siempre y el esqueleto no resolvería nunca. El navbar
 * lo usa para apuntar Log In / Get Started directamente a `APP_ORIGIN`.
 */
export function isLandingHost(hostname: string): boolean {
  return LANDING_HOSTS.has(hostname.toLowerCase());
}
