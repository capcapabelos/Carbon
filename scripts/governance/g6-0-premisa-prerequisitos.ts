#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·6·0 · LA PREMISA — ¿a quién le quitaría el acceso el modelo con prerrequisitos?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g6-0-premisa-prerequisitos.ts
//
// ── LA DECISIÓN QUE ESTO SOSTIENE ──────────────────────────────────
// El SQL de gobernanza que se quiere escribir es dialecto Databricks:
//
//     GRANT USE CATALOG ON CATALOG ws          TO ROLE r;
//     GRANT USE SCHEMA  ON SCHEMA  ws.public   TO ROLE r;
//     GRANT SELECT      ON SCHEMA  ws.public   TO ROLE r;
//
// Eso presupone **prerrequisitos**: para leer una tabla no basta con un grant sobre ella
// — hace falta además poder ATRAVESAR su schema y su catálogo. Nuestro `decidePrivilege`
// es hoy **puramente aditivo** (Polaris): un grant sobre el objetivo basta, y los
// ancestros no pintan nada.
//
// Los dos modelos son defendibles. Lo que no es defendible es aceptar ese SQL con el
// motor aditivo: `GRANT USE SCHEMA` escribiría una fila, la sentencia diría «ok» y
// **quitarla no cerraría ninguna puerta**. SQL que aparenta proteger.
//
// ── ⚠️ POR QUÉ ESTO SE MIDE ANTES Y NO DESPUÉS ─────────────────────
// Añadir un prerrequisito **RETIRA** acceso a quien no lo cumple. Es la única clase de
// cambio de este motor que puede romper lecturas que hoy funcionan — y romperlas en
// silencio para el que las tenía. Un `git revert` no devuelve las consultas que fallaron.
//
// ⇒ Este script no cambia nada: enumera **quién lee hoy** y **quién seguiría leyendo**
// bajo la regla nueva, para que el radio de daño sea un número antes de tocar el motor.
//
// 🪤 Y mide contra los grants REALES, no contra un ejemplo: una simulación sobre datos
//    inventados diría lo que uno quiere oír.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

/** Los privilegios de TRAVESÍA que el modelo nuevo exigiría en cada contenedor. */
const TRAVESIA = { catalog: 'CATALOG_USE', schema: 'SCHEMA_USE' } as const;

/**
 * Los agregados que YA implican poder atravesar. Es la clave de que el cambio no rompa
 * nada: quien tiene `CATALOG_MANAGE_CONTENT` sobre el workspace está gobernando todo lo
 * de dentro — exigirle además un `USE` explícito sería pedirle permiso para entrar en su
 * propia casa.
 */
const IMPLICAN_TRAVESIA = new Set([
  'WORKSPACE_MANAGE_CONTENT', 'WORKSPACE_MANAGE_ACCESS',
  'CATALOG_MANAGE_CONTENT', 'CATALOG_MANAGE_METADATA',
  'SCHEMA_FULL_METADATA', 'SCHEMA_LIST',
  'OWNERSHIP',
]);

interface Fila { [k: string]: unknown }

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐⭐ G·6·0 · premisa del modelo con prerrequisitos\n');

  // ── ① Dónde vive lo que hay concedido ───────────────────────────
  const { rows: porNivel } = await c.query<Fila>(
    `select securable_kind, count(*)::int as n from privilege_grants group by 1 order by 2 desc`);
  console.log('── ① grants por nivel');
  for (const r of porNivel) console.log(`   ${String(r.securable_kind).padEnd(10)} ${r.n}`);

  // ── ② Quién puede leer HOY, y por qué grant ─────────────────────
  // Modelo actual: basta un grant en CUALQUIER punto de la cadena del dataset.
  const { rows: hoy } = await c.query<Fila>(`
    select pg.principal_kind, pg.principal_id, pg.principal_role,
           pg.privilege, pg.securable_kind
      from principal_grants pg
     where pg.privilege in ('TABLE_READ_DATA','TABLE_WRITE_DATA','CATALOG_MANAGE_CONTENT',
                            'WORKSPACE_MANAGE_CONTENT','SCHEMA_FULL_METADATA','OWNERSHIP')
     order by pg.principal_role, pg.privilege`);

  const sujetos = new Map<string, { rol: string; privs: Set<string>; niveles: Set<string> }>();
  for (const r of hoy) {
    const k = `${r.principal_kind}:${r.principal_id}`;
    const e = sujetos.get(k) ?? { rol: String(r.principal_role), privs: new Set(), niveles: new Set() };
    e.privs.add(String(r.privilege));
    e.niveles.add(String(r.securable_kind));
    sujetos.set(k, e);
  }

  console.log(`\n── ② sujetos con algún privilegio de acceso a datos: ${sujetos.size}`);

  // ── ③ ⭐ Quién seguiría, quién no ───────────────────────────────
  // La regla: se conserva el acceso si alguno de sus privilegios YA implica travesía, o si
  // su grant está en el WORKSPACE (la raíz: por encima no hay nada que atravesar).
  const conservan: string[] = [];
  const pierden: string[] = [];
  for (const [k, e] of sujetos) {
    const implica = [...e.privs].some((p) => IMPLICAN_TRAVESIA.has(p));
    const enRaiz = e.niveles.has('workspace');
    (implica || enRaiz ? conservan : pierden).push(`${k} (${e.rol}: ${[...e.privs].join(', ')})`);
  }

  console.log(`\n── ③ ⭐ RADIO DE DAÑO`);
  console.log(`   conservan el acceso : ${conservan.length}`);
  console.log(`   ⛔ LO PERDERÍAN     : ${pierden.length}`);
  for (const p of pierden) console.log(`      · ${p}`);

  // ── ④ Y lo que habría que sembrar para que nadie lo pierda ──────
  const { rows: catalogos } = await c.query<Fila>('select count(*)::int as n from catalogs');
  const { rows: schemas } = await c.query<Fila>('select count(*)::int as n from schemas');
  console.log(`\n── ④ superficie a sembrar si se decide conceder USE explícito`);
  console.log(`   catálogos: ${catalogos[0]!.n}  ·  schemas: ${schemas[0]!.n}`);
  console.log(`   (con ${sujetos.size} sujetos, sembrar uno a uno serían ` +
              `${Number(catalogos[0]!.n) * sujetos.size + Number(schemas[0]!.n) * sujetos.size} filas —`);
  console.log(`    por eso la travesía se IMPLICA desde los agregados en vez de concederse)`);

  await c.end();

  console.log('\n── LO QUE DECIDE');
  console.log('   · Si ③ da 0, el cambio es seguro: nadie lee hoy por un grant que dejaría de bastar.');
  console.log('   · Si da >0, esos sujetos necesitan su `USE` sembrado ANTES de encender la regla,');
  console.log('     o dejarán de leer sin que nadie haya revocado nada.');
  console.log('   · Y si ① tiene 0 grants de `dataset`, el modelo aditivo nunca se ha ejercido');
  console.log('     sobre un objeto: el cambio se hace antes de que exista nada que romper.\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
