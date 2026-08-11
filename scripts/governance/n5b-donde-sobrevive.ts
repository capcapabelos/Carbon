#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐ N·5·b — ¿DÓNDE SOBREVIVE LA COORDENADA, EXACTAMENTE?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n5b-donde-sobrevive.ts
//
// N·5 concluyó «la coordenada se pierde ⇒ depende de P·4·bis». Es cierto para la
// LECTURA, y al escribirlo no comprobé la ESCRITURA — donde el token viaja aparte
// (`opts.writeTarget`) y no pasa por `rewriteDottedFromRefs`.
//
// ⇒ Si sobrevive en el camino de escritura, N·5 se puede aplicar HOY a la mitad que
// más daño hace (un `UPDATE` con la coordenada equivocada), sin esperar al parser.
// Afirmar «depende de P·4·bis» sin medir esto habría aplazado trabajo que ya se puede
// hacer, que es tan malo como adelantar trabajo que no se puede.
// ═══════════════════════════════════════════════════════════════════

import { rewriteDottedFromRefs } from '../../lib/warehouse/query/sql-parse';
import { resolveCatalogRef } from '../../lib/warehouse/query/catalog';

const cat = new Map<string, any>([
  ['ventas', { id: 'ds-1', name: 'ventas' }],
  ['main.default.ventas', { id: 'ds-1', name: 'ventas' }],
]);

function main(): void {
  console.log('\n⭐ N·5·b · ¿dónde sobrevive la coordenada?\n');

  // ── LECTURA: el SQL pasa por la reescritura ──────────────────────────────
  const sql = 'SELECT * FROM noexiste.tampoco.ventas';
  const reescrito = rewriteDottedFromRefs(sql, 'spark' as never);
  const sobreviveLectura = reescrito.includes('noexiste.tampoco.');
  console.log('  LECTURA (el SQL se reescribe antes de resolver)');
  console.log(`     antes  : ${sql}`);
  console.log(`     después: ${reescrito}`);
  console.log(`     ⇒ sobrevive: ${sobreviveLectura ? 'SÍ' : 'NO ⛔'}\n`);

  // ── ESCRITURA: el destino viaja APARTE, sin pasar por la reescritura ─────
  //
  // `opts.writeTarget` llega a `runQuery` como una cadena propia y se resuelve con
  // `resolveCatalogRef(catalog, token)` **sin colapsar**. Ahí la coordenada sigue viva.
  const token = 'noexiste.tampoco.ventas';
  const permisiva = resolveCatalogRef(cat as any, token, 'permisiva');
  const estricta = resolveCatalogRef(cat as any, token, 'estricta');
  console.log('  ESCRITURA (el destino viaja aparte, sin reescribir)');
  console.log(`     token  : ${token}`);
  console.log(`     permisiva → ${permisiva ? `resuelve a ${permisiva.id} ⚠️` : 'null'}`);
  console.log(`     estricta  → ${estricta ? `resuelve a ${estricta.id} ⛔` : 'null ✅ RECHAZA'}`);

  console.log(`\n${'─'.repeat(72)}`);
  if (!sobreviveLectura && !estricta) {
    console.log('  ⭐ N·5 SE PUEDE APLICAR YA A LA ESCRITURA — que es donde más duele:');
    console.log('     un UPDATE/DELETE con la coordenada equivocada toca la tabla que no es.');
    console.log('     La LECTURA sí espera a P·4·bis, porque ahí la coordenada muere antes.');
  } else {
    console.log('  ⇒ el reparto no es el que se creía; revisar antes de mover nada.');
  }
  console.log(`${'─'.repeat(72)}\n`);
}

main();
