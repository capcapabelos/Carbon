// lib/warehouse/catalog-sql/principal.ts
//
// M5 · N2 · EL SUJETO — quién pregunta al Warehouse.
//
// ⚠️ LO QUE ESTO SUSTITUYE, y por qué no era «un `.eq()` que había que cambiar».
//
// Hasta N2, todo el catálogo del SQL Editor se filtraba por `created_by = userId`, y
// ese `userId` **venía del cuerpo de la petición** (`route.ts: const { userId } =
// body`). La route no tenía —medido: cero— ni una llamada de autenticación: Clerk
// (`proxy.ts`) garantizaba que HUBIERA una sesión, pero la identidad con la que se
// resolvía el catálogo era la que el cliente escribiera.
//
// Es decir: el filtro no era una frontera de tenencia, era un **parámetro**. Y no
// gobernaba sólo metadata —como H·A/H·B de M3—, sino la resolución de `FROM`, o sea
// **el dato**.
//
// Aquí el sujeto pasa a derivarse de la SESIÓN, y a llevar su workspace:
//
//   · `userId`      — quién es (para AUTORÍA: `created_by` se sigue estampando)
//   · `workspaceId` — dónde está (para TENENCIA: es lo que filtra)
//
// Y esa separación cierra un segundo desajuste que estaba medido y suelto: la
// unicidad de nombre se comprobaba en la app contra `created_by`, mientras el índice
// de la BD (`datasets_coordinate_unique`) es sobre `(workspace_id, schema_id,
// lower(name))`. Dos ámbitos para la misma regla — la misma clase de deuda que dos
// parsers, un piso más arriba.
//
// El filtrado por PRIVILEGIO (ver ≠ leer, la lección `BROWSE` de Unity Catalog) es
// N3; esto es sólo el sujeto.

import { requireWorkspace } from '@/lib/graphs/auth';
import type { NextResponse } from 'next/server';

/**
 * Quién pregunta. `workspaceId` es la tenencia; `userId`, la autoría.
 *
 * Se acepta también un `string` en las firmas que lo consumen **sólo** en los
 * harnesses y scripts, donde no hay sesión: ver `principalDeUsuario`.
 */
export interface PrincipalWarehouse {
  userId: string;
  workspaceId: string;
}

export type ResultadoPrincipal =
  | { ok: true; principal: PrincipalWarehouse }
  | { ok: false; response: NextResponse };

/**
 * El principal de la petición en curso, derivado de la SESIÓN — nunca del cuerpo.
 *
 * `requireWorkspace()` ya resuelve Clerk (o una API key) → `{userId, workspaceId,
 * role}` y devuelve 401/403 si no hay contexto; aquí no se reimplementa nada, se
 * consume. Que el sujeto salga de aquí y no del body **es** el entregable de N2.
 */
export async function principalDeSesion(): Promise<ResultadoPrincipal> {
  const ctx = await requireWorkspace();
  if (!ctx.ok) return { ok: false, response: ctx.response };
  return { ok: true, principal: { userId: ctx.userId, workspaceId: ctx.workspaceId } };
}

/**
 * Principal para código SIN sesión (scripts, harnesses, backfills): se resuelve el
 * workspace del usuario a partir de sus objetos.
 *
 * ⚠️ NO usar en una route. No verifica nada: presupone que quien llama ya tiene
 * autoridad (un script con las credenciales de servicio la tiene por definición).
 */
export async function principalDeUsuario(
  userId: string,
  db: { from: (t: string) => any },
): Promise<PrincipalWarehouse | null> {
  const { data } = await db
    .from('datasets')
    .select('workspace_id')
    .eq('created_by', userId)
    .not('workspace_id', 'is', null)
    .limit(1)
    .maybeSingle();
  const workspaceId = (data as any)?.workspace_id as string | undefined;
  return workspaceId ? { userId, workspaceId } : null;
}
