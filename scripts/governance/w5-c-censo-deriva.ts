#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w5-c-censo-deriva.ts
//
// ⭐ W5·c · LA DERIVA Index ↔ FÍSICO — el censo, y SÓLO el censo.
// Spec: docs/architecture/w-write-path-approach.md §6
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w5-c-censo-deriva.ts
//
// ── QUÉ MIDE, Y POR QUÉ NO DECIDE ───────────────────────────────────────────
//
// El approach lo dejó dicho antes de empezar: *«las 32 tablas huérfanas — W5 las
// censa; qué hacer con ellas —adoptar o borrar— es decisión del owner, no de este
// plan»*. Así que esto **no escribe nada y no propone nada**: cuenta.
//
// Dos derivas, y son problemas distintos con dueños distintos:
//
//   · **HUÉRFANAS** — hay tabla física y no hay dataset en Index. El dato existe y
//     el control-plane no lo conoce: no se puede gobernar, ni leer por la puerta, ni
//     mantener (B7 no la compacta, porque el mantenimiento parte de Index).
//   · **FANTASMAS** — hay dataset en Index y no hay tabla física. El usuario la ve
//     en el Warehouse y al abrirla no hay nada.
//
// ⚠️ Se lee del CATÁLOGO directamente (Lakekeeper), no por la cara: la cara **filtra
// los listados a lo que es del inquilino** —a propósito, autorizar y devolver el
// listado entero sería gobernar el acceso y regalar el mapa—, y un censo que sólo ve
// una parte cuenta mal por diseño.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { datasetTableName } from '../../lib/warehouse/query/fqn';

const fatal = (m: string, c = 1): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

async function tokenCatalogo(): Promise<string> {
  const cred = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').trim();
  const uri = (process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim();
  if (!cred || !uri) fatal('faltan LAKEHOUSE_CATALOG_CREDENTIAL / LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  const [id, ...r] = cred.split(':');
  const res = await fetch(uri, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: r.join(':'), scope: 'openid' }),
  });
  if (!res.ok) fatal(`no se pudo acuñar el token del catálogo: ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  console.log('═══ W5·c · CENSO DE LA DERIVA Index ↔ FÍSICO ═══');
  console.log('    (sólo lectura · no propone nada)\n');

  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
  const warehouse = (process.env.LAKEHOUSE_REST_WAREHOUSE ?? '').trim();
  if (!base || !warehouse) fatal('faltan LAKEHOUSE_REST_URI / LAKEHOUSE_REST_WAREHOUSE');
  const tok = await tokenCatalogo();
  const h = { authorization: `Bearer ${tok}` };

  // ⚠️ El prefijo de la ruta NO es el nombre del warehouse: Lakekeeper espera su
  // **id**, y con el nombre contesta `WarehouseIdIsNotUUID`. Se pide por
  // `/v1/config`, que es el handshake estándar de Iceberg REST y es exactamente lo
  // que hace cualquier motor al arrancar — así el censo no depende de que nosotros
  // adivinemos el prefijo igual que lo adivina la cara.
  const cfgRes = await fetch(`${base}/v1/config?warehouse=${encodeURIComponent(warehouse)}`, { headers: h });
  if (!cfgRes.ok) fatal(`/v1/config ${cfgRes.status}: ${(await cfgRes.text()).slice(0, 200)}`);
  const cfg = (await cfgRes.json()) as { overrides?: Record<string, string>; defaults?: Record<string, string> };
  const prefix = cfg.overrides?.prefix ?? cfg.defaults?.prefix;
  if (!prefix) fatal('el catálogo no devolvió `prefix` en /v1/config: no se sabe contra qué warehouse listar');
  const pre = `${base}/v1/${prefix}`;

  // ── LAS FÍSICAS ───────────────────────────────────────────────────────────
  // ⚠️⚠️ LOS NAMESPACES SON UN ÁRBOL, Y HAY QUE RECORRERLO ENTERO.
  //
  // `listNamespaces` sin `parent` devuelve **sólo el primer nivel**. La primera
  // versión de este censo se quedó ahí y contó `main → 0 tablas`, porque las tablas
  // viven en `main.default` y `main.test`. Resultado: vio 23 de ~144 y declaró
  // FANTASMA a `censo_poblacional`, una tabla con 11 snapshots en la que se acababa
  // de escribir. Un censo que sólo ve una parte no cuenta de menos: cuenta MAL, y
  // encima en la dirección alarmante. §12·13 — sospechar de la sonda primero.
  const US_NS = String.fromCharCode(31);
  async function listarNamespaces(parent?: string[]): Promise<string[][]> {
    const q = parent?.length ? `?parent=${encodeURIComponent(parent.join(US_NS))}` : '';
    const r = await fetch(`${pre}/namespaces${q}`, { headers: h });
    if (!r.ok) {
      console.log(`  ⚠️ listNamespaces(${parent?.join('.') ?? 'raíz'}) ${r.status} — rama no censada (y se dice)`);
      return [];
    }
    const propios = (((await r.json()) as any).namespaces ?? []) as string[][];
    const todos: string[][] = [];
    for (const ns of propios) {
      todos.push(ns);
      todos.push(...(await listarNamespaces(ns)));
    }
    return todos;
  }
  const namespaces = await listarNamespaces();
  console.log(`warehouse: ${warehouse} · ${namespaces.length} namespaces (árbol completo)\n`);

  const fisicas = new Map<string, string>(); // nombre físico → namespace
  for (const ns of namespaces) {
    const nsPath = encodeURIComponent(ns.join(String.fromCharCode(31)));
    const tRes = await fetch(`${pre}/namespaces/${nsPath}/tables`, { headers: h });
    if (!tRes.ok) {
      console.log(`  ⚠️ ${ns.join('.')}: listTables ${tRes.status} — no se cuenta (y se dice)`);
      continue;
    }
    const ids = (((await tRes.json()) as any).identifiers ?? []) as { namespace: string[]; name: string }[];
    for (const i of ids) fisicas.set(i.name, i.namespace.join('.'));
    console.log(`  ${ns.join('.').padEnd(24)} ${ids.length} tablas`);
  }
  console.log(`\ntablas físicas: ${fisicas.size}`);

  // ── LOS DATASETS DE INDEX ─────────────────────────────────────────────────
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace, status');
  if (error) fatal(`no se pudo leer Index: ${error.message}`);
  const datasets = (data ?? []) as any[];
  const esperadas = new Map<string, any>(); // nombre físico esperado → dataset
  for (const d of datasets) esperadas.set(datasetTableName(d.id), d);
  console.log(`datasets en Index: ${datasets.length}\n`);

  // ── EL CRUCE ──────────────────────────────────────────────────────────────
  const huerfanas = [...fisicas].filter(([n]) => !esperadas.has(n));
  const fantasmas = [...esperadas].filter(([n]) => !fisicas.has(n));
  const casan = fisicas.size - huerfanas.length;

  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log(`│ CASAN                        ${String(casan).padStart(4)}                           │`);
  console.log(`│ HUÉRFANAS  (física sin Index)${String(huerfanas.length).padStart(4)}                           │`);
  console.log(`│ FANTASMAS  (Index sin física)${String(fantasmas.length).padStart(4)}                           │`);
  console.log('└─────────────────────────────────────────────────────────────┘\n');

  // ── LAS HUÉRFANAS, POR NAMESPACE ──────────────────────────────────────────
  // Agrupadas y no en lista: el namespace es lo que decide qué son. `datasets` y
  // `bench` son espacios LEGACY —no del Warehouse de producto—, así que su deriva es
  // una pregunta distinta de la de `main.*`, y mezclarlas produce un número que
  // asusta y no dice qué hacer.
  if (huerfanas.length) {
    console.log('HUÉRFANAS — hay dato y el control-plane no lo conoce');
    console.log('  (no se puede gobernar, ni leer por la puerta, ni compactar)\n');
    const porNs = new Map<string, string[]>();
    for (const [n, ns] of huerfanas) (porNs.get(ns) ?? porNs.set(ns, []).get(ns)!).push(n);
    for (const [ns, ns_tablas] of [...porNs].sort((a, b) => b[1].length - a[1].length)) {
      const legacy = ns === 'datasets' || ns === 'bench' || ns.startsWith('test');
      console.log(`  ${String(ns_tablas.length).padStart(3)} × ${ns.padEnd(24)}${legacy ? '  ← namespace LEGACY, no es el Warehouse de producto' : ''}`);
    }
  }

  // ── LOS FANTASMAS, POR LO QUE SON ─────────────────────────────────────────
  if (fantasmas.length) {
    console.log('\nFANTASMAS — el usuario lo ve en el Warehouse y no hay nada detrás\n');
    const conError = fantasmas.filter(([, d]) => d.status === 'error');
    const artefactos = fantasmas.filter(
      ([, d]) => d.status !== 'error' && /^(Transform path|__f2_canary|New dataset|Manually entered)/.test(d.name),
    );
    const otros = fantasmas.filter(
      ([, d]) => d.status !== 'error' && !/^(Transform path|__f2_canary|New dataset|Manually entered)/.test(d.name),
    );
    console.log(`  ${String(conError.length).padStart(3)} × status='error'  ← la ingesta falló: la tabla NUNCA se creó`);
    for (const [, d] of conError) console.log(`        ${d.name}`);
    console.log(`  ${String(artefactos.length).padStart(3)} × artefactos      ← \`Transform path\`, canarios de gate, datasets sin nombrar`);
    console.log(`  ${String(otros.length).padStart(3)} × otros`);
    for (const [, d] of otros) console.log(`        ${d.iceberg_namespace ?? '(sin ns)'}.${d.name}  status=${d.status}`);
  }

  console.log('\n⚠️ Qué hacer con cada grupo —adoptar, borrar o dejar— es decisión del owner.');
  console.log('   Este censo no propone: cuenta.');
}

main().catch((e) => fatal(`el censo no pudo completarse: ${(e as Error).message}`, 70));
