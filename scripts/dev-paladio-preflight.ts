#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// 🔒 PREFLIGHT de `npm run dev:paladio` — servir el dev en un subdominio real
//
// ── QUÉ RESUELVE ESTE MODO ─────────────────────────────────────────
// Las claves de producción de Clerk están **atadas al dominio**: `pk_live_` sólo funciona
// servido desde `paladio.io` o un subdominio suyo, y en `localhost` el SDK del navegador
// falla con *«Production Keys are only allowed for domain "paladio.io"»*.
//
// Eso importa porque el realm de Keycloak federa la instancia **live**: con las claves de
// desarrollo, el canje RFC 7523 responde «No Identity Provider for provided issuer» y toda
// la API de gobernanza contesta 502 en local.
//
//   ⇒ `npm run dev`          → claves de DEV, `localhost:3000`, login OK, gobernanza 502
//   ⇒ `npm run dev:paladio`  → claves LIVE, `https://local.paladio.io`, todo vivo
//
// ── 🪤 POR QUÉ ESTO EXISTE Y NO ES SÓLO UNA LÍNEA EN package.json ──
// Los tres requisitos fallan de formas que **no se parecen a su causa**:
//
//   · sin la entrada en `hosts`, el navegador no resuelve y parece un servidor caído;
//   · en un puerto que no sea el 443, el navegador **incluye el puerto en el `Origin`**
//     (`https://local.paladio.io:3000`) y Clerk rechaza la petición — el mensaje habla de
//     dominios, no de puertos;
//   · si `.env.local` gana la carga, el servidor arranca con claves de DEV contra el
//     dominio real: **todo parece bien hasta que el canje falla**.
//
// Un preflight que comprueba las tres y dice cuál falta convierte media hora de
// diagnóstico en una línea.
//
// ⚠️ Dos de los requisitos exigen **Administrador** en Windows: escribir en `hosts` y
//    escuchar en el 443. Este script no los hace: los verifica y dice el comando exacto.
// ═══════════════════════════════════════════════════════════════════

import { lookup } from 'node:dns/promises';
import { createServer } from 'node:net';

const HOST = process.env.PALADIO_DEV_HOST ?? 'local.paladio.io';
const PUERTO = 443;

async function resuelveALocal(): Promise<{ ok: boolean; a: string }> {
  try {
    const r = await lookup(HOST);
    return { ok: r.address === '127.0.0.1' || r.address === '::1', a: r.address };
  } catch {
    return { ok: false, a: '(no resuelve)' };
  }
}

function puertoLibre(p: number): Promise<boolean> {
  return new Promise((res) => {
    const s = createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(p, '0.0.0.0');
  });
}

async function main(): Promise<void> {
  console.log(`\n🔒 preflight · dev en ${HOST}\n`);
  const fallos: string[] = [];

  // ── ① Las claves ────────────────────────────────────────────────
  const pk = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';
  const sk = process.env.CLERK_SECRET_KEY ?? '';
  const liveOk = pk.startsWith('pk_live_') && sk.startsWith('sk_live_');
  console.log(`   ${liveOk ? '✅' : '⛔'} claves de Clerk: ${pk.slice(0, 8) || '(vacía)'} / ${sk.slice(0, 8) || '(vacía)'}`);
  if (!liveOk) {
    fallos.push(
      'las claves cargadas no son LIVE. Este modo las necesita, y tienen que venir de\n' +
      '      `.env.paladio` (que se carga ANTES que `.env.local`). Revisa que el fichero existe.',
    );
  }

  // ── ② El nombre ─────────────────────────────────────────────────
  const dns = await resuelveALocal();
  console.log(`   ${dns.ok ? '✅' : '⛔'} ${HOST} → ${dns.a}`);
  if (!dns.ok) {
    fallos.push(
      `\`${HOST}\` no resuelve a 127.0.0.1. En un PowerShell **como Administrador**:\n` +
      `      Add-Content -Path "$env:SystemRoot\\System32\\drivers\\etc\\hosts" -Value "127.0.0.1 ${HOST}"`,
    );
  }

  // ── ③ El puerto ─────────────────────────────────────────────────
  // ⚠️ No basta con que esté libre: en Windows el 443 es privilegiado, así que si el
  // proceso no está elevado el `listen` falla aquí mismo — que es justo lo que se quiere
  // saber ANTES de arrancar Next y no cuando ya ha compilado.
  const libre = await puertoLibre(PUERTO);
  console.log(`   ${libre ? '✅' : '⛔'} puerto ${PUERTO} disponible para este proceso`);
  if (!libre) {
    fallos.push(
      `no se puede escuchar en el ${PUERTO}: o está ocupado, o esta terminal no es de\n` +
      '      Administrador. El 443 es privilegiado, y es OBLIGATORIO: en cualquier otro\n' +
      '      puerto el navegador mete el puerto en el `Origin` y Clerk rechaza la petición.',
    );
  }

  if (fallos.length) {
    console.log(`\n⛔ falta${fallos.length === 1 ? '' : 'n'} ${fallos.length} cosa${fallos.length === 1 ? '' : 's'}:\n`);
    for (const f of fallos) console.log(`   · ${f}\n`);
    process.exit(1);
  }

  console.log(`\n✅ todo listo — arrancando en https://${HOST}`);
  console.log('   (el certificado es autofirmado: el aviso del navegador es esperado)\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
