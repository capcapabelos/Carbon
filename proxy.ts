// proxy.ts
/**
 * Clerk v6 auth middleware (Next.js calls it `proxy.ts` in recent versions).
 *
 * Two responsibilities:
 *
 *   1. AUTH GUARD — anything not listed in `isPublicRoute` requires a signed-in
 *      Clerk user. Public routes include the landing, legal pages, sign-in /
 *      sign-up (so invite tickets can land there), and the Clerk → Supabase
 *      webhook (whose signature is verified inside the route itself).
 *
 *   2. HOST-AWARE ROUTING — the same deploy serves BOTH the marketing landing
 *      and the app. We pick a content surface based on the incoming Host
 *      header. The census itself lives in `lib/workspace/hosts.ts` (one list,
 *      shared with the navbar); here we only act on the role it returns:
 *
 *        · landing → marketing only. Any app path (/dashboard, /sign-in,
 *                     /api/*) is redirected to APP_ORIGIN so we don't serve
 *                     the same content at two URLs (bad SEO, confusing UX).
 *        · app     → the app. `/` redirects to `/dashboard` so visitors don't
 *                     see the marketing landing on the app origin.
 *        · parked  → the host resolves and has TLS, but its surface isn't
 *                     switched on yet (migration in progress). Everything
 *                     bounces to APP_ORIGIN, path preserved.
 *        · dev     → localhost / previews — no host rewrite, one origin.
 *
 * Per-workspace tenancy (path-prefix):
 *   Authenticated routes live under `/<slug>/...`. The slug mirrors
 *   `workspaces.slug` in Supabase and is the authoritative tenant
 *   identifier on the client — verified against the Clerk session's
 *   `orgId` by the layout guard at `app/(app)/[slug]/layout.tsx`, and
 *   cross-checked on API calls via `requireWorkspace` (header
 *   `x-workspace-slug`). `/w/<slug>` remains a share-link entry point
 *   that flips the active org cookie and forwards to `/<slug>/dashboard`.
 *   Legacy `/dashboard/*` URLs are redirected to their slug-prefixed
 *   equivalent below.
 *
 * Invitations:
 *   Clerk deep-links invited users to `/sign-up?__clerk_ticket=...`. The
 *   `<SignUp />` widget on that page reads the ticket automatically, pre-fills
 *   the email, and — once the user submits — adds them to the org with the
 *   role from the invite. Our webhook then creates the matching
 *   `workspace_members` row.
 */

import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { APP_ORIGIN, classifyHost } from '@/lib/workspace/hosts';
// import { checkTenantHeader, isTenantExemptPath } from '@/lib/workspace/tenant-check';

// ── Routes public to anyone (no Clerk session required) ──────────────
const isPublicRoute = createRouteMatcher([
  '/',
  '/landing(.*)',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/legal(.*)',
  '/api/clerk-webhook', // Svix signature-verified inside the route
  // node.transforms SDK — these routes carry their own auth.
  // /api/sdk/v1/*       → Authorization: Bearer <kernel JWT>, verified
  //                       by lib/sdk/auth.ts:authenticateSdkRequest.
  // /api/sdk/internal/* → Authorization: token <JUPYTERHUB_PLATFORM_TOKEN>,
  //                       verified by authenticateSdkPlatformRequest.
  // Neither flow has a Clerk session — `auth.protect()` would 404 them.
  '/api/sdk(.*)',
  // Index Catalog — las dos superficies de la spec abierta. Llevan su PROPIA
  // autenticación y NO es de Clerk: validan un token de **Keycloak** contra su
  // JWKS (lib/governance/catalog-principal.ts), que es el mismo que ya acepta
  // Lakekeeper. Un motor externo —Trino, Spark, DuckDB— no tiene ni puede tener
  // una sesión de Clerk.
  //
  // ⚠️ Sin esta línea, `auth.protect()` devuelve **404** a cada llamada del
  // motor y la puerta no llega a ejecutarse: el 404 se lee como «esa tabla no
  // existe» y el diagnóstico se va a buscar al catálogo, que está sano.
  // Es el MISMO caso que la SDK de aquí arriba, y costó una tarde encontrarlo.
  //
  // Que sean públicas para Clerk no las abre: sin token válido, la cara REST
  // responde 401 y el plano de control 403. Ver docs/runbooks/index-catalog-rest-face.md
  '/api/iceberg(.*)',
  '/api/management(.*)',
  // ⭐ C·5 · El vending de credenciales de CONEXIÓN. Quien llama es un executor de
  // Spark dentro del clúster —el `CarbonJdbcConnectionProvider`—, sin sesión de
  // navegador: lleva el JWT del PUENTE y la ruta lo verifica con el mismo secreto.
  //
  // ⚠️ La MISMA trampa que las dos de arriba, por tercera vez: sin esta línea
  // `auth.protect()` responde 404 y el motor lo lee como «no existe ese endpoint»,
  // mandando el diagnóstico a la configuración del proveedor en vez de a Clerk.
  //
  // Que sea pública para Clerk no la abre: sin un JWT del puente válido y vigente
  // responde 401, y aun con él la credencial sólo sale si la PERSONA tiene
  // `CONNECTION_USE` sobre esa conexión.
  '/api/connections/credential',
  // P4-bis · la máquina de acuñar credenciales de almacenamiento. Mismo caso:
  // la llama `warehouse-writer` con su token de Keycloak, no un navegador.
  '/api/storage/credential',
  // ⭐⭐ 2026-08-10 · EL DIAGNÓSTICO DE MOTOR, y esta línea ES la lección de arriba
  // cobrada por segunda vez. `/api/diag/motor` se creó para responder «¿qué motor
  // sirve el editor?» y respondió **404** — que se leyó como «el deploy no llega».
  // Se fueron tres deploys y un revert de `vercel.json` a perseguir un fallo de
  // despliegue que no existía: la ruta estaba compilada y viva, y quien devolvía
  // 404 era `auth.protect()` de Clerk, exactamente como avisa el comentario de
  // `/api/iceberg` doce líneas más arriba.
  //
  // ⇒ La regla, ahora explícita: **un endpoint de diagnóstico que no es público
  // para Clerk no diagnostica nada** — miente con el mismo código de estado que
  // usaría para decir «no existo», y es imposible distinguir los dos casos desde
  // fuera. Cualquier `/api/diag/*` que se añada va aquí en el mismo commit.
  //
  // Y público para Clerk NO es abierto: la ruta compara `x-diag-key` contra
  // `SPARK_BRIDGE_JWT_SECRET` en tiempo constante y **deniega si el secreto
  // falta** — un diagnóstico que se abre solo cuando falta una variable sería peor
  // que no tenerlo.
  '/api/diag(.*)',
  // ⚠️ TEMPORAL — QA visual del SQL Editor (Carbon), ahora el editor real de
  // la app (WorkspaceShell ya lo monta en 'sql-editor'). Se retira junto con
  // `app/dev-sql-editor-carbon-preview/` en cuanto estén hechas las capturas.
  '/dev-sql-editor-carbon-preview',
  // ⚠️ TEMPORAL — QA visual del sidebar principal de la plataforma (Carbon
  // UI Shell). Se retira junto con `app/dev-platform-sidebar-preview/` en
  // cuanto estén hechas las capturas.
  '/dev-platform-sidebar-preview',
  // ⚠️ TEMPORAL — QA visual de la fase 1 de Data Gateway en Carbon
  // (ConnectionOverview/SourcesList/NewSourceSelector). Se retira junto con
  // `app/dev-data-gateway-carbon-preview/` en cuanto estén hechas las capturas.
  '/dev-data-gateway-carbon-preview',
  // ⚠️ TEMPORAL — QA visual del contenedor + tab Overview de SourceDetailView
  // en Carbon. Vive bajo [slug] para que useWorkspaceSlug() resuelva. Se
  // retira junto con `app/dev-source-detail-carbon-preview/` en cuanto estén
  // hechas las capturas.
  '/dev-source-detail-carbon-preview(.*)',
  // ⚠️ TEMPORAL — QA visual de la vista nueva de Files (Carbon), construida
  // desde cero. Se retira junto con `app/dev-files-carbon-preview/` en
  // cuanto estén hechas las capturas.
  '/dev-files-carbon-preview',
  // ⚠️ TEMPORAL — QA visual del Home de Workspaces (Carbon). Se retira junto
  // con `app/dev-workspace-home-preview/` en cuanto estén hechas las capturas.
  '/dev-workspace-home-preview',
  // ⚠️ TEMPORAL — QA visual de Governance › API Tokens (Carbon). Vive bajo
  // [slug] para que useWorkspaceSlug() resuelva, mismo caso que
  // dev-source-detail-carbon-preview. Sin sesión real la página cae en su
  // estado vacío (el fetch a /api/api-keys, que NO es público, devuelve
  // 401/403) — sólo sirve para comprobar layout/chrome, no datos reales. Se
  // retira junto con `app/dev-api-tokens-preview/` en cuanto estén hechas
  // las capturas.
  '/dev-api-tokens-preview(.*)',
]);

// ── Host classification ──────────────────────────────────────────────
// El censo de hosts y APP_ORIGIN viven en `lib/workspace/hosts.ts`, que es
// también de donde los lee el navbar. Migración a `paladio.io` en curso:
// docs/runbooks/dominio-paladio-io.md

const isLandingRoute = createRouteMatcher([
  '/',
  '/landing(.*)',
  '/legal(.*)',
]);

/**
 * Rutas de la SDK. Se sirven en CUALQUIER host, incluido el retirado: llevan su
 * propia autenticación y su emisor no es un dominio (ver el bloque 1b).
 */
const isSdkRoute = createRouteMatcher(['/api/sdk(.*)']);

/**
 * ⭐ Rutas que **se sirven en CUALQUIER host, sin rebotar** — porque quien las
 * llama no es un navegador, tiene la URL grabada en su configuración, y **hace
 * POST con cuerpo**.
 *
 * 🔴 El webhook de Clerk estaba fuera de esta lista, y costó caro: tras mudar el
 * dominio a `paladio.io`, Clerk siguió entregando en
 * `www.nodeworkspace.com/api/clerk-webhook`, el proxy respondió **307**, y
 * **Svix no sigue redirecciones con el cuerpo intacto**. Resultado: desde la
 * migración **no se creó ni una sola organización** — y el síntoma no apuntaba
 * al webhook, sino a que el usuario «no podía entrar al dashboard» (sin fila en
 * `workspaces` no hay membresía, y el stub de `/dashboard` lo manda a la
 * landing). Medido el 2026-08-05: última fila creada, 27 de mayo.
 *
 * La lección, que ya estaba escrita para la SDK y no se aplicó aquí: **un
 * integrador con la URL grabada no puede recibir un redirect.** Si algo hace
 * POST desde fuera, va en esta lista.
 */
const isWebhookRoute = createRouteMatcher(['/api/clerk-webhook']);

// ── Middleware ───────────────────────────────────────────────────────

export default clerkMiddleware(async (auth, req) => {
  const host = req.headers.get('host');
  const role = classifyHost(host);
  const pathname = req.nextUrl.pathname;

  // 1. Landing surface — only marketing paths, everything else → app.
  if (role === 'landing') {
    if (isWebhookRoute(req)) return NextResponse.next();
    if (!isLandingRoute(req)) {
      const target = new URL(pathname + req.nextUrl.search, APP_ORIGIN);
      return NextResponse.redirect(target);
    }
    return NextResponse.next();
  }

  // 1b. Parked surface — the host still resolves and has TLS, but it can no
  //     longer serve the app: Clerk stopped issuing a certificate for the old
  //     Frontend API host, so clerk-js won't load and nobody could sign in
  //     there. Bounce to the origin that works, preserving the path.
  //
  //     ⚠️ EXCEPT the SDK. A kernel or a customer notebook has NODE_API_BASE
  //     baked in pointing at the old domain, and those calls are POSTs with a
  //     body — a redirect is not something every HTTP client follows with the
  //     body intact. They don't need Clerk either: lib/sdk/auth.ts verifies a
  //     kernel JWT whose issuer is the literal string 'node-platform', not a
  //     hostname. So we serve those directly and nothing breaks silently.
  //     See docs/runbooks/dominio-paladio-io.md §2.6.
  if (role === 'parked' && !isSdkRoute(req) && !isWebhookRoute(req)) {
    return NextResponse.redirect(
      new URL(pathname + req.nextUrl.search, APP_ORIGIN),
    );
  }

  // 2. App surface — visiting the app origin's root skips marketing and
  //    sends the user to the dashboard (which itself bounces to sign-in
  //    if not authenticated). Marketing lives on node-web.com.
  if (role === 'app' && pathname === '/') {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }

  // 3. Legacy `/dashboard/<subpath>` forward. The app moved to path-prefix
  //    routing (`/<slug>/...`) — bare `/dashboard` hits the redirect stub
  //    which resolves the active slug, but deeper legacy URLs lose their
  //    subpath if we redirect them to `/dashboard`. Forward the subpath in
  //    `?forward=` so the stub can preserve it (e.g. `/dashboard/canvas/xyz`
  //    → `/dashboard?forward=/canvas/xyz` → `/<slug>/canvas/xyz`).
  if (pathname.startsWith('/dashboard/')) {
    const forward = pathname.substring('/dashboard'.length); // '/canvas/xyz'
    const url = new URL('/dashboard', req.url);
    url.searchParams.set('forward', forward);
    for (const [k, v] of req.nextUrl.searchParams.entries()) {
      if (k !== 'forward') url.searchParams.append(k, v);
    }
    return NextResponse.redirect(url);
  }

  // 4. Auth gate for everything else.
  if (!isPublicRoute(req)) {
    await auth.protect();
  }

  // 5. Tenant boundary for `/api/*`. TEMPORARILY DISABLED while we
  //    investigate a suspected async-context-loss issue where a second
  //    `await auth()` in middleware (plus the Supabase lookup below)
  //    appears to break `auth()` calls made later from supabase-js's
  //    internal fetch wrapper inside route handlers. Handlers still
  //    enforce tenant identity via their own `requirePermission()` →
  //    `auth().orgId` checks, so this is not a regression in security.
  //
  // if (pathname.startsWith('/api/') && !isTenantExemptPath(pathname)) {
  //   const { orgId } = await auth();
  //   const result = await checkTenantHeader(req.headers, orgId);
  //   if (!result.ok) {
  //     return NextResponse.json(
  //       { error: result.code, message: result.message },
  //       { status: result.status },
  //     );
  //   }
  // }

  return NextResponse.next();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|glb|gltf|bin|mp4|webm|m4v|mov|ogg)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
};
