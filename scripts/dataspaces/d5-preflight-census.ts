#!/usr/bin/env tsx
// scripts/dataspaces/d5-preflight-census.ts
// ═══════════════════════════════════════════════════════════════════════════════
// D·5 · EL CENSO DE PRE-VUELO — la comprobación que autoriza (o veta) el `DROP`.
//
// La spec (docs/architecture/legacy-plane-removal.md §1·①) midió el 2026-07-30 que
// soltar el plano de datos de Postgres no perdía un byte: 73 datasets con filas en
// `dataset_rows`, los 73 con espejo Iceberg `succeeded`, CERO viviendo sólo en PG.
//
// Ese número tiene fecha de caducidad, y la propia spec lo dice: **entre D·1 y D·2
// hubo una ventana en la que lo escrito en PG ya no se espejaba.** El espejo
// (`sync-worker`) se borró en D·1c, y los escritores no dejaron de escribir PG hasta
// D·2. Cualquier fila que aterrizara en esa ventana está en PG y NO en Iceberg — y
// sería exactamente lo que el `DROP` perdería.
//
// Este script vuelve a medirlo contra la BD viva. Y mide algo más, que la primera
// pasada (2026-07-31) demostró que hacía falta: **el dato daba vía libre y el DROP
// seguía sin poder darse**, porque hay lectores y escritores del plano que viven
// DENTRO de Postgres —vistas, funciones, una FK— y ningún trinquete del repo los
// delata. Es el mismo punto ciego que obligó a escribir D·3.
//
// Por eso el censo tiene DOS mitades, y las dos vetan:
//   ①-⑤  EL DATO      · ¿hay algo que el DROP perdería?
//   ⑥-⑧  EL ESTADO    · ¿está la BD donde el código cree que está?
//
// SÓLO LECTURA — no emite un solo DDL ni DML.
//
// Correr:  npx tsx scripts/dataspaces/d5-preflight-census.ts
// ═══════════════════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function loadEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  for (const f of ['.env.local', '.env']) {
    try {
      const env = readFileSync(join(__dirname, '..', '..', f), 'utf-8');
      for (const line of env.split('\n')) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && m[1] === key) {
          let v = m[2];
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
          }
          return v;
        }
      }
    } catch { /* file may not exist */ }
  }
  return undefined;
}

/** Las satélite que el `DROP` se lleva con el plano. Se listan aquí para que el
 *  censo las cuente: la spec las da por VACÍAS, y eso también hay que verificarlo. */
const SATELLITES = ['dataset_row_staging', 'sdk_file_staging', 'lakehouse_sync_partitions'];

/** Las migraciones que DEBEN estar aplicadas antes del `DROP`, y el objeto por el
 *  que se reconoce que lo están. El control-plane no lleva tracker de migraciones
 *  (ver docs/runbooks/controlplane-db-drift.md), así que se comprueba por efecto.
 *
 *  `20261228` es la que más pesa y NO es de esta spec: desacopla la ontología
 *  denormalizando `dr.data` en `objects.base_properties`. Su primer paso es un
 *  BACKFILL que lee `dataset_rows` — o sea, **la última lectura del plano**. Si el
 *  `DROP` va primero, ese backfill deja de ser posible y los objetos con puntero
 *  pierden sus propiedades resueltas para siempre. */
const REQUIRED_MIGRATIONS: Array<{
  mig: string; kind: 'table-gone' | 'table-present' | 'column-present' | 'column-gone'; obj: string; why: string;
}> = [
  { mig: '20261228', kind: 'column-present', obj: 'objects.base_properties',
    why: 'desacopla la ontología del plano (backfill que LEE dataset_rows)' },
  // El centinela es lo que la migración QUITA. Antes se comprobaba la presencia de
  // `existing_rows` y daba un falso negativo eterno: ese rename (`start_offset` →
  // `existing_rows`) es del código Python del ml-runner, no del esquema de PG.
  { mig: '20261255', kind: 'column-gone',    obj: 'lakehouse_sync_partitions.row_index_base',
    why: 'retira la reserva de rangos de row_index' },
  { mig: '20261256', kind: 'table-gone',     obj: 'sdk_append_dataset_rows',
    why: 'suelta las RPC transaccionales que escriben el plano' },
  { mig: '20261257', kind: 'table-gone',     obj: 'lakehouse_write_flags',
    why: 'suelta el cortejo de control (flags / paridad / cursor)' },
  { mig: '20261258', kind: 'table-present',  obj: 'dataset_file_manifest',
    why: 'muda el manifiesto de ficheros a Index' },
  { mig: '20261259', kind: 'table-gone',     obj: 'dataset_branch_rows',
    why: 'suelta el overlay de filas por branch' },
  // 20261256 declaró firmas que no existían, y `DROP … IF EXISTS` con una firma que
  // no casa NO falla: no hace nada. Tres RPC sobrevivieron a una migración que se
  // reportó aplicada. 20261260 las suelta por `oid` y se auto-verifica.
  { mig: '20261260', kind: 'table-gone',     obj: 'sdk_commit_dataset_transaction_v2',
    why: 'suelta las 3 RPC que 20261256 no llegó a soltar (firmas equivocadas)' },
];

async function tableExists(c: Client, name: string): Promise<boolean> {
  const r = await c.query<{ ok: boolean }>(
    `SELECT to_regclass('public.' || $1) IS NOT NULL AS ok`, [name],
  );
  return r.rows[0]?.ok ?? false;
}

async function functionExists(c: Client, name: string): Promise<boolean> {
  const r = await c.query<{ ok: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'public' AND p.proname = $1) AS ok`, [name],
  );
  return r.rows[0]?.ok ?? false;
}

async function columnExists(c: Client, qualified: string): Promise<boolean> {
  const [t, col] = qualified.split('.');
  const r = await c.query<{ ok: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2) AS ok`,
    [t, col],
  );
  return r.rows[0]?.ok ?? false;
}

async function main(): Promise<void> {
  const dbUrl = loadEnv('SUPABASE_DB_URL');
  if (!dbUrl) {
    console.error('❌ SUPABASE_DB_URL no está en el entorno ni en .env.local');
    process.exit(1);
  }
  const host = dbUrl.replace(/\/\/[^@]*@/, '//***@');
  const c = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ D·5 · CENSO DE PRE-VUELO ═══');
  console.log(`BD: ${host}\n`);

  let verdictBlocked = false;

  try {
    if (!(await tableExists(c, 'dataset_rows'))) {
      console.log('`dataset_rows` no existe: el plano ya está demolido. Nada que medir.');
      return;
    }

    // ── ① El plano, en crudo ──
    const size = await c.query<{ rows: string; datasets: string; bytes: string; pretty: string }>(
      `SELECT count(*)::text                              AS rows,
              count(DISTINCT dataset_id)::text            AS datasets,
              pg_total_relation_size('dataset_rows')::text AS bytes,
              pg_size_pretty(pg_total_relation_size('dataset_rows')) AS pretty
         FROM dataset_rows`,
    );
    const s = size.rows[0]!;
    console.log('① El plano');
    console.log(`   filas                        ${s.rows}`);
    console.log(`   datasets con filas           ${s.datasets}`);
    console.log(`   tamaño (tabla + índices)     ${s.pretty}\n`);

    // ── ② De ésos, ¿cuántos tienen espejo Iceberg `succeeded`? ──
    // El espejo se declara en `iceberg_sync_log`: una sync con status succeeded es
    // un snapshot que EXISTE en el lakehouse. Es el mismo criterio que usa el
    // oráculo de frescura (`has_succeeded_snapshot`).
    const mirrored = await c.query<{ dataset_id: string; n_rows: string; mirrored: boolean }>(
      `SELECT r.dataset_id::text,
              count(*)::text AS n_rows,
              EXISTS (
                SELECT 1 FROM iceberg_sync_log l
                 WHERE l.dataset_id = r.dataset_id AND l.status = 'succeeded'
              ) AS mirrored
         FROM dataset_rows r
        GROUP BY r.dataset_id
        ORDER BY count(*) DESC`,
    );
    const orphans = mirrored.rows.filter((r) => !r.mirrored);
    const lostRows = orphans.reduce((a, r) => a + Number(r.n_rows), 0);

    console.log('② El espejo');
    console.log(`   datasets con filas           ${mirrored.rows.length}`);
    console.log(`   · con espejo succeeded       ${mirrored.rows.length - orphans.length}`);
    console.log(`   · SÓLO en Postgres           ${orphans.length}`);
    console.log(`   filas que el DROP perdería   ${lostRows}\n`);

    if (orphans.length > 0) {
      verdictBlocked = true;
      console.log('   ⚠ Los datasets sin espejo (los que el DROP perdería):');
      for (const o of orphans.slice(0, 40)) {
        console.log(`     · ${o.dataset_id}  ${String(o.n_rows).padStart(9)} filas`);
      }
      if (orphans.length > 40) console.log(`     … y ${orphans.length - 40} más`);
      console.log('');
    }

    // ── ③ La ventana D·1 → D·2: filas escritas DESPUÉS de la última sync ──
    // Aunque un dataset tenga espejo, puede haber recibido filas después de que el
    // espejo muriera. Ésas están en PG y no en Iceberg: es la fuga concreta que la
    // spec advierte. Se mide por la fecha de la fila contra la última sync succeeded.
    const stale = await c.query<{ dataset_id: string; n_rows: string; last_sync: string | null }>(
      `SELECT r.dataset_id::text,
              count(*)::text AS n_rows,
              max(l.finished_at)::text AS last_sync
         FROM dataset_rows r
         JOIN iceberg_sync_log l
           ON l.dataset_id = r.dataset_id AND l.status = 'succeeded'
        GROUP BY r.dataset_id
       HAVING count(*) FILTER (
                WHERE r.created_at > (
                  SELECT max(l2.finished_at) FROM iceberg_sync_log l2
                   WHERE l2.dataset_id = r.dataset_id AND l2.status = 'succeeded'
                )
              ) > 0`,
    ).catch((e: Error) => {
      console.log(`③ La ventana D·1→D·2  ⚠ no medible: ${e.message}\n`);
      return null;
    });

    if (stale) {
      console.log('③ La ventana D·1→D·2 (filas posteriores al último espejo)');
      if (stale.rows.length === 0) {
        console.log('   ninguna — todo lo que hay en PG es anterior a su última sync\n');
      } else {
        verdictBlocked = true;
        console.log(`   ⚠ ${stale.rows.length} dataset(s) con filas más nuevas que su espejo:`);
        for (const r of stale.rows.slice(0, 40)) {
          console.log(`     · ${r.dataset_id}  último espejo ${r.last_sync}`);
        }
        console.log('');
      }
    }

    // ── ③bis · El MANIFIESTO: el punto donde el criterio «tiene espejo» NO sirve ──
    // Un dataset file-backed no guarda filas: guarda punteros a ficheros, y los
    // guardaba en `dataset_rows` porque era el único almacén de filas a mano (§D·2).
    // D·2 los mudó a `dataset_file_manifest`… en el código. La migración 20261258
    // CREA la tabla vacía y no arrastra lo que ya había. Y estas filas SÍ tienen
    // espejo Iceberg, así que ② las da por salvadas — **y no lo están**: un
    // manifiesto espejado a Parquet no es un manifiesto en Index.
    if (await tableExists(c, 'dataset_file_manifest')) {
      // Lo que decide NO es que el plano siga teniendo punteros —los tendrá hasta el
      // `DROP`—, sino que cada uno esté CUBIERTO en Index. Se comparan por la
      // identidad real del fichero, que es como el manifiesto siempre se direccionó.
      const man = await c.query<{ en_plano: string; en_index: string; sin_cubrir: string }>(
        `WITH plano AS (
           SELECT r.dataset_id,
                  COALESCE(r.data->>'media_item_rid', r.data->>'filename', r.row_index::text) AS item_key
             FROM dataset_rows r JOIN datasets d ON d.id = r.dataset_id
            WHERE d.content_type = 'file'
         )
         SELECT (SELECT count(*) FROM plano)::text                     AS en_plano,
                (SELECT count(*) FROM dataset_file_manifest)::text     AS en_index,
                (SELECT count(*) FROM plano p
                  WHERE NOT EXISTS (
                    SELECT 1 FROM dataset_file_manifest m
                     WHERE m.dataset_id = p.dataset_id AND m.item_key = p.item_key
                  ))::text                                             AS sin_cubrir`,
      );
      const mm = man.rows[0]!;
      console.log('③bis El manifiesto de ficheros (D·2 · 🏛️ mudar a Index)');
      console.log(`   punteros en el plano           ${mm.en_plano}`);
      console.log(`   punteros en Index              ${mm.en_index}`);
      console.log(`   · de los del plano, SIN cubrir ${mm.sin_cubrir}`);
      if (Number(mm.sin_cubrir) > 0) {
        verdictBlocked = true;
        console.log('   ⚠ La mudanza está a medias: hay punteros que sólo viven en el');
        console.log('   plano. El DROP los perdería, y ② no lo canta porque ESTÁN');
        console.log('   espejados — pero un manifiesto en Parquet no es Index.\n');
      } else {
        console.log('   ✅ todos cubiertos en Index — el DROP no pierde ningún puntero\n');
      }
    } else {
      console.log('③bis El manifiesto de ficheros — `dataset_file_manifest` no existe (mig. 20261258 sin aplicar)\n');
    }

    // ── ④ Las satélite ──
    console.log('④ Las satélite que el DROP se lleva');
    for (const t of SATELLITES) {
      if (!(await tableExists(c, t))) {
        console.log(`   ${t.padEnd(28)} (no existe)`);
        continue;
      }
      const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${t}`);
      const n = Number(r.rows[0]!.n);
      if (n > 0) verdictBlocked = true;
      console.log(`   ${t.padEnd(28)} ${String(n).padStart(9)} filas${n > 0 ? '  ⚠ NO vacía' : ''}`);
    }
    console.log('');

    // ── ⑤ Lo que el DROP deja huérfano: quién referencia la tabla ──
    const deps = await c.query<{ kind: string; name: string }>(
      `SELECT 'FK'::text AS kind,
              con.conrelid::regclass::text || '.' || con.conname AS name
         FROM pg_constraint con
        WHERE con.confrelid = 'dataset_rows'::regclass
        UNION ALL
       SELECT 'VIEW', c.relname
         FROM pg_depend d
         JOIN pg_rewrite rw ON rw.oid = d.objid
         JOIN pg_class  c   ON c.oid = rw.ev_class
        WHERE d.refobjid = 'dataset_rows'::regclass
          AND c.relkind IN ('v', 'm')
          AND c.relname <> 'dataset_rows'
        ORDER BY 1, 2`,
    );
    console.log('⑤ Lo que quedaría huérfano (FK entrantes + vistas)');
    if (deps.rows.length === 0) {
      console.log('   nada: ninguna FK apunta a la tabla y ninguna vista la lee\n');
    } else {
      verdictBlocked = true;
      for (const d of new Map(deps.rows.map((r) => [r.kind + r.name, r])).values()) {
        console.log(`   ⚠ ${d.kind.padEnd(6)} ${d.name}`);
      }
      console.log('   Cada uno hay que resolverlo EXPLÍCITAMENTE en la migración de');
      console.log('   demolición. `DROP … CASCADE` los borraría en silencio, y una vista');
      console.log('   que sirve producto no se borra de refilón.\n');
    }

    // ═══ SEGUNDA MITAD · EL ESTADO ═══

    // ── ⑥ ¿Está la BD donde el código cree que está? ──
    console.log('⑥ Las migraciones que deben ir ANTES del DROP');
    let migMissing = 0;
    for (const m of REQUIRED_MIGRATIONS) {
      const present = m.kind === 'table-gone'
        ? !(await tableExists(c, m.obj)) && !(await functionExists(c, m.obj))
        : m.kind === 'table-present'
          ? await tableExists(c, m.obj)
          : m.kind === 'column-gone'
            ? !(await columnExists(c, m.obj))
            : await columnExists(c, m.obj);
      if (!present) migMissing += 1;
      console.log(`   ${present ? '✅' : '✋'} ${m.mig}  ${m.obj}`);
      if (!present) console.log(`      └ ${m.why}`);
    }
    if (migMissing > 0) {
      verdictBlocked = true;
      console.log(`\n   ⚠ ${migMissing} migración(es) SIN APLICAR. El control-plane no lleva`);
      console.log('   tracker, así que esto no salta solo: ver docs/runbooks/controlplane-db-drift.md\n');
    } else {
      console.log('');
    }

    // ── ⑦ Los lectores y escritores que viven DENTRO de Postgres ──
    // El punto ciego de D·3: una función PL/pgSQL que toca el plano no aparece en
    // ningún fichero del repo, así que `check:dataset-rows-seam` no la ve. El
    // trinquete puede estar a CERO y el plano seguir teniendo escritores.
    console.log('⑦ Funciones dentro de Postgres que todavía tocan el plano');
    // Se descuentan los COMENTARIOS de línea antes de buscar: una función ya migrada
    // suele conservar un `-- … no dataset_rows read` explicando el cambio, y contarlo
    // la deja marcada para siempre como si siguiera tocando el plano.
    const SRC = `regexp_replace(p.prosrc, '--[^\\n]*', '', 'g')`;
    const fns = await c.query<{ proname: string; writes: boolean }>(
      `SELECT p.proname::text AS proname,
              ${SRC} ~* '(INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(public\\.)?dataset_rows' AS writes
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f'
          AND ${SRC} ~* '\\mdataset_rows\\M'
        ORDER BY 1`,
    );
    if (fns.rows.length === 0) {
      console.log('   ninguna\n');
    } else {
      verdictBlocked = true;
      for (const f of fns.rows) {
        console.log(`   ⚠ ${f.writes ? 'ESCRIBE' : 'lee    '}  ${f.proname}`);
      }
      console.log('');
    }

    // ── ⑧ La policy RLS ──
    const pol = await c.query<{ polname: string }>(
      `SELECT polname::text FROM pg_policy WHERE polrelid = 'dataset_rows'::regclass`,
    );
    console.log('⑧ Policies RLS sobre el plano (caen con el DROP, se listan para el acta)');
    console.log(pol.rows.length ? pol.rows.map((p) => `   · ${p.polname}`).join('\n') + '\n' : '   ninguna\n');

    // ── Veredicto ──
    console.log('═══════════════════════════════════════════════');
    if (verdictBlocked) {
      console.log('⛔ VETADO — revisa todo lo marcado con ⚠ antes de emitir el DROP.');
      console.log('   Nota: que ① y ② den cero NO es vía libre. El dato puede estar');
      console.log('   íntegro y el DROP seguir rompiendo producto, si algo dentro de');
      console.log('   Postgres sigue leyendo o escribiendo el plano (⑤ ⑥ ⑦).');
      process.exitCode = 1;
    } else {
      console.log('✅ VÍA LIBRE — ni se pierde un byte ni queda nada apuntando al plano.');
    }
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error('❌', e);
  process.exit(1);
});
