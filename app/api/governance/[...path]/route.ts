// ═══════════════════════════════════════════════════════════════════
// app/api/governance/[...path]/route.ts
//
// ⭐⭐⭐ G·5 · LA PUERTA DE SESIÓN del plano de gobernanza — con quién habla la
// superficie.
//
// ── POR QUÉ EXISTE, SI YA HAY `/api/management/v1` ─────────────────
// C4 ya sirve estos mismos recursos, con la misma autorización y la misma
// auditoría. Lo que NO sabe hacer es hablar con un navegador: se autentica con un
// **bearer de principal de catálogo**, es decir, con un SERVICIO.
//
// Encender C4 y que la UI la llamara con un token de servicio habría costado menos
// código y habría roto lo que más caro sale de arreglar: **el evento de acceso
// diría que quien concedió fue `carbon-app`, no la persona.** Un plano de permisos
// cuya auditoría no sabe quién hizo el GRANT no es auditable — y eso es
// exactamente lo que se acababa de construir con el sujeto humano (K·1, F·2).
//
// ⇒ Dos autenticaciones, UNA lógica. Esta ruta comparte con C4 el registro de
// recursos (`MANAGEMENT_RESOURCES`), la decisión (`decidePrivilege`), la puerta de
// vocabulario (`assertGrantable`) y el evento. Lo único suyo es de dónde saca el
// principal. Si mañana se añade un recurso al registro, aparece en las dos.
//
// ── ⭐⭐⭐ EL PRINCIPAL SALE DE LA SESIÓN (revisado el 2026-08-16) ───
//
// Aquí hubo un canje RFC 7523 contra Keycloak, con el argumento de que «la identidad no
// es la sesión de Clerk». **Medirlo lo desmontó**: el principal que producía era
// `{ kind:'user', id: <el user_… de Clerk> }` — el mismo que la sesión ya tenía —, y de
// los tres beneficios que se le atribuían sólo quedaba uno de verdad:
//
//   · «una sola identidad»       → la había YA: los dos caminos daban el mismo string;
//   · «llegan los roles del realm» → ⛔ **nadie los consume**. Los roles que deciden los
//                                    da `rolesDelPrincipal(id, workspaceId)`, de la BASE;
//   · «estar en Clerk no basta»   → cierto, pero era un efecto COLATERAL del canje, no
//                                    un control escrito en ninguna parte.
//
// ⇒ El sujeto sale de `lib/governance/sujeto.ts`, que es **el único sitio** donde se
// decide, y donde está anotado qué habría que cambiar el día que los roles vivan de
// verdad en Keycloak (H3).
//
// ⚠️ Esto NO toca la identidad de las MÁQUINAS: la cara Iceberg y `/api/management/v1`
// siguen con `principalFromRequest` sobre un bearer real, porque no tienen sesión de
// navegador. No son un camino duplicado: son otro tipo de sujeto.
//
// ── ⛔ LO QUE CLERK SIGUE DECIDIENDO, Y SÓLO ESO ───────────────────
// `requireWorkspace()` responde **en qué inquilino estás**. Tenencia, no autorización.
// Si el `org:admin` de Clerk bastara para conceder, la gobernanza del catálogo sería
// decorativa y el plano real estaría en Clerk. La membresía de Clerk dice quién ENTRA;
// el catálogo dice quién PUEDE.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { requireWorkspace } from '@/lib/graphs/auth';
import { sujetoDeSesion } from '@/lib/governance/sujeto';
import { findResource, pickWritable, verbFor } from '@/lib/governance/management-api';
import {
  decideGrantAuthority,
  decidePrivilege,
  isPrivilege,
  type PrincipalRef,
} from '@/lib/governance/privilege';
import { loadGrantsForPrincipal, assertGrantable } from '@/lib/governance/privilege-queries';
import { resolveSecurableChain } from '@/lib/governance/policy-queries';
import { ensureDedicatedCatalogRole } from '@/lib/governance/dedicated-role-queries';
import { recordAccessEvent, flushAccessEvents } from '@/lib/governance/access-event';
import { SECURABLE_HIERARCHY, type SecurableKind, type SecurableRef } from '@/lib/governance/policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const err = (status: number, message: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error: { message, code: status, ...extra } }, { status });

const esSecurable = (v: unknown): v is SecurableKind =>
  typeof v === 'string' && (SECURABLE_HIERARCHY as readonly string[]).includes(v);

interface CuerpoDeGrant {
  /** ⭐ El destinatario es un ROL, nunca una persona. */
  principalRole?: string;
  privilege?: string;
  securableKind?: string;
  securableId?: string;
}

async function handle(req: NextRequest, path: string[]): Promise<NextResponse> {
  const ctx = await requireWorkspace();
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  const spec = path.length === 1 ? findResource(path[0]!) : null;
  if (!spec) return err(404, `recurso no gobernado: /${path.join('/')}`);

  const verb = verbFor(req.method);
  const required = verb ? spec.requires[verb] : undefined;
  if (!verb || !required) return err(405, `${req.method} no soportado en ${spec.path}`);

  // ── ⭐⭐⭐ La identidad, de la SESIÓN — y por qué ya no del realm ──
  //
  // Hasta el 08-16 aquí había un tramo entero: sesión → aserción con la plantilla
  // `keycloak` → canje RFC 7523 → token del realm → `principalFromRequest`. Producía
  // un principal y ese principal era **exactamente** `{ kind:'user', id: <el user_… de
  // Clerk> }` — el mismo que la sesión ya tenía, después de dos saltos de red.
  //
  // ⭐ Lo que lo decidió fue medirlo: **nadie consume `realm_access.roles`**. Los roles
  // que deciden los da `rolesDelPrincipal(id, workspaceId)`, que lee la BASE. Del token
  // del realm sólo se leía un campo, `clerk_user_id`, para reconstruir lo que ya se
  // sabía. Un rodeo que no cambia ninguna decisión es complejidad, no defensa — y ésta
  // costaba tres modos de fallo propios y la gobernanza rota en local.
  //
  // ⚠️ Se pierde una cosa, y conviene no fingir lo contrario: el canje comprobaba **de
  // rebote** que la persona estuviera aprovisionada en el realm. Era un efecto
  // colateral, no un control escrito. Ver `lib/governance/sujeto.ts`, que es el único
  // sitio que habría que tocar el día que los roles vivan de verdad en Keycloak (H3).
  const principal: PrincipalRef = sujetoDeSesion(userId);

  // ── La autorización, del catálogo — no de Clerk ─────────────────
  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  const wsChain: SecurableRef[] = [{ kind: 'workspace', id: workspaceId }];
  const decision = decidePrivilege(wsChain, grants, required);

  const auditar = async (
    securable: SecurableRef,
    allowed: boolean,
    motivo: string | null,
  ): Promise<void> => {
    recordAccessEvent({
      workspaceId,
      actorKind: 'user',
      actorId: principal.id,
      securable,
      operation: verb === 'list' ? 'resolve' : 'ddl',
      surface: 'governance-api',
      outcome: allowed ? 'ok' : 'denied',
      deniedReason: motivo,
      requestId: req.headers.get('x-request-id'),
    });
    await flushAccessEvents().catch(() => {});
  };

  if (!decision.allowed) {
    await auditar(wsChain[0]!, false, `no-privilege:${required}`);
    return err(403, `no puedes ${verb} ${spec.path} — falta ${required} en este workspace`);
  }

  try {
    // ── LISTAR ────────────────────────────────────────────────────
    if (verb === 'list') {
      let q = supabaseAdmin.from(spec.table).select(spec.read.join(',')).eq('workspace_id', workspaceId);
      // Filtros SÓLO por columnas declaradas: filtrar por una no declarada sería
      // una vía para sondear lo que la respuesta no devuelve.
      for (const [k, v] of req.nextUrl.searchParams.entries()) {
        if (spec.read.includes(k)) q = q.eq(k, v);
      }
      const { data, error } = await q.limit(500);
      if (error) return err(400, error.message);
      await auditar(wsChain[0]!, true, null);
      return NextResponse.json({ items: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
    }

    // ── CREAR ─────────────────────────────────────────────────────
    if (verb === 'create') {
      const body = (await req.json().catch(() => ({}))) as CuerpoDeGrant & Record<string, unknown>;

      // ⭐⭐⭐ El grant por OBJETO tiene puerta propia: es la única escritura de
      // este plano que puede escalar privilegios en silencio.
      if (spec.table === 'privilege_grants') {
        return await crearGrant(body, { workspaceId, actorId: principal.id, grants, auditar });
      }

      const fila = pickWritable(spec, body);
      if (Object.keys(fila).length === 0) {
        return err(400, `cuerpo vacío o sin campos escribibles (${spec.write.join(', ')})`);
      }
      const { data, error } = await supabaseAdmin
        .from(spec.table)
        .insert({ ...fila, workspace_id: workspaceId, created_by: principal.id })
        .select(spec.read.join(','));
      if (error) return err(400, error.message);
      await auditar(wsChain[0]!, true, null);
      return NextResponse.json({ item: data?.[0] ?? null }, { status: 201 });
    }

    // ── BORRAR ────────────────────────────────────────────────────
    let d = supabaseAdmin.from(spec.table).delete().eq('workspace_id', workspaceId);
    for (const k of spec.key) {
      const v = req.nextUrl.searchParams.get(k);
      if (!v) return err(400, `falta la clave \`${k}\``);
      d = d.eq(k, v);
    }
    const { error } = await d;
    if (error) return err(400, error.message);
    await auditar(wsChain[0]!, true, null);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return err(400, (e as Error).message);
  }
}

/**
 * ⭐⭐⭐ **La concesión por objeto.** Cuatro puertas, en este orden, y ninguna es
 * redundante:
 *
 *  ① **el destinatario es un ROL** — un email o un `user_…` se rechazan con un
 *    motivo que dice qué hacer. Conceder a personas hace que el permiso muera con
 *    el contrato de trabajo de alguien;
 *  ② **el privilegio existe y es concedible en ese nivel** (`assertGrantable`) —
 *    sin esto, un `TABLE_CREATE` sobre un dataset entraría en la tabla y no
 *    concedería nada: un permiso inerte con aspecto de concedido;
 *  ③ **quien concede tiene DERECHO a conceder** (`decideGrantAuthority`) sobre la
 *    cadena del objeto — no basta con administrar el workspace para repartir la
 *    propiedad;
 *  ④ **el destino de escritura no ARRASTRA** (`ensureDedicatedCatalogRole`) — la
 *    fila va a un catalog_role dedicado, porque en producción sólo 2 de 7 son
 *    exclusivos y escribir en un compartido se lo daría también a otros tres.
 *
 * ⚠️ ③ se resuelve contra la cadena del OBJETIVO, no contra el workspace: es lo
 * que distingue «puede administrar aquí» de «puede administrar ESTO».
 */
async function crearGrant(
  body: CuerpoDeGrant,
  deps: {
    workspaceId: string;
    /** El `user_…` que viene del token del REALM, no de la sesión. */
    actorId: string;
    grants: Awaited<ReturnType<typeof loadGrantsForPrincipal>>;
    auditar: (s: SecurableRef, ok: boolean, motivo: string | null) => Promise<void>;
  },
): Promise<NextResponse> {
  const { workspaceId, actorId, grants, auditar } = deps;
  const { principalRole, privilege, securableKind, securableId } = body;

  // ── ① El destinatario ─────────────────────────────────────────
  if (typeof principalRole !== 'string' || !principalRole.trim()) {
    return err(400, 'falta `principalRole`: se concede a un ROL, nunca a una persona');
  }
  if (principalRole.includes('@') || principalRole.startsWith('user_')) {
    return err(400,
      `'${principalRole}' parece una PERSONA. Se concede a roles: crea o elige un ` +
      `principal_role, mete a la persona dentro, y concede al rol`);
  }
  if (!esSecurable(securableKind)) {
    return err(400, `\`securableKind\` debe ser uno de ${SECURABLE_HIERARCHY.join(', ')}`);
  }
  if (typeof securableId !== 'string' || !securableId) {
    return err(400, 'falta `securableId`');
  }
  if (!isPrivilege(privilege)) {
    return err(400, `privilegio desconocido: '${String(privilege)}'`);
  }

  // ── ② El vocabulario: ¿tiene sentido aquí? ────────────────────
  try {
    assertGrantable(privilege, securableKind);
  } catch (e) {
    return err(400, (e as Error).message);
  }

  // ── ③ ¿Tiene DERECHO a conceder sobre ESTE objeto? ────────────
  let chain: SecurableRef[];
  try {
    chain = await resolveSecurableChain(securableKind, securableId);
  } catch (e) {
    // Un securable inexistente es 404, no 403: decir «no puedes» sobre algo que no
    // está manda a buscar un permiso que no era el problema.
    return err(404, (e as Error).message);
  }
  // El securable tiene que ser de ESTE inquilino. Sin esto, un id de otro
  // workspace pasaría ③ contra su propia cadena.
  if (chain[0]?.id !== workspaceId) {
    return err(404, `el securable ${securableKind}/${securableId} no es de este workspace`);
  }

  const autoridad = decideGrantAuthority(chain, grants, privilege);
  if (!autoridad.allowed) {
    await auditar(chain[chain.length - 1]!, false, `no-grant-authority:${privilege}`);
    return err(403, autoridad.reason ?? 'sin autoridad para conceder');
  }

  // ── ④ El destino que no arrastra ──────────────────────────────
  let dedicado: Awaited<ReturnType<typeof ensureDedicatedCatalogRole>>;
  try {
    dedicado = await ensureDedicatedCatalogRole(workspaceId, principalRole.trim(), actorId);
  } catch (e) {
    return err(409, (e as Error).message);
  }

  const { data, error } = await supabaseAdmin
    .from('privilege_grants')
    .insert({
      catalog_role_id: dedicado.catalogRoleId,
      privilege,
      securable_kind: securableKind,
      securable_id: securableId,
      workspace_id: workspaceId,
      created_by: actorId,
    })
    .select('catalog_role_id, privilege, securable_kind, securable_id, created_at');

  if (error) {
    // El índice único parcial de OWNERSHIP: un securable, un dueño. Se traduce a
    // un motivo legible en vez de dejar salir un 23505.
    if (error.message.includes('uq_privilege_grants_ownership')) {
      return err(409,
        `este ${securableKind} ya tiene dueño — la propiedad es EXCLUSIVA: ` +
        `retírasela al actual antes de asignarla`);
    }
    return err(400, error.message);
  }

  await auditar(chain[chain.length - 1]!, true, null);
  return NextResponse.json(
    {
      item: data?.[0] ?? null,
      // Se devuelve POR DÓNDE se concedió: sin eso, quien concede no puede saber
      // que su grant fue a un rol dedicado recién creado y no al paquete que creía.
      via: {
        catalogRole: dedicado.catalogRoleName,
        creado: dedicado.creado,
        autorizadoPor: autoridad.grantedBy?.privilege ?? null,
      },
    },
    { status: 201 },
  );
}

type Ctx = { params: Promise<{ path: string[] }> };
const run = async (req: NextRequest, ctx: Ctx) => handle(req, (await ctx.params).path ?? []);

export const GET = run;
export const POST = run;
export const DELETE = run;
