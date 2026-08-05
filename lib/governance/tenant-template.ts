// ═══════════════════════════════════════════════════════════════════
// lib/governance/tenant-template.ts
//
// ⭐ **LA PLANTILLA DE UN INQUILINO** — qué roles y qué permisos recibe toda
// organización al darse de alta.
// Approach: docs/architecture/storage-tenancy-approach.md · AWS SaaS Lens
//
// ── POR QUÉ ES UNA PLANTILLA Y NO UN SCRIPT ────────────────────────
// AWS lo dice sin rodeos en su guía de onboarding: los artefactos de un
// inquilino salen de **plantillas**, no se escriben a mano por cliente. Hasta
// ahora esta declaración vivía dentro de `c5-grants-seed.ts`, que es un script
// de operación — es decir, la regla de quién puede qué sólo existía si alguien
// la ejecutaba a mano. Aquí es un módulo, y lo usan los dos: el script y el
// flujo de alta.
//
// ── LO QUE SE GANA, Y NO ES ORDEN ──────────────────────────────────
// Que una organización nueva **nazca con sus permisos**. El síntoma de no
// tenerlo se midió el 2026-08-05: el escritor recibió `no-privilege:
// TABLE_WRITE_DATA` al escribir en la organización piloto — correcto por parte
// de la puerta, y aun así un fallo, porque nadie había sembrado su cadena.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { isGrantableOn, isPrivilege, type Privilege } from './privilege';
import type { SecurableKind } from './policy';

/** Dónde se concede un permiso, dicho por NOMBRE y no por id. */
export type Alcance =
  | { en: 'workspace' }
  | { en: 'catalog'; nombre: string }
  | { en: 'schema'; catalogo: string; nombre: string };

export interface RolDeCatalogo {
  nombre: string;
  descripcion: string;
  grants: readonly { privilegio: Privilege; sobre: Alcance }[];
}

export interface RolDePrincipal {
  nombre: string;
  descripcion: string;
  /** `client_id` de Keycloak — el mismo que viaja en el `azp` del token. */
  principals: readonly string[];
  roles: readonly string[];
}

/**
 * Los paquetes de permisos.
 *
 * `CATALOG_MANAGE_CONTENT` es un agregado a propósito: implica crear/soltar
 * schemas y tablas, la metadata completa y **leer y escribir el dato**. Para el
 * escritor es exactamente su trabajo, y decirlo con un grant en vez de con doce
 * hace que la intención se lea de un vistazo.
 *
 * El lector, en cambio, se declara **explícito y mínimo**: usar
 * `*_FULL_METADATA` le daría `WRITE_PROPERTIES` de regalo, que no necesita.
 */
export const ROLES_DE_CATALOGO: readonly RolDeCatalogo[] = [
  {
    nombre: 'writer',
    descripcion: 'Crear, soltar y commitear tablas. El trabajo del warehouse-writer.',
    grants: [{ privilegio: 'CATALOG_MANAGE_CONTENT', sobre: { en: 'workspace' } }],
  },
  {
    nombre: 'reader',
    descripcion: 'Leer metadata y datos de todo el workspace. Nada de escritura.',
    grants: [
      { privilegio: 'SCHEMA_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'SCHEMA_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'TABLE_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'TABLE_READ_PROPERTIES', sobre: { en: 'workspace' } },
      // ⭐ Separado a propósito de los de metadata: leer FILAS es otro permiso.
      { privilegio: 'TABLE_READ_DATA', sobre: { en: 'workspace' } },
      { privilegio: 'VIEW_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'VIEW_READ_PROPERTIES', sobre: { en: 'workspace' } },
    ],
  },
  {
    nombre: 'catalog-browser',
    descripcion: 'Recorrer el catálogo: listar schemas y tablas. NO abre ninguna.',
    grants: [
      { privilegio: 'SCHEMA_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'SCHEMA_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'TABLE_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'VIEW_LIST', sobre: { en: 'workspace' } },
    ],
  },
  {
    nombre: 'reader-default-schema',
    descripcion: 'Leer las tablas del schema `default`. El schema `test` queda fuera.',
    grants: [
      { privilegio: 'TABLE_READ_PROPERTIES', sobre: { en: 'schema', catalogo: 'main', nombre: 'default' } },
      { privilegio: 'TABLE_READ_DATA', sobre: { en: 'schema', catalogo: 'main', nombre: 'default' } },
      { privilegio: 'VIEW_READ_PROPERTIES', sobre: { en: 'schema', catalogo: 'main', nombre: 'default' } },
    ],
  },
  {
    nombre: 'operator',
    descripcion: 'Administrar el warehouse Y los permisos. Humanos y scripts.',
    grants: [
      // ⭐ `MANAGE_ACCESS` (quién puede conceder) va SEPARADO de `MANAGE_CONTENT`
      // (quién puede tocar el dato). Es el corte de Polaris, y el que impide que
      // quien administra tablas pueda además repartirse permisos.
      { privilegio: 'WORKSPACE_MANAGE_ACCESS', sobre: { en: 'workspace' } },
      { privilegio: 'WORKSPACE_MANAGE_CONTENT', sobre: { en: 'workspace' } },
      { privilegio: 'WORKSPACE_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_CREATE', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_DROP', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_FULL_METADATA', sobre: { en: 'workspace' } },
    ],
  },
];

export const ROLES_DE_PRINCIPAL: readonly RolDePrincipal[] = [
  {
    nombre: 'warehouse-writer',
    descripcion: 'El escritor del lakehouse (Railway).',
    principals: ['lakekeeper-warehouse-writer'],
    roles: ['writer'],
  },
  {
    nombre: 'query-engines',
    descripcion: 'Los motores que sirven producto: leen todo, no escriben nada.',
    principals: ['lakekeeper-duck-server'],
    roles: ['reader'],
  },
  {
    nombre: 'catalog-profilers',
    descripcion: 'Perfiladores externos (Trino → OpenMetadata). Listan todo, leen `default`.',
    principals: ['lakekeeper-trino'],
    roles: ['catalog-browser', 'reader-default-schema'],
  },
  {
    nombre: 'operators',
    descripcion: 'Humanos y scripts de operación.',
    principals: ['lakekeeper-operator'],
    roles: ['operator'],
  },
];

export const MARCA_PLANTILLA = 'tenant-template';

export interface SeedResult {
  catalogRoles: number;
  principalRoles: number;
  grants: number;
  /** Alcances declarados que no existen en este workspace — se OMITEN, no fallan. */
  omitidos: string[];
}

/**
 * ⭐ Siembra la plantilla en un workspace. **Idempotente.**
 *
 * Se puede llamar mil veces: los roles se reconcilian por `(workspace, name)` y
 * los grants por su clave primaria. Es lo que permite que el flujo de alta sea
 * un barrido que reintenta, en vez de un paso que hay que acertar a la primera.
 *
 * ⚠️ **Un alcance que no existe se OMITE y se cuenta, no rompe el alta.** Una
 * organización recién creada no tiene el schema `default` hasta que nace su
 * primer dataset; hacer que el alta entera falle por eso dejaría al inquilino a
 * medias por algo que se resuelve solo en el siguiente barrido.
 */
export async function seedTenantGrants(workspaceId: string, createdBy = MARCA_PLANTILLA): Promise<SeedResult> {
  const res: SeedResult = { catalogRoles: 0, principalRoles: 0, grants: 0, omitidos: [] };

  // Los securables, resueltos por NOMBRE: un id a mano en una plantilla es la
  // forma más barata de conceder permisos sobre otra cosa.
  const resolver = async (a: Alcance): Promise<{ kind: SecurableKind; id: string } | null> => {
    if (a.en === 'workspace') return { kind: 'workspace', id: workspaceId };
    if (a.en === 'catalog') {
      const { data } = await supabaseAdmin
        .from('catalogs').select('id').eq('workspace_id', workspaceId).eq('name', a.nombre).maybeSingle();
      return data ? { kind: 'catalog', id: data.id as string } : null;
    }
    const { data: cat } = await supabaseAdmin
      .from('catalogs').select('id').eq('workspace_id', workspaceId).eq('name', a.catalogo).maybeSingle();
    if (!cat) return null;
    const { data } = await supabaseAdmin
      .from('schemas').select('id').eq('catalog_id', cat.id).eq('name', a.nombre).maybeSingle();
    return data ? { kind: 'schema', id: data.id as string } : null;
  };

  const idsDeCatalogo = new Map<string, string>();
  for (const rol of ROLES_DE_CATALOGO) {
    const { data, error } = await supabaseAdmin
      .from('catalog_roles')
      .upsert(
        { workspace_id: workspaceId, name: rol.nombre, description: rol.descripcion, created_by: createdBy },
        { onConflict: 'workspace_id,name' },
      )
      .select('id')
      .maybeSingle();
    if (error || !data) throw new Error(`catalog_roles ${rol.nombre}: ${error?.message ?? 'sin id'}`);
    idsDeCatalogo.set(rol.nombre, data.id as string);
    res.catalogRoles++;

    for (const g of rol.grants) {
      const sec = await resolver(g.sobre);
      if (!sec) { res.omitidos.push(`${rol.nombre}:${g.privilegio}`); continue; }
      // La puerta de escritura de C3: sin esto, `TABLE_CREATE` sobre un dataset
      // entraría en la tabla y no concedería nada — un permiso inerte con
      // aspecto de concedido.
      if (!isPrivilege(g.privilegio) || !isGrantableOn(g.privilegio, sec.kind)) {
        throw new Error(`'${g.privilegio}' no es concedible sobre '${sec.kind}'`);
      }
      const { error: gErr } = await supabaseAdmin.from('privilege_grants').upsert(
        {
          catalog_role_id: data.id,
          privilege: g.privilegio,
          securable_kind: sec.kind,
          securable_id: sec.id,
          workspace_id: workspaceId,
          created_by: createdBy,
        },
        { onConflict: 'catalog_role_id,privilege,securable_kind,securable_id', ignoreDuplicates: true },
      );
      if (gErr) throw new Error(`privilege_grants ${g.privilegio}: ${gErr.message}`);
      res.grants++;
    }
  }

  for (const rol of ROLES_DE_PRINCIPAL) {
    const { data, error } = await supabaseAdmin
      .from('principal_roles')
      .upsert(
        { workspace_id: workspaceId, name: rol.nombre, description: rol.descripcion, created_by: createdBy },
        { onConflict: 'workspace_id,name' },
      )
      .select('id')
      .maybeSingle();
    if (error || !data) throw new Error(`principal_roles ${rol.nombre}: ${error?.message ?? 'sin id'}`);
    res.principalRoles++;

    for (const cliente of rol.principals) {
      await supabaseAdmin.from('principal_role_members').upsert(
        {
          principal_role_id: data.id,
          principal_kind: 'service',
          principal_id: cliente,
          workspace_id: workspaceId,
          created_by: createdBy,
        },
        { onConflict: 'principal_role_id,principal_kind,principal_id', ignoreDuplicates: true },
      );
    }
    for (const nombreCr of rol.roles) {
      const crId = idsDeCatalogo.get(nombreCr);
      if (!crId) throw new Error(`la plantilla referencia un catalog role inexistente: ${nombreCr}`);
      await supabaseAdmin.from('catalog_role_bindings').upsert(
        { principal_role_id: data.id, catalog_role_id: crId, workspace_id: workspaceId, created_by: createdBy },
        { onConflict: 'principal_role_id,catalog_role_id', ignoreDuplicates: true },
      );
    }
  }

  return res;
}
