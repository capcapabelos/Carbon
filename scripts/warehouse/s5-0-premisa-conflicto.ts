#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·5·0 · LA PREMISA — ¿es el conflicto REINTENTABLE por nuestro camino?
//
//   CARA_CREDENTIAL="$(kubectl get secret carbon-catalog-oauth-editor -n spark \
//     -o jsonpath='{.data.credential}' | base64 -d)" \
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5-0-premisa-conflicto.ts
//
// ── LA AFIRMACIÓN QUE HAY QUE COMPROBAR ANTES DE CONSTRUIR NADA ─────────────
// `escrituras-sustrato-debilidades.md` §4·2 dice: *«no hay ningún bucle de reintento en
// nuestro camino de escritura»*. Es **cierto de nuestro código** — y puede ser **falso del
// sistema**: quien commitea es Spark, y el cliente Iceberg **ya reintenta** ante un
// conflicto (`commit.retry.num-retries`, 4 por defecto), refrescando y reconstruyendo.
//
// Ya pasó una vez con el scan planning: se dio por ausente algo que sí estaba, y se estuvo
// a punto de construirlo al lado. ⇒ **Primero se mide si el mecanismo del estándar llega
// vivo hasta el motor, y sólo se construye lo que falte.**
//
// ── DE QUÉ DEPENDE, EXACTAMENTE ─────────────────────────────────────────────
// El reintento de Iceberg se dispara con un `CommitFailedException`, y sobre REST eso es
// un **HTTP 409**. La cara está EN MEDIO del commit. Si traduce ese 409 a un 500 —o lo
// envuelve en un error propio—, el cliente lo lee como fallo definitivo y **no reintenta**:
// el reintento existiría en el motor y estaría roto por nosotros, sin un solo error que lo
// dijera. Eso es lo que se mide aquí.
//
// ── Y LA TRAMPA DE MEDICIÓN QUE HAY QUE ESQUIVAR ────────────────────────────
// ⚠️ El gate natural de S·5 —«dos escrituras concurrentes, las dos acaban»— es **verde y
// vacío** si las dos no llegan a solaparse: sin conflicto real no se prueba nada, y el
// sustrato tiene medido un techo de **1 query concurrente**. Por eso el conflicto de ③ se
// provoca **de forma determinista** (un commit con un requisito ya obsoleto), y la
// concurrencia real se mide aparte, en ⑤, para saber si ese gate es siquiera posible.
//
// ⚠️ **ESCRIBE**: un MERGE y hasta dos `set-properties` sobre `p0_part_clientes` (la tabla
// de pruebas de la fase P). Las propiedades son inocuas y llevan marca `carbon.s5.probe`.
// ═══════════════════════════════════════════════════════════════════

import { runQuery } from '../../lib/compute/junction';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.S5_TABLA ?? 'p0_part_clientes';
const NIVEL = '\x1F';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function tokenDeMotor(): Promise<string> {
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const i = cred.indexOf(':');
  if (i < 1 || !uri) {
    throw new Error(
      'falta CARA_CREDENTIAL (client_id:secret del motor). Obtenla con:\n' +
      "  kubectl get secret carbon-catalog-oauth-editor -n spark -o jsonpath='{.data.credential}' | base64 -d",
    );
  }
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i),
      client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`el emisor rechazó la credencial del motor: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/**
 * ⚠️ El `snapshot-id` y el UUID se sacan del TEXTO, no de un objeto parseado.
 *
 * Un `snapshot-id` es de 64 bits y `JSON.parse` lo redondea EN SILENCIO (…768 → …700):
 * es el bug que ya costó un bloqueante de escritura entero. Aquí no hace falta ni
 * `parseLossless` — se leen los dígitos tal cual y se reemiten tal cual.
 */
function extraer(texto: string, clave: string): string | null {
  const m = new RegExp(`"${clave}"\\s*:\\s*(-?\\d+)`).exec(texto);
  return m?.[1] ?? null;
}
function extraerCadena(texto: string, clave: string): string | null {
  const m = new RegExp(`"${clave}"\\s*:\\s*"([^"]+)"`).exec(texto);
  return m?.[1] ?? null;
}

async function main(): Promise<void> {
  const tok = await tokenDeMotor();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) {
    console.log(`\n⛔ ${TABLA} no está en Index. Corre antes \`p0-premisa-particion.ts\`.\n`);
    process.exit(1);
  }
  const fisico = `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/${fisico}`;

  console.log(`\n⭐⭐⭐ S·5·0 · ¿llega el conflicto como algo REINTENTABLE?\n   ${TABLA} → ${fisico}\n`);

  // ── ① el estado de partida, por la CARA ────────────────────────────────────
  console.log('── ① el estado de partida (loadTable por la cara)');
  const r1 = await fetch(url, { headers: H });
  const t1 = await r1.text();
  const snapViejo = extraer(t1, 'current-snapshot-id');
  const uuid = extraerCadena(t1, 'table-uuid');
  check('la cara carga la tabla', r1.ok, `HTTP ${r1.status}`);
  check('trae `current-snapshot-id`', Boolean(snapViejo) && snapViejo !== '-1', String(snapViejo));
  if (!r1.ok || !snapViejo || !uuid || snapViejo === '-1') {
    console.log('\n⛔ sin snapshot de partida no se puede provocar un conflicto.\n');
    process.exit(1);
  }

  // ── ② mover la tabla: el commit de ③ queda obsoleto ────────────────────────
  //
  // Un MERGE crea un snapshot nuevo. A partir de aquí, cualquier commit construido
  // sobre `snapViejo` es exactamente lo que le pasa al PERDEDOR de una carrera.
  console.log('\n── ② se mueve la tabla (MERGE) — el requisito de ① queda obsoleto');
  const marca = Date.now().toString(36);
  await runQuery(
    `MERGE INTO ${TABLA} t USING (SELECT 9L AS cliente_id, 's5_${marca}' AS nombre, 1.0 AS importe) s ` +
    `ON t.cliente_id = s.cliente_id WHEN MATCHED THEN UPDATE SET t.nombre = s.nombre ` +
    `WHEN NOT MATCHED THEN INSERT *`,
    { userId: USER, workspaceId: WS }, { maxRows: 5 },
  );
  const t2 = await (await fetch(url, { headers: H })).text();
  const snapNuevo = extraer(t2, 'current-snapshot-id');
  check('el snapshot AVANZÓ', Boolean(snapNuevo) && snapNuevo !== snapViejo, `${snapViejo} → ${snapNuevo}`);

  /** Un commit inocuo con el requisito que se le pase. Los dígitos van literales. */
  const commit = async (snapshotBase: string, prop: string) => {
    const cuerpo = `{"requirements":[`
      + `{"type":"assert-table-uuid","uuid":"${uuid}"},`
      + `{"type":"assert-ref-snapshot-id","ref":"main","snapshot-id":${snapshotBase}}`
      + `],"updates":[{"action":"set-properties","updates":{"carbon.s5.probe":"${prop}"}}]}`;
    const r = await fetch(url, { method: 'POST', headers: H, body: cuerpo });
    return { status: r.status, cuerpo: (await r.text()).replace(/\s+/g, ' ').slice(0, 220) };
  };

  // ── ③ ⭐⭐⭐ el commit del PERDEDOR ────────────────────────────────────────
  console.log('\n── ③ ⭐⭐⭐ un commit sobre el snapshot VIEJO — el caso del perdedor');
  const perdedor = await commit(snapViejo, `obsoleto_${marca}`);
  console.log(`      HTTP ${perdedor.status} · ${perdedor.cuerpo}`);
  check('⭐⭐⭐ la cara devuelve 409 (conflicto REINTENTABLE por el cliente Iceberg)',
    perdedor.status === 409,
    perdedor.status === 409
      ? 'el reintento del motor funciona por herencia'
      : `⛔ devolvió ${perdedor.status}: el cliente lo lee como fallo DEFINITIVO y no reintenta`);

  // ── ④ ⭐⭐ el control que distingue ────────────────────────────────────────
  //
  // Sin esto, un 409 podría venir de un commit mal formado y no del conflicto. El mismo
  // commit, con el requisito al día, tiene que PASAR.
  console.log('\n── ④ ⭐⭐ el control que distingue: el MISMO commit, con el snapshot al día');
  const ganador = await commit(snapNuevo!, `aldia_${marca}`);
  console.log(`      HTTP ${ganador.status}`);
  check('pasa (⇒ el 409 de ③ era el CONFLICTO, no la forma del commit)', ganador.status === 200,
    ganador.status === 200 ? '' : ganador.cuerpo);

  // ── ⑤ ⚠️ ¿es siquiera medible el gate «dos escrituras concurrentes»? ───────
  //
  // El sustrato tiene medido un techo de 1 query concurrente. Si las dos escrituras se
  // SERIALIZAN, nunca chocarán, y un gate de concurrencia saldría verde sin haber probado
  // nada. Se mide antes de prometerlo.
  console.log('\n── ⑤ ⚠️ ¿se SOLAPAN dos escrituras, o las serializa el sustrato?');
  const t0 = Date.now();
  const traza: string[] = [];
  const escribe = async (id: number) => {
    const ini = Date.now() - t0;
    try {
      await runQuery(
        `MERGE INTO ${TABLA} t USING (SELECT ${20 + id}L AS cliente_id, 'c${id}_${marca}' AS nombre, 1.0 AS importe) s ` +
        `ON t.cliente_id = s.cliente_id WHEN NOT MATCHED THEN INSERT *`,
        { userId: USER, workspaceId: WS }, { maxRows: 5 },
      );
      traza.push(`      #${id}: ${ini}ms → ${Date.now() - t0}ms  ✅`);
      return true;
    } catch (e) {
      traza.push(`      #${id}: ${ini}ms → ${Date.now() - t0}ms  ⛔ ${(e as Error).message.replace(/\s+/g, ' ').slice(0, 90)}`);
      return false;
    }
  };
  const [a, b] = await Promise.all([escribe(1), escribe(2)]);
  traza.sort().forEach((l) => console.log(l));
  check('las dos escrituras ACABAN', a && b, a && b ? '' : 'una se la come el usuario');

  console.log('\n── VEREDICTO');
  if (perdedor.status === 409) {
    console.log('\n⭐⭐⭐ EL CONFLICTO LLEGA REINTENTABLE. La cara no rompe el mecanismo del');
    console.log('   estándar: un commit obsoleto sale como 409 y el cliente Iceberg reintenta');
    console.log('   solo. ⇒ S·5·① NO es construir un bucle nuestro — es ATARLO con un test');
    console.log('      para que nadie lo rompa, y arreglar lo que la cara haga de más.');
  } else {
    console.log(`\n⛔ El conflicto sale como ${perdedor.status}, NO como 409.`);
    console.log('   ⇒ El reintento de Iceberg existe y NUESTRA CARA LO ANULA. Ésa es la');
    console.log('      pieza de S·5·①, y es mucho más pequeña que un bucle propio.');
  }
  console.log(`\n⚠️ Quedan en \`${TABLA}\` la propiedad \`carbon.s5.probe\` y las filas de prueba.\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
