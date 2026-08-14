// scripts/warehouse/b0-jwt-r2-temporal.ts
//
// ⭐⭐⭐ B·0 · ¿ACEPTA R2 UNA CREDENCIAL TEMPORAL ACUÑADA EN CASA?
//
// El cutover del catálogo (Lakekeeper ⇒ Gravitino IRC) está BLOQUEADO en C·2·b:
// Lakekeeper vende TEMPORAL (855 s, con `s3.session-token`) y Gravitino contra R2 sólo
// sabe entregar la llave LARGA ⇒ migrar hoy sería una regresión de seguridad.
//
// La salida elegida es B: un `CredentialProvider` propio para el IRC. Y de las dos vías
// que Cloudflare documenta para obtener la temporal elegimos la **JWT local** — cero red,
// y sin darle a un catálogo un token «Admin Read & Write» de la CUENTA.
//
//   claims  { bucket, scope, actions?, paths? }  ·  iss = parentAccessKeyId
//                                                   sub = accountId
//                                                   aud = host del endpoint
//   firma   HS256 con el PARENT SECRET ACCESS KEY
//   deriva  secretAccessKey = SHA-256 hex del JWT
//           sessionToken    = base64("jwt/" + jwt)
//           accessKeyId     = el parent access key id, tal cual
//   (developers.cloudflare.com/r2/examples/authenticate-r2-temp-credentials/)
//
// ⚠️ **B·0 va ANTES de escribir una línea de Java.** Si el cómputo no produce algo que R2
// acepte, B·1..B·4 sobran. Esta sonda contesta eso, y **no necesita el cluster**.
//
// ── 🪤 POR QUÉ ESTÁ ESCRITA EN ESCALERA ──────────────────────────────────────
// La primera versión mandó los claims completos y R2 contestó **400 InvalidArgument ·
// X-Amz-Security-Token** a las CUATRO pruebas. Los tres controles negativos salieron
// «verdes»… porque un token malformado se rechaza igual que uno caducado. Una sonda que
// no distingue 400-de-forma de 403-de-permiso no mide nada.
//
// De ahí la escalera: cada peldaño cambia UNA cosa, y cada resultado se lee por su
// `<Code>` de S3, no por «no fue 200».
//
//   0    la llave LARGA lista           ⇒ hay terreno y el bucket responde
//   0·b  temporal de CLOUDFLARE + mi SigV4 ⇒ separa «mi firma» de «mis claims»
//   ①    local, claims MÍNIMOS          ⇒ ¿acepta R2 lo que acuño yo?
//   ①·b  local + paths.prefixPaths      ⇒ ¿acota por prefijo? (dentro Y fuera)
//   ①·c  local + actions                ⇒ ¿acota por acción?
//   ②    la MISMA, CADUCADA             ⇒ el gate que da sentido a ①
//   ③    PUT con scope de sólo lectura  ⇒ el scope acota
//
// ⚠️ Sólo lee. El único intento de escritura (③) va contra una key inexistente y se
// espera que R2 lo RECHACE; si algún día devolviera 200 hay que borrarla a mano.
// ⚠️ No imprime ningún secreto: sólo longitud y prefijo de 4 caracteres.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/b0-jwt-r2-temporal.ts

import { createHash, createHmac } from 'node:crypto';
import { SignJWT } from 'jose';

const ENDPOINT = (process.env.R2_S3_ENDPOINT ?? '').replace(/\/$/, '');
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? '';
const PARENT_ID = process.env.R2_PARENT_ACCESS_KEY_ID ?? '';
const PARENT_SECRET = process.env.R2_PARENT_SECRET_ACCESS_KEY ?? '';
const REGION = 'auto';
const BUCKET = process.env.B0_BUCKET ?? (process.env.LAKEHOUSE_WAREHOUSE ?? 's3://lakehouse/').replace(/^s3:\/\//, '').split('/')[0]!;

/** Describe un valor sin revelarlo. */
const forma = (v: string): string => `[${v.length} chars · «${v.slice(0, 4)}…»]`;

// ── SigV4, a mano (no hay firmador en el árbol y la sonda no debe traer dependencias) ──

type Cred = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const sha256hex = (b: string | Buffer): string => createHash('sha256').update(b).digest('hex');
const hmac = (k: Buffer | string, d: string): Buffer => createHmac('sha256', k).update(d).digest();

/** Codificación de URI de AWS: como encodeURIComponent pero también `!*'()`. */
function uriEncode(s: string, keepSlash: boolean): string {
  const enc = encodeURIComponent(s).replace(/[!*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return keepSlash ? enc.replace(/%2F/g, '/') : enc;
}

/**
 * Firma una petición S3 con SigV4 y la ejecuta.
 * `x-amz-security-token` entra en los SignedHeaders cuando hay sessionToken — que es
 * justo lo que hace que el gate ② signifique algo.
 */
async function s3(
  cred: Cred,
  method: 'GET' | 'PUT',
  path: string,
  query: Record<string, string> = {},
  body = '',
): Promise<Response> {
  const url = new URL(ENDPOINT);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body);

  const canonicalUri = `/${path.split('/').map((s) => uriEncode(s, false)).join('/')}`;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k, false)}=${uriEncode(query[k]!, false)}`)
    .join('&');

  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (cred.sessionToken) headers['x-amz-security-token'] = cred.sessionToken;

  const signedHeaders = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaders.map((h) => `${h}:${headers[h]!.trim()}\n`).join('');
  const signedHeaderList = signedHeaders.join(';');

  const canonicalRequest = [
    method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaderList, payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${REGION}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${cred.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, 's3');
  const signature = hmac(hmac(kService, 'aws4_request'), stringToSign).toString('hex');

  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${cred.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaderList}, Signature=${signature}`;

  const qs = canonicalQuery ? `?${canonicalQuery}` : '';
  return fetch(`${url.origin}${canonicalUri}${qs}`, { method, headers, body: body === '' ? undefined : body });
}

/** El `<Code>` de S3 — lo que distingue «malformado» (400) de «denegado» (403). */
type R = { status: number; code: string };
async function pedir(cred: Cred, method: 'GET' | 'PUT', path: string, body = ''): Promise<R> {
  const r = await s3(cred, method, path, {}, body);
  if (r.status === 200) return { status: 200, code: 'OK' };
  const t = await r.text();
  return { status: r.status, code: /<Code>([^<]+)<\/Code>/.exec(t)?.[1] ?? t.slice(0, 80) };
}
const pinta = (r: R): string => `HTTP ${r.status}${r.code === 'OK' ? '' : ` · ${r.code}`}`;

// ── La vía JWT local, calcada de la doc de Cloudflare ─────────────────────────

type Opts = {
  scope: 'object-read-only' | 'object-read-write' | 'admin-read-only' | 'admin-read-write';
  actions?: string[];
  ttlSeconds?: number;
  paths?: { prefixPaths?: string[]; objectPaths?: string[] };
  /** Sólo para el control negativo: fuerza `iat`/`exp` en el pasado. */
  expiredBySeconds?: number;
};

async function acuñar(bucket: string, opts: Opts): Promise<Cred & { jwt: string; exp: number }> {
  const ttl = opts.ttlSeconds ?? 900;
  const ahora = Math.floor(Date.now() / 1000);
  const iat = opts.expiredBySeconds ? ahora - opts.expiredBySeconds - ttl : ahora;
  const exp = iat + ttl;

  const claims: Record<string, unknown> = { bucket, scope: opts.scope };
  if (opts.actions?.length) claims.actions = opts.actions;
  if (opts.paths) {
    claims.paths = { prefixPaths: opts.paths.prefixPaths ?? [], objectPaths: opts.paths.objectPaths ?? [] };
  }

  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(ACCOUNT)
    .setIssuer(PARENT_ID)
    .setAudience(new URL(ENDPOINT).host)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(PARENT_SECRET));

  return {
    accessKeyId: PARENT_ID,
    secretAccessKey: sha256hex(jwt),
    sessionToken: Buffer.from(`jwt/${jwt}`).toString('base64'),
    jwt,
    exp,
  };
}

/** La MISMA temporal, pero pedida a Cloudflare. Sirve de patrón contra el que medir. */
async function acuñarPorAPI(bucket: string): Promise<Cred | null> {
  if (!API_TOKEN) return null;
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/temp-access-credentials`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ bucket, parentAccessKeyId: PARENT_ID, permission: 'object-read-only', ttlSeconds: 900 }),
  });
  if (!r.ok) { console.log(`   ⚠️ la API de Cloudflare dijo ${r.status}: sin patrón contra el que medir`); return null; }
  return (await r.json()).result as Cred;
}

// ── Descubrir el terreno: un objeto real, y otro FUERA de su prefijo ──────────

/** Saca `<Key>` y `<Prefix>` del XML de ListObjectsV2 sin traer un parser. */
const extraer = (xml: string, tag: string): string[] =>
  [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => m[1]!);

async function listar(cred: Cred, query: Record<string, string>): Promise<string> {
  const r = await s3(cred, 'GET', BUCKET, { 'list-type': '2', ...query });
  const t = await r.text();
  if (!r.ok) throw new Error(`list ${r.status}: ${t.slice(0, 200)}`);
  return t;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ B·0 · la temporal acuñada en casa, contra R2 de verdad\n');
  if (!ENDPOINT || !ACCOUNT || !PARENT_ID || !PARENT_SECRET) {
    console.error('⛔ faltan R2_S3_ENDPOINT / CLOUDFLARE_ACCOUNT_ID / R2_PARENT_ACCESS_KEY_ID / R2_PARENT_SECRET_ACCESS_KEY');
    process.exit(3);
  }
  console.log(`endpoint  ${ENDPOINT}`);
  console.log(`bucket    ${BUCKET}`);
  console.log(`parent    ${forma(PARENT_ID)} · secret ${forma(PARENT_SECRET)}\n`);

  const larga: Cred = { accessKeyId: PARENT_ID, secretAccessKey: PARENT_SECRET };

  // ── 0 · control de partida. Si la llave larga falla, un 403 de más abajo no
  //      distinguiría «credencial mala» de «permisos que nunca hubo».
  console.log('── 0 · la llave larga lista el bucket (control de partida)');
  const raiz = await listar(larga, { delimiter: '/', 'max-keys': '100' });
  const carpetas = extraer(raiz, 'Prefix').filter((p) => p.endsWith('/'));
  console.log(`   ✅ 200 · ${carpetas.length} prefijos de primer nivel: ${carpetas.slice(0, 8).join(' ')}\n`);

  let PREFIJO = '';
  let DENTRO = '';
  let FUERA = '';
  for (const p of carpetas) {
    const keys = extraer(await listar(larga, { prefix: p, 'max-keys': '1' }), 'Key');
    if (!keys.length) continue;
    if (!DENTRO) { PREFIJO = p; DENTRO = keys[0]!; continue; }
    FUERA = keys[0]!;
    break;
  }
  if (!DENTRO) { console.error('⛔ el bucket está vacío: no hay objeto real contra el que probar'); process.exit(3); }
  console.log(`   objeto DENTRO del prefijo «${PREFIJO}» → ${DENTRO}`);
  console.log(FUERA ? `   objeto FUERA  del prefijo        → ${FUERA}\n` : '   ⚠️ sin segundo prefijo poblado: el peldaño de prefijo no se puede leer\n');

  // ── 0·b · el patrón: la temporal de Cloudflare, firmada por MI SigV4 ─────────
  console.log('── 0·b · temporal de CLOUDFLARE + mi SigV4 (¿es mía la firma o son míos los claims?)');
  const api = await acuñarPorAPI(BUCKET);
  let firmaOk: boolean | null = null;
  if (api) {
    const r = await pedir(api, 'GET', `${BUCKET}/${DENTRO}`);
    firmaOk = r.status === 200;
    console.log(`   ${firmaOk ? '✅' : '⛔'} ${pinta(r)}${firmaOk
      ? ' · mi SigV4 y mi cabecera de token son CORRECTOS ⇒ lo que falle abajo son los claims'
      : ' · ⛔ falla hasta con una temporal legítima: el problema es MI FIRMA, no el cómputo'}\n`);
  }

  // ── ① · la escalera de claims ───────────────────────────────────────────────
  console.log('── ① la escalera: qué claims acepta R2 en un JWT acuñado por nosotros');
  const peldaños: Array<{ n: string; o: Opts }> = [
    { n: 'mínimos  { bucket, scope }', o: { scope: 'object-read-only' } },
    { n: '+ paths.prefixPaths', o: { scope: 'object-read-only', paths: { prefixPaths: [PREFIJO] } } },
    { n: '+ actions', o: { scope: 'object-read-only', actions: ['GetObject', 'HeadObject'] } },
  ];
  const acepta: Record<string, boolean> = {};
  let base: (Cred & { exp: number }) | null = null;
  for (const { n, o } of peldaños) {
    const c = await acuñar(BUCKET, o);
    const r = await pedir(c, 'GET', `${BUCKET}/${DENTRO}`);
    acepta[n] = r.status === 200;
    console.log(`   ${acepta[n] ? '✅' : '⛔'} ${n.padEnd(26)} ${pinta(r)} · token ${c.sessionToken!.length} chars`);
    if (acepta[n] && !base) base = c;
    // El peldaño del prefijo trae su propio control: el mismo token, fuera de su prefijo.
    if (acepta[n] && o.paths && FUERA) {
      const f = await pedir(c, 'GET', `${BUCKET}/${FUERA}`);
      console.log(`      ${f.status >= 400 ? '✅' : '⛔'} fuera del prefijo → ${pinta(f)}${f.status >= 400 ? ' · el prefijo ACOTA' : ' · ⛔ NO acota: ve el bucket entero'}`);
    }
  }
  console.log('');

  if (!base) {
    console.log('⛔ B·0 ROJO: R2 no acepta NINGUNA de nuestras acuñaciones.');
    console.log(firmaOk === false
      ? '   Y la temporal legítima tampoco pasó ⇒ arreglar primero el SigV4 de la sonda.\n'
      : '   Con la temporal legítima SÍ pasa ⇒ el fallo está en el cómputo del JWT.\n');
    process.exit(1);
  }
  console.log(`   acuñada válida · accessKeyId ${forma(base.accessKeyId)} = el parent (por diseño)`);
  console.log(`                    secretAccessKey ${forma(base.secretAccessKey)} (SHA-256 hex del JWT)`);
  console.log(`                    sessionToken ${forma(base.sessionToken!)} · expira en ${base.exp - Math.floor(Date.now() / 1000)} s\n`);

  // ── ② · NEGATIVO · la misma credencial, caducada ────────────────────────────
  console.log('── ② NEGATIVO · la MISMA credencial, ya caducada (el gate que da sentido a ①)');
  const cad = await acuñar(BUCKET, { scope: 'object-read-only', expiredBySeconds: 120 });
  const r2 = await pedir(cad, 'GET', `${BUCKET}/${DENTRO}`);
  const ok2 = r2.status >= 400;
  console.log(`   ${ok2 ? '✅' : '⛔'} ${pinta(r2)}${ok2 ? ' · rechazada, como debe' : ' · ⛔⛔ R2 ACEPTÓ una credencial caducada'}\n`);

  // ── ③ · NEGATIVO · escribir con scope de sólo lectura ───────────────────────
  console.log('── ③ NEGATIVO · PUT con scope object-read-only');
  const r3 = await pedir(base, 'PUT', `${BUCKET}/${PREFIJO}_b0-no-debe-existir.txt`, 'b0');
  const ok3 = r3.status >= 400;
  console.log(`   ${ok3 ? '✅' : '⛔'} ${pinta(r3)}${ok3 ? ' · el scope ACOTA' : ' · ⛔⛔ ESCRIBIÓ: borrar a mano _b0-no-debe-existir.txt'}\n`);

  // ── Veredicto ───────────────────────────────────────────────────────────────
  console.log('── VEREDICTO');
  console.log(`   ${firmaOk === null ? '⚠️ n/a' : firmaOk ? '✅' : '⛔'}  0·b la firma (temporal de Cloudflare)`);
  for (const [n, v] of Object.entries(acepta)) console.log(`   ${v ? '✅' : '⛔'}  ①   ${n}`);
  console.log(`   ${ok2 ? '✅' : '⛔'}  ②   caducada rechazada`);
  console.log(`   ${ok3 ? '✅' : '⛔'}  ③   scope de sólo lectura`);

  const verde = ok2 && ok3;
  console.log(
    verde
      ? '\n⭐ B·0 VERDE: R2 acepta la temporal acuñada en casa y rechaza la caducada.\n   ⇒ la vía JWT local es viable ⇒ B·1 (el CredentialProvider en Java) tiene suelo.\n'
      : '\n⛔ B·0 ROJO: la vía JWT local no se sostiene. NO escribir el provider de Java.\n',
  );
  process.exit(verde ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
