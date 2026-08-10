#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/s5-0-principals-gate.ts
//
// ⭐ S5·0 · Los principals de escritura y mantenimiento **con su forma exacta**.
// Approach: docs/architecture/s5-write-maintenance-approach.md §4·①
//
// ── POR QUÉ NO BASTA CON QUE `reseed` NO FALLE ─────────────────────
// Sembrar sin error sólo dice que las filas se insertaron. **No dice que el
// conjunto de privilegios sea el que se quería**, y ése es justo el fallo que
// nadie ve: un rol que trae de más funciona igual de bien en la ruta feliz.
//
// Este gate afirma la forma EXACTA de cada principal, y sobre todo lo que **NO**
// tiene. Los negativos son el gate:
//
//   · `lakekeeper-spark`             NO puede escribir  ← si pudiera, S2/S4 medían otra cosa
//   · `lakekeeper-spark-maintenance` NO puede DROP      ← la única frontera real que existe
//
// ⚠️ Y una limitación que se dice en voz alta, no se disfraza: el mantenimiento
// SÍ lleva `TABLE_WRITE_DATA`, porque no existe un privilegio más pequeño que
// sirva para compactar — ni en nuestro vocabulario, ni en Iceberg, ni en
// Lakekeeper. La frontera del mantenimiento vive en la IDENTIDAD, no en el
// permiso.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/s5-0-principals-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { expandPrivilege, isPrivilege } from '../../lib/governance/privilege';

// ⚠️ **DECLARADO ≠ EFECTIVO, y confundirlo da un rojo falso.**
//
// `principal_grants` guarda el privilegio tal y como se concedió. El rol `writer`
// se declara con **un agregado** —`CATALOG_MANAGE_CONTENT`— que *implica*
// `TABLE_CREATE`, `TABLE_DROP`, `TABLE_WRITE_DATA`… mientras que `reader` y
// `maintenance` se declaran hoja por hoja.
//
// ⇒ Mirar la tabla a secas hace que `lakekeeper-spark-etl` parezca tener **un
// solo privilegio** y que los dos roles de escritura parezcan indistinguibles.
// La primera versión de este gate concluyó exactamente eso: *«la separación es
// decorativa»*. Era falso: era la asimetría agregado/explícito.
//
// El autorizador decide sobre el conjunto EFECTIVO, así que el gate también.
function efectivos(declarados: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const d of declarados) {
    if (!isPrivilege(d)) continue;
    for (const p of expandPrivilege(d)) out.add(p);
  }
  return out;
}

/** Lo que cada principal DEBE y NO DEBE tener. El `no` es el gate. */
const ESPERADO: Record<string, { si: string[]; no: string[] }> = {
  'lakekeeper-spark': {
    si: ['TABLE_READ_DATA', 'TABLE_LIST', 'SCHEMA_LIST'],
    // Si el lector pudiera escribir, S2 y S4 habrían medido otra cosa.
    no: ['TABLE_WRITE_DATA', 'TABLE_CREATE', 'TABLE_DROP'],
  },
  'lakekeeper-spark-etl': {
    si: ['TABLE_WRITE_DATA', 'TABLE_READ_DATA', 'TABLE_CREATE'],
    no: [],
  },
  'lakekeeper-spark-maintenance': {
    si: ['TABLE_READ_DATA', 'TABLE_WRITE_DATA', 'TABLE_WRITE_PROPERTIES', 'TABLE_LIST'],
    // ⭐ La frontera que SÍ existe: mantenimiento nunca crea ni suelta una tabla.
    no: ['TABLE_DROP', 'TABLE_CREATE', 'SCHEMA_DROP', 'WORKSPACE_MANAGE_ACCESS'],
  },
  // ⭐ W4 · El SQL Editor. **Faltaba en este gate desde W0**, que es tanto como decir
  // que su forma no estaba fijada en ninguna parte — y es el principal cuya forma más
  // ha cambiado: nació sin escritura (W0), ganó DML (W2) y ahora crea (W4).
  'lakekeeper-spark-editor': {
    si: ['TABLE_READ_DATA', 'TABLE_WRITE_DATA', 'TABLE_WRITE_PROPERTIES', 'TABLE_CREATE'],
    // ⭐⭐ `TABLE_DROP` es LA frontera del editor, y no entró con `TABLE_CREATE`
    // aunque suenen simétricos: **no lo son**. Crear de más deja una tabla que sobra
    // —contable, visible en el censo y borrable—; soltar de menos no deja nada. Un
    // editor SQL es además la superficie donde más fácil es escribir `DROP TABLE` por
    // accidente. Sin el privilegio, el peor caso sigue siendo vaciar una tabla: malo,
    // pero el objeto y su historial de snapshots quedan, así que hay qué recuperar.
    no: ['TABLE_DROP', 'SCHEMA_DROP', 'WORKSPACE_MANAGE_ACCESS'],
  },
};

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows } = await c.query<{ principal_id: string; privilege: string; n: string }>(
    `select principal_id, privilege, count(distinct workspace_id)::text n
       from principal_grants
      where principal_id = any($1)
      group by 1,2`,
    [Object.keys(ESPERADO)],
  );
  const { rows: wsRows } = await c.query<{ n: string }>(
    `select count(*)::text n from workspaces where deleted_at is null`,
  );
  const totalWs = Number(wsRows[0].n);
  await c.end();

  const porPrincipal = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!porPrincipal.has(r.principal_id)) porPrincipal.set(r.principal_id, new Map());
    porPrincipal.get(r.principal_id)!.set(r.privilege, Number(r.n));
  }

  console.log(`inquilinos vivos: ${totalWs}\n`);
  let fallos = 0;

  for (const [principal, { si, no }] of Object.entries(ESPERADO)) {
    const declarados = porPrincipal.get(principal) ?? new Map<string, number>();
    // Cobertura: un privilegio declarado en MENOS inquilinos que el total es una
    // siembra incompleta, y el conjunto efectivo lo taparía.
    const cobertura = Math.min(...(declarados.size ? [...declarados.values()] : [0]));
    const efec = efectivos(declarados.keys());
    console.log(`▸ ${principal}  (${declarados.size} declarados → ${efec.size} efectivos · cobertura ${cobertura}/${totalWs})`);

    if (declarados.size === 0) {
      console.log('    ⛔ SIN NINGÚN GRANT — ¿corriste reseed-tenant-grants?');
      fallos++;
      continue;
    }
    if (cobertura !== totalWs) {
      console.log(`    ⛔ siembra incompleta: algún privilegio sólo llega a ${cobertura}/${totalWs} inquilinos`);
      fallos++;
    }

    for (const p of si) {
      const ok = efec.has(p);
      console.log(`    ${ok ? '✅' : '⛔'} tiene ${p}`);
      if (!ok) fallos++;
    }
    for (const p of no) {
      const ok = !efec.has(p);
      console.log(`    ${ok ? '✅' : '⛔'} NO tiene ${p}${ok ? '' : '  ← lo tiene por implicación'}`);
      if (!ok) fallos++;
    }
    console.log('');
  }

  // ── El contraste que da sentido a los dos roles de escritura ──────
  const etl = efectivos((porPrincipal.get('lakekeeper-spark-etl') ?? new Map()).keys());
  const mnt = efectivos((porPrincipal.get('lakekeeper-spark-maintenance') ?? new Map()).keys());
  const etlPuedeSoltar = etl.has('TABLE_DROP');
  const mntPuedeSoltar = mnt.has('TABLE_DROP');
  console.log('═══ el contraste ═══');
  console.log(`  etl         puede TABLE_DROP: ${etlPuedeSoltar ? 'SÍ' : 'no'}`);
  console.log(`  maintenance puede TABLE_DROP: ${mntPuedeSoltar ? 'SÍ ⛔' : 'no ✅'}`);
  if (!etlPuedeSoltar || mntPuedeSoltar) {
    console.log('  ⛔ los dos roles de escritura no se distinguen — la separación es decorativa');
    fallos++;
  } else {
    console.log('  ✅ `maintenance` es estrictamente menor que `writer`');
  }

  console.log(`\n${'═'.repeat(58)}`);
  if (fallos) {
    console.log(`🔴 ${fallos} comprobaciones fallidas.`);
    process.exit(1);
  }
  console.log('🟢 S5·0 VERDE — los tres principals con su forma exacta.');
  console.log('   ⚠️ Recordatorio honesto: `maintenance` lleva `TABLE_WRITE_DATA`,');
  console.log('      así que PUEDE vaciar una tabla. No puede soltarla, y eso es');
  console.log('      lo único que el vocabulario permite distinguir hoy.');
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
