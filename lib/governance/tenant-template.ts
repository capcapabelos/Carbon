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
    nombre: 'maintenance',
    descripcion: 'Compactar, expirar snapshots y limpiar. NO crea ni suelta tablas.',
    //
    // ── ⚠️ LA VERDAD INCÓMODA DE ESTE ROL ──────────────────────────────────
    //
    // **No existe un privilegio que signifique «reescribir ficheros sin cambiar
    // el dato lógico».** El más pequeño que sirve para compactar es
    // `TABLE_WRITE_DATA`, que es exactamente el mismo que necesita un
    // `DELETE FROM`. Y no es una carencia de nuestro vocabulario: **ni Iceberg ni
    // Lakekeeper lo distinguen**, porque mecánicamente compactar y reescribir
    // datos SON la misma capacidad — se escriben ficheros nuevos y se commitea un
    // snapshot que reemplaza a los viejos.
    //
    // Inventar aquí un `TABLE_MAINTAIN` que declaramos nosotros y **no aplica
    // nadie** sería una capa hueca: el permiso se leería como una frontera y no
    // lo sería. Así que se declara lo que de verdad hace falta, y la limitación
    // se dice en voz alta en vez de disfrazarse.
    //
    // ── LO QUE SÍ SE GANA, Y NO ES POCO ────────────────────────────────────
    //
    // Este rol es **genuinamente más pequeño que `writer`**: `writer` lleva
    // `CATALOG_MANAGE_CONTENT`, que implica `TABLE_CREATE` y `TABLE_DROP`. El
    // mantenimiento **no crea ni suelta tablas jamás**, así que no los lleva.
    //
    //   writer       → puede SOLTAR una tabla
    //   maintenance  → no puede. Puede vaciarla, que es malo, pero deja el objeto
    //                  y su historial de snapshots — o sea, deja rastro y deja
    //                  algo que recuperar.
    //
    // ⇒ La frontera real del mantenimiento **no vive en el privilegio: vive en la
    // IDENTIDAD** (`lakekeeper-spark-maintenance`, auditable por separado), en el
    // tipo de asiento del ledger, y en las `snapshot_properties` que marcan la
    // operación. Tres capas que sí existen, en vez de una que no.
    grants: [
      // Navegar: hay que encontrar las tablas que mantener.
      { privilegio: 'SCHEMA_LIST', sobre: { en: 'workspace' } },
      { privilegio: 'SCHEMA_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'TABLE_LIST', sobre: { en: 'workspace' } },
      // Leer: `rewrite_data_files` lee los ficheros pequeños para reescribirlos.
      { privilegio: 'TABLE_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'TABLE_READ_DATA', sobre: { en: 'workspace' } },
      // Escribir: los ficheros compactados y el snapshot que los publica.
      { privilegio: 'TABLE_WRITE_DATA', sobre: { en: 'workspace' } },
      // Y las propiedades del snapshot — que es DONDE se firma la operación, y
      // por tanto lo que hace verificable el asiento del ledger (`ratify`).
      { privilegio: 'TABLE_WRITE_PROPERTIES', sobre: { en: 'workspace' } },
      // ⛔ NO lleva `TABLE_CREATE` ni `TABLE_DROP` ni `SCHEMA_*` de escritura.
    ],
  },
  {
    nombre: 'dml-writer',
    descripcion: 'Escribir DATOS en tablas que ya existen. NO crea, NO suelta, NO lee.',
    //
    // ── ⭐ W0 · POR QUÉ UN ROL DE DOS LÍNEAS Y NO UNO COMPLETO ──────────────
    //
    // El SQL Editor necesita **leer todo y además escribir datos**. Eso ya se
    // sabe expresar: `reader` existe, está probado y es explícito. Duplicar sus
    // siete grants aquí para añadirle dos sería crear un segundo sitio donde
    // mantener la misma lista — y el día que discrepen, ganaría el equivocado.
    //
    // ⇒ Este rol lleva **sólo el delta**, y se COMPONE (`['reader','dml-writer']`),
    // igual que `catalog-profilers` compone `catalog-browser` + `reader-default-schema`.
    //
    // ── LO QUE DELIBERADAMENTE NO LLEVA ────────────────────────────────────
    //
    // Ni `TABLE_CREATE` ni `TABLE_DROP`, y no por prudencia genérica:
    //
    //   · **`TABLE_DROP`** — un editor SQL es la superficie donde más fácil es
    //     escribir `DROP TABLE` por accidente. Sin el privilegio, el peor caso es
    //     vaciar una tabla (malo, pero deja el objeto y su historial de snapshots:
    //     hay rastro y hay algo que recuperar). Es la misma frontera que sostiene
    //     `maintenance`, y por la misma razón.
    //   · ~~**`TABLE_CREATE`**~~ — **entró con W4·2 (2026-08-10)**, y el porqué de su
    //     ausencia es justo el porqué de su llegada. Decía: *«el `CREATE TABLE` del
    //     editor no lo hace el motor, lo materializa LA CARA; dárselo abriría un
    //     segundo camino de creación que se saltaría el registro, y la deriva
    //     Index↔físico es exactamente lo que produce ese segundo camino»*.
    //
    //     ⭐ **La cara ya materializa** (`table-materialise.ts`): al recibir el
    //     `createTable` da de alta el dataset en Index y sólo entonces reenvía, con
    //     el nombre físico que ella misma acuñó. ⇒ **No hay segundo camino: hay uno,
    //     y empieza en Index.** El privilegio dejó de ser la política y pasó a ser el
    //     CONDUCTO — que es la formulación que este repo ya usa: *privilegio al
    //     conducto, política al objeto*.
    //
    //     ⚠️ Y el conducto se cierra por el otro extremo: al puente sólo se llega con
    //     un JWT firmado con `BRIDGE_JWT_SECRET`, que sólo tiene la aplicación. Sin
    //     eso, esto sí sería un agujero — se podría crear saltándose la puerta. Es la
    //     misma dependencia que ya tiene toda la escritura, y sigue en la lista de
    //     secretos por rotar.
    //
    //   · **`TABLE_DROP` sigue fuera**, y su argumento NO ha cambiado: crear de más
    //     deja una tabla que sobra —contable y borrable—; soltar de menos no deja
    //     nada. No son simétricos y por eso no entran juntos.
    grants: [
      { privilegio: 'TABLE_WRITE_DATA', sobre: { en: 'workspace' } },
      // Y las propiedades del snapshot, que es DONDE se firma la operación
      // (`carbon.operation-id`) y por tanto lo que hace verificable el asiento del
      // ledger. Sin esto el DML escribiría, pero `ratify` no podría atribuirlo —
      // que es el agujero que W viene a cerrar.
      { privilegio: 'TABLE_WRITE_PROPERTIES', sobre: { en: 'workspace' } },
      // ⭐ W4 · crear. La política de QUÉ se crea y con qué coordenada la aplica la
      // cara antes de reenviar; esto es sólo el permiso del conducto para hacerlo.
      { privilegio: 'TABLE_CREATE', sobre: { en: 'workspace' } },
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
    //
    // ⭐ **Cada motor con SU identidad, y no es burocracia.** `catalog-principal.ts`
    // lo dice sin rodeos: *«el `client_id` de Keycloak ES el `principal_id`»*. Así
    // que la credencial que se le da a un motor **decide quién es** para el
    // catálogo — y prestarle la de otro no es un atajo, es falsificar la
    // auditoría. Darle a Spark la del `warehouse-writer` le regalaría escritura
    // que no necesita; darle la de `lakekeeper-operator` (la que lleva la cara)
    // le regalaría `MANAGE_ACCESS`.
    //
    // ⚠️ `lakekeeper-duck-server` sigue aquí porque DuckDB **todavía sirve el SQL
    // Editor**. Sale de esta lista el día que se suprima, no antes: quitarlo hoy
    // deja el editor sin `TABLE_READ` y el fallo aparece en producto.
    principals: ['lakekeeper-duck-server', 'lakekeeper-spark'],
    roles: ['reader'],
  },
  {
    nombre: 'etl-engines',
    descripcion: 'Los motores que PRODUCEN dato: pipelines, transformaciones, ML.',
    // Separado de `query-engines` porque leer y escribir son riesgos distintos, y
    // separado de `warehouse-writer` porque la ingesta y el ETL fallan distinto:
    // cuando algo escriba mal, el registro tiene que decir CUÁL de los dos fue.
    principals: ['lakekeeper-spark-etl'],
    roles: ['writer'],
  },
  {
    nombre: 'maintenance',
    descripcion: 'El mantenimiento del lakehouse: compactar, expirar, limpiar.',
    // ⭐ Identidad propia, y ésa es la frontera de verdad: el privilegio no puede
    // distinguir compactar de borrar (ver el rol `maintenance`), pero la
    // IDENTIDAD sí — un `access_event` de este principal es mantenimiento por
    // construcción, y cualquier otra cosa que haga destaca.
    principals: ['lakekeeper-spark-maintenance'],
    roles: ['maintenance'],
  },
  {
    nombre: 'sql-editor',
    descripcion: 'El SQL Editor por el puente: lee todo y escribe DATOS. No crea ni suelta tablas.',
    //
    // ── ⭐⭐ W0 · POR QUÉ UNA IDENTIDAD NUEVA Y NO UNA DE LAS QUE YA HAY ────
    //
    // Se descartaron las tres alternativas, y cada una por un motivo distinto:
    //
    //   · **`lakekeeper-spark`** (el que usa hoy el puente para leer) — darle
    //     escritura ROMPE el gate `s5-0-principals-gate.ts`, que afirma
    //     literalmente *«lakekeeper-spark NO puede escribir»*. Y no es una
    //     formalidad: **S2/S4 lo usan como control negativo**, así que si pudiera
    //     escribir, esos gates pasarían a medir otra cosa sin que nadie lo note.
    //   · **`lakekeeper-spark-etl`** — lleva `CATALOG_MANAGE_CONTENT`, que implica
    //     `TABLE_DROP` y `TABLE_CREATE`. Un editor SQL con permiso para soltar
    //     cualquier tabla del inquilino es exactamente lo que no se quiere.
    //   · **`lakekeeper-spark-maintenance`** — tiene el conjunto de privilegios
    //     casi exacto, y aun así NO sirve: su propio comentario dice que la
    //     frontera del mantenimiento *«no vive en el privilegio: vive en la
    //     IDENTIDAD»*. Reusarla para el editor destruiría esa frontera y dejaría
    //     un `access_event` de mantenimiento indistinguible de un DML de usuario.
    //
    // ⇒ Identidad propia, por la misma razón que la tiene el mantenimiento: para
    // que el registro pueda decir QUIÉN fue. Un `DELETE` del editor y una
    // compactación no pueden parecer lo mismo en la auditoría.
    //
    // ⚠️ Y un efecto que hay que ver venir: a partir de aquí **el editor puede
    // destruir datos** (`DELETE`, `UPDATE`). El cerrojo sigue siendo que el
    // destino se DECLARA (`opts.writeTarget`) y no se parsea del SQL — ver
    // `runQuery` en junction.ts. Ese cerrojo deja de ser una comodidad y pasa a
    // ser lo que impide que una query toque una tabla que nadie autorizó.
    principals: ['lakekeeper-spark-editor'],
    roles: ['reader', 'dml-writer'],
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
