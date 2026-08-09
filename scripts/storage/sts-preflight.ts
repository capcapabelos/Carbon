#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/sts-preflight.ts
//
// ⭐ PRE-VUELO de STS: ¿acuña Cloudflare credenciales temporales con lo que
//    tenemos, ANTES de tocar el perfil de ningún warehouse?
// Sustrato: docs/architecture/sustrato-02.md §6
//
// ── POR QUÉ SE PRUEBA APARTE ───────────────────────────────────────
// Encender `sts-enabled` en un warehouse y descubrir allí que el token no sirve
// deja el catálogo anunciando un vending que no funciona — y el fallo aparece en
// el motor, lejos de la causa. Esto pregunta directamente a Cloudflare.
//
// ⚠️ **Cloudflare exige un token `Admin Read & Write`** para
// `/r2/temp-access-credentials`; no acepta otros. Es una constricción suya, no
// una elección nuestra: el mínimo privilegio no aplica al ACUÑADOR (sí a lo
// acuñado, que es el objetivo entero del vending).
//
// No imprime ningún secreto: sólo si funcionó, el TTL y el sha256 truncado de la
// llave acuñada — que además demuestra que **es distinta de la parent**.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/sts-preflight.ts
// ═══════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';

const h = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 12);

async function main() {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const parentKey = process.env.R2_PARENT_ACCESS_KEY_ID;
  const bucket = process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';

  for (const [k, v] of Object.entries({ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: apiToken, R2_PARENT_ACCESS_KEY_ID: parentKey })) {
    if (!v) throw new Error(`falta ${k}`);
  }

  // ① Informativo, NO bloqueante: `/user/tokens/verify` sólo sirve para tokens de
  //    USUARIO. Los que se crean en el panel de R2 son propiedad de la CUENTA y
  //    devuelven 401 aquí aunque sean perfectamente válidos. Tratar ese 401 como
  //    fallo sería descartar el token bueno.
  const ver = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  const vj = (await ver.json()) as any;
  console.log(
    `① verify (informativo) → ${ver.status} ${vj?.result?.status ?? ''}` +
      (ver.ok ? '' : '  ← normal si es un token de CUENTA (R2)'),
  );

  // ①b ¿la cuenta responde a este token? Esto sí distingue muerto de account-owned.
  const acc = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets`, {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  const aj = (await acc.json()) as any;
  console.log(
    `①b listar buckets de R2 → ${acc.status}` +
      (acc.ok ? `  buckets=${(aj?.result?.buckets ?? []).length}` : `  ${JSON.stringify(aj?.errors ?? '').slice(0, 160)}`),
  );

  // ② el que de verdad decide: acuñar una credencial temporal.
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/r2/temp-access-credentials`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        bucket,
        parentAccessKeyId: parentKey,
        permission: 'object-read-write',
        ttlSeconds: 900, // 15 min — el TTL que la industria recomienda con PII
      }),
    },
  );
  const body = (await res.json()) as any;

  if (!res.ok || !body?.success) {
    console.log(`\n❌ acuñado → ${res.status}`);
    console.log(JSON.stringify(body?.errors ?? body).slice(0, 400));
    throw new Error(
      'Cloudflare NO acuña con este token. Casi siempre es que no es `Admin Read & Write`: ' +
        'el endpoint de temp-access-credentials no acepta otros.',
    );
  }

  const r = body.result ?? {};
  console.log(`\n✅ acuñado (${res.status})`);
  // ⚠️ En R2 el ACOTADO y la CADUCIDAD viajan en el `sessionToken`, no en un
  // access-key nuevo: la credencial temporal **reusa el id de la parent** y eso
  // es su comportamiento normal. Lo que prueba la efimeridad es el sessionToken,
  // así que ése es el gate — no la diferencia de ids.
  console.log(`   accessKeyId  sha256[:12] = ${h(r.accessKeyId ?? '')}  (= parent, normal en R2)`);
  console.log(`   secret       ¿distinto?    ${h(r.secretAccessKey ?? '') !== h(process.env.R2_PARENT_SECRET_ACCESS_KEY ?? '') ? 'SÍ ✅' : 'no'}`);
  console.log(`   ⭐ sessionToken            ${r.sessionToken ? 'SÍ ✅ — es efímera y acotada' : 'NO ⛔ — no habría vending'}`);
  if (!r.sessionToken) throw new Error('sin sessionToken no hay credencial temporal: sería la parent con otro nombre');
  console.log('\n⇒ El vending por STS es posible en este stack. Siguiente: encenderlo en el catálogo.');
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
