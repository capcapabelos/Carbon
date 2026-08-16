// ═══════════════════════════════════════════════════════════════════
// app/api/connections/credential/route.ts
//
// ⭐⭐⭐ C·5 · LA CARA DEL VENDING — a quién le pide la credencial el MOTOR.
//
// La llama `CarbonJdbcConnectionProvider` (el plugin de Spark) en el instante exacto en
// que va a abrir la conexión al origen. Es la pieza que hace que **la contraseña del
// cliente no viva en la configuración de Spark**: allí sólo viaja un token de esta cara,
// de corta vida y revocable.
//
// ── ⭐ QUIÉN AUTORIZA, Y POR QUÉ NO ES UN SERVICIO ──────────────────
// El token es **el mismo que el bridge ya acuña para cada query** (`sub` = el usuario
// que la lanzó, `workspaceId` = su inquilino, `aud` = `carbon-bridge`). ⇒ La credencial
// se autoriza contra **la persona real**, no contra «Spark»:
//
//   · si esa persona no tiene `CONNECTION_USE`, no hay credencial — aunque el motor sí
//     pudiera técnicamente conectarse;
//   · el evento de acceso nombra a la persona, no a un principal de máquina, que es lo
//     que hace la auditoría útil;
//   · y revocarle el grant surte efecto **en la siguiente conexión**, porque el
//     proveedor no cachea.
//
// ── ⚠️ POR QUÉ NO ES DE CLERK ───────────────────────────────────────
// Quien llama es un executor de Spark dentro del clúster, sin sesión de navegador. Lleva
// su propia autenticación —el JWT del puente— igual que la cara Iceberg. **Ojo con
// `proxy.ts`**: sin entrada en `isPublicRoute`, `auth.protect()` la mata con un 404 que
// se lee como «ese endpoint no existe» — la trampa que ya costó una tarde con la cara
// Iceberg y otra con el vending de storage.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';
import { vendConnectionCredential } from '@/lib/governance/connection-credential';
import { sujetoDeSesion } from '@/lib/governance/sujeto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const AUDIENCIA = 'carbon-bridge';

interface ClaimsDelPuente { sub: string; workspaceId: string; aud: string; exp: number }

/**
 * Verifica el JWT del puente. Mismo secreto y mismo contrato que `firmarToken`.
 *
 * ⚠️ La firma se compara con `timingSafeEqual`: un `===` sobre un HMAC filtra por tiempo
 * cuánto prefijo era correcto. Es barato hacerlo bien.
 */
function verificar(authorization: string | null): ClaimsDelPuente | null {
  const secreto = process.env.SPARK_BRIDGE_JWT_SECRET;
  if (!secreto) return null;
  const raw = authorization?.replace(/^Bearer\s+/i, '').trim();
  if (!raw) return null;

  const partes = raw.split('.');
  if (partes.length !== 3) return null;
  const [head, body, firma] = partes as [string, string, string];

  const esperada = createHmac('sha256', secreto).update(`${head}.${body}`).digest('base64url');
  const a = Buffer.from(firma);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ClaimsDelPuente;
    if (claims.aud !== AUDIENCIA) return null;
    // Un token caducado no se acepta ni «por poco»: su TTL corto es la mitad del control.
    if (!claims.exp || claims.exp * 1000 <= Date.now()) return null;
    if (!claims.sub || !claims.workspaceId) return null;
    return claims;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const claims = verificar(req.headers.get('authorization'));
  // ⚠️ 401 sin detalle: decir POR QUÉ falla un token es ayudar a quien lo está probando.
  if (!claims) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  let cuerpo: { connection?: string; workspaceId?: string };
  try { cuerpo = await req.json(); }
  catch { return NextResponse.json({ error: 'cuerpo inválido' }, { status: 400 }); }

  const nombre = (cuerpo.connection ?? '').trim();
  if (!nombre) return NextResponse.json({ error: 'falta `connection`' }, { status: 400 });

  // ⭐ El inquilino sale del TOKEN, no del cuerpo. Si el cuerpo trae otro, se rechaza en
  // vez de ignorarse: aceptar el del token en silencio dejaría una llamada que pide una
  // cosa y recibe otra, y eso es indistinguible de un intento de cruzar inquilinos.
  if (cuerpo.workspaceId && cuerpo.workspaceId !== claims.workspaceId) {
    return NextResponse.json({ error: 'workspace_mismatch' }, { status: 403 });
  }

  const r = await vendConnectionCredential(nombre, {
    principal: sujetoDeSesion(claims.sub),
    workspaceId: claims.workspaceId,
    surface: 'spark.jdbc-provider',
  });

  if (!r.ok) {
    // El motivo del plano de permisos viaja tal cual: el proveedor lo propaga al motor y
    // el usuario ve «falta CONNECTION_USE», no «authentication failed».
    return NextResponse.json({ error: r.motivo }, { status: r.status });
  }

  // ⚠️ Ésta es la ÚNICA respuesta del sistema que contiene la credencial en claro, y va
  // sólo al proveedor dentro del clúster, sobre TLS, contra un token de un minuto.
  // `revelar()` es explícito a propósito: marca el punto exacto donde el secreto sale.
  return NextResponse.json(
    {
      user: r.usuario,
      password: r.secreto.revelar(),
      host: r.destino.host,
      port: r.destino.port,
      database: r.destino.database,
      expiresAt: r.secreto.expiraEn,
    },
    { status: 200, headers: { 'cache-control': 'no-store' } },
  );
}
