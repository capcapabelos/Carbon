// ═══════════════════════════════════════════════════════════════════
// app/api/organization/storage/route.ts
//
// El espacio de almacenamiento de una organización — leerlo y crearlo.
// Approach: docs/architecture/storage-tenancy-approach.md
//
// ── ⭐ LA DECISIÓN QUE EXPLICA ESTA RUTA ───────────────────────────
// El bucket **no** se provisiona en el webhook de Clerk, que es donde nace la
// organización. Por dos razones, y las dos se pagan caras si se ignoran:
//
//  ① **La región es INMUTABLE.** Cambiarla es copiar objetos y re-registrar
//     tablas — la parte cara y la única con riesgo de pérdida. Una decisión así
//     se toma delante de quien la sufre, no por defecto y a su espalda. Y la
//     organización nace en el modal de Clerk, que no es nuestro: allí no se
//     puede preguntar nada.
//  ② **El webhook tiene reintentos.** Meter una llamada a Cloudflare ahí dentro
//     convierte un timeout de red en «organización creada dos veces» o en
//     «organización sin espacio y nadie se entera».
//
// ⇒ La organización nace sin espacio propio —y la UI lo DICE— y el alta es un
// acto explícito, idempotente, de un clic.
//
// ── LO QUE ESTA RUTA NO HACE ───────────────────────────────────────
// No borra buckets (ese camino es la retención, no un botón), no mueve datos, y
// **no promete aislamiento**: crear el bucket es reservar el espacio. Hasta que
// exista un warehouse por organización (F2) y la cara resuelva el prefijo por
// inquilino (F3), las tablas siguen naciendo en el bucket compartido — y el
// estado que devuelve este endpoint lo distingue con tres palabras distintas.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';
import {
  provisionTenantBucket,
  tenantBucketExists,
  tenantBucketName,
  TenantBucketError,
  type Jurisdiction,
  type LocationHint,
} from '@/lib/storage/tenant-bucket';

export const dynamic = 'force-dynamic';

/** Las regiones que R2 acepta, con el nombre que entiende una persona. */
const REGIONES: { value: LocationHint; label: string }[] = [
  { value: 'weur', label: 'Europa occidental' },
  { value: 'eeur', label: 'Europa oriental' },
  { value: 'enam', label: 'Norteamérica este' },
  { value: 'wnam', label: 'Norteamérica oeste' },
  { value: 'apac', label: 'Asia-Pacífico' },
  { value: 'oc', label: 'Oceanía' },
];

type Estado = 'sin-espacio' | 'reservado' | 'aislado';

/**
 * El estado REAL, y las tres palabras son distintas a propósito:
 *
 *  · `sin-espacio` — las tablas viven en el bucket compartido con las demás
 *    organizaciones. Es el estado de todas hoy.
 *  · `reservado`   — el bucket existe, pero las tablas **siguen naciendo en el
 *    compartido**: falta el warehouse propio (F2) y que la cara resuelva el
 *    prefijo por inquilino (F3).
 *  · `aislado`     — el dato de esta organización está separado de verdad.
 *
 * Pintar `aislado` cuando sólo hay bucket sería la clase de mentira que un
 * cliente descubre en una auditoría, no en una demo.
 */
async function leerEstado(workspaceId: string) {
  let bucket: string | null = null;
  let error: string | null = null;
  try {
    bucket = tenantBucketName(workspaceId);
  } catch (e) {
    error = (e as Error).message;
  }

  let existe = false;
  if (bucket) {
    try {
      existe = await tenantBucketExists(workspaceId);
    } catch (e) {
      error = error ?? (e as Error).message;
    }
  }

  const { count } = await supabaseAdmin
    .from('datasets')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId);

  // F2/F3 no existen todavía: mientras no haya warehouse por organización,
  // «aislado» no puede devolverse. Se deja el cálculo explícito para que el día
  // que F2 aterrice haya UN sitio que cambiar.
  const aislado = false;
  const estado: Estado = !existe ? 'sin-espacio' : aislado ? 'aislado' : 'reservado';

  return {
    bucket,
    estado,
    error,
    datasets: count ?? 0,
    /** Dónde viven HOY los bytes, se haya reservado espacio o no. */
    almacenamientoActual: process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse',
    regiones: REGIONES,
  };
}

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  try {
    return NextResponse.json(await leerEstado(ctx.workspaceId));
  } catch (e) {
    return NextResponse.json({ error: 'storage_state_failed', message: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  // ⭐ `admin`, no `write`: reservar el espacio de una organización es una
  // decisión de patrimonio —región, residencia legal, coste— y es irreversible
  // en la práctica. Quien edita datos no tiene por qué poder tomarla.
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const body = (await req.json().catch(() => ({}))) as {
    region?: LocationHint;
    jurisdiction?: Jurisdiction;
  };
  if (!body.region || !REGIONES.some((r) => r.value === body.region)) {
    return NextResponse.json(
      { error: 'region_required', message: 'La región es obligatoria y no se puede cambiar después.' },
      { status: 400 },
    );
  }

  try {
    const r = await provisionTenantBucket(ctx.workspaceId, {
      locationHint: body.region,
      jurisdiction: body.jurisdiction,
    });
    return NextResponse.json({ ...r, ...(await leerEstado(ctx.workspaceId)) }, { status: r.created ? 201 : 200 });
  } catch (e) {
    const esConfig = e instanceof TenantBucketError;
    return NextResponse.json(
      { error: esConfig ? 'provision_unavailable' : 'provision_failed', message: (e as Error).message },
      { status: esConfig ? 503 : 502 },
    );
  }
}
