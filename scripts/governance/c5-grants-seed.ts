#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c5-grants-seed.ts
//
// C5 · Paso ② del runbook — **POBLAR LA CADENA DE C3 ANTES DE ENCENDER**.
// Runbook: docs/runbooks/index-catalog-rest-face.md §1
//
// ── POR QUÉ ESTE PASO NO ES OPCIONAL ───────────────────────────────
// La puerta es **fail-closed**. En cuanto un motor apunte a la cara REST, todo
// lo que no tenga grant explícito deja de funcionar. Poblar la cadena antes es
// la diferencia entre un canario y una caída.
//
// ── ⚠️ POR QUÉ ESTE SCRIPT ESCRIBE EN PG Y NO POR LA API DE CONTROL ──
// El plano de control (C4) exige `WORKSPACE_MANAGE_ACCESS` para conceder. El
// PRIMER grant no puede pasar por la puerta que él mismo abre — es el bootstrap
// del grafo de permisos, y por definición ocurre por debajo. A partir de aquí,
// **todo lo demás sí debe ir por C4**: este script se ejecuta una vez.
//
// ── LAS CUATRO IDENTIDADES (Fase A · warehouse-authorization.md §4) ──
// El `principal_id` es el `client_id` de Keycloak tal cual — que es lo que
// `catalog-principal.ts` saca del `azp` del token. No hay traducción, y por eso
// Fase A no era un prerrequisito burocrático: es la materia prima de esto.
//
// ── ⭐ LA DECISIÓN QUE MÁS IMPORTA DE ESTE FICHERO ──────────────────
//
//   **A `trino` se le concede LISTAR todo el workspace, pero LEER sólo el
//   schema `default`.** El schema `test` queda deliberadamente SIN grant.
//
// Por dos razones, y la segunda es la que la hace obligatoria:
//   · `test` es el schema de desarrollo; el perfilador de OpenMetadata no lo
//     necesita para hacer su trabajo;
//   · ⭐ **sin una tabla sin grant, el canario no puede probar nada.** El gate
//     del paso ④ pide que «una tabla SIN grant devuelva 403» — si todo está
//     concedido, encender la cara sólo cambia una URL. El control negativo es
//     parte del diseño, no un descuido.
//
// Consecuencia que hay que ver venir: **la ingesta de OpenMetadata dejará de
// perfilar las 21 tablas de `main.test`** en cuanto Trino entre por la cara.
// Es el primer efecto real de la gobernanza, y es el que se busca.
//
// ── LO QUE ESTE SCRIPT NO HACE ─────────────────────────────────────
//  · No enciende nada (`ENABLE_INDEX_REST_CATALOG` es de Vercel);
//  · no toca la red (Railway);
//  · no crea identidades (eso fue Fase A, en Keycloak).
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-grants-seed.ts            # plan, sin escribir
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-grants-seed.ts --apply
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-grants-seed.ts --revoke   # rollback del paso ②
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { authorizeCatalogRequest } from '../../lib/governance/catalog-authz';
import { assertGrantable } from '../../lib/governance/privilege-queries';
import type { Privilege } from '../../lib/governance/privilege';

const MARCA = 'c5-grants-seed';

// ── El plan, declarado ─────────────────────────────────────────────

type Alcance =
  | { en: 'workspace' }
  | { en: 'catalog'; nombre: string }
  | { en: 'schema'; catalogo: string; nombre: string };

interface RolDeCatalogo {
  nombre: string;
  descripcion: string;
  grants: readonly { privilegio: Privilege; sobre: Alcance }[];
}

interface RolDePrincipal {
  nombre: string;
  descripcion: string;
  /** `client_id` de Keycloak — el mismo que viaja en el `azp` del token. */
  principals: readonly string[];
  /** Paquetes de permisos que se le prestan. */
  roles: readonly string[];
}

/**
 * Los paquetes de permisos.
 *
 * `CATALOG_MANAGE_CONTENT` es un agregado a propósito: implica crear/soltar
 * schemas y tablas, la metadata completa y **leer y escribir el dato**. Para el
 * escritor es exactamente su trabajo, y expresarlo con un grant en vez de con
 * doce hace que la intención se lea de un vistazo.
 *
 * El lector, en cambio, se declara **explícito y mínimo**: usar
 * `*_FULL_METADATA` le daría `WRITE_PROPERTIES` de regalo, que no necesita.
 */
const ROLES_DE_CATALOGO: readonly RolDeCatalogo[] = [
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
    descripcion: 'Administrar el warehouse Y los permisos. La identidad de los humanos y los scripts.',
    grants: [
      // ⭐ `MANAGE_ACCESS` (quién puede conceder) va SEPARADO de `MANAGE_CONTENT`
      // (quién puede tocar el dato). Es el corte de Polaris, y es el que impide
      // que quien administra tablas pueda además repartirse permisos.
      { privilegio: 'WORKSPACE_MANAGE_ACCESS', sobre: { en: 'workspace' } },
      { privilegio: 'WORKSPACE_MANAGE_CONTENT', sobre: { en: 'workspace' } },
      { privilegio: 'WORKSPACE_READ_PROPERTIES', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_CREATE', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_DROP', sobre: { en: 'workspace' } },
      { privilegio: 'POLICY_FULL_METADATA', sobre: { en: 'workspace' } },
    ],
  },
];

const ROLES_DE_PRINCIPAL: readonly RolDePrincipal[] = [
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

// ── Ejecución ──────────────────────────────────────────────────────

const APPLY = process.argv.includes('--apply');
const REVOKE = process.argv.includes('--revoke');

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C5 · PASO ② · POBLAR LA CADENA DE PRIVILEGIOS ═══\n');

  // El workspace que gobernar: **el que tiene datasets**. Conceder permisos donde
  // no hay nada que gobernar es exactamente la debilidad D2 («se declara y no se
  // aplica») escrita a mano.
  const ws = await c.query(`
    select d.workspace_id id, w.name, count(*)::int datasets
      from datasets d join workspaces w on w.id = d.workspace_id
     group by 1,2 order by 3 desc`);
  if (ws.rowCount === 0) { console.log('(no hay datasets: nada que gobernar)'); await c.end(); return; }
  console.log('Workspaces con datasets:');
  for (const r of ws.rows) console.log(`   · ${r.name}  ${r.id}  (${r.datasets} datasets)`);
  console.log('');

  if (REVOKE) {
    if (!APPLY) {
      console.log('— MODO PLAN —  añade `--apply` para borrar de verdad.\n');
    }
    const nombresP = ROLES_DE_PRINCIPAL.map((r) => r.nombre);
    const nombresC = ROLES_DE_CATALOGO.map((r) => r.nombre);
    const cuenta = await c.query(
      `select (select count(*)::int from principal_roles where name = any($1) and created_by = $3) pr,
              (select count(*)::int from catalog_roles   where name = any($2) and created_by = $3) cr,
              (select count(*)::int from privilege_grants where created_by = $3) g`,
      [nombresP, nombresC, MARCA]);
    console.log(`   a borrar: ${cuenta.rows[0].pr} principal roles · ${cuenta.rows[0].cr} catalog roles · ${cuenta.rows[0].g} grants`);
    if (APPLY) {
      // El CASCADE de las FKs se lleva miembros, bindings y grants.
      await c.query(`delete from principal_roles where name = any($1) and created_by = $2`, [nombresP, MARCA]);
      await c.query(`delete from catalog_roles   where name = any($1) and created_by = $2`, [nombresC, MARCA]);
      console.log('   ✅ revocado');
    }
    await c.end();
    return;
  }

  if (!APPLY) console.log('— MODO PLAN —  no se escribe nada. Añade `--apply` para sembrar.\n');

  for (const w of ws.rows) {
    const wsId = w.id as string;
    console.log(`\n══ workspace ${w.name} (${wsId}) ══`);

    // Resolver los securables por NOMBRE, no por id pineado: un id a mano en un
    // script es la forma más barata de conceder permisos sobre otra cosa.
    const resolver = async (a: Alcance): Promise<{ kind: string; id: string; etiqueta: string } | null> => {
      if (a.en === 'workspace') return { kind: 'workspace', id: wsId, etiqueta: 'workspace' };
      if (a.en === 'catalog') {
        const r = await c.query(`select id from catalogs where workspace_id = $1 and name = $2`, [wsId, a.nombre]);
        return r.rowCount ? { kind: 'catalog', id: r.rows[0].id, etiqueta: `catalog ${a.nombre}` } : null;
      }
      const r = await c.query(
        `select s.id from schemas s join catalogs c on c.id = s.catalog_id
          where c.workspace_id = $1 and c.name = $2 and s.name = $3`, [wsId, a.catalogo, a.nombre]);
      return r.rowCount ? { kind: 'schema', id: r.rows[0].id, etiqueta: `schema ${a.catalogo}.${a.nombre}` } : null;
    };

    // ── Los paquetes de permisos ───────────────────────────────────
    const idsDeRolDeCatalogo = new Map<string, string>();
    for (const rol of ROLES_DE_CATALOGO) {
      let crId = '(plan)';
      if (APPLY) {
        const r = await c.query(
          `insert into catalog_roles (workspace_id, name, description, created_by)
           values ($1,$2,$3,$4)
           on conflict (workspace_id, name) do update set description = excluded.description
           returning id`,
          [wsId, rol.nombre, rol.descripcion, MARCA]);
        crId = r.rows[0].id;
      }
      idsDeRolDeCatalogo.set(rol.nombre, crId);
      console.log(`\n   catalog role · ${rol.nombre}`);

      for (const g of rol.grants) {
        const sec = await resolver(g.sobre);
        if (!sec) { ko(`${g.privilegio} — securable inexistente`, JSON.stringify(g.sobre)); continue; }
        // ⭐ La puerta de escritura de C3: sin esto, `TABLE_CREATE` sobre un
        // dataset entraría en la tabla y no concedería nada. Un permiso inerte
        // que parece concedido es peor que no tenerlo.
        try {
          assertGrantable(g.privilegio, sec.kind as never);
        } catch (e) {
          ko(`${g.privilegio} no es concedible sobre ${sec.kind}`, (e as Error).message);
          continue;
        }
        if (APPLY) {
          await c.query(
            `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
             values ($1,$2,$3,$4,$5,$6) on conflict do nothing`,
            [crId, g.privilegio, sec.kind, sec.id, wsId, MARCA]);
        }
        ok(`${g.privilegio.padEnd(26)} sobre ${sec.etiqueta}`);
      }
    }

    // ── Los equipos y sus miembros ─────────────────────────────────
    for (const rol of ROLES_DE_PRINCIPAL) {
      console.log(`\n   principal role · ${rol.nombre}`);
      let prId = '(plan)';
      if (APPLY) {
        const r = await c.query(
          `insert into principal_roles (workspace_id, name, description, created_by)
           values ($1,$2,$3,$4)
           on conflict (workspace_id, name) do update set description = excluded.description
           returning id`,
          [wsId, rol.nombre, rol.descripcion, MARCA]);
        prId = r.rows[0].id;
      }
      for (const p of rol.principals) {
        if (APPLY) {
          await c.query(
            `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
             values ($1,'service',$2,$3,$4) on conflict do nothing`,
            [prId, p, wsId, MARCA]);
        }
        ok(`miembro service:${p}`);
      }
      for (const nombreCr of rol.roles) {
        const crId = idsDeRolDeCatalogo.get(nombreCr);
        if (!crId) { ko(`el catalog role ${nombreCr} no existe`); continue; }
        if (APPLY) {
          await c.query(
            `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
             values ($1,$2,$3,$4) on conflict do nothing`,
            [prId, crId, wsId, MARCA]);
        }
        ok(`presta el catalog role ${nombreCr}`);
      }
    }

    // ── La verificación: no que las filas estén, sino que DECIDAN ──
    if (APPLY) {
      console.log('\n   ── verificación: la puerta con estos grants ──');
      const dsDefault = await c.query(
        `select d.id from datasets d join schemas s on s.id = d.schema_id
          where d.workspace_id = $1 and s.name = 'default' limit 1`, [wsId]);
      const dsTest = await c.query(
        `select d.id from datasets d join schemas s on s.id = d.schema_id
          where d.workspace_id = $1 and s.name = 'test' limit 1`, [wsId]);
      const tabla = (id: string) => `ds_${String(id).replace(/-/g, '')}`;

      const pregunta = (cliente: string, operation: any, table?: string, delega = false) =>
        authorizeCatalogRequest({
          principal: { kind: 'service', id: cliente },
          workspaceId: wsId, operation, table, delegatesCredentials: delega, engine: MARCA,
        });

      const esperar = async (
        etiqueta: string, permitido: boolean,
        d: Awaited<ReturnType<typeof pregunta>>,
      ) => {
        d.allowed === permitido
          ? ok(etiqueta, d.allowed ? `vía ${d.grantedBy ?? '?'}` : `falta ${d.missing ?? d.reason}`)
          : ko(etiqueta, JSON.stringify(d));
      };

      if (dsDefault.rowCount) {
        const t = tabla(dsDefault.rows[0].id);
        await esperar('writer commitea', true, await pregunta('lakekeeper-warehouse-writer', 'updateTable', t));
        await esperar('duck-server lee', true, await pregunta('lakekeeper-duck-server', 'loadTable', t));
        await esperar('duck-server NO commitea', false, await pregunta('lakekeeper-duck-server', 'updateTable', t));
        await esperar('trino lee en `default`', true, await pregunta('lakekeeper-trino', 'loadTable', t));
        await esperar('trino lista tablas', true, await pregunta('lakekeeper-trino', 'listTables'));
      }
      if (dsTest.rowCount) {
        // ⭐ El control negativo. Sin esto, encender la cara sólo cambia una URL.
        await esperar('⭐ trino NO lee en `test` (sin grant)', false,
          await pregunta('lakekeeper-trino', 'loadTable', tabla(dsTest.rows[0].id)));
      }
      if (dsDefault.rowCount) {
        await esperar('un cliente sin grants no puede nada', false,
          await pregunta('cliente-desconocido', 'loadTable', tabla(dsDefault.rows[0].id)));
        // La delegación pide la llave del almacenamiento: es otro permiso.
        await esperar('trino con delegación en `default`', true,
          await pregunta('lakekeeper-trino', 'loadTable', tabla(dsDefault.rows[0].id), true));
      }
    }
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  if (!APPLY && !REVOKE) console.log('(plan — no se ha escrito nada)');
  await c.end();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
