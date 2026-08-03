// ═══════════════════════════════════════════════════════════════════
// app/api/management/v1/[...path]/route.ts
//
// C4 · EL PLANO DE CONTROL del Index Catalog.
//
// La hermana de `/api/iceberg/v1` (el plano de DATOS), y separada de ella a
// propósito: **la de datos nunca muta gobernanza, la de control nunca sirve
// datos.** Son dos superficies con perfiles de riesgo, latencia y auditoría
// distintos; mezclarlas es cómo un `GET` acaba concediendo un permiso.
//
// Un solo despachador, por el mismo motivo que en C5: el recurso que se añada
// mañana debe pasar por la misma autorización, no por una ruta nueva que alguien
// olvidó proteger. Lo que no está en el registro **no existe**.
//
// ⚠️ **INERTE por defecto** (`ENABLE_INDEX_MANAGEMENT_API`).
//
// 🎯 Y resuelve algo concreto: hasta ahora, poblar los grants de C3 exigía SQL a
//    mano. Sin esta superficie, C5 no es operable.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { principalFromRequest } from '@/lib/governance/catalog-principal';
import { loadGrantsForPrincipal, assertGrantable } from '@/lib/governance/privilege-queries';
import { decidePrivilege } from '@/lib/governance/privilege';
import { recordAccessEvent, flushAccessEvents } from '@/lib/governance/access-event';
import {
  findResource, managementOpenApi, pickWritable, verbFor,
} from '@/lib/governance/management-api';
import type { SecurableRef } from '@/lib/governance/policy';

export const dynamic = 'force-dynamic';

const habilitado = () => process.env.ENABLE_INDEX_MANAGEMENT_API === 'true';
const err = (status: number, message: string) => NextResponse.json({ error: { message, code: status } }, { status });

async function handle(req: NextRequest, path: string[]): Promise<NextResponse> {
  if (!habilitado()) return err(404, 'plano de control no habilitado');

  // La spec se sirve SIN autenticar: describir la superficie no es un secreto, y
  // que sea legible por cualquier cliente es justamente el punto del invariante nº5.
  if (path.length === 1 && path[0] === 'openapi.json') {
    return NextResponse.json(managementOpenApi());
  }

  const auth = await principalFromRequest(req.headers.get('authorization'));
  if (!auth) return err(401, 'token ausente o inválido');

  const spec = path.length === 1 ? findResource(path[0]!) : null;
  if (!spec) return err(404, `recurso no gobernado: /${path.join('/')}`);

  const verb = verbFor(req.method);
  const required = verb ? spec.requires[verb] : undefined;
  if (!verb || !required) return err(405, `${req.method} no soportado en ${spec.path}`);

  // El workspace es EXPLÍCITO. No se deduce del token ni del primer workspace del
  // principal: un plano de control que adivina el inquilino es un plano de control
  // que un día administra el que no era.
  const workspaceId = req.nextUrl.searchParams.get('workspace');
  if (!workspaceId) return err(400, 'falta el parámetro `workspace`');

  const chain: SecurableRef[] = [{ kind: 'workspace', id: workspaceId }];
  const grants = await loadGrantsForPrincipal(auth.principal, workspaceId);
  const decision = decidePrivilege(chain, grants, required);

  recordAccessEvent({
    workspaceId,
    actorKind: auth.principal.kind,
    actorId: auth.principal.id,
    securable: chain[0]!,
    // Todo el plano de control es DDL de gobernanza, incluida la lectura: quién
    // consulta quién tiene permisos es, él mismo, un dato de auditoría.
    operation: verb === 'list' ? 'resolve' : 'ddl',
    surface: 'management-api',
    outcome: decision.allowed ? 'ok' : 'denied',
    deniedReason: decision.allowed ? null : `no-privilege:${required}`,
    requestId: req.headers.get('x-request-id'),
  });
  await flushAccessEvents().catch(() => {});

  if (!decision.allowed) {
    return err(403, `${auth.clientId} no puede ${verb} ${spec.path} — falta ${required}`);
  }

  try {
    if (verb === 'list') {
      let q = supabaseAdmin.from(spec.table).select(spec.read.join(',')).eq('workspace_id', workspaceId);
      // Filtros opcionales, y SÓLO por columnas declaradas: un filtro por una
      // columna no declarada sería una vía para sondear lo que no se devuelve.
      for (const [k, v] of req.nextUrl.searchParams.entries()) {
        if (k !== 'workspace' && spec.read.includes(k)) q = q.eq(k, v);
      }
      const { data, error } = await q.limit(500);
      if (error) return err(400, error.message);
      return NextResponse.json({ items: data ?? [] });
    }

    if (verb === 'create') {
      const fila = pickWritable(spec, await req.json().catch(() => ({})));
      if (Object.keys(fila).length === 0) return err(400, `cuerpo vacío o sin campos escribibles (${spec.write.join(', ')})`);
      // Un grant con un privilegio que no se puede conceder en ese nivel entraría
      // en la tabla y NO concedería nada: un permiso inerte con aspecto de
      // concedido. El CHECK de SQL es un patrón; esto es el vocabulario.
      if (spec.table === 'privilege_grants') {
        assertGrantable(String(fila.privilege), fila.securable_kind as never);
      }
      // `workspace_id` lo pone la puerta, NUNCA el llamante — aunque venga en el
      // cuerpo, `pickWritable` ya lo ha descartado por no estar declarado.
      const { data, error } = await supabaseAdmin
        .from(spec.table)
        .insert({ ...fila, workspace_id: workspaceId, created_by: auth.clientId })
        .select(spec.read.join(','));
      if (error) return err(400, error.message);
      return NextResponse.json({ item: data?.[0] ?? null }, { status: 201 });
    }

    // delete
    let d = supabaseAdmin.from(spec.table).delete().eq('workspace_id', workspaceId);
    for (const k of spec.key) {
      const v = req.nextUrl.searchParams.get(k);
      if (!v) return err(400, `falta la clave \`${k}\``);
      d = d.eq(k, v);
    }
    const { error } = await d;
    if (error) return err(400, error.message);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return err(400, (e as Error).message);
  }
}

type Ctx = { params: Promise<{ path: string[] }> };
const run = async (req: NextRequest, ctx: Ctx) => handle(req, (await ctx.params).path ?? []);

export const GET = run;
export const POST = run;
export const DELETE = run;
