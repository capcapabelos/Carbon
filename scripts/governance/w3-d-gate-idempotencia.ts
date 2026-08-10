#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w3-d-gate-idempotencia.ts
//
// ⭐⭐ GATE W3·d — «¿DEDUPLICA UN REINTENTO DEL DML?»
// Spec: docs/architecture/w3-ledger-idempotencia.md §D10
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w3-d-gate-idempotencia.ts
//
// ── QUÉ MIDE, Y QUÉ NO PUEDE MEDIR ──────────────────────────────────────────
//
// Mide **el mecanismo contra la base real**, con el scope `sql-dml` que la migración
// `20261276` acaba de admitir: que una clave repetida devuelva la respuesta guardada
// (`hit`), que la misma clave con otra sentencia dé `conflict`, y que otra clave sea
// `miss`.
//
// ⚠️ **Lo que NO puede medir es la ruta HTTP de extremo a extremo**, y conviene
// decirlo en vez de fingir cobertura: `/api/sql-editor/execute` va detrás de Clerk, y
// un script sin sesión recibe **404** —no 401— porque `auth.protect()` responde así
// (§12·10, y ya costó tres deploys una vez). El cableado de la ruta queda cubierto por
// lectura y por este gate del mecanismo; el e2e real lo ejerce el editor.
//
// §12·3 · con sus negativos: un gate que sólo comprueba el `hit` aprobaría una caché
// que devuelve lo mismo para todo.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import {
  lookupIdempotency,
  recordIdempotencyResponse,
  fingerprintJsonBody,
  isValidIdempotencyKey,
} from '../../lib/sdk/idempotency';

const fatal = (m: string, c: number): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

async function main(): Promise<void> {
  console.log('═══ GATE W3·d · ¿DEDUPLICA UN REINTENTO DEL DML? ═══\n');
  const fallos: string[] = [];

  const { data: ws } = (await supabaseAdmin.from('workspaces').select('id').limit(1)) as any;
  const workspaceId = (ws ?? [])[0]?.id;
  if (!workspaceId) fatal('no hay workspace con el que medir', 3);

  const clave = `w3d-gate-${Date.now()}`;
  const sql = 'DELETE FROM ventas WHERE id = 1';
  const fp = fingerprintJsonBody({ sql, target: 'ventas' });
  const otroFp = fingerprintJsonBody({ sql: 'DELETE FROM ventas WHERE id = 2', target: 'ventas' });
  const base = { scope: 'sql-dml' as const, scopeId: workspaceId, workspaceId };

  console.log(`workspace : ${workspaceId}`);
  console.log(`clave     : ${clave}\n`);

  try {
    // ── ① LA FORMA DE LA CLAVE ──────────────────────────────────────────────
    console.log('① la clave se valida antes de tocar nada');
    console.log(`   "${clave}" → ${isValidIdempotencyKey(clave) ? '✅ válida' : '⛔ rechazada'}`);
    if (!isValidIdempotencyKey(clave)) fallos.push('la clave del propio gate no pasa la validación');
    if (isValidIdempotencyKey('corta')) fallos.push('una clave de 5 caracteres pasó: el límite de 8 no se aplica');

    // ── ② PRIMERA VEZ → MISS ────────────────────────────────────────────────
    console.log('\n② la primera vez es `miss` — el handler DEBE ejecutarse');
    const primera = await lookupIdempotency({ ...base, key: clave, fingerprint: fp });
    console.log(`   → ${primera.outcome}`);
    if (primera.outcome !== 'miss') fallos.push(`una clave nueva dio '${primera.outcome}' y debía dar 'miss'`);

    // Lo que haría la ruta tras ejecutar con éxito.
    await recordIdempotencyResponse({
      ...base, key: clave, fingerprint: fp, statusCode: 200,
      body: { success: true, data: [{ action: 'DML', rowsAffected: 3 }], totalRows: 3 },
    });

    // ── ③ ⭐ EL REINTENTO → HIT, Y NO RE-EJECUTA ────────────────────────────
    console.log('\n③ ⭐ el reintento con la MISMA clave y el MISMO SQL → `hit`');
    const segunda = await lookupIdempotency({ ...base, key: clave, fingerprint: fp });
    console.log(`   → ${segunda.outcome} · body.totalRows=${(segunda.cachedResponse?.body as any)?.totalRows}`);
    if (segunda.outcome !== 'hit') {
      fallos.push(`el reintento dio '${segunda.outcome}' y debía dar 'hit': la escritura se repetiría`);
    }
    if ((segunda.cachedResponse?.body as any)?.totalRows !== 3) {
      fallos.push('el `hit` no devolvió la respuesta guardada: el usuario vería otra cosa que la primera vez');
    }

    // ── ④ NEGATIVO · MISMA CLAVE, OTRA SENTENCIA → CONFLICT ─────────────────
    console.log('\n④ NEGATIVO · la misma clave con OTRA sentencia → `conflict`');
    const conflicto = await lookupIdempotency({ ...base, key: clave, fingerprint: otroFp });
    console.log(`   → ${conflicto.outcome}`);
    if (conflicto.outcome !== 'conflict') {
      fallos.push(
        `dio '${conflicto.outcome}' y debía dar 'conflict'. Sin esto, reusar una clave por error ` +
          `devolvería el resultado de OTRA sentencia como si fuera el de ésta`,
      );
    }

    // ── ⑤ NEGATIVO · OTRA CLAVE → MISS (la caché no responde a todo) ────────
    console.log('\n⑤ NEGATIVO · otra clave → `miss`');
    const otra = await lookupIdempotency({ ...base, key: `${clave}-otra`, fingerprint: fp });
    console.log(`   → ${otra.outcome}`);
    if (otra.outcome !== 'miss') {
      fallos.push(`otra clave dio '${otra.outcome}': la caché estaría respondiendo a operaciones que no son`);
    }

    // ── ⑥ NEGATIVO · OTRO WORKSPACE → MISS (la tenencia se respeta) ─────────
    console.log('\n⑥ NEGATIVO · la misma clave desde OTRO workspace → `miss`');
    const ajeno = await lookupIdempotency({
      ...base, workspaceId: '00000000-0000-0000-0000-000000000000', key: clave, fingerprint: fp,
    });
    console.log(`   → ${ajeno.outcome}`);
    if (ajeno.outcome !== 'miss') {
      fallos.push(`⛔⛔ una clave de otro workspace dio '${ajeno.outcome}': la caché cruzaría inquilinos`);
    }
  } finally {
    const { error } = await supabaseAdmin
      .from('sdk_idempotency_keys').delete().eq('scope', 'sql-dml').like('key', 'w3d-gate-%');
    console.log(`\n🧹 limpieza · ${error ? `NO borrado: ${error.message}` : 'claves del gate borradas'}`);
  }

  if (fallos.length) {
    console.error('\n⛔ GATE W3·d EN ROJO');
    fallos.forEach((f) => console.error(`   · ${f}`));
    process.exit(2);
  }
  console.log('\n🏁 GATE W3·d VERDE — un reintento devuelve lo guardado y NO vuelve a escribir.');
}

main().catch((e) => fatal(`el gate no pudo completarse: ${(e as Error).message}`, 70));
