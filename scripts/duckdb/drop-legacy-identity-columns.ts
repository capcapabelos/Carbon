/**
 * MIGRACIÓN · soltar las columnas de identidad legadas del Warehouse.
 *
 * D·4 retiró `__row_index` / `__row_id` / `__created_at` del writer: una tabla nativa
 * lleva ya SÓLO columnas de negocio (`writer.py → native_fields()`), y el trinquete
 * `check:row-index-seam` está a **baseline 0**. Pero Iceberg no borra columnas solo: las
 * tablas escritas ANTES de D·4 siguen cargándolas.
 *
 * Nadie las lee —la puerta (`junction.ts:1556`) las filtra a la salida—, así que el
 * residuo era invisible… hasta que llegó el primer consumidor que NO pasa por la puerta:
 * **el profiler de OpenMetadata**, que lee Trino directo, mapea con SQLAlchemy y descarta
 * los atributos con doble guión bajo → se queda sin clave primaria y no puede perfilar
 * NINGUNA tabla. Ver docs/architecture/trino-openmetadata-warehouse.md §F2.
 *
 * ── Contenciones ────────────────────────────────────────────────────
 *  · **DRY-RUN POR DEFECTO.** Sin `--apply` no se escribe nada.
 *  · **Lista blanca cerrada.** Sólo suelta las TRES de D·4. Cualquier otra columna `__`
 *    se REPORTA y no se toca: soltar una columna que no se sabe qué es, es destruir dato.
 *  · **Namespace explícito.** `--ns` es obligatorio; no hay «todos» por accidente.
 *  · **Verifica DESPUÉS.** Un `DROP` que devuelve 200 no prueba nada: se relee el esquema.
 *
 * ⚠️ NO es reversible en el sentido que importa: `ADD COLUMN` devuelve la columna pero
 * no sus valores. Que nadie los lea hoy no los hace recuperables mañana.
 *
 * ── Son DOS fases, y la primera se descubrió chocando ───────────────
 * El primer intento dio **0 migradas · 32 fallidas** (nada tocado), todas igual:
 *
 *   Cannot find source column for sort field:
 *   SortField { source_id: 1, transform: identity, direction: ascending }
 *   CommitFailedException · Conflict_409
 *
 * Las tablas pre-D·4 llevan **`SortOrder ASC` sobre `__row_index`**, y soltar la columna
 * dejaría el orden apuntando a un campo inexistente. Leído del catálogo:
 *
 *   legada    default-sort-order-id: 1 · sort-orders [{0:[]}, {1:["1:identity"]}]
 *   post-D·4  default-sort-order-id: 0 · sort-orders [{0:[]}]
 *
 * ⇒ **FASE 0** — poner `default-sort-order-id` a 0. El orden vacío YA existe en cada
 * tabla (id 0, siempre, por spec de Iceberg), así que es un `set-default-sort-order`, no
 * hay que crear nada. No se expresa en SQL de DuckDB: va por el REST del catálogo.
 * ⇒ **FASE 1** — soltar las columnas, ya por el motor.
 *
 * ⚠️ La fase 0 tiene consecuencia: ese SortOrder es lo que hoy CIERRA `INSERT`/`UPDATE`
 * sobre esas tablas en DuckDB (writer.py, D·2). Al quitarlo quedan escribibles.
 * **Autorizado por el owner el 2026-08-02.**
 *
 * ── Quién escribe ───────────────────────────────────────────────────
 * La fase 0 va con la credencial de **`lakekeeper-ml-runner`** (`LAKEHOUSE_CATALOG_*`),
 * que es la identidad del writer del Warehouse. NO con la de Trino: aquélla es de sólo
 * lectura a propósito y usarla aquí rompería la postura que se acaba de montar.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/drop-legacy-identity-columns.ts --ns main.test
 *   …y con --apply cuando el dry-run diga lo que se espera.
 */
import jwt from 'jsonwebtoken';

const URL_ = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const WS = process.env.CARBON_SQL_WS ?? 'cccc70a5-26ff-412a-ba92-99970b49c341';

/** Las TRES de D·4, y sólo ésas. `__parsed_extra` y cualquier otra NO entran aquí. */
const CARRIERS = new Set(['__row_index', '__row_id', '__created_at']);

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const arg = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const NS = arg('--ns');
/** Para hacer UNA tabla antes del lote. Un lote que falla a la mitad deja el Warehouse
 *  en dos estados, y averiguar cuál es cada tabla cuesta más que ir despacio. */
const LIMIT = Number(arg('--limit') ?? '0') || 0;

// ── El catálogo, para la fase 0 ─────────────────────────────────────
const CAT_URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const CAT_WH = process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse';
const CAT_TOKEN_URI = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const CAT_CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const CAT_SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';

let catTok = '';
let catPrefix = '';

/** Los namespaces multinivel viajan separados por el UNIT SEPARATOR (0x1F), no por
 *  punto: `main.test` → `main%1Ftest`. Con punto, el catálogo devuelve 404. */
const nsPath = (ns: string) => ns.split('.').map(encodeURIComponent).join('%1F');

async function catAuth() {
  const [id, ...rest] = CAT_CRED.split(':');
  const r = await fetch(CAT_TOKEN_URI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: rest.join(':'), scope: CAT_SCOPE }),
  });
  if (!r.ok) throw new Error(`token del catalogo: HTTP ${r.status}`);
  catTok = (await r.json()).access_token;

  const c = await fetch(`${CAT_URI}/v1/config?warehouse=${encodeURIComponent(CAT_WH)}`, { headers: { Authorization: `Bearer ${catTok}` } });
  if (!c.ok) throw new Error(`config del catalogo: HTTP ${c.status}`);
  catPrefix = (await c.json())?.defaults?.prefix ?? '';
  if (!catPrefix) throw new Error('el catalogo no devolvio prefix');
}

/** Lee el `default-sort-order-id` actual. */
async function sortOrderId(ns: string, t: string): Promise<number | null> {
  const r = await fetch(`${CAT_URI}/v1/${catPrefix}/namespaces/${nsPath(ns)}/tables/${encodeURIComponent(t)}`, { headers: { Authorization: `Bearer ${catTok}` } });
  if (!r.ok) return null;
  const j = await r.json();
  return j?.metadata?.['default-sort-order-id'] ?? null;
}

/** FASE 0 · devolver la tabla al orden vacío (id 0), que ya existe por spec. */
async function resetSortOrder(ns: string, t: string): Promise<string> {
  const r = await fetch(`${CAT_URI}/v1/${catPrefix}/namespaces/${nsPath(ns)}/tables/${encodeURIComponent(t)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${catTok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: { namespace: ns.split('.'), name: t },
      requirements: [],
      updates: [{ action: 'set-default-sort-order', 'sort-order-id': 0 }],
    }),
  });
  if (r.ok) return '';
  return `sort-order: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`;
}

const token = () =>
  jwt.sign({ workspace_id: WS, sub: 'drop-legacy-identity' }, process.env.DUCK_JWT_SECRET!, {
    algorithm: 'HS256',
    expiresIn: 3600,
  });

async function q(sql: string, write_target?: string): Promise<{ ok: boolean; body: any; detalle: string }> {
  try {
    const r = await fetch(`${URL_}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ sql, format: 'json', ...(write_target ? { allow_writes: true, write_target } : {}) }),
      signal: AbortSignal.timeout(120000),
    });
    const t = await r.text();
    if (r.ok) { try { return { ok: true, body: JSON.parse(t), detalle: '' }; } catch { return { ok: true, body: null, detalle: t.slice(0, 120) }; } }
    let d: any = {};
    try { d = JSON.parse(t).detail ?? {}; } catch { /* texto plano */ }
    return { ok: false, body: null, detalle: (typeof d === 'string' ? d : d.message ?? d.error_type ?? t).slice(0, 180) };
  } catch (e: any) {
    return { ok: false, body: null, detalle: `EXCEPCION ${e?.message ?? e}`.slice(0, 180) };
  }
}

(async () => {
  if (!URL_ || !process.env.DUCK_JWT_SECRET) { console.error('faltan DUCK_SERVER_URL / DUCK_JWT_SECRET'); process.exit(2); }
  if (!NS) { console.error('falta --ns <namespace>  (p.ej. --ns main.test)'); process.exit(2); }

  console.log(`\n${APPLY ? '⚠️  APLICANDO' : '🔍 DRY-RUN'} · namespace ${NS} · motor ${URL_}\n`);

  // 1 · Censo — `SHOW TABLES` + un `DESCRIBE` por tabla.
  //
  // ⚠️ NO uses `duckdb_columns()`, aunque sea una sola consulta y parezca la vía obvia.
  // MEDIDO: el catálogo Iceberg montado es PEREZOSO y no resuelve el esquema hasta que
  // se toca la tabla; hasta entonces `duckdb_columns()` devuelve **una fila inventada**
  // — columna `__` de tipo `UNKNOWN`. Sobre `main.test` daba 14 tablas con carriers
  // donde Trino ve 32, y 28 tablas con una columna `__` que no existe.
  // No falla: devuelve algo plausible y falso. `DESCRIBE` sí fuerza la resolución.
  // (`information_schema` tampoco existe bajo `lake`.)
  const tablas = await q(`SHOW TABLES FROM lake."${NS}"`);
  if (!tablas.ok) { console.error('no pude listar tablas:', tablas.detalle); process.exit(1); }
  const nombres = ((tablas.body?.rows ?? []) as Array<{ name: string }>).map((r) => r.name);
  console.log(`  censando ${nombres.length} tablas (un DESCRIBE cada una)…`);

  const porTabla = new Map<string, string[]>();
  for (const t of nombres) {
    const d = await q(`DESCRIBE lake."${NS}"."${t}"`);
    if (!d.ok) { console.log(`  ⚠️ no pude describir ${t}: ${d.detalle}`); continue; }
    const cols = ((d.body?.rows ?? []) as Array<{ column_name: string }>)
      .map((r) => r.column_name).filter((c) => c?.startsWith('__'));
    if (cols.length) porTabla.set(t, cols);
  }

  const desconocidas = new Map<string, string[]>();
  const plan: Array<[string, string[]]> = [];
  for (const [t, cols] of porTabla) {
    const soltar = cols.filter((c) => CARRIERS.has(c));
    const otras = cols.filter((c) => !CARRIERS.has(c));
    if (otras.length) desconocidas.set(t, otras);
    if (soltar.length) plan.push([t, soltar]);
  }

  console.log(`  tablas con columnas "__" : ${porTabla.size}`);
  console.log(`  tablas en el plan        : ${plan.length}`);
  console.log(`  columnas a soltar        : ${plan.reduce((s, [, c]) => s + c.length, 0)}`);
  if (desconocidas.size) {
    console.log(`\n  ⚠️ FUERA del plan — columnas "__" que NO son de D·4 (no se tocan):`);
    for (const [t, cols] of desconocidas) console.log(`     ${t}  ${cols.join(', ')}`);
  }

  const lote = LIMIT ? plan.slice(0, LIMIT) : plan;
  if (LIMIT) console.log(`  ⚠️ --limit ${LIMIT}: sólo se tocarán ${lote.length} de ${plan.length}`);

  if (!APPLY) {
    console.log('\n  Plan (primeras 10):');
    for (const [t, cols] of lote.slice(0, 10)) console.log(`     ${t}  ←  sort-order→0 + DROP ${cols.join(', ')}`);
    if (lote.length > 10) console.log(`     … y ${lote.length - 10} más`);
    console.log('\n  Nada escrito. Repite con --apply para ejecutar.\n');
    return;
  }

  await catAuth();
  console.log(`  catálogo: prefix ${catPrefix}\n`);

  // 2 · Aplicar, tabla a tabla, y VERIFICAR releyendo el esquema.
  let ok = 0, fallos = 0;
  for (const [t, cols] of lote) {
    const fq = `lake."${NS}"."${t}"`;
    let err = '';

    // FASE 0 — el orden vacío. Sin esto, el DROP choca en el commit (Conflict_409).
    const soAntes = await sortOrderId(NS, t);
    if (soAntes !== 0) {
      err = await resetSortOrder(NS, t);
      if (!err && (await sortOrderId(NS, t)) !== 0) err = 'el sort-order no quedó a 0';
    }

    // FASE 1 — soltar las columnas.
    if (!err) for (const c of cols) {
      const r = await q(`ALTER TABLE ${fq} DROP COLUMN "${c}"`, fq);
      if (!r.ok) { err = `${c}: ${r.detalle}`; break; }
    }
    if (!err) {
      // Un 200 no prueba nada: se relee.
      const v = await q(`DESCRIBE lake."${NS}"."${t}"`);
      const quedan = ((v.body?.rows ?? []) as Array<{ column_name: string }>)
        .map((x) => x.column_name).filter((c) => CARRIERS.has(c));
      if (quedan.length) err = `siguen presentes: ${quedan.join(', ')}`;
    }
    if (err) { fallos++; console.log(`  ❌ ${t}  ${err}`); }
    else { ok++; console.log(`  ✅ ${t}  (-${cols.length})`); }
  }
  console.log(`\n  ${ok} migradas · ${fallos} fallidas\n`);
  process.exit(fallos ? 1 : 0);
})();
