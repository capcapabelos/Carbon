// scripts/warehouse/b0b-que-vende-cloudflare.ts
//
// B·0·b · ¿QUÉ FORMA TIENE UNA TEMPORAL DE R2 DE VERDAD?
//
// B·0 acuñó la temporal por la vía JWT local y R2 respondió **400 InvalidArgument ·
// X-Amz-Security-Token**: rechaza el FORMATO del token antes de mirar la firma. Antes de
// tocar el cómputo, medimos el patrón: se le pide a Cloudflare una temporal por su API
// (`POST /accounts/{id}/r2/temp-access-credentials`) y se mira **la forma** del
// `sessionToken` que devuelve — si es base64 de «jwt/…», si es el JWT crudo, y qué claims
// lleva dentro. Eso dice exactamente dónde diverge nuestra derivación.
//
// ⭐ De paso contesta el hallazgo abierto de §2·2: ¿nuestro token de cuenta puede acuñar
// temporales, o hace falta «Admin Read & Write»?
//
// ⚠️ No imprime secretos: longitud, prefijo de 4 caracteres, y los NOMBRES de los claims.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/b0b-que-vende-cloudflare.ts

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? '';
const PARENT_ID = process.env.R2_PARENT_ACCESS_KEY_ID ?? '';
const BUCKET = process.env.B0_BUCKET ?? 'lakehouse';

const forma = (v: string): string => `[${v.length} chars · «${v.slice(0, 4)}…»]`;

async function main(): Promise<void> {
  console.log('\n⭐ B·0·b · la forma de una temporal de R2 acuñada por Cloudflare\n');
  if (!ACCOUNT || !API_TOKEN) { console.error('⛔ faltan CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN'); process.exit(3); }

  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/temp-access-credentials`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      bucket: BUCKET,
      parentAccessKeyId: PARENT_ID,
      permission: 'object-read-only',
      ttlSeconds: 900,
    }),
  });

  const body = await r.text();
  console.log(`HTTP ${r.status}`);
  if (!r.ok) {
    console.log(`⛔ ${body.slice(0, 500)}`);
    console.log('\n⇒ si el error es de PERMISO, queda contestado el hallazgo §2·2: esta API');
    console.log('  exige más de lo que tenemos ⇒ un motivo más para la vía JWT local.\n');
    process.exit(1);
  }

  const j = JSON.parse(body) as { result?: Record<string, string> };
  const res = j.result ?? {};
  console.log(`claves devueltas: ${Object.keys(res).join(' · ')}\n`);
  for (const [k, v] of Object.entries(res)) {
    console.log(`  ${k.padEnd(18)} ${typeof v === 'string' ? forma(v) : JSON.stringify(v)}`);
  }

  const st = res.sessionToken ?? '';
  if (!st) { console.log('\n⚠️ sin sessionToken en la respuesta'); return; }

  console.log('\n── la FORMA del sessionToken');
  const esJwtCrudo = st.split('.').length === 3 && st.startsWith('ey');
  console.log(`  ¿JWT crudo (a.b.c)?            ${esJwtCrudo ? '✅ sí' : 'no'}`);

  let decod = '';
  try { decod = Buffer.from(st, 'base64').toString('utf8'); } catch { /* no es base64 */ }
  const esB64Jwt = decod.startsWith('jwt/');
  console.log(`  ¿base64("jwt/" + jwt)?         ${esB64Jwt ? '✅ sí' : 'no'}`);
  if (decod && !esB64Jwt) console.log(`  base64 decodifica a            «${decod.slice(0, 12)}…»`);

  const jwt = esJwtCrudo ? st : esB64Jwt ? decod.slice(4) : '';
  if (jwt) {
    const [h, p] = jwt.split('.');
    const cab = JSON.parse(Buffer.from(h!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const car = JSON.parse(Buffer.from(p!, 'base64url').toString('utf8')) as Record<string, unknown>;
    console.log(`\n  cabecera  ${JSON.stringify(cab)}`);
    console.log(`  claims    ${Object.keys(car).join(' · ')}`);
    for (const [k, v] of Object.entries(car)) {
      const s = typeof v === 'string' ? (v.length > 20 ? forma(v) : `«${v}»`) : JSON.stringify(v);
      console.log(`    ${k.padEnd(14)} ${s}`);
    }
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`BASE`, `forma`, `fallos`…) chocan con las de
// los hermanos de su carpeta: errores `TS2451`/`TS2393` que no son de ningún script en
// particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
