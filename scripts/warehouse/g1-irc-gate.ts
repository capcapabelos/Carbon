#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/warehouse/g1-irc-gate.ts
//
// ⭐ G·1 · **EL GATE DEL IRC ABSORBIDO** — que lo que dice el servidor haya
// llegado de verdad a R2.
// Manifiesto: infra/gke/g1-gravitino-irc.yaml · Mapa: index-gobernanza-mapa.md §8·1
//
// ── POR QUÉ ESTE GATE Y NO `kubectl get pods` ──────────────────────
// «Un pod `Ready` no es un worker que ejecute» —la trampa nº4 de F5— y aquí es
// peor: el servidor devuelve la ruta `s3://…` en su respuesta **antes** de saber
// si el objeto existe. La primera sonda de R1 salió verde con **cero objetos** en
// el bucket, porque el backend `memory` nunca toca el almacenamiento.
//
// ⇒ Este gate NO le pregunta al servidor: **lista el bucket**.
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/g1-irc-gate.ts
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/g1-irc-gate.ts --clean
// ═══════════════════════════════════════════════════════════════════

import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';

/** ⚠️ El prefijo de SONDEO, no el warehouse real. Mientras el IRC apunte aquí no
 *  puede tocar dato de producción — es la mitad del «nace inerte». */
const PREFIJO = '_probe-gravitino/';

const s3 = new S3Client({
  region: process.env.LAKEHOUSE_S3_REGION || 'auto',
  endpoint: process.env.LAKEHOUSE_S3_ENDPOINT!,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.LAKEHOUSE_S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY!,
  },
});
const Bucket = process.env.LAKEHOUSE_S3_BUCKET || 'lakehouse';

async function main() {
  console.log('═══ G·1 · EL IRC DE GRAVITINO, MEDIDO EN EL BUCKET ═══\n');

  const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: PREFIJO }));
  const objs = r.Contents ?? [];

  console.log(`objetos bajo ${PREFIJO} — ${objs.length}`);
  for (const o of objs) console.log(`   ${o.Key}  (${o.Size} B)`);

  // El veredicto: metadata Iceberg escrita por Gravitino en Cloudflare R2.
  const metadatas = objs.filter((o) => o.Key?.endsWith('.metadata.json'));
  console.log(
    metadatas.length > 0
      ? `\n✅ ${metadatas.length} metadata.json en R2 — Gravitino escribe con path-style + region=auto`
      : '\n❌ CERO metadata.json — el servidor declaró la ruta y no escribió (¿backend `memory`?)',
  );

  if (process.argv.includes('--clean') && objs.length) {
    await s3.send(new DeleteObjectsCommand({
      Bucket, Delete: { Objects: objs.map((o) => ({ Key: o.Key! })) },
    }));
    console.log(`🧹 borrados ${objs.length} objetos de sondeo`);
  }

  process.exit(metadatas.length > 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
