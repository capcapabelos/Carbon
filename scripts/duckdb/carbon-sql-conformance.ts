/**
 * M1 · Conformidad de Carbon SQL — MIDE el contrato, no lo describe.
 *
 * La razón de existir: la matriz de capacidades anterior se escribió a mano contra el
 * shim de Postgres, el shim se retiró en julio y la matriz siguió publicada durante
 * semanas describiendo un motor que ya no existía. Un documento que se escribe a mano
 * envejece; uno que se genera, no.
 *
 * Ejecuta cada sonda contra el motor REAL (duck-server → DuckDB → Iceberg/R2) y emite
 * `docs/warehouse-sql/carbon-sql-v0.md` con la fecha y la versión de motor medidas.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/carbon-sql-conformance.ts
 *   … --verbos     incluye la matriz de ESCRITURA (crea y borra una tabla scratch)
 */
import { writeFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

const URL_ = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const WS = process.env.CARBON_SQL_WS ?? 'cccc70a5-26ff-412a-ba92-99970b49c341';
const NS = 'main.test';
/** Tabla real de `main.test` (4 filas) para las sondas que necesitan datos. */
const T = `lake."${NS}".ds_38b26211ad93416da1eaf66aa519b3c5`;
const CON_VERBOS = process.argv.includes('--verbos');

const token = () =>
  jwt.sign({ workspace_id: WS, sub: 'conformance' }, process.env.DUCK_JWT_SECRET!, {
    algorithm: 'HS256', expiresIn: 1800,
  });

interface Sonda {
  /** Lo que se publica en la tabla — sintaxis, no la query completa. */
  sintaxis: string;
  sql: string;
  /** `error` = se espera que RECHACE (es el contrato: estrictez). */
  espera?: 'ok' | 'error';
  nota?: string;
  escribe?: boolean;
  /** Destino AUTORIZADO fuera de banda. Prod corre `DUCK_REQUIRE_WRITE_TARGET=1`:
   *  toda escritura lo exige, y el motor rechaza (403) si el DML toca otra tabla. */
  destino?: string;
}

interface Resultado extends Sonda {
  categoria: string;
  ok: boolean;
  conforme: boolean;
  detalle: string;
}

async function ejecutar(sql: string, escribe = false, destino?: string): Promise<{ ok: boolean; detalle: string }> {
  try {
    const r = await fetch(`${URL_}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ sql, format: 'json', max_rows: 3, allow_writes: escribe, ...(destino ? { write_target: destino } : {}) }),
      signal: AbortSignal.timeout(60000),
    });
    const texto = await r.text();
    if (r.ok) {
      // Un cuerpo que no parsea es un FALLO aunque el HTTP diga 200 — es el bug de
      // los no-finitos que encontramos en M0, y no puede volver a pasar en silencio.
      try { JSON.parse(texto); } catch { return { ok: false, detalle: 'cuerpo no parseable (JSON inválido)' }; }
      return { ok: true, detalle: '' };
    }
    let d: any = {};
    try { d = JSON.parse(texto).detail ?? {}; } catch { /* texto plano */ }
    // `detail` llega como OBJETO (errores del motor) o como STRING (rechazos de la
    // puerta, p.ej. `write_blocked`). Aplanar ambos, o el doc publica JSON crudo.
    if (typeof d === 'string') return { ok: false, detalle: d.slice(0, 150) };
    const tipo = d.error_type ?? '';
    const msg = (d.message ?? texto).toString().split('\n')[0];
    return { ok: false, detalle: `${tipo ? tipo + ': ' : ''}${msg}`.slice(0, 150) };
  } catch (e: any) {
    return { ok: false, detalle: e?.name === 'TimeoutError' ? 'timeout' : String(e?.message).slice(0, 120) };
  }
}

// ════════════════════════════════════════════════════════════════════════════
// LAS SONDAS — agrupadas como se publican
// ════════════════════════════════════════════════════════════════════════════

const CATALOGO: Record<string, Sonda[]> = {
  'Núcleo relacional': [
    { sintaxis: '`SELECT … WHERE … GROUP BY … HAVING`', sql: `SELECT event_type, count(*) c FROM ${T} GROUP BY 1 HAVING count(*) >= 1` },
    { sintaxis: '`ORDER BY` · `LIMIT` · `OFFSET`', sql: `SELECT id FROM ${T} ORDER BY id DESC LIMIT 2 OFFSET 1` },
    { sintaxis: '`DISTINCT`', sql: `SELECT DISTINCT event_type FROM ${T}` },
    { sintaxis: '`INNER` / `LEFT` / `FULL OUTER JOIN`', sql: `SELECT a.id FROM ${T} a LEFT JOIN ${T} b ON a.id=b.id FULL OUTER JOIN ${T} c ON a.id=c.id LIMIT 1` },
    { sintaxis: '`CROSS JOIN` · `LATERAL`', sql: `SELECT a.id, x FROM ${T} a, LATERAL (SELECT a.id*2 AS x) t LIMIT 1` },
    { sintaxis: '`UNION` · `INTERSECT` · `EXCEPT`', sql: `SELECT id FROM ${T} UNION SELECT id FROM ${T} INTERSECT SELECT id FROM ${T} EXCEPT SELECT 999` },
    { sintaxis: '`WITH` (CTE)', sql: `WITH x AS (SELECT id FROM ${T}) SELECT count(*) FROM x` },
    { sintaxis: '`WITH RECURSIVE`', sql: 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5) SELECT max(i) FROM n' },
    { sintaxis: 'Subconsulta escalar · `IN` · `EXISTS`', sql: `SELECT id FROM ${T} a WHERE id IN (SELECT id FROM ${T}) AND EXISTS (SELECT 1 FROM ${T} b WHERE b.id=a.id) AND id <= (SELECT max(id) FROM ${T})` },
    { sintaxis: '`CASE WHEN` · `COALESCE` · `NULLIF`', sql: `SELECT CASE WHEN id>1 THEN 'a' ELSE 'b' END, COALESCE(NULL,id), NULLIF(id,0) FROM ${T} LIMIT 1` },
  ],
  'Funciones de ventana': [
    { sintaxis: '`ROW_NUMBER` · `RANK` · `DENSE_RANK`', sql: `SELECT row_number() OVER (ORDER BY id), rank() OVER (ORDER BY id), dense_rank() OVER (ORDER BY id) FROM ${T}` },
    { sintaxis: '`LAG` · `LEAD`', sql: `SELECT lag(id) OVER (ORDER BY id), lead(id) OVER (ORDER BY id) FROM ${T}` },
    { sintaxis: '`PARTITION BY` + agregado con ventana', sql: `SELECT sum(id) OVER (PARTITION BY event_type ORDER BY id) FROM ${T}` },
    { sintaxis: 'Marcos `ROWS BETWEEN` / `RANGE`', sql: `SELECT sum(id) OVER (ORDER BY id ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) FROM ${T}` },
    { sintaxis: '`NTILE` · `FIRST_VALUE` · `LAST_VALUE`', sql: `SELECT ntile(2) OVER (ORDER BY id), first_value(id) OVER (ORDER BY id), last_value(id) OVER (ORDER BY id) FROM ${T}` },
    { sintaxis: '`QUALIFY`', sql: `SELECT id FROM ${T} QUALIFY row_number() OVER (ORDER BY id) = 1`, nota: 'filtra sobre ventana sin subconsulta' },
  ],
  'Agregación': [
    { sintaxis: '`COUNT` · `SUM` · `AVG` · `MIN` · `MAX`', sql: `SELECT count(*), sum(id), avg(id), min(id), max(id) FROM ${T}` },
    { sintaxis: '`COUNT(DISTINCT …)`', sql: `SELECT count(DISTINCT event_type) FROM ${T}` },
    { sintaxis: '`APPROX_COUNT_DISTINCT`', sql: `SELECT approx_count_distinct(id) FROM ${T}`, nota: 'paridad Databricks' },
    { sintaxis: '`MEDIAN` · `QUANTILE_CONT`', sql: `SELECT median(id), quantile_cont(id, 0.9) FROM ${T}` },
    { sintaxis: '`ARRAY_AGG` · `STRING_AGG`', sql: `SELECT array_agg(id), string_agg(event_type, ',') FROM ${T}` },
    { sintaxis: 'Cláusula `FILTER (WHERE …)`', sql: `SELECT count(*) FILTER (WHERE id > 1) FROM ${T}` },
    { sintaxis: '`GROUPING SETS` · `ROLLUP` · `CUBE`', sql: `SELECT event_type, count(*) FROM ${T} GROUP BY ROLLUP (event_type)` },
    { sintaxis: '`PIVOT … USING` (dinámico, sin `IN`)', sql: `PIVOT ${T} ON event_type USING count(*)`, nota: 'paridad Databricks · el motor lo tipa `CREATE`+`SELECT` (materializa los valores distintos): **no es lectura pura**' },
    { sintaxis: '`PIVOT … ON … IN (…) USING` (estático)', sql: `PIVOT ${T} ON event_type IN ('Avistamiento') USING count(*)`, nota: 'paridad Databricks · con los valores explícitos SÍ es una lectura' },
    { sintaxis: '`UNPIVOT`', sql: `UNPIVOT (SELECT 1 AS a, 2 AS b) ON a, b INTO NAME k VALUE v` },
  ],
  'Cadenas y regex': [
    { sintaxis: '`CONCAT` · `SUBSTRING` · `TRIM` · `UPPER`', sql: `SELECT concat(event_type,'!'), substring(event_type,1,3), trim(event_type), upper(event_type) FROM ${T} LIMIT 1` },
    { sintaxis: '`LIKE` · `ILIKE`', sql: `SELECT id FROM ${T} WHERE event_type LIKE '%a%' OR event_type ILIKE '%A%'` },
    { sintaxis: '`REGEXP_MATCHES` · `REGEXP_EXTRACT` · `REGEXP_REPLACE`', sql: `SELECT regexp_matches(event_type,'.'), regexp_extract(event_type,'(\\w+)',1), regexp_replace(event_type,'a','X') FROM ${T} LIMIT 1` },
    { sintaxis: '`SPLIT_PART` · `STRING_SPLIT`', sql: `SELECT split_part('a,b',',',1), string_split('a,b',',')` },
    { sintaxis: '`~` (regex de PostgreSQL)', sql: `SELECT id FROM ${T} WHERE event_type ~ '.'` },
    { sintaxis: '`RLIKE`', sql: `SELECT id FROM ${T} WHERE event_type RLIKE '.'`, nota: 'paridad Databricks' },
  ],
  'Fecha y hora': [
    { sintaxis: '`DATE_TRUNC` · `EXTRACT`', sql: `SELECT date_trunc('day', event_timestamp), extract(year FROM event_timestamp) FROM ${T} LIMIT 1` },
    { sintaxis: '`INTERVAL`', sql: `SELECT event_timestamp + INTERVAL 1 DAY FROM ${T} LIMIT 1` },
    { sintaxis: '`DATE_DIFF`', sql: `SELECT date_diff('day', DATE '2026-01-01', DATE '2026-02-01')` },
    { sintaxis: '`DATEDIFF`', sql: `SELECT datediff('day', DATE '2026-01-01', DATE '2026-02-01')`, nota: 'paridad Databricks' },
    { sintaxis: '`DATE_ADD`', sql: `SELECT date_add(DATE '2026-01-01', INTERVAL 1 MONTH)`, nota: 'paridad Databricks' },
    { sintaxis: '`AT TIME ZONE`', sql: "SELECT TIMESTAMP '2026-01-01 00:00:00' AT TIME ZONE 'Europe/Madrid'" },
    { sintaxis: '`STRFTIME` · `STRPTIME`', sql: "SELECT strftime(DATE '2026-01-01','%Y'), strptime('2026-01-01','%Y-%m-%d')" },
  ],
  'Semi-estructurado y colecciones': [
    { sintaxis: '`UNNEST`', sql: 'SELECT unnest([1,2,3])' },
    { sintaxis: 'Listas y su indexado', sql: 'SELECT [1,2,3][1], len([1,2,3])' },
    { sintaxis: '`STRUCT` y acceso por punto', sql: "SELECT {'a': 1, 'b': 2}.a" },
    { sintaxis: '`MAP`', sql: "SELECT map(['a'],[1])['a']" },
    { sintaxis: 'JSON `->` · `->>`', sql: `SELECT ('{"a":1}')::JSON -> 'a', ('{"a":1}')::JSON ->> 'a'` },
    { sintaxis: '`json_extract_string`', sql: `SELECT json_extract_string('{"a":"x"}','$.a')` },
    { sintaxis: 'Comprensión de listas', sql: 'SELECT [x*2 FOR x IN [1,2,3]]', nota: 'azúcar moderno de DuckDB' },
  ],
  'Azúcar moderno (DuckDB)': [
    { sintaxis: '`SELECT * EXCLUDE (…)`', sql: `SELECT * EXCLUDE (__row_index, __row_id, __created_at) FROM ${T} LIMIT 1`, nota: 'proyectar sin listar 20 columnas' },
    { sintaxis: '`SELECT * REPLACE (…)`', sql: `SELECT * REPLACE (id*2 AS id) FROM ${T} LIMIT 1` },
    { sintaxis: '`GROUP BY ALL`', sql: `SELECT event_type, count(*) FROM ${T} GROUP BY ALL` },
    { sintaxis: '`ORDER BY ALL`', sql: `SELECT id FROM ${T} ORDER BY ALL` },
    { sintaxis: '`SELECT` posicional en `GROUP BY`', sql: `SELECT event_type, count(*) FROM ${T} GROUP BY 1` },
    { sintaxis: 'Sintaxis `FROM` primero', sql: `FROM ${T} SELECT count(*)` },
    { sintaxis: '`COLUMNS(…)`', sql: `SELECT min(COLUMNS(['id'])) FROM ${T}` },
  ],
  'Estrictez (el contrato)': [
    { sintaxis: 'Desbordamiento de entero', sql: 'SELECT 2147483647::INTEGER + 1', espera: 'error', nota: '**lanza** — ANSI' },
    { sintaxis: 'Cast inválido `\'abc\'::INTEGER`', sql: "SELECT 'abc'::INTEGER", espera: 'error', nota: '**lanza** — ANSI' },
    { sintaxis: 'Cast estrechante `300::TINYINT`', sql: 'SELECT 300::TINYINT', espera: 'error', nota: '**lanza** — ANSI' },
    { sintaxis: 'Fecha imposible `\'2026-02-30\'`', sql: "SELECT '2026-02-30'::DATE", espera: 'error', nota: '**lanza** — ANSI' },
    { sintaxis: 'Subconsulta escalar con varias filas', sql: `SELECT (SELECT id FROM ${T})`, espera: 'error', nota: 'error, no fila al azar' },
    { sintaxis: '`TRY_CAST`', sql: "SELECT TRY_CAST('abc' AS INTEGER)", nota: 'devuelve `NULL` — la vía de escape explícita' },
    { sintaxis: 'División por cero', sql: 'SELECT 1/0', nota: '⚠️ **divergencia publicada**: devuelve `Infinity`, no lanza' },
    { sintaxis: 'No-finitos en el sobre JSON', sql: 'SELECT 1/0 AS a, 0.0/0.0 AS b', nota: 'se serializan como string (`"Infinity"`, `"NaN"`)' },
  ],
  'Lo que el motor contesta gratis': [
    { sintaxis: '`DESCRIBE <tabla>`', sql: `DESCRIBE ${T}`, nota: 'columnas y tipos, forma Databricks' },
    { sintaxis: '`SHOW ALL TABLES`', sql: 'SHOW ALL TABLES', nota: '⚠️ devuelve identidades FÍSICAS (`ds_<uuid>`)' },
    { sintaxis: '`information_schema.tables` / `.columns`', sql: 'SELECT table_name FROM information_schema.tables LIMIT 1', nota: '⚠️ ídem: físicas, sin tenencia' },
    { sintaxis: '`iceberg_snapshots(<tabla>)`', sql: `SELECT * FROM iceberg_snapshots('${T}')`, nota: 'historia de snapshots — sustituye `DESCRIBE HISTORY`' },
    { sintaxis: '`iceberg_metadata(<tabla>)`', sql: `SELECT record_count FROM iceberg_metadata('${T}')`, nota: 'conteo **sin escanear** datos' },
    { sintaxis: '`EXPLAIN`', sql: `EXPLAIN SELECT count(*) FROM ${T}` },
    { sintaxis: '`EXPLAIN ANALYZE`', sql: `EXPLAIN ANALYZE SELECT count(*) FROM ${T}` },
    { sintaxis: '`SUMMARIZE`', sql: `SUMMARIZE SELECT id FROM ${T}`, nota: 'perfilado de columnas en un gesto' },
  ],
};

/** Matriz de ESCRITURA — sólo con `--verbos`: crea y borra una tabla scratch. */
const VERBOS = (scratch: string): Sonda[] => [
  { sintaxis: '`CREATE TABLE … AS SELECT`', sql: `CREATE TABLE ${scratch} AS SELECT 1 AS id, 'a' AS t`, escribe: true, destino: scratch },
  { sintaxis: '`INSERT INTO`', sql: `INSERT INTO ${scratch} VALUES (2,'b'), (3,'c')`, escribe: true, destino: scratch },
  { sintaxis: '`UPDATE`', sql: `UPDATE ${scratch} SET t='z' WHERE id=2`, escribe: true, destino: scratch },
  { sintaxis: '`DELETE`', sql: `DELETE FROM ${scratch} WHERE id=3`, escribe: true, destino: scratch },
  { sintaxis: '`MERGE INTO`', sql: `MERGE INTO ${scratch} u USING (SELECT 1 AS id) s ON u.id=s.id WHEN MATCHED THEN UPDATE SET t='m'`, escribe: true, destino: scratch },
  { sintaxis: '`ALTER TABLE … ADD COLUMN`', sql: `ALTER TABLE ${scratch} ADD COLUMN extra INTEGER`, escribe: true, destino: scratch },
  // El destino de un RENAME es un nombre SIMPLE (renombra dentro del mismo schema);
  // pasarlo cualificado da `syntax error at or near "."`.
  { sintaxis: '`ALTER TABLE … RENAME TO`', sql: `ALTER TABLE ${scratch} RENAME TO ${scratch.split('.').pop()}_r`, escribe: true, destino: scratch },
];

// ════════════════════════════════════════════════════════════════════════════

async function main() {
  if (!URL_) throw new Error('DUCK_SERVER_URL no configurada');

  const salud = await (await fetch(`${URL_}/health`)).json() as any;
  const motor = `DuckDB ${salud.duckdb_version} · duck-server ${salud.version}`;
  const exts = await ejecutarFilas(
    "SELECT extension_name || '=' || extension_version AS e FROM duckdb_extensions() WHERE install_mode='REPOSITORY' ORDER BY 1");
  console.log(`motor: ${motor}\nextensiones: ${exts.join(' · ')}\n`);

  const resultados: Resultado[] = [];
  for (const [categoria, sondas] of Object.entries(CATALOGO)) {
    process.stdout.write(`${categoria}… `);
    for (const s of sondas) {
      const r = await ejecutar(s.sql, s.escribe, s.destino);
      const esperado = s.espera ?? 'ok';
      const conforme = esperado === 'ok' ? r.ok : !r.ok;
      resultados.push({ ...s, categoria, ok: r.ok, conforme, detalle: r.detalle });
    }
    const n = resultados.filter(r => r.categoria === categoria);
    console.log(`${n.filter(r => r.conforme).length}/${n.length}`);
  }

  if (CON_VERBOS) {
    const scratch = `lake."${NS}".ds_conformance_${Date.now().toString(36)}`;
    process.stdout.write('Escritura (verbos)… ');
    for (const s of VERBOS(scratch)) {
      const r = await ejecutar(s.sql, true, s.destino);
      resultados.push({ ...s, categoria: 'Escritura (verbos)', ok: r.ok, conforme: r.ok, detalle: r.detalle });
    }
    for (const t of [`${scratch}_r`, scratch]) await ejecutar(`DROP TABLE IF EXISTS ${t}`, true, t);
    const n = resultados.filter(r => r.categoria === 'Escritura (verbos)');
    console.log(`${n.filter(r => r.conforme).length}/${n.length} (scratch limpiada)`);
  }

  writeFileSync('docs/warehouse-sql/carbon-sql-v0.md', render(resultados, motor, exts), 'utf-8');
  const malas = resultados.filter(r => !r.conforme);
  console.log(`\n${resultados.length - malas.length}/${resultados.length} conformes → docs/warehouse-sql/carbon-sql-v0.md`);
  if (malas.length) {
    console.log('\nNO conformes (van al doc como ❌, con su motivo):');
    for (const m of malas) console.log(`  · ${m.categoria} — ${m.sintaxis}: ${m.detalle}`);
  }
}

async function ejecutarFilas(sql: string): Promise<string[]> {
  const r = await fetch(`${URL_}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
    body: JSON.stringify({ sql, format: 'json', max_rows: 50 }),
  });
  const j: any = await r.json().catch(() => ({}));
  return (j.rows ?? []).map((x: any) => Object.values(x)[0] as string);
}

function render(rs: Resultado[], motor: string, exts: string[]): string {
  const fecha = new Date().toISOString().slice(0, 10);
  const cats = [...new Set(rs.map(r => r.categoria))];
  const total = rs.length, conformes = rs.filter(r => r.conforme).length;

  const bloques = cats.map(c => {
    const filas = rs.filter(r => r.categoria === c).map(r => {
      // ⭐ La distinción que importa: un ❌ del MOTOR es un límite del dialecto; uno de
      //    NUESTRA PUERTA es un falso positivo del clasificador heurístico — deuda
      //    propia, no ausencia de capacidad. Confundirlos falsearía la matriz.
      const puerta = /write_blocked|write_target|rejected/i.test(r.detalle);
      const marca = r.conforme ? (r.espera === 'error' ? '✅ rechaza' : '✅') : (puerta ? '⚠️ puerta' : '❌');
      const motivo = r.conforme ? '' : puerta
        ? `**lo bloquea NUESTRA puerta, no el motor** — \`${r.detalle}\``
        : `no soportado — \`${r.detalle}\``;
      const nota = [motivo, r.nota].filter(Boolean).join(' · ');
      return `| ${r.sintaxis} | ${marca} | ${nota} |`;
    });
    return `### ${c}\n\n| Sintaxis | Estado | Nota |\n|---|---|---|\n${filas.join('\n')}`;
  });

  return `# Carbon SQL v0 — contrato de superficie

> ## ⚠️ ESTE DOCUMENTO SE GENERA. No lo edites a mano.
>
> Lo produce \`scripts/duckdb/carbon-sql-conformance.ts\` **ejecutando cada sintaxis
> contra el motor real**. La matriz anterior se escribía a mano, se midió contra un
> shim de Postgres que se retiró en julio de 2026, y siguió publicada semanas
> describiendo un motor que ya no existía. Por eso ésta se mide.
>
> \`\`\`bash
> npx dotenv -e .env.local -- npx tsx scripts/duckdb/carbon-sql-conformance.ts
> \`\`\`

| | |
|---|---|
| **Medido** | ${fecha} |
| **Motor** | ${motor} |
| **Extensiones** | ${exts.join(' · ')} |
| **Conformidad** | **${conformes}/${total}** sondas |

---

## Qué es Carbon SQL

Un **contrato de superficie declarado, versionado y medido** — no un parser propio.

| Pieza | De quién es |
|---|---|
| **Gramática de query** | del **motor** (DuckDB). La única fuente sintáctica que no puede divergir del ejecutor es el ejecutor |
| **Gramática de catálogo** | **nuestra**, cerrada (\`SHOW\` · \`DESCRIBE\` · \`ALTER TABLE … RENAME\` · \`CREATE/DROP VIEW\`) |
| **Resolución de nombres** | de **Index** — no es parsing, es un pase de análisis contra el catálogo |
| **Este contrato** | **nuestro**: qué se acepta, con qué estrictez y con qué límites |

**Dialecto de registro: \`duckdb\`.** No «SQL estándar» (no lo es) ni «paridad
Databricks» (eso es una aspiración de superficie, no un contrato). Las sintaxis
marcadas *paridad Databricks* se miden explícitamente porque son las que un usuario
que viene de allí teclea sin pensar.

## Alcance de esta medición

Cubre la **gramática de query** (lo que ejecuta el motor). **No** cubre la gramática de
catálogo, que es nuestra y se especifica en M3, ni la resolución de nombres, que es de
Index. Las escrituras sólo aparecen si el harness se corre con \`--verbos\`.

---

${bloques.join('\n\n')}

---

## Límites publicados

Estrechar la superficie es legítimo — Cloudflare documenta los de R2 SQL — **siempre
que esté declarado**. Los nuestros:

- **División por cero** devuelve \`Infinity\`/\`NULL\` en vez de lanzar. Es la única
  divergencia ANSI conocida y **no tiene palanca**: \`ieee_floating_point_ops=false\` la
  pasa de \`Infinity\` a \`NULL\`, pero sigue sin lanzar. Se documenta, no se simula.
- **No-finitos** (\`Infinity\`, \`NaN\`) viajan como **string** en el sobre JSON, porque
  JSON no los representa (RFC 8259). El camino Arrow los lleva nativos.
- **Funciones de tabla** limitadas a \`generate_series\` · \`range\` · \`unnest\` · \`repeat\`
  (la puerta las restringe: el Warehouse es la única fuente).
- **Verbos de escritura** acotados hoy a \`DELETE\` y \`MERGE\` — restricción **pendiente
  de re-medir** (M6): el código dice que su motivo original ya no existe.
- \`SHOW\`/\`information_schema\` del motor devuelven **identidades físicas** (\`ds_<uuid>\`)
  y no conocen tenencia ni tier. Por eso los contesta Index (M5).

## Estrictez

Los defaults de DuckDB **son** el contrato, y se declaran explícitamente en
\`build_engine\` para que un default ajeno no pueda moverlo:
\`old_implicit_casting=false\` · \`ieee_floating_point_ops=true\` ·
\`scalar_subquery_error_on_multiple_rows=true\` · \`errors_as_json=true\`.

DuckDB ya es ANSI-estricto **exactamente donde Spark 4 rompió compatibilidad**:
desbordamiento, casts inválidos, casts estrechantes y fechas imposibles **lanzan**, no
devuelven \`null\`. \`TRY_CAST\` es la vía de escape explícita.

---

*Generado por \`scripts/duckdb/carbon-sql-conformance.ts\`. Contrato:
[warehouse-sql-dialect-spec.md](../architecture/warehouse-sql-dialect-spec.md) ·
plan: [carbon-sql-milestones.md](../architecture/carbon-sql-milestones.md).*
`;
}

main().catch((e) => { console.error(e); process.exit(1); });
