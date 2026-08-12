#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════════════════
// EL DIFERENCIAL EN FRÍO — ¿el catálogo SIRVE el `metadata.json`, o lo RECONSTRUYE?
//
// Sostiene la capa 2 de `docs/piezas/CATALOG-STORE.md`. La pregunta no se puede
// responder mirando el esquema: hay que poner las dos representaciones al lado.
//
//   ① lo que devuelve `loadTable`            (el catálogo)
//   ② el objeto que hay en `metadata-location` (el fichero en R2, gzip)
//
// **Se compara el TEXTO CRUDO, nunca `JSON.parse`.** Los `snapshot-id` de Iceberg
// son enteros de 64 bits y en JS todo número es un double: parsear los mutila en
// silencio y las dos partes salen «iguales» porque están mal las dos. Ese fue un
// bloqueante de escritura entero (ver `lib/governance/lossless-json.ts`), y este
// script lo demuestra al final en vez de tropezar con él.
//
// SÓLO LECTURA.
// Correr:  npx tsx scripts/storage/diferencial-metadata.ts [namespace] [tabla]
// ═══════════════════════════════════════════════════════════════════════════════

import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function env(k: string): string | undefined {
  if (process.env[k]) return process.env[k];
  try {
    const f = readFileSync(join(__dirname, '..', '..', '.env.local'), 'utf-8');
    for (const l of f.split('\n')) {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === k) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* noop */ }
  return undefined;
}

const REST = (env('LAKEHOUSE_REST_URI') ?? '').replace(/\/$/, '');
/** El separador de namespaces multinivel de la spec REST. */
const NS_SEP = '';

async function token(): Promise<string> {
  const [id, s] = env('LAKEHOUSE_CATALOG_CREDENTIAL')!.split(':');
  const r = await fetch(env('LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI')!, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id!,
      client_secret: s!,
      scope: env('LAKEHOUSE_CATALOG_SCOPE') ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`OIDC ${r.status}`);
  return ((await r.json()) as any).access_token;
}

/** Recorta el objeto `metadata` de la respuesta como TEXTO, equilibrando llaves. */
function recortarMetadata(crudo: string): string {
  const i = crudo.indexOf('"metadata":');
  const desde = crudo.indexOf('{', i);
  let prof = 0;
  for (let k = desde; k < crudo.length; k++) {
    if (crudo[k] === '{') prof++;
    else if (crudo[k] === '}' && --prof === 0) return crudo.slice(desde, k + 1);
  }
  return crudo.slice(desde);
}

async function main(): Promise<void> {
  const ns = (process.argv[2] ?? 'main.default').split('.');
  const tabla = process.argv[3] ?? 'ds_3f5ac26dea1f4fe8b4de094ec117487d';

  const tok = await token();
  const cfg = await (await fetch(`${REST}/v1/config?warehouse=${env('LAKEHOUSE_REST_WAREHOUSE') ?? 'lakehouse'}`, {
    headers: { Authorization: `Bearer ${tok}` },
  })).json() as any;
  const prefix = cfg?.overrides?.prefix ?? cfg?.defaults?.prefix ?? '';

  const res = await fetch(
    `${REST}/v1/${prefix}/namespaces/${encodeURIComponent(ns.join(NS_SEP))}/tables/${encodeURIComponent(tabla)}`,
    { headers: { Authorization: `Bearer ${tok}` } },
  );
  const crudo = await res.text();
  const mm = /"metadata-location"\s*:\s*"([^"]+)"/.exec(crudo);
  if (!mm) { console.error(`sin metadata-location (${res.status}): ${crudo.slice(0, 300)}`); process.exit(1); }
  const loc = mm[1]!;
  const [, bucket, key] = /^s3:\/\/([^/]+)\/(.+)$/.exec(loc)!;

  const s3 = new S3Client({
    region: env('LAKEHOUSE_S3_REGION') ?? 'auto',
    endpoint: env('R2_S3_ENDPOINT') ?? env('LAKEHOUSE_S3_ENDPOINT')!,
    credentials: {
      accessKeyId: env('R2_PARENT_ACCESS_KEY_ID')!,
      secretAccessKey: env('R2_PARENT_SECRET_ACCESS_KEY')!,
    },
  });
  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key! }));
  const bruto = Buffer.from(await obj.Body!.transformToByteArray());
  const fichero = key!.endsWith('.gz.metadata.json') ? gunzipSync(bruto).toString('utf8') : bruto.toString('utf8');
  const respuesta = recortarMetadata(crudo);

  console.log(`tabla             ${ns.join('.')}.${tabla}`);
  console.log(`metadata-location ${loc}`);
  console.log(`fichero en R2     ${bruto.length} B comprimidos → ${fichero.length} B`);
  console.log(`respuesta REST    ${respuesta.length} B`);
  console.log(`\n¿idénticos byte a byte?  ${fichero === respuesta ? 'SÍ' : 'NO'}`);

  if (fichero !== respuesta) {
    let d = 0;
    while (d < Math.min(fichero.length, respuesta.length) && fichero[d] === respuesta[d]) d++;
    console.log(`primera divergencia en el byte ${d} de ${fichero.length}:`);
    console.log(`  fichero  : …${fichero.slice(Math.max(0, d - 70), d + 70)}`);
    console.log(`  respuesta: …${respuesta.slice(Math.max(0, d - 70), d + 70)}`);
    console.log(
      fichero.length === respuesta.length
        ? '\n⭐ MISMA LONGITUD y contenido distinto ⇒ mismos datos, OTRO ORDEN: el catálogo re-serializa.'
        : '\n⚠️ longitudes distintas: hay contenido distinto, no sólo orden.',
    );
  }

  const id = /"current-snapshot-id"\s*:\s*(-?\d+)/.exec(fichero)?.[1];
  if (id) {
    console.log(`\ncurrent-snapshot-id  ${id}`);
    console.log(`lo que JSON.parse deja: ${Number(id)}  ${String(Number(id)) === id ? '(intacto)' : '⛔ MUTILADO'}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
