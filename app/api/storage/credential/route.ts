// ═══════════════════════════════════════════════════════════════════
// app/api/storage/credential/route.ts
//
// P4-bis · F2 · **La superficie de la máquina de acuñar.**
// Approach: docs/architecture/storage-vending-p4bis-approach.md §6·F2
//
// Es el equivalente de la *token vending machine* de AWS: un endpoint al que un
// servicio pide **credencial para una tabla, para leer o para escribir**, en vez
// de llevar una llave larga en su entorno.
//
// ── QUIÉN PUEDE LLAMAR ─────────────────────────────────────────────
// Los MISMOS tokens que la cara Iceberg REST: Keycloak, `client_credentials`.
// No hay un segundo sistema de identidad — el `client_id` es el `principal_id`
// de la cadena de C3, y por tanto los grants que ya existen deciden aquí sin
// tocar nada. `warehouse-writer` tiene `CATALOG_MANAGE_CONTENT`, que implica
// `TABLE_WRITE_DATA`; `duck-server` tiene lectura y **no** escritura.
//
// ⚠️ **Ojo con `proxy.ts`:** esta ruta lleva su propia autenticación y NO es de
// Clerk. Sin entrada en `isPublicRoute`, `auth.protect()` la mata con un **404**
// que se lee como «ese endpoint no existe» — la misma trampa que costó una tarde
// con la cara Iceberg.
//
// ── LO QUE ESTE ENDPOINT NO HACE ───────────────────────────────────
// No decide dónde vive la tabla (eso es del catálogo), no crea nada, y **no
// entrega nunca una llave más ancha de lo que se le pidió**: si el alcance no se
// puede acotar, niega. Una credencial que abre de más no da error en ninguna
// parte — funciona, y por eso es el fallo que hay que hacer imposible.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { principalFromRequest } from '@/lib/governance/catalog-principal';
import { vendCredential, type VendMode } from '@/lib/governance/credential-vending';
import { flushAccessEvents } from '@/lib/governance/access-event';
import { resolveDatasetSecurableChain } from '@/lib/governance/policy-queries';

export const dynamic = 'force-dynamic';

const habilitado = () => process.env.ENABLE_STORAGE_VENDING_API === 'true';

export async function POST(req: NextRequest) {
  // Inerte por defecto, como el resto de las superficies de gobernanza.
  if (!habilitado()) {
    return NextResponse.json({ error: 'not_enabled' }, { status: 404 });
  }

  const auth = await principalFromRequest(req.headers.get('authorization'));
  if (!auth) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    datasetId?: string;
    mode?: VendMode;
    /** Prefijo de la tabla, si el llamante ya lo conoce (lo sabe la cara). */
    prefix?: string;
    bucket?: string;
  };
  if (!body.datasetId || (body.mode !== 'read' && body.mode !== 'write')) {
    return NextResponse.json(
      { error: 'bad_request', message: 'se requiere datasetId y mode: read | write' },
      { status: 400 },
    );
  }

  // ⭐ El inquilino NO lo dice el llamante: se resuelve desde el dataset. Un
  // endpoint que se cree el workspace que le pasan es uno que entrega la llave
  // de otro en cuanto alguien cambie un campo del cuerpo.
  let workspaceId: string;
  try {
    const chain = await resolveDatasetSecurableChain(body.datasetId);
    workspaceId = chain[0]?.id ?? '';
  } catch {
    // No se distingue «no existe» de «no es tuyo»: decir cuál es ayuda a
    // enumerar datasets ajenos.
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  if (!workspaceId) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  // ⚠️ Un fallo de CONFIGURACIÓN no puede salir como un 500 mudo. El caso real:
  // el firmado local necesita `R2_PARENT_SECRET_ACCESS_KEY`, que la vía por API
  // **no necesitaba** — así que en un entorno migrado desde aquélla falta, y el
  // 500 vacío manda a leer los logs de la puerta en vez de la variable.
  let decision: Awaited<ReturnType<typeof vendCredential>>;
  try {
    decision = await vendCredential({
      principal: auth.principal,
      workspaceId,
      datasetId: body.datasetId,
      mode: body.mode,
      location: body.prefix ? { bucket: body.bucket ?? (process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse'), prefix: body.prefix } : undefined,
      engine: req.headers.get('user-agent'),
      requestId: req.headers.get('x-request-id'),
    });
  } catch (e) {
    return NextResponse.json(
      { error: 'vending_unavailable', message: (e as Error).message },
      { status: 503 },
    );
  }

  // La constancia de una decisión de acceso SÍ se espera: perderla por un
  // apagado sería perder la única atribución que R2 no da.
  await flushAccessEvents().catch(() => {});

  if (!decision.allowed) {
    return NextResponse.json(
      {
        error: 'forbidden',
        reason: decision.reason,
        // Qué privilegio faltó. Sin esto, un 403 no dice qué pedir.
        missing: decision.missing ?? null,
      },
      { status: 403 },
    );
  }

  return NextResponse.json({
    ...decision.credential,
    scopePrefix: decision.scopePrefix,
    // ⚠️ Viaja al llamante A PROPÓSITO: `shared` significa «esta organización
    // todavía no tiene espacio propio». Si no se dijera, el respaldo se vería
    // igual que el camino bueno y nadie sabría cuándo dejó de serlo.
    scopeKind: decision.scopeKind,
    bucket: body.bucket ?? process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse',
  });
}
