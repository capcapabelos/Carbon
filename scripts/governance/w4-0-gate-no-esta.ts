#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w4-0-gate-no-esta.ts
//
// ⭐⭐ GATE W4·0 — «¿DISTINGUE LA CARA *no está* DE *no puedes*?»
// Spec: docs/architecture/w4-create-table.md §4
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w4-0-gate-no-esta.ts
//
// ── POR QUÉ ES LA PRIMERA FASE DE W4 ────────────────────────────────────────
//
// Un `CREATE TABLE` no muere en `createTable`: muere en el **`loadTable` previo** que
// el cliente Iceberg hace para comprobar si la tabla ya existe. La cara contestaba
// `403 Forbidden (unknown-table)`, el cliente lo lee como «no puedes» y aborta ⇒
// `createTable` **no se intentaba nunca**. Con `404 NoSuchTableException` —lo que la
// spec de Iceberg REST exige— el cliente procede a crearla.
//
// ── ⚠️ POR QUÉ NO BASTA CON COMPROBAR QUE DEVUELVE 404 ──────────────────────
//
// Porque una cara que devolviera 404 a TODO también pasaría — y no autorizaría nada.
// §12·3: un gate que sólo comprueba lo que no se puede hacer aprueba un sistema que
// no puede hacer nada, y su recíproco es igual de cierto. Así que se exigen las tres
// respuestas, y **cada una tiene que ser distinta de las otras dos**:
//
//   ① tabla que EXISTE y con privilegio   → 200
//   ② tabla que NO EXISTE                 → 404  `NoSuchTableException`
//   ③ tabla de OTRO inquilino             → 403  (el aislamiento no se toca)
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '../../lib/db/client';
import { datasetTableName } from '../../lib/warehouse/query/fqn';

const US = String.fromCharCode(31);
const CARA = 'https://app.paladio.io/api/iceberg/v1';
const fatal = (m: string, c: number): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

async function token(): Promise<string> {
  const cred = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').trim();
  const uri = (process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim();
  if (!cred || !uri) fatal('faltan LAKEHOUSE_CATALOG_CREDENTIAL / …OAUTH2_SERVER_URI', 3);
  const [id, ...r] = cred.split(':');
  const res = await fetch(uri, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: r.join(':'), scope: 'openid' }),
  });
  if (!res.ok) fatal(`no se pudo acuñar el token: ${res.status}`, 3);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function loadTable(tok: string, wsId: string, ns: string, tabla: string) {
  const url = `${CARA}/${prefijoDeCara(wsId)}/namespaces/${encodeURIComponent(ns.split('.').join(US))}/tables/${encodeURIComponent(tabla)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${tok}` } });
  const cuerpo = await res.text();
  let tipo: string | null = null;
  try { tipo = JSON.parse(cuerpo)?.error?.type ?? null; } catch { /* no era json */ }
  return { status: res.status, tipo, cuerpo: cuerpo.slice(0, 160).replace(/\n/g, ' ') };
}

async function main(): Promise<void> {
  console.log('═══ GATE W4·0 · ¿«no está» ≠ «no puedes»? ═══\n');
  const fallos: string[] = [];
  const tok = await token();

  // Una tabla REAL, con su dataset en Index — y la de otro workspace, para ③.
  const { data: ds } = (await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace')
    .eq('name', 'censo_poblacional')
    .not('iceberg_namespace', 'is', null)) as any;
  const propia = (ds ?? [])[0];
  if (!propia) fatal('no se encontró una tabla de referencia con namespace', 3);

  // ⚠️ El negativo NO se construye buscando «un dataset de otro workspace»: medido,
  // **los 109 datasets están todos en el mismo** y los otros 7 workspaces están
  // vacíos, así que esa vía deja el negativo sin medir — y un gate sin su negativo
  // aprueba una cara que no aísla.
  //
  // ⇒ Se construye al revés y sale más directo: se pide la tabla PROPIA **bajo el
  // prefijo de OTRO inquilino**. Es exactamente el intento que la comprobación de
  // pertenencia existe para negar («la tabla no es del inquilino declarado»), y no
  // depende de que haya datos repartidos.
  const { data: otrosWs } = (await supabaseAdmin
    .from('workspaces')
    .select('id, name')
    .neq('id', propia.workspace_id)
    .limit(1)) as any;
  const wsAjeno = (otrosWs ?? [])[0];

  console.log(`workspace : ${propia.workspace_id}`);
  console.log(`namespace : ${propia.iceberg_namespace}`);
  console.log(`tabla     : ${propia.name} (${datasetTableName(propia.id)})\n`);

  // ── ① POSITIVO ────────────────────────────────────────────────────────────
  console.log('① una tabla que EXISTE y con privilegio → 200');
  const a = await loadTable(tok, propia.workspace_id, propia.iceberg_namespace, datasetTableName(propia.id));
  console.log(`   ${a.status} ${a.tipo ?? ''}`);
  if (a.status !== 200) {
    fallos.push(`una tabla existente devolvió ${a.status} (${a.tipo ?? a.cuerpo}) y debía devolver 200. Sin esto, el 404 de ② no prueba nada.`);
  }

  // ── ② EL CAMBIO ───────────────────────────────────────────────────────────
  console.log('\n② una tabla que NO EXISTE → 404 NoSuchTableException');
  const inexistente = `__w4_no_existe_${Date.now()}`;
  const b = await loadTable(tok, propia.workspace_id, propia.iceberg_namespace, inexistente);
  console.log(`   ${b.status} ${b.tipo ?? ''} · ${b.cuerpo}`);
  if (b.status !== 404) {
    fallos.push(
      `una tabla inexistente devolvió ${b.status} y debe devolver 404: con 403 el cliente Iceberg ` +
        `aborta el CREATE en el loadTable previo y \`createTable\` no llega a intentarse.`,
    );
  }
  if (b.status === 404 && b.tipo !== 'NoSuchTableException') {
    fallos.push(`el 404 llegó con type='${b.tipo}' y la spec exige 'NoSuchTableException': el cliente decide por el tipo, no por el número`);
  }

  // ── ③ EL NEGATIVO QUE PROTEGE EL AISLAMIENTO ──────────────────────────────
  console.log('\n③ la tabla propia bajo el PREFIJO DE OTRO inquilino → 403 (el aislamiento no se toca)');
  if (!wsAjeno) {
    console.log('   ⚠️ no hay otro workspace: el negativo NO se pudo medir');
    fallos.push('el negativo de aislamiento no se pudo medir — un gate sin él aprueba una cara que no aísla');
  } else {
    console.log(`   prefijo ajeno: ${prefijoDeCara(String(wsAjeno.id))} (${wsAjeno.name})`);
    const c = await loadTable(tok, wsAjeno.id, propia.iceberg_namespace, datasetTableName(propia.id));
    console.log(`   ${c.status} ${c.tipo ?? ''} · ${c.cuerpo}`);
    if (c.status !== 403) {
      fallos.push(
        `nombrar la tabla bajo el prefijo de otro inquilino devolvió ${c.status} y debe seguir devolviendo 403. ` +
          `Si devuelve 404, W4·0 relajó el aislamiento en vez de arreglar el diagnóstico.`,
      );
    }
  }

  if (fallos.length) {
    console.error('\n⛔ GATE W4·0 EN ROJO');
    fallos.forEach((f) => console.error(`   · ${f}`));
    process.exit(2);
  }
  console.log('\n🏁 GATE W4·0 VERDE — 200 / 404 / 403: las tres respuestas son distintas y correctas.');
}

main().catch((e) => fatal(`el gate no pudo completarse: ${(e as Error).message}`, 70));
