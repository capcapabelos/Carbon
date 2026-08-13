#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ D·3 · ¿EN CUÁL DE LOS DOS WAREHOUSES ESTÁN LOS BYTES?
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/d3-donde-estan-los-bytes.ts
//
// Approach: docs/architecture/tenencia-derivada-approach.md §7·ter
//
// ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────
// D·2 destapó que cuatro inquilinos tienen **DOS warehouses en Lakekeeper**
// —`carbon-prod-w-…` y `carbon-test-w-…`— y que su fila de Index se quedó con un
// campo de cada uno. Así que la pregunta dejó de ser *«¿cuál era el entorno?»* y
// pasó a tener respuesta física: **¿dónde están los bytes?**
//
// Reparar la fila sin contestar esto no sería una corrección: sería apuntar el
// control-plane a un espacio vacío y perder de vista los datos del otro.
//
// ── ⭐ LO QUE EL PLAN NO PREVEÍA, Y HAY QUE MIRAR ────────────────────────────
// El inquilino con los 123 datasets tiene `dedicated_storage: false`, así que sus
// tablas pueden **no estar bajo ninguno de los dos prefijos**: pueden vivir en el
// espacio del warehouse COMPARTIDO. Por eso esto no se limita a comparar dos
// prefijos — mira el mapa del bucket entero y **le pregunta al catálogo dónde está
// una tabla de verdad**. Comparar sólo `test/` y `prod/` habría concluido «no hay
// bytes en ninguno» sobre un inquilino con 123 tablas.
//
// ⚠️ Sólo lee. No crea, no borra, no repara.
// ═══════════════════════════════════════════════════════════════════

import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import supabaseAdmin from '@/lib/db/client';
import { coordenadasDeInquilino } from '@/lib/storage/tenant-coordinates';
import { datasetTableName } from '@/lib/warehouse/query/fqn';

const BUCKET = process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
const ENVS = (process.env.D3_ENVS ?? 'prod,test').split(',').map((s) => s.trim()).filter(Boolean);
const CARA = (process.env.D3_CARA ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const SEP = '%1F';
/** Tope por prefijo. Un censo que se cuelga no se corre, y no hace falta contarlo
 *  todo para decir de qué lado están los bytes. Si se alcanza, se DICE. */
const TOPE = 20_000;

const mb = (b: number) => (b >= 1024 * 1024 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1024).toFixed(1)} KB`);

function s3(): S3Client {
  const endpoint = process.env.LAKEHOUSE_S3_ENDPOINT ?? process.env.R2_S3_ENDPOINT;
  const accessKeyId = process.env.LAKEHOUSE_S3_ACCESS_KEY_ID ?? process.env.R2_PARENT_ACCESS_KEY_ID;
  const secretAccessKey = process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY ?? process.env.R2_PARENT_SECRET_ACCESS_KEY;
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error('faltan LAKEHOUSE_S3_ENDPOINT / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY (o sus R2_*)');
  }
  return new S3Client({ region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey } });
}

interface Resumen { objetos: number; bytes: number; parquet: number; ultimo: string | null; truncado: boolean }

async function medirPrefijo(cli: S3Client, prefix: string): Promise<Resumen> {
  const r: Resumen = { objetos: 0, bytes: 0, parquet: 0, ultimo: null, truncado: false };
  let cont: string | undefined;
  do {
    const res = await cli.send(new ListObjectsV2Command({
      Bucket: BUCKET, Prefix: prefix, ContinuationToken: cont, MaxKeys: 1000,
    }));
    for (const o of res.Contents ?? []) {
      r.objetos++;
      r.bytes += o.Size ?? 0;
      if ((o.Key ?? '').endsWith('.parquet')) r.parquet++;
      const lm = o.LastModified?.toISOString() ?? null;
      if (lm && (!r.ultimo || lm > r.ultimo)) r.ultimo = lm;
    }
    cont = res.IsTruncated ? res.NextContinuationToken : undefined;
    if (r.objetos >= TOPE) { r.truncado = true; break; }
  } while (cont);
  return r;
}

/** El mapa del bucket: qué raíces existen. Sin esto, comparar dos prefijos es
 *  mirar donde alumbra la farola. */
async function raices(cli: S3Client): Promise<string[]> {
  const res = await cli.send(new ListObjectsV2Command({ Bucket: BUCKET, Delimiter: '/', MaxKeys: 1000 }));
  return (res.CommonPrefixes ?? []).map((p) => p.Prefix ?? '').filter(Boolean);
}

/** Dónde dice el CATÁLOGO que vive una tabla. Es la respuesta autoritativa: el
 *  listado del bucket dice qué hay; esto dice qué se USA. */
async function ubicacionDeUnaTabla(workspaceId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', workspaceId).not('iceberg_namespace', 'is', null).limit(1);
  const d = (data ?? [])[0];
  if (!d) return null;

  const cred = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
  const oauth = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const [id, secret] = cred.split(':');
  const tk = await fetch(oauth, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id ?? '', client_secret: secret ?? '', scope: 'openid' }),
  });
  if (!tk.ok) return null;
  const jwt = ((await tk.json()) as any).access_token as string;

  const ns = (d.iceberg_namespace as string).split('.').map(encodeURIComponent).join(SEP);
  const pref = coordenadasDeInquilino(workspaceId, 'prod').facePrefix;
  const r = await fetch(`${CARA}/v1/${pref}/namespaces/${ns}/tables/${datasetTableName(d.id as string)}`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  if (!r.ok) return null;
  const cuerpo = (await r.json()) as { 'metadata-location'?: string };
  return cuerpo['metadata-location'] ?? null;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ D·3 · ¿dónde están los bytes?\n');
  const cli = s3();

  console.log(`  bucket: ${BUCKET}`);
  const rs = await raices(cli);
  console.log(`  raíces del bucket: ${rs.length ? rs.join(' · ') : '(ninguna)'}\n`);

  const { data: tw, error } = await supabaseAdmin
    .from('tenant_warehouses').select('workspace_id, key_prefix, dedicated_storage');
  if (error) throw new Error(error.message);

  const { data: ds } = await supabaseAdmin
    .from('datasets').select('workspace_id').not('workspace_id', 'is', null);
  const nPorWs = new Map<string, number>();
  for (const d of ds ?? []) nPorWs.set(d.workspace_id as string, (nPorWs.get(d.workspace_id as string) ?? 0) + 1);

  console.log('─'.repeat(86));
  console.log('  Por inquilino, los dos lados\n');

  const veredictos: { ws: string; lado: string; nota: string }[] = [];
  for (const f of tw ?? []) {
    const ws = f.workspace_id as string;
    const n = nPorWs.get(ws) ?? 0;
    console.log(`  ${ws.slice(0, 8)}  ${String(n).padStart(4)} datasets  ${f.dedicated_storage ? 'dedicado' : 'COMPARTIDO'}  (Index dice: ${f.key_prefix})`);

    const medidas: Record<string, Resumen> = {};
    for (const env of ENVS) {
      const p = coordenadasDeInquilino(ws, env).keyPrefix + '/';
      const m = await medirPrefijo(cli, p);
      medidas[env] = m;
      console.log(
        `     ${m.objetos > 0 ? '⭐' : '  '} ${p.padEnd(44)} ${String(m.objetos).padStart(6)} obj · ` +
          `${mb(m.bytes).padStart(9)} · ${String(m.parquet).padStart(5)} parquet · ${m.ultimo ?? '—'}` +
          `${m.truncado ? '  ⚠️ TRUNCADO' : ''}`,
      );
    }

    const conBytes = ENVS.filter((e) => medidas[e]!.objetos > 0);
    let lado: string, nota: string;
    if (conBytes.length === 1) { lado = conBytes[0]!; nota = 'un solo lado tiene bytes'; }
    else if (conBytes.length === 0) { lado = '—'; nota = n > 0 ? '⛔ CON DATASETS Y SIN BYTES en ninguno de los dos' : 'vacío en los dos (no hay nada que decidir)'; }
    else { lado = '⛔ AMBOS'; nota = 'los dos tienen bytes: NO se elige desde aquí'; }
    veredictos.push({ ws, lado, nota });
    console.log(`     ⇒ ${lado}  ·  ${nota}\n`);
  }

  // ── ⭐ La pregunta autoritativa para el inquilino que tiene el dato ────────
  console.log('─'.repeat(86));
  console.log('  ⭐ Y lo que dice el CATÁLOGO — qué ubicación USA una tabla de verdad\n');
  for (const [ws, n] of nPorWs) {
    if (n === 0) continue;
    const loc = await ubicacionDeUnaTabla(ws);
    console.log(`     ${ws.slice(0, 8)} (${n} datasets) → ${loc ?? '⚠️ no se pudo resolver'}`);
  }

  console.log('\n' + '═'.repeat(86));
  console.log('  VEREDICTO — qué puede reparar D·4 y qué no\n');
  for (const v of veredictos) {
    console.log(`   ${v.ws.slice(0, 8)}  lado con bytes: ${v.lado.padEnd(10)} ${v.nota}`);
  }
  console.log(
    '\n   ⚠️ Un inquilino con bytes en AMBOS lados no lo decide una sonda: es una\n' +
      '      fusión, y la decisión de qué se conserva es del owner.\n',
  );
  console.log('═'.repeat(86) + '\n');
}

main().catch((e) => { console.error(e); process.exit(2); });
