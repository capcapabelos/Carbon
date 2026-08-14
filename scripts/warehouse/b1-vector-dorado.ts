// scripts/warehouse/b1-vector-dorado.ts
//
// B·1 · EL VECTOR DORADO — lo que ata el Java a la sonda de B·0
//
// El secreto temporal es el SHA-256 del JWT **serializado**. Eso convierte el orden de los
// claims y el escapado del JSON en parte del contrato: dos implementaciones que emitan las
// mismas claves en distinto orden derivan secretos DISTINTOS, y la única señal sería un
// 403 en producción.
//
// Este script imprime el token y el secreto que produce la implementación de referencia
// (`jose`, la misma de `b0-jwt-r2-temporal.ts`) para unas entradas FIJAS y SINTÉTICAS. El
// gate de Java exige el mismo resultado byte a byte.
//
// ⭐ Las entradas son inventadas a propósito: el vector se puede commitear porque no hay
// ningún secreto real dentro.
//
// Correr: npx tsx scripts/warehouse/b1-vector-dorado.ts

import { createHash } from 'node:crypto';
import { SignJWT } from 'jose';

const HOST = 'c0ffee0000000000000000000000dead.r2.cloudflarestorage.com';
const ACCOUNT = 'c0ffee0000000000000000000000dead';
const PARENT_ID = 'f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0';
const PARENT_SECRET = 'no-es-un-secreto-de-verdad-solo-un-vector-de-prueba';
const BUCKET = 'lakehouse';
const PREFIXES = ['w_deadbeef/ns/tabla/'];
const IAT = 1_700_000_000;
const TTL = 900;

async function main(): Promise<void> {
  const jwt = await new SignJWT({
    bucket: BUCKET,
    scope: 'object-read-only',
    paths: { prefixPaths: PREFIXES, objectPaths: [] },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(ACCOUNT)
    .setIssuer(PARENT_ID)
    .setAudience(HOST)
    .setIssuedAt(IAT)
    .setExpirationTime(IAT + TTL)
    .sign(new TextEncoder().encode(PARENT_SECRET));

  const secret = createHash('sha256').update(jwt).digest('hex');
  const session = Buffer.from(`jwt/${jwt}`).toString('base64');

  console.log('\nB·1 · vector dorado (entradas sintéticas, sin secretos reales)\n');
  console.log(`  iat/exp        ${IAT} / ${IAT + TTL}`);
  console.log(`  claims         ${Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')}`);
  console.log(`\n  JWT            ${jwt}`);
  console.log(`\n  secretAccessKey ${secret}`);
  console.log(`  sessionToken    ${session}`);
  console.log(`  expireTimeInMs  ${(IAT + TTL) * 1000}\n`);
}

main().catch((e) => { console.error('⛔', e); process.exit(1); });
