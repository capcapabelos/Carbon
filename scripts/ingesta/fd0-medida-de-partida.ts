#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ FD·0 · LA MEDIDA DE PARTIDA DE LA BASE FORÁNEA
//
//   kubectl port-forward -n spark svc/spark-bridge 18086:80
//   SPARK_BRIDGE_URL=http://127.0.0.1:18086 \
//     npx dotenv -e .env.local -- npx tsx scripts/ingesta/fd0-medida-de-partida.ts
//
// Approach: docs/architecture/fd-foreign-database-approach.md §4 (opción **A**, decidida
// por el owner) y §5·FD·0.
//
// ── QUÉ DECIDE ESTA MEDIDA ──────────────────────────────────────────────────
//
// La opción A separa lo que hoy está fundido: `connections` lleva `host`+`port`+
// `database` en una fila, así que una conexión es a la vez SERVER y base. Migrar
// significa **partir cada fila en dos objetos**, y antes de escribir código hay que
// saber en cuántos:
//
//   ① cuántos SERVIDORES distintos hay de verdad (host:port)
//   ② cuántas BASES FORÁNEAS saldrían (host:port/database) — y cuántas conexiones
//      COLAPSAN sobre la misma, que es el desperdicio que la opción A elimina
//   ③ si el nombre que tomaría cada base foránea COLISIONA — entre ellas o con el
//      catálogo del Warehouse (`main`). Una colisión aquí no es un detalle: el primer
//      segmento de `db.esquema.tabla` deja de ser único y la resolución se vuelve
//      ambigua justo donde FD prometía quitar la ambigüedad
//   ④ qué destinos ALCANZA EL MOTOR, que es quien va a espejar
//   ⑤ cuánto pesaría el espejo (esquemas y tablas) y **cuánto tarda hoy** preguntarlo
//      al origen — la línea base contra la que se juzgará FD·2
//
// ── ⛔⛔ TRES ESTADOS, NO DOS (la trampa ② del 08-17) ────────────────────────
//
// Un destino que no contesta **no es un destino muerto**: puede ser transporte. Contar
// un timeout como «inalcanzable» daba censos distintos en dos corridas. Aquí hay
// `ok` · `no` · `indeterminado`, y el indeterminado **se dice**, no se promedia.
//
// ⚠️ Sólo LEE, y sólo METADATA: `information_schema` y `pg_namespace`. Ni una fila de
// datos del cliente sale de su sistema.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import { fontaneria, sentenciaDeVista, nombreDeVista, q } from '../../lib/governance/jdbc-vista';
import { vendConnectionCredential } from '../../lib/governance/connection-credential';

const CARA = process.env.C5_FACE_URL ?? 'https://app.paladio.io';

interface Conexion {
  id: string; name: string; type: string;
  host: string; port: number; database: string;
  credential_id: string | null; workspace_id: string; slug: string;
}

/**
 * ⛔⛔⛔ **CUATRO estados, y el cuarto lo encontró la primera corrida.**
 *
 * El 08-17 quedó escrito que había que distinguir TRES (`ok` · `no` · `indeterminado`)
 * porque contar un timeout como respuesta del origen daba censos distintos en dos
 * corridas. Al correr esto salió un caso que no es ninguno de los tres: **la cara
 * denegó la credencial con 403**. Eso no es el origen diciendo que no, ni transporte
 * fallido: es el **plano de permisos** haciendo su trabajo — y es un dato *firme*,
 * el más firme de todos, porque significa que el carril gobernado está aplicando.
 *
 * Meterlo en `indeterminado` habría escondido la única respuesta que no admite duda.
 */
type Alcance = 'ok' | 'no' | 'denegado' | 'indeterminado';

function tokenDeCara(sub: string, workspaceId: string): string {
  const s = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub, workspaceId, aud: 'carbon-bridge', iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${crypto.createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}

/** El catálogo del origen, contado. Metadata, nunca datos. */
const CENSO_DEL_ORIGEN =
  `(SELECT count(DISTINCT table_schema) AS esquemas, count(*) AS tablas ` +
  `FROM information_schema.tables ` +
  `WHERE table_schema NOT IN ('pg_catalog','information_schema')) AS carbon_censo`;

/**
 * ⛔ Distinguir «el origen dijo que no» de «no llegamos a preguntarlo».
 *
 * Un fallo de autenticación o una base que no existe son respuestas DEL ORIGEN: eso es
 * `no`, y es un dato firme. Un timeout, un 5xx del puente o un motor que no arranca no
 * dicen nada del origen — eso es `indeterminado`, y mezclarlo con lo anterior es lo que
 * daba dos censos distintos en dos corridas.
 */
function clasificar(e: unknown): { alcance: Alcance; motivo: string } {
  const m = (e as Error).message ?? String(e);
  const corto = m.replace(/\s+/g, ' ').slice(0, 110);
  // ⭐ PRIMERO el plano de permisos: si la cara denegó, no se llegó a hablar con el
  // origen, así que cualquier otra lectura de este error sería inventada.
  if (/la cara deneg|CONNECTION_USE|\(403\)/i.test(m)) {
    return { alcance: 'denegado', motivo: 'la CARA denegó la credencial (falta CONNECTION_USE)' };
  }
  if (/password|authentication|role .* does not exist|database .* does not exist|permission denied/i.test(m)) {
    return { alcance: 'no', motivo: corto };
  }
  if (/timeout|timed out|connection refused|no route|unknown host|could not connect|UnknownHost/i.test(m)) {
    return { alcance: 'no', motivo: corto };
  }
  // El puente topando `wait_timeout_s`, un 5xx, el motor frío: NO es del origen.
  return { alcance: 'indeterminado', motivo: corto };
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐ FD·0 · la medida de partida — opción A (la conexión es el SERVER)\n');

  const { rows: cx } = await c.query<Conexion>(
    `select c.id, c.name, c.type, c.host, c.port, c.database, c.credential_id,
            c.workspace_id, w.slug
       from connections c join workspaces w on w.id = c.workspace_id
      where c.deleted_at is null order by c.created_at`);

  // ── ① y ② · SERVIDORES y BASES ────────────────────────────────────────────
  const servidores = new Map<string, Conexion[]>();
  const bases = new Map<string, Conexion[]>();
  for (const x of cx) {
    const srv = `${x.host}:${x.port}`;
    const base = `${srv}/${x.database}`;
    (servidores.get(srv) ?? servidores.set(srv, []).get(srv)!).push(x);
    (bases.get(base) ?? bases.set(base, []).get(base)!).push(x);
  }

  console.log('══ ① LO QUE HAY, Y EN QUÉ SE PARTE\n');
  console.log(`   ${cx.length} conexiones  ⇒  ${servidores.size} SERVIDOR(ES)  ·  ${bases.size} BASE(S) FORÁNEA(S)\n`);
  for (const [base, ls] of bases) {
    const marca = ls.length > 1 ? '⚠️' : '  ';
    console.log(`   ${marca} ${base}   ← ${ls.length} conexión(es)${ls.length > 1 ? ' ⇒ COLAPSAN en una' : ''}`);
    for (const l of ls) console.log(`        · «${l.name}» @${l.slug}  cred=${l.credential_id ? 'sí' : '⛔ NO'}`);
  }
  const colapsan = [...bases.values()].filter((l) => l.length > 1)
    .reduce((n, l) => n + l.length - 1, 0);
  console.log(`\n   ⇒ la migración RETIRA ${colapsan} fila(s) redundante(s) de ${cx.length}`);

  // ── ③ · LAS COLISIONES DE NOMBRE ──────────────────────────────────────────
  //
  // Si la base foránea se nombrara con el `database` del origen —lo natural—, dos bases
  // distintas que se llaman igual chocarían dentro del mismo inquilino. Y `main` es el
  // catálogo del Warehouse: una base foránea con ese nombre haría ambiguo el primer
  // segmento justo donde FD prometía quitar la ambigüedad.
  console.log('\n══ ② ⛔ LAS COLISIONES DEL NOMBRE PROPUESTO\n');
  const RESERVADOS = new Set(['main', 'system', 'information_schema']);
  const porWs = new Map<string, Map<string, Set<string>>>();
  for (const x of cx) {
    const m = porWs.get(x.slug) ?? porWs.set(x.slug, new Map()).get(x.slug)!;
    const s = m.get(x.database) ?? m.set(x.database, new Set()).get(x.database)!;
    s.add(`${x.host}:${x.port}`);
  }
  let choques = 0;
  for (const [slug, m] of porWs) {
    for (const [db, servs] of m) {
      if (RESERVADOS.has(db.toLowerCase())) {
        choques++;
        console.log(`   ⛔ @${slug}: «${db}» choca con un nombre RESERVADO del Warehouse`);
      }
      if (servs.size > 1) {
        choques++;
        console.log(`   ⛔ @${slug}: «${db}» existe en ${servs.size} servidores distintos ⇒ el nombre NO identifica`);
        for (const s of servs) console.log(`        · ${s}`);
      }
    }
  }
  if (!choques) {
    console.log('   ✅ ninguna colisión: el `database` del origen sirve como nombre por defecto');
  } else {
    console.log(`\n   ⇒ ${choques} colisión(es) ⇒ FD·1 NO puede derivar el nombre del origen a secas:`);
    console.log('     hace falta que `CREATE FOREIGN DATABASE <nombre>` lo dé el usuario.');
  }

  // ── ④ y ⑤ · ALCANCE DESDE EL MOTOR, y el peso del espejo ──────────────────
  console.log('\n══ ③ ¿ALCANZA EL MOTOR cada destino? ¿y cuánto pesaría el espejo?\n');
  if (!process.env.SPARK_BRIDGE_URL) {
    console.log('   ⚠️ sin SPARK_BRIDGE_URL: no se mide el alcance (y NO se supone)\n');
  } else {
    for (const [base, ls] of bases) {
      const x = ls[0]!;
      // ⭐⭐ EL SUJETO ES EL OWNER DEL INQUILINO, y no es un detalle del script.
      //
      // La primera corrida usó un id inventado (`fd0-medida`) y las tres bases dieron
      // 403: la cara denegando por falta de `CONNECTION_USE`. Correcto — pero entonces
      // esto no medía el espejo, medía el control de acceso. Para saber **qué pasaría
      // si el producto lo hiciera** hay que preguntarlo con quien de verdad puede, y
      // O·1 midió que hoy ése es exactamente el `owner` (y sólo él).
      //
      // ⚠️ Y se resuelve **en SU workspace**, no en uno cualquiera: es la trampa ④ del
      // 08-17, que daba 5 de 6 denegadas de forma muy convincente y falsa.
      const { rows: dueno } = await c.query<{ user_id: string }>(
        `select user_id from workspace_members
          where workspace_id = $1 and role = 'owner' limit 1`, [x.workspace_id]);
      const sujeto = dueno[0]?.user_id;
      if (!sujeto) {
        console.log(`   ⚠️ ${base}\n        SIN OWNER en @${x.slug} — no hay con quién preguntar`);
        continue;
      }
      // ── ⭐⭐⭐ SE LE PREGUNTA A LA PUERTA ANTES QUE AL MOTOR ────────────────
      //
      // ⛔⛔ Y esto lo enseñó la corrida anterior, que es la clase de fallo que este
      // repositorio persigue: `CarbonJdbcConnectionProvider` **aplana todos los
      // rechazos de la cara** en un solo mensaje —«la cara denegó la credencial»—, así
      // que desde el motor un **403** (falta el grant), un **404** (no hay tal
      // conexión) y un **409** (la credencial guardada no sirve) son indistinguibles.
      // Se leyó como «denegado por permisos» y era un 409: una credencial sin usuario
      // ni contraseña utilizables.
      //
      // ⇒ El vending se llama aquí, donde devuelve `status` y `motivo` de verdad. Es
      // exactamente la regla que `connection-credential.ts` ya defiende —«el motivo lo
      // da el PLANO DE PERMISOS, no el driver»—, sólo que el motivo se perdía al
      // cruzar al motor.
      const cred = await vendConnectionCredential(x.name, {
        principal: { kind: 'user', id: sujeto },
        workspaceId: x.workspace_id,
        surface: 'fd0-medida',
      });
      if (!cred.ok) {
        const s = cred.status;
        const etiqueta = s === 403 ? 'DENEGADO (falta el grant)'
          : s === 404 ? 'NO EXISTE con ese nombre'
          : s === 409 ? '⛔ CREDENCIAL INSERVIBLE'
          : `RECHAZADO (${s})`;
        console.log(`   ⛔ ${base}\n        ${etiqueta} · ${cred.motivo.slice(0, 90)}`);
        continue;
      }

      const motor = {
        workspaceId: x.workspace_id, userId: sujeto,
        faceUrl: CARA, token: tokenDeCara(sujeto, x.workspace_id),
      };
      // ⚠️ La credencial la canjea el proveedor contra la cara, igual que en producción.
      // Este script no toca `encrypted_data` — el invariante de C·3 vale también aquí.
      const vista = nombreDeVista('fd0');
      const t0 = Date.now();
      try {
        await fontaneria(sentenciaDeVista({
          nombre: vista, conexion: x.name, dbtable: CENSO_DEL_ORIGEN,
          destino: { host: x.host, port: x.port, database: x.database },
        }, motor), motor);
        const filas = await fontaneria(`SELECT * FROM ${q(vista)}`, motor);
        const seg = ((Date.now() - t0) / 1000).toFixed(1);
        const [esq, tab] = [Number(filas[0]?.[0] ?? 0), Number(filas[0]?.[1] ?? 0)];
        console.log(`   ✅ ${base}\n        ${esq} esquema(s) · ${tab} tabla(s)  ⇒ el espejo · ${seg}s (línea base de FD·2)`);
      } catch (e) {
        const { alcance, motivo } = clasificar(e);
        const icono = alcance === 'no' ? '⛔' : '⚠️';
        console.log(`   ${icono} ${base}\n        ${alcance.toUpperCase()} · ${motivo}`);
      }
    }
  }

  // ── EL VEREDICTO ──────────────────────────────────────────────────────────
  console.log(`\n${'═'.repeat(72)}`);
  console.log(`  ${cx.length} conexiones  ⇒  ${servidores.size} servidor(es) + ${bases.size} base(s) foránea(s)`);
  console.log(`  ${colapsan} fila(s) redundante(s) que la opción A retira`);
  console.log(`  ${choques} colisión(es) de nombre`);
  console.log(`${'═'.repeat(72)}\n`);

  await c.end();
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
