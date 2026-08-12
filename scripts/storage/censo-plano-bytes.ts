#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════════════════
// EL CENSO DEL PLANO DE BYTES — lo que sostiene `docs/piezas/DATA-STORAGE.md`.
//
// Una pieza sin comando que la reproduzca es una opinión con formato. Esto es ese
// comando. **Sólo LECTURA**: lista el bucket, lee el catálogo, lee `Index`, y
// contrasta los tres. No escribe nada en ninguno de ellos.
//
// Mide cuatro cosas, y cada una responde a una pregunta que se hizo mal alguna vez:
//
//   ① LA FORMA DEL BUCKET  — ¿cuánto de lo que guardamos es DATO?
//        (medir «tamaño del warehouse» y contar la metadata como dato da un número
//         que no sirve para dimensionar un motor: el motor escanea Parquet.)
//
//   ② LOS HUÉRFANOS        — bucket ∖ locations vivas del catálogo.
//        (el catálogo NO puede listar lo que ya no le pertenece ⇒ este diff es el
//         único censo que los encuentra.)
//
//   ③ LA TENENCIA          — Index vs Lakekeeper vs dónde están los bytes.
//        («configurado» no es «aplicado»: el prefijo de una organización está
//         escrito en dos sitios y lo que manda es dónde apunta el `metadata-location`.)
//
//   ④ LA FORMA DE LAS TABLAS — particiones, orden, snapshots, columnas residuales.
//
// Correr:  npx tsx scripts/storage/censo-plano-bytes.ts
// ═══════════════════════════════════════════════════════════════════════════════

import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function env(k: string): string | undefined {
  if (process.env[k]) return process.env[k];
  try {
    const f = readFileSync(join(__dirname, '..', '..', '.env.local'), 'utf-8');
    for (const line of f.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === k) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* noop */ }
  return undefined;
}

const REST = (env('LAKEHOUSE_REST_URI') ?? '').replace(/\/$/, '');
const BASE = REST.replace(/\/catalog$/, '');
const WH = env('LAKEHOUSE_REST_WAREHOUSE') ?? 'lakehouse';
const BUCKET = env('LAKEHOUSE_S3_BUCKET') ?? 'lakehouse';
/** Separador de namespaces multinivel de la spec REST: el unit separator. */
const NS_SEP = '';

const mb = (b: number) => `${(b / 1024 / 1024).toFixed(2)} MB`;

async function token(): Promise<string> {
  const cred = env('LAKEHOUSE_CATALOG_CREDENTIAL');
  const uri = env('LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  if (!cred || !uri) throw new Error('faltan LAKEHOUSE_CATALOG_CREDENTIAL / _OAUTH2_SERVER_URI');
  const [id, secret] = cred.split(':');
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id!,
      client_secret: secret!,
      scope: env('LAKEHOUSE_CATALOG_SCOPE') ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`OIDC ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

let PREFIX = '';
async function api(path: string, tok: string): Promise<any> {
  const r = await fetch(`${REST}/v1/${PREFIX ? `${PREFIX}/` : ''}${path}`, {
    headers: { Authorization: `Bearer ${tok}` },
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return {}; }
}

async function main(): Promise<void> {
  const tok = await token();

  // ⚠️⚠️ **HAY QUE RECORRER TODOS LOS WAREHOUSES, NO UNO.**
  //
  // El `prefix` de la URL REST es el **id de UN warehouse**, y los namespaces
  // cuelgan de él: `main.test` existe por separado dentro de cada warehouse. La
  // primera versión de este censo pidió el prefijo de `lakehouse` y recorrió sólo
  // ése ⇒ vio 174 tablas de las 188 que hay, y las 14 que faltaban eran justo las
  // que viven en el prefijo de su inquilino. La conclusión que salió de ahí
  // —«ninguna tabla está en el espacio de su organización»— era falsa.
  //
  // Es la misma trampa que ya nos costó una vez con los namespaces (`main.test`
  // frente a `main.default`), un nivel más arriba: **medir un warehouse y llamarlo
  // el catálogo.**
  const warehouses = (((await (await fetch(`${BASE}/management/v1/warehouse`, {
    headers: { Authorization: `Bearer ${tok}` },
  })).json()) as any).warehouses ?? []) as { id: string; name: string }[];
  console.log(`warehouses en el catálogo: ${warehouses.length} — ${warehouses.map((w) => w.name).join(', ')}\n`);

  // ⚠️ **Y hay que SEGUIR LA PAGINACIÓN.** El `/v1/config` sirve
  // `rest-page-size: 100` y `main.default` tiene **99 tablas**: una más y este
  // censo truncaría en silencio, exactamente igual que truncó al recorrer un solo
  // warehouse. Un listado que no sigue el `next-page-token` no mide de menos:
  // mide mal y no lo dice.
  async function paginado(ruta: string, campo: 'namespaces' | 'identifiers', tok: string): Promise<any[]> {
    const acc: any[] = [];
    let pageToken: string | undefined;
    do {
      const sep = ruta.includes('?') ? '&' : '?';
      const r = await api(pageToken ? `${ruta}${sep}pageToken=${encodeURIComponent(pageToken)}` : ruta, tok);
      acc.push(...(r?.[campo] ?? []));
      pageToken = r?.['next-page-token'] ?? undefined;
    } while (pageToken);
    return acc;
  }

  const vivas: { wh: string; ns: string; name: string; loc: string; md: any }[] = [];
  for (const w of warehouses) {
    PREFIX = w.id;
    const nss: string[][] = await paginado('namespaces', 'namespaces', tok);
    for (const n of [...nss])
      nss.push(...(await paginado(`namespaces?parent=${encodeURIComponent(n.join(NS_SEP))}`, 'namespaces', tok)));
    for (const ns of nss) {
      const enc = encodeURIComponent(ns.join(NS_SEP));
      for (const t of await paginado(`namespaces/${enc}/tables`, 'identifiers', tok)) {
        const lt = await api(`namespaces/${enc}/tables/${encodeURIComponent(t.name)}`, tok);
        if (!lt?.metadata) continue;
        vivas.push({ wh: w.name, ns: ns.join('.'), name: t.name, loc: lt.metadata.location ?? '', md: lt.metadata });
      }
    }
  }
  void WH;

  // ── el bucket ──────────────────────────────────────────────────────────────
  const s3 = new S3Client({
    region: env('LAKEHOUSE_S3_REGION') ?? 'auto',
    endpoint: env('R2_S3_ENDPOINT') ?? env('LAKEHOUSE_S3_ENDPOINT')!,
    credentials: {
      accessKeyId: env('R2_PARENT_ACCESS_KEY_ID')!,
      secretAccessKey: env('R2_PARENT_SECRET_ACCESS_KEY')!,
    },
  });

  let cont: string | undefined;
  let objetos = 0, bytes = 0;
  const dirs = new Map<string, { objetos: number; bytes: number }>();
  const clase = new Map<string, { objetos: number; bytes: number }>();
  const nivel1 = new Map<string, { objetos: number; bytes: number }>();
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, ContinuationToken: cont, MaxKeys: 1000 }));
    for (const o of r.Contents ?? []) {
      const key = o.Key ?? '', size = o.Size ?? 0;
      objetos++; bytes += size;
      const m = /^(.*?)\/(metadata|data)\//.exec(key);
      const dir = `${m ? m[1] : key.split('/').slice(0, -1).join('/')}/`;
      const d = dirs.get(dir) ?? { objetos: 0, bytes: 0 };
      d.objetos++; d.bytes += size; dirs.set(dir, d);
      const n1 = key.split('/')[0] ?? '';
      const a = nivel1.get(n1) ?? { objetos: 0, bytes: 0 };
      a.objetos++; a.bytes += size; nivel1.set(n1, a);
      const c = key.includes('/metadata/')
        ? key.endsWith('.avro') ? 'manifest .avro' : 'metadata .json'
        : key.includes('/data/') ? 'dato .parquet' : 'suelto';
      const cc = clase.get(c) ?? { objetos: 0, bytes: 0 };
      cc.objetos++; cc.bytes += size; clase.set(c, cc);
    }
    cont = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (cont);

  console.log('═══ ① LA FORMA DEL BUCKET ═══');
  console.log(`bucket ${BUCKET}: ${objetos} objetos · ${mb(bytes)} · ${dirs.size} directorios de tabla\n`);
  console.log('  primer nivel del bucket');
  for (const [k, v] of [...nivel1].sort((a, b) => b[1].objetos - a[1].objetos))
    console.log(`    ${k.padEnd(24)} ${String(v.objetos).padStart(6)} obj  ${mb(v.bytes).padStart(10)}`);
  console.log('\n  por clase de fichero');
  for (const [k, v] of [...clase].sort((a, b) => b[1].objetos - a[1].objetos))
    console.log(`    ${k.padEnd(24)} ${String(v.objetos).padStart(6)} obj  ${mb(v.bytes).padStart(10)}  medio ${(v.bytes / v.objetos / 1024).toFixed(1)} KB`);
  const datos = clase.get('dato .parquet');
  const meta = (clase.get('manifest .avro')?.objetos ?? 0) + (clase.get('metadata .json')?.objetos ?? 0);
  console.log(`\n  ⭐ objetos de METADATA ${meta}  vs  objetos de DATO ${datos?.objetos ?? 0}`);

  console.log('\n═══ ② LOS HUÉRFANOS ═══');
  const vivos = new Set(vivas.map((v) => `${v.loc.replace(/^s3:\/\/[^/]+\//, '').replace(/\/$/, '')}/`));
  const huerfanos = [...dirs].filter(([d]) => !vivos.has(d));
  const hB = huerfanos.reduce((a, [, v]) => a + v.bytes, 0);
  console.log(`tablas vivas en el catálogo: ${vivas.length}  ·  directorios en el bucket: ${dirs.size}`);
  console.log(`huérfanos: ${huerfanos.length} dirs · ${huerfanos.reduce((a, [, v]) => a + v.objetos, 0)} obj · ${mb(hB)} (${((hB / bytes) * 100).toFixed(1)} % del bucket)`);
  for (const [d, v] of huerfanos.sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 10))
    console.log(`    ${mb(v.bytes).padStart(10)} ${String(v.objetos).padStart(4)} obj  ${d}`);
  // Control: una location viva sin bytes sería una tabla que el catálogo cree
  // tener y no está. Debe ser 0; si no lo es, el problema es el contrario.
  console.log(`  control — locations vivas sin bytes: ${[...vivos].filter((p) => !dirs.has(p)).length}`);

  console.log('\n═══ ③ LA TENENCIA ═══');
  const porRaiz = new Map<string, number>();
  for (const v of vivas) {
    const raiz = v.loc.replace(/^s3:\/\/[^/]+\//, '').split('/').slice(0, -1).join('/') || '(raíz)';
    porRaiz.set(raiz, (porRaiz.get(raiz) ?? 0) + 1);
  }
  console.log('  dónde viven de verdad los bytes de las tablas vivas');
  for (const [k, v] of [...porRaiz].sort((a, b) => b[1] - a[1]))
    console.log(`    ${String(v).padStart(4)} tablas → s3://${BUCKET}/${k}/`);

  const whs = ((await (await fetch(`${BASE}/management/v1/warehouse`, {
    headers: { Authorization: `Bearer ${tok}` },
  })).json()) as any).warehouses ?? [];
  const porId = new Map<string, any>(whs.map((w: any) => [w.id, w]));
  // Lo que el catálogo tiene BORRADO en blando y aún no ha purgado: sus bytes
  // siguen en el bucket y no cuentan como huérfanos ni como vivos.
  for (const w of whs) {
    const d = await (await fetch(`${BASE}/management/v1/warehouse/${w.id}/deleted-tabulars`, {
      headers: { Authorization: `Bearer ${tok}` },
    })).json() as any;
    const n = (d?.tabulars ?? []).length;
    if (n > 0) console.log(`    ⏳ ${w.name}: ${n} tabulars en borrado blando, expiran ${d.tabulars[0]['expiration-date']}`);
  }

  const dbUrl = env('DATABASE_URL_DIRECT') ?? env('SUPABASE_DB_URL') ?? env('DATABASE_URL_POOLER');
  if (dbUrl) {
    const pg = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    await pg.connect();
    const filas = (await pg.query(
      `SELECT workspace_id, warehouse_id, warehouse_name, key_prefix, state, dedicated_storage, jurisdiction
         FROM tenant_warehouses ORDER BY created_at`,
    )).rows as any[];
    console.log(`\n  Index registra ${filas.length} espacios propios · Lakekeeper tiene ${whs.length} warehouses`);
    for (const f of filas) {
      const w = porId.get(f.warehouse_id);
      const lkPrefix = w?.['storage-profile']?.['key-prefix'] ?? '—';
      const casa = lkPrefix === f.key_prefix;
      // `isDedicated()`: sin esto, el prefijo NO se aplica aunque la fila exista.
      const activo = f.state === 'active' && (f.dedicated_storage || f.jurisdiction !== 'default');
      console.log(
        `    ${String(f.workspace_id).slice(0, 8)}  index=${String(f.key_prefix).padEnd(44)} lakekeeper=${String(lkPrefix).padEnd(44)} ${casa ? 'casa' : '⛔ DISCREPA'}  aplica=${activo}`,
      );
    }
    const ids = new Set(filas.map((f) => f.warehouse_id));
    const sinRegistrar = whs.filter((w: any) => !ids.has(w.id));
    console.log(`\n  warehouses de Lakekeeper que Index NO registra: ${sinRegistrar.length}`);
    for (const w of sinRegistrar) console.log(`    ${w.name}  → ${w['storage-profile']?.['key-prefix']}`);
    await pg.end();
  } else {
    console.log('  (sin DATABASE_URL_DIRECT: no se contrasta con Index)');
  }

  console.log('\n═══ ④ LA FORMA DE LAS TABLAS ═══');
  let part = 0, orden = 0, rowIndex = 0, sinSnap = 0, snaps = 0, snapMax = 0;
  const fv = new Map<number, number>();
  const props = new Map<string, number>();
  const histo: number[] = [];
  for (const { md } of vivas) {
    fv.set(md['format-version'], (fv.get(md['format-version']) ?? 0) + 1);
    if ((md['partition-specs'] ?? []).some((s: any) => (s.fields ?? []).length > 0)) part++;
    if ((md['sort-orders'] ?? []).some((s: any) => (s.fields ?? []).length > 0)) orden++;
    const cols = (md.schemas ?? []).flatMap((s: any) => (s.fields ?? []).map((f: any) => f.name));
    if (cols.includes('__row_index')) rowIndex++;
    const n = (md.snapshots ?? []).length;
    snaps += n; snapMax = Math.max(snapMax, n); histo.push(n);
    if (n === 0) sinSnap++;
    for (const k of Object.keys(md.properties ?? {})) props.set(k, (props.get(k) ?? 0) + 1);
  }
  histo.sort((a, b) => a - b);
  const q = (x: number) => histo[Math.floor((histo.length - 1) * x)];
  console.log(`  tablas ${vivas.length}  ·  format-version ${[...fv].map(([k, v]) => `v${k}=${v}`).join(' ')}`);
  console.log(`  particionadas ${part}  ·  con sort order ${orden}  ·  con __row_index en el esquema ${rowIndex}`);
  console.log(`  snapshots: total ${snaps} · media ${(snaps / vivas.length).toFixed(1)} · p50 ${q(0.5)} · p90 ${q(0.9)} · max ${snapMax} · sin snapshot ${sinSnap}`);
  console.log('  propiedades declaradas (nº de tablas):');
  for (const [k, v] of [...props].sort((a, b) => b[1] - a[1]).slice(0, 10))
    console.log(`    ${String(v).padStart(4)}  ${k}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
