#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/duck-ro-credential-gate.ts
//
// P1 · El CONTROL NEGATIVO de la credencial de sólo lectura de `duck-server`.
// Approach: docs/architecture/substrate-critique-distributed-engine.md §6·P1
//
// 🔴 Por qué existe. El paso B del perímetro se dio por hecho: la variable
// `LAKEHOUSE_S3_RO_ACCESS_KEY_ID` estaba puesta y el log de arranque decía
// «r2 secret usa la credencial de SOLO LECTURA (perimetro B)». Medido el
// 2026-08-05 contra Railway: **es EL MISMO valor que la read-write**. El
// perímetro no existía, y nada lo dijo — porque la verificación del runbook
// comprobaba que `ml-runner` seguía escribiendo, que es OTRA cosa.
//
// Un nombre de variable no es una capacidad. Una capacidad se mide intentando
// usarla y viendo que NO se puede:
//
//   ① las dos llaves son DISTINTAS            (el fallo que teníamos)
//   ② la RO sí LEE                            (¿sirve para algo?)
//   ③ ⭐ la RO NO puede ESCRIBIR               (el control negativo)
//   ④ ⭐ la RO NO puede BORRAR
//
// ③ y ④ son el gate. ① y ② sin ellos sólo demuestran que hay dos strings.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/duck-ro-credential-gate.ts
// ═══════════════════════════════════════════════════════════════════

import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const BUCKET = process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
const PREFIJO_SONDA = 'warehouse/_gates/duck-ro-credential-gate';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

function cliente(accessKeyId: string, secretAccessKey: string) {
  return new S3Client({
    region: process.env.LAKEHOUSE_S3_REGION ?? 'auto',
    endpoint: process.env.LAKEHOUSE_S3_ENDPOINT,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
}

/** ¿Falló por PERMISO o por otra cosa? La diferencia ES el gate: un fallo de red o
 *  un bucket inexistente no prueban nada — probarían que la sonda está mal. */
function esDenegacion(e: unknown): boolean {
  const n = (e as { name?: string })?.name ?? '';
  const c = (e as { Code?: string })?.Code ?? '';
  const s = (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode ?? 0;
  return /AccessDenied|Forbidden|InvalidAccessKeyId|SignatureDoesNotMatch/i.test(`${n} ${c}`)
    || s === 401 || s === 403;
}

async function main() {
  console.log('═══ P1 · CONTROL NEGATIVO DE LA CREDENCIAL RO DE duck-server ═══\n');

  const rwId = process.env.LAKEHOUSE_S3_ACCESS_KEY_ID;
  const rwSec = process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY;
  const roId = process.env.LAKEHOUSE_S3_RO_ACCESS_KEY_ID;
  const roSec = process.env.LAKEHOUSE_S3_RO_SECRET_ACCESS_KEY;

  if (!process.env.LAKEHOUSE_S3_ENDPOINT || !rwId || !rwSec) {
    console.log('❌ faltan LAKEHOUSE_S3_ENDPOINT / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY');
    process.exit(1);
  }
  if (!roId || !roSec) {
    console.log('❌ no hay credencial RO configurada (LAKEHOUSE_S3_RO_ACCESS_KEY_ID / _SECRET_ACCESS_KEY)');
    console.log('   → duck-server está sirviendo con la llave que ESCRIBE todo el warehouse.');
    console.log('   → docs/runbooks/storage-perimeter-a-b.md §2');
    process.exit(1);
  }

  // ── ① las dos llaves son DISTINTAS ──────────────────────────────────────────
  console.log('① ¿son dos llaves, o la misma dos veces?');
  if (roId === rwId) {
    ko('la RO es EL MISMO access key que la RW',
       'el perímetro no existe: la variable está, la capacidad no');
  } else {
    ok('access key RO distinto del RW', `${roId.slice(0, 6)}… vs ${rwId.slice(0, 6)}…`);
  }
  if (roSec === rwSec) ko('el secret RO también es el mismo'); else ok('secret RO distinto');

  const ro = cliente(roId, roSec);
  const rw = cliente(rwId, rwSec);

  // ── ② la RO sí LEE ──────────────────────────────────────────────────────────
  console.log('\n② ¿la RO sigue sirviendo para lo suyo (leer)?');
  let objeto: string | undefined;
  try {
    const l = await ro.send(new ListObjectsV2Command({
      Bucket: BUCKET, Prefix: 'warehouse/', MaxKeys: 5,
    }));
    objeto = l.Contents?.[0]?.Key;
    ok('LIST con la RO', `${l.KeyCount ?? 0} objeto(s)`);
  } catch (e) {
    ko('LIST con la RO', (e as Error).message.slice(0, 120));
  }
  if (objeto) {
    try {
      await ro.send(new GetObjectCommand({ Bucket: BUCKET, Key: objeto }));
      ok('GET con la RO', objeto.slice(0, 70));
    } catch (e) {
      ko('GET con la RO', (e as Error).message.slice(0, 120));
    }
  } else {
    console.log('   ⚠️  sin objetos que leer — ② no concluye (no es un fallo del perímetro)');
  }

  // ── ③ ⭐ la RO NO puede ESCRIBIR ─────────────────────────────────────────────
  //
  // La clave sonda va bajo un prefijo propio y marcado. Si el PUT tiene éxito —o
  // sea, si la llave NO es de sólo lectura— se limpia con la RW, porque dejar
  // basura en el warehouse por culpa de una sonda sería un daño propio.
  console.log('\n③ ⭐ ¿puede ESCRIBIR? (debe fallar por PERMISO)');
  const clave = `${PREFIJO_SONDA}/${process.pid}-${Date.now()}.txt`;
  let seEscribio = false;
  try {
    await ro.send(new PutObjectCommand({
      Bucket: BUCKET, Key: clave, Body: 'duck-ro-credential-gate',
    }));
    seEscribio = true;
    ko('el PUT con la RO FUNCIONÓ', 'esa credencial NO es de sólo lectura');
  } catch (e) {
    if (esDenegacion(e)) ok('PUT rechazado por permiso', (e as Error).name);
    else ko('el PUT falló por OTRA cosa', `${(e as Error).name}: ${(e as Error).message.slice(0, 100)}`);
  }
  if (seEscribio) {
    try {
      await rw.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: clave }));
      console.log('   🧹 objeto de la sonda borrado con la RW');
    } catch {
      console.log(`   ⚠️  no se pudo limpiar ${clave} — bórralo a mano`);
    }
  }

  // ── ④ ⭐ la RO NO puede BORRAR ───────────────────────────────────────────────
  //
  // Se intenta borrar una clave que NO existe. R2 devuelve éxito al borrar algo
  // inexistente cuando SÍ hay permiso, así que aquí lo único que se acepta como
  // aprobado es una DENEGACIÓN explícita.
  console.log('\n④ ⭐ ¿puede BORRAR? (debe fallar por PERMISO)');
  try {
    await ro.send(new DeleteObjectCommand({
      Bucket: BUCKET, Key: `${PREFIJO_SONDA}/inexistente-${Date.now()}.txt`,
    }));
    ko('el DELETE con la RO no fue rechazado', 'la credencial concede borrado');
  } catch (e) {
    if (esDenegacion(e)) ok('DELETE rechazado por permiso', (e as Error).name);
    else ko('el DELETE falló por OTRA cosa', (e as Error).name);
  }

  // Los clientes del SDK dejan sockets keep-alive abiertos: sin esto el proceso
  // imprime el veredicto y NO termina — o sea, en CI queda colgado dando la
  // impresión de que el gate «tarda», que es la peor forma de fallar.
  ro.destroy();
  rw.destroy();

  console.log(`\n${'═'.repeat(60)}`);
  console.log(`   ${pass} ✅   ${fail} ❌`);
  if (fail > 0) {
    console.log('\n   El perímetro B NO está puesto. Runbook: docs/runbooks/storage-perimeter-a-b.md');
    return 1;
  }
  console.log('\n   Perímetro B verificado: duck-server lee y NO puede escribir.');
  return 0;
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((e) => { console.error(e); process.exit(1); });
