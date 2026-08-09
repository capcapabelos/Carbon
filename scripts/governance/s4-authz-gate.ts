#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/s4-authz-gate.ts
//
// ⭐⭐ S4 · **¿LA AUTORIZACIÓN VIVE EN EL CATÁLOGO?**
// Sustrato: docs/architecture/sustrato-02.md §5·bis
//
// ── EL ÚNICO GATE QUE PRUEBA QUE HAY PUERTA ────────────────────────
// S2 probó que Spark PUEDE leer. Un sistema que siempre dice que sí pasa S2
// entero. Lo que demuestra que existe una puerta es que **deje de poder** cuando
// se le quita el permiso, y que **vuelva a poder** cuando se le devuelve.
//
//   ① con grant     → LECTURA_OK
//   ② sin grant     → DENEGADO          ← el que decide
//   ③ restaurado    → LECTURA_OK        ← prueba que ② fue el grant y no otra cosa
//
// Sin ③, un ② rojo podría ser el cluster caído, el token caducado o la red. El
// contraste es el resultado; una sola medición no vale.
//
// ── ⚠️ ESTO REVOCA PERMISOS EN PRODUCCIÓN ──────────────────────────
// Durante ~2 minutos `lakekeeper-spark` no puede leer. Por eso:
//
//   · se hace SNAPSHOT de las filas exactas antes de tocar nada;
//   · la restauración va en `finally` — se ejecuta aunque el script reviente,
//     aunque Spark falle, aunque kubectl no conteste;
//   · y al final se VERIFICA que las filas volvieron, porque «no lanzó» no es
//     lo mismo que «quedó como estaba».
//
// Se revoca SÓLO `lakekeeper-spark` y SÓLO en un workspace. El writer, el editor
// y los demás inquilinos no se tocan.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/s4-authz-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { Client } from 'pg';

const WORKSPACE = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const PRINCIPAL = 'lakekeeper-spark';

interface Fila {
  principal_role_id: string;
  principal_kind: string;
  principal_id: string;
  workspace_id: string;
  created_by: string | null;
}

// ⚠️ NADA de `shell: true`. `spawnSync(cmd, {shell:true})` usa **cmd.exe** en
// Windows, así que un `until …; do …; done` de bash falla al instante y las tres
// corridas devuelven `ERROR_TIMEOUT` sin haber medido nada. La espera se hace
// **en Node**, que es portable y además permite mirar el pod concreto.
const k = (...args: string[]) => spawnSync('kubectl', args, { encoding: 'utf8' });
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * El pod driver de ESTA corrida, o null si aún no existe.
 *
 * ⚠️ **Se busca por NOMBRE, no por `-l spark-role=driver`.** Esa etiqueta la
 * llevan los drivers de TODAS las `SparkApplication` del namespace, así que
 * mientras `s1-hello` o `s2-catalogo` conserven su pod, el selector casa con
 * varios y no se sabe cuál es el nuestro. Eso fue lo que hizo que las corridas
 * ① y ② agotaran el tiempo mientras ③ —ya con los pods viejos recogidos— sí
 * midiera. Un arnés que depende de que otro job haya sido recogido no es un
 * arnés.
 *
 * Los drivers se llaman `s4-authz-<hash>-driver`.
 */
function driversDeS4(): string[] {
  const r = k('get', 'pods', '-n', 'spark', '-o', 'name', '--no-headers');
  return (r.stdout ?? '')
    .trim()
    .split('\n')
    .map((p) => p.replace('pod/', '').trim())
    .filter((p) => /^s4-authz-.*-driver$/.test(p));
}

/** El driver de ESTA corrida. `null` si aún no hay, o si hay más de uno —
 *  porque con dos no se sabe cuál es el nuestro y elegir sería adivinar. */
function driverActual(): string | null {
  const pods = driversDeS4();
  return pods.length === 1 ? pods[0] : null;
}

/** Lanza el job de S4 y devuelve su veredicto. */
async function correrSpark(etiqueta: string, timeoutMs = 300_000): Promise<string> {
  k('delete', 'sparkapplication', 's4-authz', '-n', 'spark', '--ignore-not-found');

  // ⚠️ Se espera a que el driver de la corrida ANTERIOR de este mismo job
  // desaparezca. Sin esto se puede leer su `S4RESULT` — una lectura rancia que
  // da el veredicto de otro. Sólo mira los de `s4-authz`: los de otros jobs no
  // estorban y esperarlos era justo el error de la versión anterior.
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000) {
    if (driversDeS4().length === 0) break;
    await dormir(3000);
  }

  const a = k('apply', '-f', 'infra/gke/s4-authz.yaml');
  if (a.status !== 0) return `ERROR_APPLY ${(a.stderr ?? '').slice(0, 160)}`;

  // Se espera al VEREDICTO, no al estado del pod: un driver `Completed` no dice
  // si leyó o si fue denegado — las dos cosas terminan bien.
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    const pod = driverActual();
    if (pod) {
      const logs = k('logs', '-n', 'spark', pod, '--tail=400');
      const m = /S4RESULT: (.+)/.exec(logs.stdout ?? '');
      if (m) {
        const r = m[1].trim();
        console.log(`   [${etiqueta}] ${r}`);
        return r;
      }
    }
    await dormir(8000);
  }
  console.log(`   [${etiqueta}] ERROR_TIMEOUT`);
  return 'ERROR_TIMEOUT';
}

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();

  // ── SNAPSHOT, antes de tocar nada ────────────────────────────────
  const snap = await c.query<Fila>(
    `select principal_role_id, principal_kind, principal_id, workspace_id, created_by
       from principal_role_members
      where principal_id = $1 and workspace_id = $2`,
    [PRINCIPAL, WORKSPACE],
  );
  console.log(`snapshot: ${snap.rowCount} filas de ${PRINCIPAL} en ${WORKSPACE.slice(0, 8)}…`);
  if (!snap.rowCount) {
    await c.end();
    throw new Error(`${PRINCIPAL} no tiene grants en ese workspace — nada que revocar. ¿Corriste reseed-tenant-grants?`);
  }

  let restaurado = false;
  const resultados: Record<string, string> = {};

  try {
    console.log('\n① con grant');
    resultados.conGrant = await correrSpark('con grant');

    console.log('\n② revocando…');
    const del = await c.query(`delete from principal_role_members where principal_id = $1 and workspace_id = $2`, [
      PRINCIPAL,
      WORKSPACE,
    ]);
    console.log(`   revocadas ${del.rowCount} filas`);
    resultados.sinGrant = await correrSpark('sin grant');
  } finally {
    // ── RESTAURACIÓN — pase lo que pase ────────────────────────────
    try {
      for (const f of snap.rows) {
        await c.query(
          `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
           values ($1,$2,$3,$4,$5) on conflict do nothing`,
          [f.principal_role_id, f.principal_kind, f.principal_id, f.workspace_id, f.created_by],
        );
      }
      const post = await c.query(
        `select count(*)::int n from principal_role_members where principal_id = $1 and workspace_id = $2`,
        [PRINCIPAL, WORKSPACE],
      );
      restaurado = post.rows[0].n === snap.rowCount;
      console.log(`\n③ restaurado: ${post.rows[0].n}/${snap.rowCount} filas ${restaurado ? '✅' : '⛔'}`);
      if (!restaurado) {
        console.log('   ⛔⛔ RESTAURACIÓN INCOMPLETA — hay que arreglarlo A MANO:');
        console.log(`   npx dotenv -e .env.local -- npx tsx scripts/governance/reseed-tenant-grants.ts`);
      }
    } catch (e) {
      console.log(`\n⛔⛔ NO SE PUDO RESTAURAR: ${(e as Error).message}`);
      console.log('   Corre `reseed-tenant-grants.ts` cuanto antes.');
    }
  }

  if (restaurado) {
    console.log('\n③ con grant de vuelta');
    resultados.restaurado = await correrSpark('restaurado');
  }
  await c.end();

  // ── VEREDICTO ────────────────────────────────────────────────────
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`  ① con grant   : ${resultados.conGrant}`);
  console.log(`  ② sin grant   : ${resultados.sinGrant}`);
  console.log(`  ③ restaurado  : ${resultados.restaurado ?? '(no se corrió)'}`);
  console.log('');

  // ⭐ EL VEREDICTO EXIGE EVIDENCIA, NO LA AUSENCIA DE UNA PALABRA.
  //
  // La primera versión de este gate concluyó «🔴 NO HAY PUERTA: Spark siguió
  // leyendo SIN grant» cuando las TRES corridas habían devuelto `ERROR_TIMEOUT`
  // — es decir, sin haber medido nada. La rama era `else if (!denegado)`, y un
  // fallo del arnés cayó en ella. Es el mismo bug que ya se había arreglado en
  // `sts-aislamiento.ts` horas antes, cometido otra vez.
  //
  // Regla: **un resultado que no es ni LECTURA_OK ni DENEGADO no es un dato.**
  const valido = (v?: string) => /^(LECTURA_OK|DENEGADO)/.test(v ?? '');
  const invalidos = Object.entries(resultados).filter(([, v]) => !valido(v));
  if (invalidos.length || !resultados.restaurado) {
    console.log('⛔ SIN VEREDICTO: el arnés no midió las tres corridas.');
    for (const [k2, v] of invalidos) console.log(`   ${k2} = ${v}`);
    if (!resultados.restaurado) console.log('   restaurado = (no se corrió)');
    console.log('   Esto NO es un aprobado NI un suspenso: es que no se midió.');
    process.exit(2);
  }

  const denegado = /^DENEGADO/.test(resultados.sinGrant!);
  const leeAntes = /^LECTURA_OK/.test(resultados.conGrant!);
  const leeDespues = /^LECTURA_OK/.test(resultados.restaurado!);

  if (leeAntes && denegado && leeDespues) {
    console.log('🟢 LA AUTORIZACIÓN VIVE EN EL CATÁLOGO.');
    console.log('   Revocar el grant corta a Spark; devolverlo lo restaura.');
    console.log('   El punto de aplicación bajó de verdad: no hay motor que aplique política.');
  } else if (leeAntes && leeDespues && !denegado) {
    console.log('🔴 NO HAY PUERTA: Spark leyó SIN grant, y el contraste lo confirma');
    console.log('   (① y ③ verdes, así que el arnés funcionaba).');
    process.exit(1);
  } else {
    console.log('🟡 NO CONCLUYENTE: el contraste no está completo.');
    process.exit(2);
  }
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
