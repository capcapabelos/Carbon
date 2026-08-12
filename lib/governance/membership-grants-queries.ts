// ═══════════════════════════════════════════════════════════════════
// lib/governance/membership-grants-queries.ts
//
// F·2·0·① — La I/O de la proyección. La DECISIÓN vive en `membership-grants.ts`,
// que es puro y está probado sin infraestructura.
//
// ── LO ÚNICO QUE ESTE FICHERO TIENE QUE HACER BIEN ─────────────────
// **No tocar nada que no haya escrito él.** La reconciliación borra filas de
// `principal_role_members`, y en esa tabla conviven los SERVICIOS —el escritor
// del lakehouse, los motores, el mantenimiento—. Un filtro de más y la
// derivación de usuarios apagaría el warehouse.
//
// Tres cercos, no uno:
//   ① sólo roles cuyo NOMBRE está en `PRINCIPAL_ROLES_DERIVADOS` (`ws-*`);
//   ② sólo filas con `principal_kind = 'user'`;
//   ③ sólo filas con `created_by = MARCA_DERIVACION`.
// Cualquiera de los tres bastaría casi siempre. Los tres juntos hacen que
// «casi» no aparezca en la frase.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import {
  MARCA_DERIVACION,
  PRINCIPAL_ROLES_DERIVADOS,
  ROL_DE_MEMBRESIA,
  WORKSPACE_ROLES,
  planDerivacion,
  type MiembroDerivado,
  type PlanDeDerivacion,
} from './membership-grants';

export interface ResultadoDerivacion {
  workspaceId: string;
  /** Membresías leídas de `workspace_members`. */
  membresias: number;
  plan: PlanDeDerivacion;
  /** `true` si se escribió; `false` si fue sólo plan. */
  aplicado: boolean;
  /**
   * ⛔ Catalog roles que la plantilla debería haber sembrado y NO están.
   * No se inventan: sin ellos el rol derivado existiría **sin permisos**, que es
   * un permiso inerte con aspecto de concedido — justo lo que `assertGrantable`
   * evita en el otro extremo.
   */
  paquetesAusentes: string[];
}

/**
 * ⭐ **Deriva los grants de usuario de un workspace.** Idempotente y reconciliable.
 *
 * @param apply `false` (por defecto) calcula el plan y **no escribe nada**. La
 *        primera vez que esto corre contra un inquilino con gente dentro, ver el
 *        plan antes de aplicarlo no es prudencia genérica: es que `baja` puede
 *        retirar permisos, y eso se mira antes, no después.
 */
export async function derivarGrantsDeMembresia(
  workspaceId: string,
  { apply = false }: { apply?: boolean } = {},
): Promise<ResultadoDerivacion> {
  // ── ① Lo que es verdad hoy ─────────────────────────────────────
  const { data: miembros, error: eM } = await supabaseAdmin
    .from('workspace_members')
    .select('user_id, role')
    .eq('workspace_id', workspaceId);
  if (eM) throw new Error(`workspace_members: ${eM.message}`);

  const membresias = (miembros ?? []).map((m) => ({
    userId: m.user_id as string,
    role: m.role as string,
  }));

  // ── ② Los roles derivados, y los paquetes que prestan ──────────
  const { data: paquetes, error: eC } = await supabaseAdmin
    .from('catalog_roles')
    .select('id, name')
    .eq('workspace_id', workspaceId);
  if (eC) throw new Error(`catalog_roles: ${eC.message}`);
  const idDePaquete = new Map((paquetes ?? []).map((c) => [c.name as string, c.id as string]));

  const paquetesAusentes: string[] = [];
  const idDeRolDerivado = new Map<string, string>();

  for (const rolMembresia of WORKSPACE_ROLES) {
    const def = ROL_DE_MEMBRESIA[rolMembresia];
    const faltan = def.catalogRoles.filter((n) => !idDePaquete.has(n));
    for (const f of faltan) if (!paquetesAusentes.includes(f)) paquetesAusentes.push(f);

    if (!apply) continue;

    const { data, error } = await supabaseAdmin
      .from('principal_roles')
      .upsert(
        {
          workspace_id: workspaceId,
          name: def.principalRole,
          description: def.descripcion,
          created_by: MARCA_DERIVACION,
        },
        { onConflict: 'workspace_id,name' },
      )
      .select('id')
      .maybeSingle();
    if (error || !data) throw new Error(`principal_roles ${def.principalRole}: ${error?.message ?? 'sin id'}`);
    idDeRolDerivado.set(def.principalRole, data.id as string);

    for (const nombre of def.catalogRoles) {
      const crId = idDePaquete.get(nombre);
      if (!crId) continue; // ya contado en `paquetesAusentes`
      const { error: eB } = await supabaseAdmin.from('catalog_role_bindings').upsert(
        {
          principal_role_id: data.id,
          catalog_role_id: crId,
          workspace_id: workspaceId,
          created_by: MARCA_DERIVACION,
        },
        { onConflict: 'principal_role_id,catalog_role_id', ignoreDuplicates: true },
      );
      if (eB) throw new Error(`catalog_role_bindings ${def.principalRole}→${nombre}: ${eB.message}`);
    }
  }

  // ── ③ Lo derivado hasta ahora — con los TRES cercos ────────────
  const { data: rolesExistentes, error: eR } = await supabaseAdmin
    .from('principal_roles')
    .select('id, name')
    .eq('workspace_id', workspaceId)
    .in('name', PRINCIPAL_ROLES_DERIVADOS as string[]);
  if (eR) throw new Error(`principal_roles: ${eR.message}`);

  const nombreDeId = new Map((rolesExistentes ?? []).map((r) => [r.id as string, r.name as string]));
  for (const r of rolesExistentes ?? []) idDeRolDerivado.set(r.name as string, r.id as string);

  let derivadoActual: MiembroDerivado[] = [];
  if (nombreDeId.size > 0) {
    const { data: filas, error: eF } = await supabaseAdmin
      .from('principal_role_members')
      .select('principal_role_id, principal_id')
      .eq('workspace_id', workspaceId)
      .eq('principal_kind', 'user')                    // ② cerco
      .eq('created_by', MARCA_DERIVACION)              // ③ cerco
      .in('principal_role_id', [...nombreDeId.keys()]); // ① cerco
    if (eF) throw new Error(`principal_role_members: ${eF.message}`);
    derivadoActual = (filas ?? []).map((f) => ({
      principalRole: nombreDeId.get(f.principal_role_id as string)!,
      userId: f.principal_id as string,
    }));
  }

  // ── ④ El plan ──────────────────────────────────────────────────
  const plan = planDerivacion(membresias, derivadoActual);

  if (!apply) {
    return { workspaceId, membresias: membresias.length, plan, aplicado: false, paquetesAusentes };
  }

  // ── ⑤ Aplicar: primero las bajas ───────────────────────────────
  // Retirar antes de conceder, y no es estilo: si el proceso muere a la mitad,
  // el estado intermedio que queda es «de menos», no «de más». En una retícula
  // de permisos ésa es la única mitad segura.
  for (const b of plan.baja) {
    const rolId = idDeRolDerivado.get(b.principalRole);
    if (!rolId) continue;
    const { error } = await supabaseAdmin
      .from('principal_role_members')
      .delete()
      .eq('principal_role_id', rolId)
      .eq('principal_kind', 'user')
      .eq('principal_id', b.userId)
      .eq('created_by', MARCA_DERIVACION);
    if (error) throw new Error(`baja ${b.principalRole}/${b.userId}: ${error.message}`);
  }

  for (const a of plan.alta) {
    const rolId = idDeRolDerivado.get(a.principalRole);
    if (!rolId) throw new Error(`el rol derivado ${a.principalRole} no existe tras el upsert`);
    const { error } = await supabaseAdmin.from('principal_role_members').upsert(
      {
        principal_role_id: rolId,
        principal_kind: 'user',
        principal_id: a.userId,
        workspace_id: workspaceId,
        created_by: MARCA_DERIVACION,
      },
      { onConflict: 'principal_role_id,principal_kind,principal_id', ignoreDuplicates: true },
    );
    if (error) throw new Error(`alta ${a.principalRole}/${a.userId}: ${error.message}`);
  }

  return { workspaceId, membresias: membresias.length, plan, aplicado: true, paquetesAusentes };
}
