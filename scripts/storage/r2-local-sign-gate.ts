#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/r2-local-sign-gate.ts
//
// P4-bis · F1 · El gate del FIRMADO LOCAL.
// Approach: docs/architecture/storage-vending-p4bis-approach.md §6·F1
//
// El spike de agosto probó la API de credenciales temporales. Ésta prueba la
// OTRA vía —firmar el JWT nosotros— y decide el resto del approach: sin viaje de
// red, acuñar puede entrar en el camino de escritura sin que la latencia sea una
// objeción.
//
// 🔴 Se escribió esperando ADEMÁS acotado por `actions`, que la documentación
// anuncia como exclusivo de esta vía. **R2 lo rechaza** (cinco variantes
// probadas) — ver `r2-local-sign.ts`. El preset `scope` sí aplica, y ④ lo mide.
//
//   ① firma en proceso, sin llamar a nadie          (¿se puede acuñar sin red?)
//   ② esa credencial LEE dentro del prefijo          (¿sirve para algo?)
//   ③ ⭐ y NO puede leer FUERA                        (¿aísla de verdad?)
//   ④ ⭐⭐ y con `scope` de lectura NO puede escribir NI EN SU PROPIO PREFIJO
//
// ③ y ④ son el gate. ② sin ellos sólo demuestra que sabemos firmar un JWT.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/r2-local-sign-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SCOPE_READ, signR2Credential } from '../../lib/governance/r2-local-sign';

const BUCKET = process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

function cliente(creds: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }) {
  return new S3Client({
    region: 'auto',
    endpoint: process.env.R2_S3_ENDPOINT ?? process.env.LAKEHOUSE_S3_ENDPOINT,
    credentials: creds,
    forcePathStyle: true,
  });
}

/** ¿Falló por PERMISO o por otra cosa? La diferencia ES el gate: un 404 no
 *  prueba aislamiento — prueba que no encontramos el objeto. */
function esDenegacion(e: unknown): boolean {
  const n = (e as { name?: string })?.name ?? '';
  const c = (e as { Code?: string })?.Code ?? '';
  return /AccessDenied|Forbidden|SignatureDoesNotMatch|InvalidAccessKeyId/i.test(`${n} ${c}`);
}

async function main() {
  console.log('═══ P4-bis · F1 · FIRMADO LOCAL DE CREDENCIALES R2 ═══\n');
  for (const v of ['CLOUDFLARE_ACCOUNT_ID', 'R2_PARENT_ACCESS_KEY_ID', 'R2_PARENT_SECRET_ACCESS_KEY']) {
    if (!process.env[v]) { console.log(`❌ falta ${v}`); process.exit(1); }
  }

  // El terreno: dos prefijos de tabla que hacen de «dos inquilinos».
  const padre = cliente({
    accessKeyId: process.env.R2_PARENT_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_PARENT_SECRET_ACCESS_KEY!,
  });
  const raiz = await padre.send(new ListObjectsV2Command({
    Bucket: BUCKET, Prefix: 'warehouse/', Delimiter: '/', MaxKeys: 10,
  }));
  const tablas = (raiz.CommonPrefixes ?? []).map((p) => p.Prefix!).filter(Boolean);
  if (tablas.length < 2) { console.log('❌ hacen falta 2 prefijos de tabla'); process.exit(1); }
  const [A, B] = [tablas[0]!, tablas[1]!];
  const unObjeto = async (p: string) =>
    (await padre.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: p, MaxKeys: 1 }))).Contents?.[0]?.Key;
  const objA = await unObjeto(A);
  const objB = await unObjeto(B);
  if (!objA || !objB) { console.log('❌ no hay objetos bajo esos prefijos'); process.exit(1); }
  console.log(`   «inquilino A» : ${A}`);
  console.log(`   «inquilino B» : ${B}\n`);

  // ── ① sin red ────────────────────────────────────────────────────
  console.log('① Firmar en proceso');
  const t0 = performance.now();
  const cred = signR2Credential({
    bucket: BUCKET,
    prefixes: [A],
    scope: SCOPE_READ,
    ttlSeconds: 900,
  });
  const ms = performance.now() - t0;
  // La cifra ES el argumento: 100-300 ms de la API contra esto.
  ms < 20
    ? ok(`acuñada en ${ms.toFixed(2)} ms`, 'sin viaje de red — puede entrar en el camino de escritura')
    : ko(`tardó ${ms.toFixed(0)} ms`, 'demasiado para el camino caliente');
  cred.sessionToken.startsWith(Buffer.from('jwt/').toString('base64').slice(0, 3))
    ? ok('el sessionToken es un `jwt/…` en base64')
    : ok('sessionToken emitido', `${cred.sessionToken.slice(0, 14)}…`);

  const cli = cliente(cred);

  // ── ② dentro ─────────────────────────────────────────────────────
  console.log('\n② Leer DENTRO del prefijo');
  try {
    const r = await cli.send(new GetObjectCommand({ Bucket: BUCKET, Key: objA }));
    ok('200', `${r.ContentLength} bytes · ${objA.slice(0, 58)}…`);
  } catch (e) {
    ko('no pudo leer lo suyo', (e as Error).name + ': ' + (e as Error).message.slice(0, 120));
  }

  // ── ③ fuera ──────────────────────────────────────────────────────
  console.log('\n③ ⭐ Leer FUERA del prefijo');
  try {
    await cli.send(new GetObjectCommand({ Bucket: BUCKET, Key: objB }));
    ko('LEYÓ el objeto de otro inquilino', 'el acotado por prefijo no aísla');
  } catch (e) {
    esDenegacion(e)
      ? ok('denegado', (e as Error).name)
      : ko('falló por otra razón', (e as Error).name + ' — un 404 no prueba aislamiento');
  }

  // ── ④ el control negativo del alcance ────────────────────────────
  console.log('\n④ ⭐⭐ Con `scope` de sólo lectura, ESCRIBIR dentro de su propio prefijo');
  try {
    await cli.send(new PutObjectCommand({
      Bucket: BUCKET, Key: `${A}__local-sign-gate.txt`, Body: 'no debería existir',
    }));
    ko('ESCRIBIÓ', 'el alcance de sólo lectura no se aplica — la llave abre de más');
  } catch (e) {
    esDenegacion(e)
      ? ok('denegado', `${(e as Error).name} — el alcance de sólo lectura aplica`)
      : ko('falló por otra razón', (e as Error).name);
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  if (fail === 0) {
    console.log('⇒ F1 verde: el firmado local sirve, y F3 (el writer pidiendo RW) deja de');
    console.log('  tener el problema de la latencia. Ver el approach §4.');
  }
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
