// ═══════════════════════════════════════════════════════════════════
// lib/governance/grant-sql-executor.ts
//
// ⭐⭐⭐ G·6·4 · LA EJECUCIÓN de la gramática de gobernanza — contra Index, no el motor.
//
// La mitad con I/O de `grant-sql.ts`, que es puro. Aquí se resuelven los nombres, se
// autoriza y se escribe.
//
// ── ⭐ ESCRIBIRLO EN SQL NO LO HACE MÁS PERMITIDO ───────────────────
// Cada sentencia pasa por **la misma autorización que la API**: `decideGrantAuthority`
// sobre la cadena del objeto, `assertGrantable` para el vocabulario, y el catalog_role
// DEDICADO como destino. No hay un camino corto por ser SQL — si lo hubiera, el editor
// sería la forma de saltarse la puerta.
//
// ── LO QUE DEVUELVE ─────────────────────────────────────────────────
// Filas, como cualquier otra sentencia del editor. Un `GRANT` devuelve una fila que dice
// qué se concedió y **por qué paquete** — sin eso, quien concede no sabe que su grant
// fue a un rol dedicado recién creado y no al que creía.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import {
  esError,
  parseGobernanza,
  type Concesion,
  type SentenciaDeGobernanza,
} from './grant-sql';
import { decideGrantAuthority, type PrincipalRef } from './privilege';
import { loadGrantsForPrincipal, assertGrantable } from './privilege-queries';
import { resolveSecurableChain } from './policy-queries';
import { ensureDedicatedCatalogRole } from './dedicated-role-queries';
import type { SecurableKind, SecurableRef } from './policy';

export interface ResultadoGobernanza {
  ok: boolean;
  filas: Array<Record<string, unknown>>;
  error?: string;
  /** Para que la ruta pueda etiquetar la respuesta y el cliente refresque lo que toque. */
  sentencia?: SentenciaDeGobernanza['tipo'];
}

const falla = (error: string): ResultadoGobernanza => ({ ok: false, filas: [], error });

/**
 * ⭐ Resuelve el nombre lógico a un id, **dentro del workspace**.
 *
 * ⚠️ Un nombre que no existe devuelve `null` y el llamante lo convierte en «no existe»,
 * nunca en «no puedes»: decir que falta permiso sobre algo que no está manda a pelear con
 * la retícula de grants por un error de tecleo.
 */
async function resolverSecurable(
  kind: SecurableKind,
  nombre: string,
  workspaceId: string,
): Promise<string | null> {
  if (kind === 'workspace') return workspaceId;

  // El nombre puede venir cualificado (`catalogo.schema`, `schema.tabla`). Se toma el
  // ÚLTIMO segmento como nombre del objeto y el anterior como su contenedor, que es como
  // lo escribe todo el mundo y como lo entiende el resto de la superficie.
  const partes = nombre.split('.').filter(Boolean);
  const hoja = partes[partes.length - 1] ?? '';
  const padre = partes.length > 1 ? partes[partes.length - 2] : undefined;
  if (!hoja) return null;

  if (kind === 'catalog') {
    const { data } = await supabaseAdmin
      .from('catalogs').select('id').eq('workspace_id', workspaceId).eq('name', hoja).maybeSingle();
    return (data?.id as string) ?? null;
  }

  if (kind === 'schema') {
    let q = supabaseAdmin.from('schemas').select('id, catalogs(name)')
      .eq('workspace_id', workspaceId).eq('name', hoja);
    const { data } = await q;
    if (!data || data.length === 0) return null;
    if (data.length === 1) return data[0]!.id as string;
    // ⚠️ Ambiguo: dos schemas con el mismo nombre en catálogos distintos. Se desempata
    // con el contenedor si vino escrito; si no, se devuelve `null` y el llamante pide que
    // se cualifique. **Elegir uno sería conceder sobre el objeto equivocado.**
    if (!padre) return null;
    const elegido = data.find((r) => {
      const c = (r as { catalogs?: unknown }).catalogs;
      const n = Array.isArray(c) ? (c[0] as { name?: string })?.name : (c as { name?: string } | null)?.name;
      return n === padre;
    });
    return (elegido?.id as string) ?? null;
  }

  // dataset
  const { data } = await supabaseAdmin
    .from('datasets').select('id, schemas(name)')
    .eq('workspace_id', workspaceId).eq('name', hoja);
  if (!data || data.length === 0) return null;
  if (data.length === 1) return data[0]!.id as string;
  if (!padre) return null;
  const elegido = data.find((r) => {
    const s = (r as { schemas?: unknown }).schemas;
    const n = Array.isArray(s) ? (s[0] as { name?: string })?.name : (s as { name?: string } | null)?.name;
    return n === padre;
  });
  return (elegido?.id as string) ?? null;
}

/** ⭐ La puerta entera: parsea, autoriza, escribe. */
export async function ejecutarGobernanza(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string },
): Promise<ResultadoGobernanza> {
  const s = parseGobernanza(sql);
  if (esError(s)) return falla(s.motivo);

  const { principal, workspaceId } = ctx;

  switch (s.tipo) {
    // ── LECTURAS ─────────────────────────────────────────────────
    case 'show-roles': {
      const { data, error } = await supabaseAdmin
        .from('principal_roles').select('name, description, created_at')
        .eq('workspace_id', workspaceId).order('name');
      if (error) return falla(error.message);
      return { ok: true, filas: data ?? [], sentencia: s.tipo };
    }

    case 'show-current-roles': {
      const { data, error } = await supabaseAdmin
        .from('principal_role_members').select('principal_roles(name)')
        .eq('workspace_id', workspaceId)
        .eq('principal_kind', principal.kind).eq('principal_id', principal.id);
      if (error) return falla(error.message);
      const filas = (data ?? []).map((r) => {
        const pr = (r as { principal_roles?: unknown }).principal_roles;
        const name = Array.isArray(pr) ? (pr[0] as { name?: string })?.name : (pr as { name?: string } | null)?.name;
        return { role: name ?? '(?)' };
      });
      return { ok: true, filas, sentencia: s.tipo };
    }

    case 'show-grants': {
      const { data, error } = await supabaseAdmin
        .from('principal_grants')
        .select('privilege, securable_kind, securable_id, catalog_role')
        .eq('workspace_id', workspaceId).eq('principal_role', s.rol);
      if (error) return falla(error.message);
      return { ok: true, filas: data ?? [], sentencia: s.tipo };
    }

    // ── DDL DE ROL ───────────────────────────────────────────────
    case 'create-role': {
      // ⚠️ Crear un rol es administrar el acceso del workspace, no del objeto: por eso se
      // pregunta sobre la cadena del workspace y no sobre ninguna tabla.
      const permiso = await autorizaSobreWorkspace(principal, workspaceId);
      if (permiso) return falla(permiso);
      const { error } = await supabaseAdmin.from('principal_roles')
        .insert({ workspace_id: workspaceId, name: s.rol, description: '', created_by: principal.id });
      if (error) {
        return falla(error.message.includes('duplicate') || error.code === '23505'
          ? `el rol «${s.rol}» ya existe en este workspace.`
          : error.message);
      }
      return { ok: true, filas: [{ role: s.rol, created: true }], sentencia: s.tipo };
    }

    case 'drop-role': {
      const permiso = await autorizaSobreWorkspace(principal, workspaceId);
      if (permiso) return falla(permiso);
      // ⚠️ Se comprueba que EXISTE antes de borrar: un `DROP` que dice «ok» sobre algo que
      // no estaba deja a quien lo escribió creyendo que retiró un permiso.
      const { data: existe } = await supabaseAdmin.from('principal_roles')
        .select('id').eq('workspace_id', workspaceId).eq('name', s.rol).maybeSingle();
      if (!existe) return falla(`el rol «${s.rol}» no existe en este workspace.`);
      const { error } = await supabaseAdmin.from('principal_roles').delete().eq('id', existe.id);
      if (error) return falla(error.message);
      return { ok: true, filas: [{ role: s.rol, dropped: true }], sentencia: s.tipo };
    }

    // ── MEMBRESÍA ────────────────────────────────────────────────
    case 'grant-role':
    case 'revoke-role': {
      const permiso = await autorizaSobreWorkspace(principal, workspaceId);
      if (permiso) return falla(permiso);
      const { data: rol } = await supabaseAdmin.from('principal_roles')
        .select('id').eq('workspace_id', workspaceId).eq('name', s.rol).maybeSingle();
      if (!rol) return falla(`el rol «${s.rol}» no existe. Créalo con \`CREATE ROLE ${s.rol}\`.`);

      // El sujeto se guarda como `user_…`: si vino un email, se traduce por la membresía
      // del workspace. Un email que no está en el workspace NO se inventa.
      const sujeto = await resolverPersona(s.persona, workspaceId);
      if (!sujeto) {
        return falla(`«${s.persona}» no es miembro de este workspace. Invítalo antes de darle un rol.`);
      }

      if (s.tipo === 'grant-role') {
        const { error } = await supabaseAdmin.from('principal_role_members').upsert(
          { principal_role_id: rol.id, principal_kind: 'user', principal_id: sujeto, created_by: principal.id },
          { onConflict: 'principal_role_id,principal_kind,principal_id', ignoreDuplicates: true },
        );
        if (error) return falla(error.message);
        return { ok: true, filas: [{ role: s.rol, member: sujeto, granted: true }], sentencia: s.tipo };
      }
      const { error } = await supabaseAdmin.from('principal_role_members').delete()
        .eq('principal_role_id', rol.id).eq('principal_kind', 'user').eq('principal_id', sujeto);
      if (error) return falla(error.message);
      return { ok: true, filas: [{ role: s.rol, member: sujeto, revoked: true }], sentencia: s.tipo };
    }

    // ── LA CONCESIÓN ─────────────────────────────────────────────
    default:
      return concesion(s, principal, workspaceId);
  }
}

/** Administrar roles y membresías es administrar el ACCESO del workspace. */
async function autorizaSobreWorkspace(principal: PrincipalRef, workspaceId: string): Promise<string | null> {
  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  const chain: SecurableRef[] = [{ kind: 'workspace', id: workspaceId }];
  const d = decideGrantAuthority(chain, grants, 'WORKSPACE_MANAGE_ACCESS');
  return d.allowed ? null : (d.reason ?? 'no puedes administrar el acceso de este workspace.');
}

/**
 * El email o el `user_…` → el `user_…` que **de verdad es miembro** de este workspace.
 *
 * ⚠️ Dos comprobaciones, no una: que la persona exista en Clerk **y** que esté en el
 * workspace. Resolver sólo lo primero metería en un rol a alguien de otra organización;
 * resolver sólo lo segundo obligaría a escribir ids opacos.
 *
 * ⚠️ Y un email que Clerk no conoce devuelve `null`, nunca un id inventado: crear una
 * membresía para alguien que no está es fabricar un sujeto con permisos.
 */
async function resolverPersona(persona: string, workspaceId: string): Promise<string | null> {
  const esMiembro = async (userId: string): Promise<string | null> => {
    const { data } = await supabaseAdmin.from('workspace_members')
      .select('user_id').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
    return (data?.user_id as string) ?? null;
  };

  if (persona.startsWith('user_')) return esMiembro(persona);

  const key = process.env.CLERK_SECRET_KEY;
  if (!key) return null;
  const r = await fetch(
    `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(persona)}&limit=2`,
    { headers: { authorization: `Bearer ${key}` } },
  ).catch(() => null);
  if (!r?.ok) return null;
  const body = await r.json().catch(() => null) as Array<{ id: string }> | null;
  // ⚠️ Más de uno con el mismo email no debería pasar, y si pasa **no se elige**: meter
  // en un rol a la persona equivocada es el peor fallo de este plano.
  if (!Array.isArray(body) || body.length !== 1) return null;
  return esMiembro(body[0]!.id);
}

async function concesion(
  s: Concesion,
  principal: PrincipalRef,
  workspaceId: string,
): Promise<ResultadoGobernanza> {
  const securableId = await resolverSecurable(s.securable.kind, s.securable.nombre, workspaceId);
  if (!securableId) {
    return falla(
      `no se encontró ${s.securable.kind} «${s.securable.nombre}» en este workspace. ` +
      'Si hay varios con ese nombre, cualifícalo (`catalogo.schema`).',
    );
  }

  // ① el vocabulario
  for (const p of s.privilegios) {
    try { assertGrantable(p, s.securable.kind); }
    catch (e) { return falla((e as Error).message); }
  }

  // ② la autoridad, sobre la cadena del OBJETO
  let chain: SecurableRef[];
  try { chain = await resolveSecurableChain(s.securable.kind, securableId); }
  catch (e) { return falla((e as Error).message); }
  if (chain[0]?.id !== workspaceId) return falla('ese objeto no es de este workspace.');

  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  for (const p of s.privilegios) {
    const d = decideGrantAuthority(chain, grants, p);
    if (!d.allowed) return falla(d.reason ?? `no puedes conceder ${p}.`);
  }

  // ③ el destino que no arrastra
  let dedicado: Awaited<ReturnType<typeof ensureDedicatedCatalogRole>>;
  try { dedicado = await ensureDedicatedCatalogRole(workspaceId, s.rol, principal.id); }
  catch (e) { return falla((e as Error).message); }

  const filas: Array<Record<string, unknown>> = [];
  for (const p of s.privilegios) {
    if (s.tipo === 'grant') {
      const { error } = await supabaseAdmin.from('privilege_grants').insert({
        catalog_role_id: dedicado.catalogRoleId, privilege: p,
        securable_kind: s.securable.kind, securable_id: securableId,
        workspace_id: workspaceId, created_by: principal.id,
      });
      if (error && !error.message.includes('duplicate') && error.code !== '23505') {
        if (error.message.includes('uq_privilege_grants_ownership')) {
          return falla(`este ${s.securable.kind} ya tiene dueño — la propiedad es EXCLUSIVA.`);
        }
        return falla(error.message);
      }
    } else {
      const { error } = await supabaseAdmin.from('privilege_grants').delete()
        .eq('catalog_role_id', dedicado.catalogRoleId).eq('privilege', p)
        .eq('securable_kind', s.securable.kind).eq('securable_id', securableId);
      if (error) return falla(error.message);
    }
    filas.push({
      privilege: p, on: `${s.securable.kind}:${s.securable.nombre}`,
      role: s.rol, via: dedicado.catalogRoleName, action: s.tipo,
    });
  }

  return { ok: true, filas, sentencia: s.tipo };
}
