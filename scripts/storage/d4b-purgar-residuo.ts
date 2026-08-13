#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐ D·4·b · PURGAR EL RESIDUO DE LOS ENSAYOS — A (bytes) y B (warehouses).
//
//   ensayo:   npx dotenv -e .env.local -- npx tsx scripts/storage/d4b-purgar-residuo.ts
//   aplicar:  $env:D4B_APPLY="1"; npx dotenv -e .env.local -- npx tsx …
//
// Approach: docs/architecture/tenencia-derivada-approach.md §7·quater
//
// ── QUÉ BORRA ────────────────────────────────────────────────────────────────
//   A · los objetos bajo `test/w_<hex>/`  — residuo de los ensayos de aislamiento
//       (D·3 midió 17 en 7b500f4d y 51 en cccc70a5)
//   B · los warehouses `carbon-test-w-<hex>` de Lakekeeper que NINGUNA fila de
//       Index reclama (D·2 ⑤·bis: cuatro)
//
// ⛔ **NO toca `warehouse/<uuid>/`**, que es donde viven los 123 datasets reales.
//
// ── ⭐⭐ LA REGLA QUE HACE IMPOSIBLE EL BORRADO ANCHO ────────────────────────
//
// **Este script DERIVA sus propios objetivos y no se fía de ninguna cadena
// almacenada.** Los prefijos y los nombres salen de `coordenadasDeInquilino`, a
// partir de los workspaces que existen — nunca de `tenant_warehouses.key_prefix`,
// que es precisamente el campo que estaba mintiendo.
//
// Y encima se comprueba la FORMA antes de cada borrado: si un objetivo no encaja
// exactamente en `test/w_<32 hex>/` o en `carbon-test-w-<32 hex>`, **se salta y se
// dice**. Un borrado por prefijo que acepte una cadena de fuera es cómo se borra
// lo que no era.
//
// ⚠️ Destructivo con `D4B_APPLY=1`. Por defecto sólo enumera.
// ═══════════════════════════════════════════════════════════════════

import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import supabaseAdmin from '@/lib/db/client';
import { upstreamToken } from '@/lib/governance/catalog-upstream';
import { coordenadasDeInquilino } from '@/lib/storage/tenant-coordinates';

const APPLY = process.env.D4B_APPLY === '1';
const BUCKET = process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
/** El entorno del RESIDUO — el lado que quedó huérfano tras D·4. */
const ENV_RESIDUO = (process.env.D4B_ENV ?? 'test').trim();

/** Las dos formas que este script acepta borrar. Cualquier otra cosa se salta. */
const FORMA_PREFIJO = /^test\/w_[0-9a-f]{32}\/$/;
const FORMA_WAREHOUSE = /^carbon-test-w-[0-9a-f]{32}$/;

function s3(): S3Client {
  const endpoint = process.env.LAKEHOUSE_S3_ENDPOINT ?? process.env.R2_S3_ENDPOINT;
  const accessKeyId = process.env.LAKEHOUSE_S3_ACCESS_KEY_ID ?? process.env.R2_PARENT_ACCESS_KEY_ID;
  const secretAccessKey = process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY ?? process.env.R2_PARENT_SECRET_ACCESS_KEY;
  if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('faltan credenciales de R2');
  return new S3Client({ region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey } });
}

const mgmtBase = () => (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');

/** El separador de niveles de namespace de la spec REST (unit separator, 0x1F). */
const SEP_NS = '';

/**
 * Todos los namespaces del warehouse, **recorriendo los hijos**, y de la HOJA a la
 * raíz.
 *
 * ⚠️ `GET /namespaces` devuelve sólo el primer nivel. Medido: Lakekeeper decía
 * «warehouse no vacío» con los tres namespaces de primer nivel a cero tablas —
 * estaban en `main.default` y `main.test`. **Un listado que no recorre no dice
 * "vacío": dice "no miré".**
 */
async function namespacesRecursivos(H: Record<string, string>, whId: string): Promise<string[][]> {
  const hijos = async (parent?: string[]): Promise<string[][]> => {
    const q = parent ? `?parent=${encodeURIComponent(parent.join(SEP_NS))}` : '';
    const r = await fetch(`${mgmtBase()}/catalog/v1/${whId}/namespaces${q}`, { headers: H });
    return r.ok ? ((await r.json()) as any).namespaces ?? [] : [];
  };
  const todos: string[][] = [];
  const porVer = await hijos();
  while (porVer.length) {
    const ns = porVer.shift()!;
    todos.push(ns);
    // La spec devuelve la ruta COMPLETA del hijo; no se vuelve a prefijar.
    for (const h of await hijos(ns)) {
      if (!todos.some((x) => x.join('.') === h.join('.'))) porVer.push(h);
    }
  }
  // Hojas primero: un namespace con hijos no se puede soltar.
  return todos.sort((a, b) => b.length - a.length);
}

async function listar(cli: S3Client, prefix: string): Promise<{ Key: string; Size: number }[]> {
  const out: { Key: string; Size: number }[] = [];
  let cont: string | undefined;
  do {
    const r = await cli.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: cont, MaxKeys: 1000 }));
    for (const o of r.Contents ?? []) out.push({ Key: o.Key ?? '', Size: o.Size ?? 0 });
    cont = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (cont);
  return out;
}

async function main(): Promise<void> {
  console.log(`\n⭐ D·4·b · purga del residuo — entorno del residuo: '${ENV_RESIDUO}'`);
  console.log(`   modo: ${APPLY ? '🔴 BORRAR' : '🟢 ENSAYO (sólo enumera) — pon D4B_APPLY=1'}\n`);

  const { data: ws, error } = await supabaseAdmin.from('workspaces').select('id');
  if (error) throw new Error(error.message);
  const workspaces = (ws ?? []).map((w) => w.id as string);
  console.log(`  workspaces conocidos: ${workspaces.length} — los objetivos se DERIVAN de ellos,`);
  console.log('  no de `tenant_warehouses.key_prefix` (que es el campo que mentía).\n');

  const cli = s3();
  const H = { authorization: `Bearer ${await upstreamToken()}` };

  // ── B · los warehouses huérfanos del sustrato ────────────────────────────
  console.log('─'.repeat(74));
  console.log('  B · warehouses del sustrato que ninguna fila reclama\n');

  const wr = await fetch(`${mgmtBase()}/management/v1/warehouse`, { headers: H });
  const { warehouses } = (await wr.json()) as { warehouses: { id: string; name: string }[] };
  const { data: tw } = await supabaseAdmin.from('tenant_warehouses').select('warehouse_name');
  const reclamados = new Set((tw ?? []).map((t) => t.warehouse_name as string).filter(Boolean));

  const objetivoWh: { id: string; name: string }[] = [];
  for (const w of workspaces) {
    const esperado = coordenadasDeInquilino(w, ENV_RESIDUO).warehouseName;
    const encontrado = warehouses.find((x) => x.name === esperado);
    if (!encontrado) continue;
    if (reclamados.has(esperado)) {
      console.log(`     ⏭️  ${esperado}  — LO RECLAMA una fila de Index: no se toca`);
      continue;
    }
    if (!FORMA_WAREHOUSE.test(esperado)) {
      console.log(`     ⏭️  ${esperado}  — no encaja en la forma permitida: se salta`);
      continue;
    }
    objetivoWh.push(encontrado);
    console.log(`     🗑️  ${esperado}   (id ${encontrado.id})`);
  }
  if (!objetivoWh.length) console.log('     ✅ ninguno');

  // ── A · los bytes bajo el prefijo del residuo ────────────────────────────
  console.log('\n' + '─'.repeat(74));
  console.log('  A · objetos bajo el prefijo del residuo\n');

  const objetivoObj: { prefijo: string; objetos: { Key: string; Size: number }[] }[] = [];
  let totalObj = 0;
  let totalBytes = 0;
  for (const w of workspaces) {
    const prefijo = coordenadasDeInquilino(w, ENV_RESIDUO).keyPrefix + '/';
    if (!FORMA_PREFIJO.test(prefijo)) {
      console.log(`     ⏭️  ${prefijo} — no encaja en la forma permitida: se salta`);
      continue;
    }
    const objetos = await listar(cli, prefijo);
    if (!objetos.length) continue;
    objetivoObj.push({ prefijo, objetos });
    totalObj += objetos.length;
    totalBytes += objetos.reduce((a, o) => a + o.Size, 0);
    console.log(`     🗑️  ${prefijo}  ${objetos.length} objetos · ${(objetos.reduce((a, o) => a + o.Size, 0) / 1024).toFixed(1)} KB`);
    for (const o of objetos.slice(0, 4)) console.log(`          ${o.Key}`);
    if (objetos.length > 4) console.log(`          … y ${objetos.length - 4} más`);
  }
  if (!objetivoObj.length) console.log('     ✅ ninguno');

  console.log(`\n  TOTAL: ${objetivoWh.length} warehouses · ${totalObj} objetos · ${(totalBytes / 1024).toFixed(1)} KB`);
  console.log('  ⛔ NO se toca `warehouse/<uuid>/` — ahí viven los datasets reales.\n');

  if (!APPLY) {
    console.log('  🟢 ENSAYO — no se ha borrado nada. Repite con D4B_APPLY=1.\n');
    return;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ⛔⛔ APLICAR — Y LAS DOS FASES VAN ENCADENADAS. Esto lo aprendí rompiéndolo.
  //
  // La v1 borraba primero los warehouses y DESPUÉS los bytes, en dos bucles
  // independientes. Dos de los cuatro warehouses rechazaron el borrado
  // (`409 WarehouseNotEmpty`) **y el segundo bucle borró sus bytes igualmente**:
  // catorce tablas del catálogo quedaron apuntando a ficheros que ya no existían
  // — exactamente la deriva que este trabajo persigue, fabricada por su limpiador.
  //
  // ⭐ LA REGLA: **una operación irreversible no se ejecuta si la reversible que
  // debía precederla ha fallado.** Intentar primero lo que puede negarse no basta;
  // hay que PARARSE cuando se niega. Aquí los bytes de un inquilino sólo se borran
  // si su warehouse se retiró del catálogo.
  // ══════════════════════════════════════════════════════════════════════════
  console.log('  🔴 borrando…\n');
  const retirados = new Set<string>();
  for (const w of objetivoWh) {
    const hex = w.name.replace(/^carbon-test-w-/, '');
    // Un warehouse con tablas no se suelta. Se sueltan ellas primero — y sus
    // namespaces, de la hoja a la raíz, porque un padre con hijos tampoco cae.
    const ns = await namespacesRecursivos(H, w.id);
    for (const n of ns) {
      const seg = encodeURIComponent(n.join(SEP_NS));
      const tr = await fetch(`${mgmtBase()}/catalog/v1/${w.id}/namespaces/${seg}/tables`, { headers: H });
      const ids: { name: string }[] = tr.ok ? ((await tr.json()) as any).identifiers ?? [] : [];
      for (const t of ids) {
        // `purgeRequested=false`: los ficheros se borran abajo, en su fase. Pedir
        // purga aquí mezclaría un fallo de almacenamiento con uno de catálogo.
        const d = await fetch(
          `${mgmtBase()}/catalog/v1/${w.id}/namespaces/${seg}/tables/${encodeURIComponent(t.name)}?purgeRequested=false`,
          { method: 'DELETE', headers: H },
        );
        console.log(`     ${d.ok ? '✅' : '⛔'} tabla ${n.join('.')}.${t.name} → ${d.status}`);
      }
      await fetch(`${mgmtBase()}/catalog/v1/${w.id}/namespaces/${seg}`, { method: 'DELETE', headers: H });
    }

    const r = await fetch(`${mgmtBase()}/management/v1/warehouse/${w.id}`, { method: 'DELETE', headers: H });
    if (r.ok) retirados.add(hex);
    else {
      const cuerpo = (await r.text()).slice(0, 160);
      console.log(`     ⛔ warehouse ${w.name} → ${r.status} ${cuerpo}`);
      // ⚠️ `WarehouseHasUnfinishedTasks` = la ventana de soft-delete de 7 días:
      // las tablas soltadas dejan una tarea de purga pendiente. NO es un fallo,
      // es el diseño — y significa que este warehouse se retira más tarde.
      console.log('        ⇒ sus BYTES NO se borran: la fase reversible no pasó.');
      continue;
    }
    console.log(`     ✅ warehouse ${w.name} → 204`);
  }

  for (const g of objetivoObj) {
    const hex = g.prefijo.replace(/^test\/w_/, '').replace(/\/$/, '');
    if (!retirados.has(hex)) {
      console.log(`     ⏭️  ${g.prefijo} — su warehouse sigue en el catálogo: NO se borran sus bytes`);
      continue;
    }
    // DeleteObjects va en lotes de 1000 como máximo.
    for (let i = 0; i < g.objetos.length; i += 1000) {
      const lote = g.objetos.slice(i, i + 1000).map((o) => ({ Key: o.Key }));
      const r = await cli.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: lote } }));
      console.log(`     ✅ ${g.prefijo} → borrados ${r.Deleted?.length ?? 0}${r.Errors?.length ? ` · ⛔ ${r.Errors.length} errores` : ''}`);
    }
  }

  // ── El control negativo: se vuelve a LISTAR. Informar de lo que se intentó
  //    borrar no prueba que se borrara.
  console.log('\n  releyendo…');
  let quedan = 0;
  for (const g of objetivoObj) quedan += (await listar(cli, g.prefijo)).length;
  const wr2 = await fetch(`${mgmtBase()}/management/v1/warehouse`, { headers: H });
  const nombres2 = new Set(((await wr2.json()) as any).warehouses.map((x: any) => x.name as string));
  const whQuedan = objetivoWh.filter((w) => nombres2.has(w.name)).length;
  console.log(`  ${quedan === 0 && whQuedan === 0 ? '✅' : '⛔'} tras releer: ${quedan} objetos · ${whQuedan} warehouses\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
