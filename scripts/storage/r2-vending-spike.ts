#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/r2-vending-spike.ts
//
// F1 · ⭐ EL SPIKE QUE DECIDE EL DISEÑO DEL AISLAMIENTO DE ALMACENAMIENTO.
// Approach: docs/architecture/storage-tenancy-approach.md §3-ter
//
// ── LA PREGUNTA, Y POR QUÉ NO ESTÁ YA CONTESTADA ───────────────────
// El 2026-07-09 se midió que **el vending de Lakekeeper contra R2 estaba roto**
// (`actions` no soportadas — lakekeeper#1630). De ahí se dedujo, y se escribió en
// cuatro documentos, que «R2 no soporta vending».
//
// **Eso no es lo que se midió.** Se midió la implementación de un tercero
// llamando a esa API. La Temp-Credentials API de R2 documenta acotado **por
// prefijo** y TTL, y llamándola nosotros no nos ata su forma de usarla.
//
// La distinción no es académica: de ella depende si el aislamiento por
// organización puede ser «credencial efímera acotada por petición» —sin techo de
// clientes— o si hay que replegarse a un token por organización, que Cloudflare
// limita a 500 por cuenta ⇒ ~160-250 organizaciones contando escritor y lector.
//
// ── LO QUE SE PRUEBA, Y EL ORDEN IMPORTA ───────────────────────────
//   ① se acuña una credencial acotada a un prefijo           (¿existe la API?)
//   ② esa credencial LEE un objeto DENTRO del prefijo        (¿sirve para algo?)
//   ③ ⭐ y NO puede leer uno FUERA del prefijo               (¿aísla de verdad?)
//
// **③ es el spike.** ① y ② sin ③ describen una API que funciona y no aísla nada:
// exactamente el estado de hoy con una llave más corta.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/r2-vending-spike.ts
// ═══════════════════════════════════════════════════════════════════

import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';

const BUCKET = 'lakehouse';

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

function cliente(creds: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }) {
  return new S3Client({
    region: 'auto',
    endpoint: process.env.R2_S3_ENDPOINT,
    credentials: creds,
    forcePathStyle: true,
  });
}

/** La llamada que decide todo: ¿existe y acota? */
async function acunarCredencial(prefijo: string, ttlSeconds = 900) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/r2/temp-access-credentials`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        bucket: BUCKET,
        parentAccessKeyId: process.env.R2_PARENT_ACCESS_KEY_ID,
        permission: 'object-read-only',
        ttlSeconds,
        prefixes: [prefijo],
      }),
    },
  );
  const body = (await res.json()) as {
    success?: boolean;
    errors?: unknown;
    result?: { accessKeyId: string; secretAccessKey: string; sessionToken: string };
  };
  return { status: res.status, body };
}

async function main() {
  console.log('═══ F1 · SPIKE DEL VENDING DE R2 ═══\n');
  for (const v of ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'R2_PARENT_ACCESS_KEY_ID', 'R2_S3_ENDPOINT']) {
    if (!process.env[v]) { console.log(`❌ falta ${v}`); process.exit(1); }
  }

  // ── El terreno: dos tablas distintas, que hacen de «dos inquilinos» ──
  const padre = cliente({
    accessKeyId: process.env.R2_PARENT_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_PARENT_SECRET_ACCESS_KEY!,
  });
  const raiz = await padre.send(new ListObjectsV2Command({
    Bucket: BUCKET, Prefix: 'warehouse/', Delimiter: '/', MaxKeys: 10,
  }));
  const tablas = (raiz.CommonPrefixes ?? []).map((p) => p.Prefix!).filter(Boolean);
  if (tablas.length < 2) { console.log(`❌ hacen falta 2 prefijos de tabla; hay ${tablas.length}`); process.exit(1); }
  const [A, B] = [tablas[0]!, tablas[1]!];

  const unObjeto = async (prefijo: string) => {
    const r = await padre.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefijo, MaxKeys: 1 }));
    return r.Contents?.[0]?.Key;
  };
  const objA = await unObjeto(A);
  const objB = await unObjeto(B);
  if (!objA || !objB) { console.log('❌ no hay objetos bajo esos prefijos'); process.exit(1); }
  console.log(`   «inquilino A» : ${A}`);
  console.log(`   «inquilino B» : ${B}\n`);

  // ── ① ────────────────────────────────────────────────────────────
  console.log('① Acuñar una credencial acotada al prefijo de A');
  const { status, body } = await acunarCredencial(A);
  if (!body.result?.accessKeyId) {
    ko(`la API no devolvió credencial (${status})`, JSON.stringify(body.errors ?? body).slice(0, 300));
    console.log('\n⇒ Si esto falla, el diseño se repliega a §3-quater del approach:');
    console.log('  bucket y token por organización como TIER, no como arquitectura.');
    console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
    process.exit(1);
  }
  ok('credencial acuñada', `caduca en 900 s · sesión ${body.result.sessionToken.slice(0, 12)}…`);

  const acotado = cliente({
    accessKeyId: body.result.accessKeyId,
    secretAccessKey: body.result.secretAccessKey,
    sessionToken: body.result.sessionToken,
  });

  // ── ② ────────────────────────────────────────────────────────────
  console.log('\n② Leer un objeto DENTRO del prefijo');
  try {
    const r = await acotado.send(new GetObjectCommand({ Bucket: BUCKET, Key: objA }));
    ok('200 — la credencial sirve para leer', `${r.ContentLength} bytes`);
  } catch (e: any) {
    ko('no pudo leer lo suyo', `${e.name}: ${String(e.message).slice(0, 80)}`);
  }

  // ── ③ el spike ───────────────────────────────────────────────────
  console.log('\n③ ⭐ …y el mismo intento sobre un objeto FUERA del prefijo');
  try {
    await acotado.send(new GetObjectCommand({ Bucket: BUCKET, Key: objB }));
    ko('LEYÓ lo que no era suyo', 'el prefijo no acota: el aislamiento sería aparente');
  } catch (e: any) {
    /^(AccessDenied|Unauthorized|Forbidden)/.test(e.name)
      ? ok(`${e.name} — el prefijo ACOTA de verdad`)
      : ko('falló, pero por otra razón', `${e.name}: ${String(e.message).slice(0, 80)}`);
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  console.log(
    fail === 0
      ? '⇒ El diseño se sostiene: credencial efímera acotada por petición, sin techo de clientes.'
      : '⇒ Repliegue: §3-quater del approach (bucket y token por organización como TIER).',
  );
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
