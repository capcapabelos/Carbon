// ═══════════════════════════════════════════════════════════════════
// lib/governance/management-api.ts
//
// C4 · EL REGISTRO DE LA API DE CONTROL — la forma calcada de la Management API
// de Apache Polaris, adaptada a nuestros securables.
//
// ── POR QUÉ DOS APIS Y NO UNA ──────────────────────────────────────
// Polaris separa la API de DATOS (Iceberg REST) de la de CONTROL (Management
// API), y las dos son OpenAPI. Nosotros teníamos la primera desde C5 y la
// segunda no existía: el plano de control de Index era Next, es decir **una API
// propietaria** — que es exactamente lo que el invariante nº5 prohíbe:
//
//     «La superficie de Index es una SPEC ABIERTA, nunca una API propietaria.
//      Index puede ser el punto único PORQUE habla Iceberg REST; el día que
//      hable sólo lo suyo, es lock-in con otro nombre.»
//
// ── LA SEPARACIÓN, COMO INVARIANTE ─────────────────────────────────
//   · la API de DATOS nunca muta gobernanza;
//   · la API de CONTROL nunca sirve datos.
// No es estética: son dos superficies con perfiles de riesgo, de latencia y de
// auditoría distintos. Mezclarlas es cómo un `GET` acaba pudiendo conceder un
// permiso.
//
// ── ⭐ EL REGISTRO ES LA FUENTE ÚNICA ──────────────────────────────
// De esta tabla salen TRES cosas: el enrutado, la autorización y **el documento
// OpenAPI**. Generar la spec desde lo mismo que enruta es lo que impide que la
// documentación mienta — el modo de fallo clásico de toda API de control.
// ═══════════════════════════════════════════════════════════════════

import type { Privilege } from './privilege';

export type ManagementVerb = 'list' | 'create' | 'delete';

export interface ResourceSpec {
  /** Segmento de la ruta: `/api/management/v1/<path>`. */
  path: string;
  /** Tabla que respalda el recurso. Sólo estas son alcanzables. */
  table: string;
  /** Descripción para la spec. */
  summary: string;
  /** Columnas que se DEVUELVEN. Lista blanca: nada fuera de aquí sale. */
  read: readonly string[];
  /** Columnas que se ACEPTAN al crear. Lista blanca: nada fuera entra. */
  write: readonly string[];
  /** Columnas que forman la identidad al borrar. */
  key: readonly string[];
  /** Privilegio exigido por verbo. Sin entrada = verbo no soportado. */
  requires: Partial<Record<ManagementVerb, Privilege>>;
}

/**
 * Los recursos del plano de control.
 *
 * `WORKSPACE_MANAGE_ACCESS` gobierna la cadena de roles y los permisos —
 * **quién puede conceder** — y es deliberadamente distinto de
 * `WORKSPACE_MANAGE_CONTENT`, que gobierna el dato. Es el mismo corte que hace
 * Polaris entre `CATALOG_MANAGE_ACCESS` y `CATALOG_MANAGE_CONTENT`, y el que
 * impide que quien administra tablas pueda además repartirse permisos.
 */
export const MANAGEMENT_RESOURCES: readonly ResourceSpec[] = [
  {
    path: 'principal-roles',
    table: 'principal_roles',
    summary: 'Equipos o funciones a los que se asignan principals.',
    read: ['id', 'name', 'description', 'created_at'],
    write: ['name', 'description'],
    key: ['id'],
    // ⭐ LISTAR también exige MANAGE_ACCESS, no READ_PROPERTIES: **el grafo de
    // permisos es tan sensible como el dato que protege.** Quien puede leer una
    // tabla no tiene por qué poder enumerar quién más puede leerla — eso es un
    // mapa de por dónde atacar. Se lee sólo si se administra.
    requires: { list: 'WORKSPACE_MANAGE_ACCESS', create: 'WORKSPACE_MANAGE_ACCESS', delete: 'WORKSPACE_MANAGE_ACCESS' },
  },
  {
    path: 'principal-role-members',
    table: 'principal_role_members',
    summary: 'Qué principals pertenecen a qué principal role.',
    read: ['principal_role_id', 'principal_kind', 'principal_id', 'created_at'],
    write: ['principal_role_id', 'principal_kind', 'principal_id'],
    key: ['principal_role_id', 'principal_kind', 'principal_id'],
    // ⭐ LISTAR también exige MANAGE_ACCESS, no READ_PROPERTIES: **el grafo de
    // permisos es tan sensible como el dato que protege.** Quien puede leer una
    // tabla no tiene por qué poder enumerar quién más puede leerla — eso es un
    // mapa de por dónde atacar. Se lee sólo si se administra.
    requires: { list: 'WORKSPACE_MANAGE_ACCESS', create: 'WORKSPACE_MANAGE_ACCESS', delete: 'WORKSPACE_MANAGE_ACCESS' },
  },
  {
    path: 'catalog-roles',
    table: 'catalog_roles',
    summary: 'Paquetes de permisos que se prestan a uno o varios principal roles.',
    read: ['id', 'name', 'description', 'created_at'],
    write: ['name', 'description'],
    key: ['id'],
    // ⭐ LISTAR también exige MANAGE_ACCESS, no READ_PROPERTIES: **el grafo de
    // permisos es tan sensible como el dato que protege.** Quien puede leer una
    // tabla no tiene por qué poder enumerar quién más puede leerla — eso es un
    // mapa de por dónde atacar. Se lee sólo si se administra.
    requires: { list: 'WORKSPACE_MANAGE_ACCESS', create: 'WORKSPACE_MANAGE_ACCESS', delete: 'WORKSPACE_MANAGE_ACCESS' },
  },
  {
    path: 'catalog-role-bindings',
    table: 'catalog_role_bindings',
    summary: 'El eslabón N:M entre principal roles y catalog roles.',
    read: ['principal_role_id', 'catalog_role_id', 'created_at'],
    write: ['principal_role_id', 'catalog_role_id'],
    key: ['principal_role_id', 'catalog_role_id'],
    // ⭐ LISTAR también exige MANAGE_ACCESS, no READ_PROPERTIES: **el grafo de
    // permisos es tan sensible como el dato que protege.** Quien puede leer una
    // tabla no tiene por qué poder enumerar quién más puede leerla — eso es un
    // mapa de por dónde atacar. Se lee sólo si se administra.
    requires: { list: 'WORKSPACE_MANAGE_ACCESS', create: 'WORKSPACE_MANAGE_ACCESS', delete: 'WORKSPACE_MANAGE_ACCESS' },
  },
  {
    path: 'grants',
    table: 'privilege_grants',
    summary: 'Privilegio concedido a un catalog role sobre un securable.',
    read: ['catalog_role_id', 'privilege', 'securable_kind', 'securable_id', 'created_at'],
    write: ['catalog_role_id', 'privilege', 'securable_kind', 'securable_id'],
    key: ['catalog_role_id', 'privilege', 'securable_kind', 'securable_id'],
    // ⭐ LISTAR también exige MANAGE_ACCESS, no READ_PROPERTIES: **el grafo de
    // permisos es tan sensible como el dato que protege.** Quien puede leer una
    // tabla no tiene por qué poder enumerar quién más puede leerla — eso es un
    // mapa de por dónde atacar. Se lee sólo si se administra.
    requires: { list: 'WORKSPACE_MANAGE_ACCESS', create: 'WORKSPACE_MANAGE_ACCESS', delete: 'WORKSPACE_MANAGE_ACCESS' },
  },
  {
    path: 'policies',
    table: 'policies',
    summary: 'Políticas tipadas (retención, compactación, egress, tier…).',
    read: ['id', 'name', 'description', 'type', 'content', 'enabled', 'created_at'],
    write: ['name', 'description', 'type', 'content', 'enabled'],
    key: ['id'],
    // Gobernar políticas NO es gobernar permisos: se separa a propósito.
    requires: { list: 'POLICY_LIST', create: 'POLICY_CREATE', delete: 'POLICY_DROP' },
  },
  {
    path: 'policy-attachments',
    table: 'policy_attachments',
    summary: 'Dónde rige cada política (workspace · catalog · schema · dataset).',
    read: ['policy_id', 'securable_kind', 'securable_id', 'policy_type', 'created_at'],
    write: ['policy_id', 'securable_kind', 'securable_id'],
    key: ['policy_id', 'securable_kind', 'securable_id'],
    requires: { list: 'POLICY_LIST', create: 'POLICY_WRITE', delete: 'POLICY_WRITE' },
  },
  {
    path: 'usage',
    table: 'usage_daily',
    summary: 'Proyección de uso (C2). Sólo lectura: un hecho no se edita.',
    read: ['securable_kind', 'securable_id', 'day', 'operation', 'actor_kind', 'surface',
           'events', 'ok_count', 'denied_count', 'rows_sum', 'p95_duration_ms', 'distinct_actors'],
    write: [],
    key: [],
    // Sin `create` ni `delete` a propósito: el uso se PROYECTA, no se autora.
    requires: { list: 'WORKSPACE_READ_PROPERTIES' },
  },
] as const;

export function findResource(path: string): ResourceSpec | null {
  return MANAGEMENT_RESOURCES.find((r) => r.path === path) ?? null;
}

/** Método HTTP → verbo del plano de control. */
export function verbFor(method: string): ManagementVerb | null {
  switch (method.toUpperCase()) {
    case 'GET': return 'list';
    case 'POST': return 'create';
    case 'DELETE': return 'delete';
    default: return null;
  }
}

/**
 * Filtra un cuerpo a las columnas ESCRIBIBLES del recurso.
 *
 * Lista blanca y no lista negra: con una negra, cada columna nueva de la tabla
 * nace escribible desde fuera y nadie se entera. Aquí, lo que no se declara no
 * entra — incluidos `workspace_id` y todo lo que estampan los triggers de
 * tenencia, que **jamás** debe venir del llamante.
 */
export function pickWritable(spec: ResourceSpec, body: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!body || typeof body !== 'object') return out;
  for (const col of spec.write) {
    const v = (body as Record<string, unknown>)[col];
    if (v !== undefined) out[col] = v;
  }
  return out;
}

// ── El documento OpenAPI, generado desde el MISMO registro ──────────

/**
 * ⭐ La spec se GENERA, no se escribe.
 *
 * Una API de control con su OpenAPI mantenido a mano diverge del código en la
 * primera prisa, y a partir de ahí la documentación miente con aspecto de
 * verdad. Generándola desde el registro que enruta y autoriza, **no puede**
 * describir algo que no exista ni omitir algo que sí.
 */
export function managementOpenApi(): Record<string, unknown> {
  const paths: Record<string, unknown> = {};

  for (const r of MANAGEMENT_RESOURCES) {
    const item: Record<string, unknown> = {};
    const respuesta = (desc: string) => ({
      description: desc,
      content: { 'application/json': { schema: { type: 'object' } } },
    });
    const seguridad = [{ oauth2: [] as string[] }];

    if (r.requires.list) {
      item.get = {
        summary: r.summary,
        description: `Requiere \`${r.requires.list}\`.`,
        security: seguridad,
        responses: { '200': respuesta('Colección'), '403': respuesta('Sin privilegio') },
      };
    }
    if (r.requires.create) {
      item.post = {
        summary: `Crear en ${r.path}`,
        description: `Requiere \`${r.requires.create}\`. Campos aceptados: ${r.write.join(', ')}.`,
        security: seguridad,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: Object.fromEntries(r.write.map((c) => [c, {}])),
              },
            },
          },
        },
        responses: { '201': respuesta('Creado'), '403': respuesta('Sin privilegio') },
      };
    }
    if (r.requires.delete) {
      item.delete = {
        summary: `Borrar de ${r.path}`,
        description: `Requiere \`${r.requires.delete}\`. Clave: ${r.key.join(' + ')} (por query).`,
        security: seguridad,
        responses: { '204': respuesta('Borrado'), '403': respuesta('Sin privilegio') },
      };
    }
    paths[`/api/management/v1/${r.path}`] = item;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Index Catalog · Management API',
      version: '1',
      description:
        'El plano de CONTROL del Index Catalog: roles, permisos, políticas y uso. ' +
        'La forma está calcada de la Management API de Apache Polaris. ' +
        'El plano de DATOS es la cara Iceberg REST en /api/iceberg/v1 — y las dos ' +
        'superficies están separadas a propósito: la de datos nunca muta gobernanza, ' +
        'la de control nunca sirve datos.',
    },
    components: {
      securitySchemes: {
        oauth2: {
          type: 'oauth2',
          description: 'Los MISMOS tokens que la cara de datos: Keycloak, client_credentials.',
          flows: { clientCredentials: { tokenUrl: process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '', scopes: {} } },
        },
      },
    },
    security: [{ oauth2: [] }],
    paths,
  };
}
