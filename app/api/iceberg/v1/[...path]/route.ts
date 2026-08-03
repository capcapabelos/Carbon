// ═══════════════════════════════════════════════════════════════════
// app/api/iceberg/v1/[...path]/route.ts
//
// C5 · N·3a — LA CARA ICEBERG REST DE INDEX CATALOG.
//
// Un solo fichero para toda la superficie, y es a propósito: la puerta debe ser
// **una**. Un endpoint por operación garantiza que el que se añada mañana nazca
// sin autorizar; con un despachador, lo que no se sabe traducir se rechaza.
//
//   ① autenticar (token de Keycloak — los MISMOS que acepta Lakekeeper)
//   ② traducir la ruta a una operación gobernada
//   ③ AUTORIZAR con la cadena de C3 (y registrar el intento con C2)
//   ④ DELEGAR en Lakekeeper con la credencial del servicio
//
// ⚠️ **INERTE por defecto.** Sin `ENABLE_INDEX_REST_CATALOG` esto devuelve 404:
// la cara no existe. Encenderla no basta para gobernar — mientras los motores
// puedan seguir apuntando a Lakekeeper directamente, esto es una puerta con la
// pared al lado. Cerrar la red es infraestructura, y es la parte que se olvida.
//
// ⚠️ **El commit NO se ejecuta aquí.** `updateTable` se autoriza y se reenvía
// íntegro: el CAS sigue siendo de Lakekeeper (invariante nº4 — Index nunca
// serializa escrituras).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { authorizeCatalogRequest, datasetIdFromTableName } from '@/lib/governance/catalog-authz';
import { principalFromRequest, workspaceFromNamespace } from '@/lib/governance/catalog-principal';
import { icebergError, requestsDelegation, routeCatalogRequest } from '@/lib/governance/catalog-route';
import { flushAccessEvents } from '@/lib/governance/access-event';
import { resolveDatasetSecurableChain } from '@/lib/governance/policy-queries';

export const dynamic = 'force-dynamic';

const habilitado = () => process.env.ENABLE_INDEX_REST_CATALOG === 'true';

function lakekeeper(): { base: string; token: string | undefined } {
  return {
    base: (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, ''),
    token: process.env.LAKEHOUSE_CATALOG_TOKEN,
  };
}

/** El `/v1/config` que ve un motor al conectar: dónde pedir el token y qué
 *  warehouse hay. Se contesta sin autorizar — es el saludo, no un dato. */
function config() {
  return NextResponse.json({
    defaults: {},
    overrides: {
      // El motor sigue pidiendo el token a KEYCLOAK: no emitimos identidad.
      'oauth2-server-uri': process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '',
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
      warehouse: process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse',
    },
    endpoints: [],
  });
}

async function handle(req: NextRequest, path: string[]): Promise<NextResponse> {
  if (!habilitado()) {
    return NextResponse.json(icebergError(404, 'NotFound', 'catálogo no habilitado'), { status: 404 });
  }
  if (path.length === 1 && path[0] === 'config') return config();

  // ① quién pregunta
  const auth = await principalFromRequest(req.headers.get('authorization'));
  if (!auth) {
    return NextResponse.json(icebergError(401, 'NotAuthorizedException', 'token ausente o inválido'), { status: 401 });
  }

  // ② qué pide
  const routed = routeCatalogRequest(req.method, path);
  if (!routed) {
    return NextResponse.json(
      icebergError(404, 'NotFound', `operación no gobernada: ${req.method} /v1/${path.join('/')}`),
      { status: 404 },
    );
  }

  // El inquilino: del namespace opaco (N·1) o, si la operación nombra una tabla,
  // del propio dataset. Sin inquilino no se autoriza nada.
  let workspaceId = routed.namespace ? workspaceFromNamespace(routed.namespace) : null;
  if (!workspaceId && routed.table) {
    const dsId = datasetIdFromTableName(routed.table);
    if (dsId) {
      try {
        const chain = await resolveDatasetSecurableChain(dsId);
        workspaceId = chain[0]?.id ?? null;
      } catch { /* se resuelve abajo como 403 */ }
    }
  }
  if (!workspaceId) {
    return NextResponse.json(
      icebergError(403, 'ForbiddenException',
        'no se pudo determinar el workspace: el namespace no está bajo la forma gobernada `{env}.w_{workspace}`'),
      { status: 403 },
    );
  }

  // ③ autorizar — y que quede constancia, sobre todo si se niega
  const decision = await authorizeCatalogRequest({
    principal: auth.principal,
    workspaceId,
    operation: routed.operation,
    namespace: routed.namespace,
    table: routed.table,
    delegatesCredentials: requestsDelegation(req.headers.get('x-iceberg-access-delegation')),
    engine: req.headers.get('user-agent'),
    requestId: req.headers.get('x-request-id'),
  });

  // La telemetría de una decisión de autorización SÍ se espera: es el único
  // caso donde perder el evento por un apagado del proceso sería perder la
  // auditoría de una denegación.
  await flushAccessEvents().catch(() => {});

  if (!decision.allowed) {
    return NextResponse.json(
      icebergError(403, 'ForbiddenException',
        `${auth.clientId} no puede ${routed.operation}` +
          (decision.missing ? ` — falta ${decision.missing}` : ` (${decision.reason})`)),
      { status: 403 },
    );
  }

  // ④ delegar
  const { base, token } = lakekeeper();
  if (!base) {
    return NextResponse.json(icebergError(502, 'ServiceUnavailable', 'catálogo destino sin configurar'), { status: 502 });
  }

  const upstream = `${base}/v1/${path.join('/')}${req.nextUrl.search}`;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const deleg = req.headers.get('x-iceberg-access-delegation');
  if (deleg) headers['x-iceberg-access-delegation'] = deleg;

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
  const res = await fetch(upstream, { method: req.method, headers, body });
  const text = await res.text();

  return new NextResponse(text, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
}

type Ctx = { params: Promise<{ path: string[] }> };
const run = async (req: NextRequest, ctx: Ctx) => handle(req, (await ctx.params).path ?? []);

export const GET = run;
export const POST = run;
export const DELETE = run;
export const HEAD = run;
