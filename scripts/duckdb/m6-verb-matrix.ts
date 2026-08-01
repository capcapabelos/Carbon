/**
 * M6 · LA MATRIZ DE VERBOS, en sus DOS PLANOS — y la diferencia entre ambos ES el
 * entregable.
 *
 * M1 ya midió los verbos **contra el motor**: 7/7 sobre Iceberg real. Con eso se sabe
 * que la restricción del editor a `DELETE`/`MERGE` no la impone DuckDB. Lo que NO se
 * sabía es qué pasa **por la puerta**, y ésa es la pregunta de M6: un verbo que el motor
 * ejecuta pero que la puerta rechaza sigue sin existir para el usuario.
 *
 * Así que se mide en dos planos y se anota **QUÉ GATE responde primero**:
 *
 *   MOTOR   → POST directo a duck-server sobre una tabla scratch (como M1).
 *   PUERTA  → `runQuery` con destino declarado. Los rechazos NO se colapsan:
 *               · `verb-not-allowed`  → la lista `DML_VERBS_PERMITIDOS`
 *               · `write-not-enabled` → el canary por dataset (`sql-editor.dml`)
 *               · `unresolved-table`  → el destino declarado no existe (CTAS)
 *             Colapsarlos mediría el filtro y no el verbo — la lección de M2b.
 *
 * ⚠️ TODAS las sondas de la puerta son NO-OPS POR CONSTRUCCIÓN (`WHERE 1 = 0`,
 * `SELECT … WHERE 1 = 0`): si algún gate estuviera abierto, no se toca un solo dato.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m6-verb-matrix.ts
 */
import { writeFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import supabaseAdmin from '../../lib/db/client';
import { principalDeUsuario } from '../../lib/warehouse/catalog-sql/principal';
import { leerWarehouse } from '../../lib/warehouse/catalog-sql/relations';

const URL_ = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const WS = process.env.CARBON_SQL_WS ?? 'cccc70a5-26ff-412a-ba92-99970b49c341';
const USER = process.env.M6_USER ?? 'user_3AaI8oSNZdw66cAiJlCyyAximhe';
const NS = 'main.test';
/** La tabla por la que se pregunta en el plano PUERTA (4 filas, de las sondas de M2). */
const TABLA_PUERTA = 'animal_events';

const token = () => jwt.sign({ workspace_id: WS, sub: 'm6' }, process.env.DUCK_JWT_SECRET!, {
  algorithm: 'HS256', expiresIn: 1800,
});

interface Verbo {
  verbo: string;
  /** Sobre la scratch del motor. */
  motor: (t: string) => string;
  /** Sobre una tabla real, SIEMPRE no-op. `col` es una columna suya. */
  puerta: ((t: string, col: string) => string) | null;
  /** El destino que la superficie DECLARA (fuera de banda). */
  destino?: 'existente' | 'nuevo';
  nota?: string;
}

const VERBOS: Verbo[] = [
  { verbo: 'DELETE', motor: (t) => `DELETE FROM ${t} WHERE id = 999999`, puerta: (t) => `DELETE FROM ${t} WHERE 1 = 0`, destino: 'existente' },
  { verbo: 'MERGE', motor: (t) => `MERGE INTO ${t} USING (SELECT 1 AS id) s ON ${t}.id = s.id WHEN MATCHED THEN DELETE`, puerta: (t) => `MERGE INTO ${t} t USING (SELECT 1 AS x) s ON 1 = 0 WHEN MATCHED THEN DELETE`, destino: 'existente' },
  { verbo: 'INSERT', motor: (t) => `INSERT INTO ${t} SELECT 1, 'a'`, puerta: (t) => `INSERT INTO ${t} SELECT * FROM ${t} WHERE 1 = 0`, destino: 'existente' },
  { verbo: 'UPDATE', motor: (t) => `UPDATE ${t} SET s = 'b' WHERE id = 999999`, puerta: (t, c) => `UPDATE ${t} SET ${c} = ${c} WHERE 1 = 0`, destino: 'existente' },
  { verbo: 'ALTER ADD COLUMN', motor: (t) => `ALTER TABLE ${t} ADD COLUMN nueva INTEGER`, puerta: null, nota: 'DDL de tabla: la superficie no lo enruta (no es DML ni gramática de catálogo)' },
  // ⚠️ El destino de un RENAME va PELADO. La primera versión de esta sonda lo mandaba
  // cualificado y DuckDB devolvía «syntax error at or near "."» — un ❌ que era del
  // INSTRUMENTO, no del motor. Verificado con las dos formas antes de creérselo.
  { verbo: 'ALTER RENAME', motor: (t) => `ALTER TABLE ${t} RENAME TO ${t.split('.').pop()!.replace(/"/g, '')}_r`, puerta: null, nota: 'lo contesta la GRAMÁTICA DE CATÁLOGO (M3), no el motor: renombra el objeto de Index' },
  { verbo: 'CTAS', motor: (t) => `CREATE TABLE ${t}_c AS SELECT 1 AS id`, puerta: (t) => `CREATE TABLE __m6_nueva AS SELECT * FROM ${t} WHERE 1 = 0`, destino: 'nuevo', nota: 'el destino NO existe todavía — la puerta exige un destino resoluble' },
];

async function enElMotor(sql: string, destino?: string): Promise<{ ok: boolean; detalle: string }> {
  try {
    const r = await fetch(`${URL_}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ sql, format: 'json', allow_writes: true, ...(destino ? { write_target: destino } : {}) }),
      signal: AbortSignal.timeout(90000),
    });
    if (r.ok) return { ok: true, detalle: '' };
    const t = await r.text();
    let d: any = {};
    try { d = JSON.parse(t).detail ?? {}; } catch { /* texto plano */ }
    return { ok: false, detalle: (typeof d === 'string' ? d : d.message ?? d.error_type ?? t).slice(0, 120) };
  } catch (e: any) {
    return { ok: false, detalle: e.message.slice(0, 120) };
  }
}

async function porLaPuerta(sql: string, destino: string): Promise<{ gate: string; detalle: string }> {
  try {
    await runQuery(sql, { userId: USER }, { writeTarget: destino, maxRows: 1 });
    return { gate: 'PASA', detalle: 'ejecutado (no-op)' };
  } catch (e: any) {
    if (e instanceof QueryRejectedError) return { gate: e.reason, detalle: String(e.message).slice(0, 110) };
    return { gate: 'error-motor', detalle: String(e?.message ?? e).slice(0, 110) };
  }
}

(async () => {
  const principal = await principalDeUsuario(USER, supabaseAdmin);
  if (!principal) { console.error('no se pudo resolver el workspace del usuario'); process.exit(1); }
  const objs = await leerWarehouse(principal);
  const tabla = objs.find((o) => o.name === TABLA_PUERTA);
  if (!tabla) { console.error(`no encuentro "${TABLA_PUERTA}"`); process.exit(1); }
  const col = tabla.columns[0]?.name ?? 'id';

  const scratch = `lake."${NS}".ds_m6_${Date.now().toString(36)}`;
  console.log(`\nM6 · matriz de verbos, dos planos\n  motor  : ${scratch}\n  puerta : ${TABLA_PUERTA} (col ${col}, sondas no-op)\n`);

  // Scratch para el plano MOTOR.
  await enElMotor(`CREATE TABLE ${scratch} AS SELECT 1 AS id, 'x' AS s`, scratch);

  const filas: Array<{ verbo: string; motor: string; puerta: string; gate: string; nota: string }> = [];
  for (const v of VERBOS) {
    const m = await enElMotor(v.motor(scratch), v.verbo === 'CTAS' ? `${scratch}_c` : scratch);
    let gate = '—', detallePuerta = v.nota ?? 'no llega por esta vía';
    if (v.puerta) {
      const destino = v.destino === 'nuevo' ? '__m6_nueva' : TABLA_PUERTA;
      const p = await porLaPuerta(v.puerta(TABLA_PUERTA, col), destino);
      gate = p.gate; detallePuerta = p.detalle;
    }
    filas.push({ verbo: v.verbo, motor: m.ok ? '✅' : `❌ ${m.detalle}`, puerta: gate, gate, nota: detallePuerta });
    console.log(`  ${v.verbo.padEnd(18)} motor ${m.ok ? '✅' : '❌'}   puerta ${gate.padEnd(18)} ${detallePuerta.slice(0, 80)}`);
  }

  for (const t of [`${scratch}_c`, `${scratch}_r`, scratch]) await enElMotor(`DROP TABLE IF EXISTS ${t}`, t);
  console.log('\n  (scratch limpiada)\n');

  const doc = `# Carbon SQL · la matriz de VERBOS — dos planos

> ## ⚙️ ESTE DOCUMENTO SE GENERA
> Salida de \`scripts/duckdb/m6-verb-matrix.ts\`. **Medido:** ${new Date().toISOString().slice(0, 10)}.
>
> Se miden **dos planos**, y la diferencia entre ellos es el punto: un verbo que el
> motor ejecuta pero que la puerta rechaza **no existe para el usuario**.

| Verbo | El MOTOR lo ejecuta | La PUERTA | Qué significa |
|---|---|---|---|
${filas.map((f) => `| \`${f.verbo}\` | ${f.motor} | \`${f.puerta}\` | ${f.nota.replace(/\s+/g, ' ').replace(/\|/g, '\\|')} |`).join('\n')}

## Cómo se leen los rechazos de la puerta

| Gate | Qué eje es |
|---|---|
| \`verb-not-allowed\` | la lista \`DML_VERBS_PERMITIDOS\` — **el contrato del Warehouse** |
| \`write-not-enabled\` | el **canary por dataset** (\`sql-editor.dml\`), que es otro eje: no dice nada del verbo |
| \`unresolved-table\` | **el destino declarado no existe** — es la forma de la puerta, no una prohibición |
| \`PASA\` | llegó al motor con destino autorizado |

Las sondas de la puerta son **no-ops por construcción** (\`WHERE 1 = 0\`): esta matriz no
toca un solo dato. *(Sí dejan rastro en el ledger: un DELETE/MERGE que pasa abre y
cierra su transacción aunque no cambie una fila.)*

## Lo que enseña medir DOS planos

**El verbo no es el eje.** Lo que decide es la **tabla** y la **forma de la sentencia**:

- \`UPDATE\` funciona sobre una tabla creada limpia, y sobre las NUESTRAS el motor
  contesta *«Update on a sorted iceberg table is not supported yet»*: el guard del
  SortOrder sobre \`__row_index\` **sigue vivo en el corpus existente**. Se admite
  igualmente —bloquearlo castigaría a las tablas nuevas por el pasado de las viejas— y
  el error del motor es cierto y accionable. ⇒ **es el beneficio que le faltaba a M7**
  (jubilar la identidad sintética), que hasta hoy era el único milestone sin uno probado.
- \`INSERT\` **no entra, y no por el verbo**: su fuente (\`SELECT … FROM …\`) no se
  resuelve, porque el camino de escritura cualifica el DESTINO pero no lo que LEE. El
  motor recibiría un nombre lógico. Entra cuando la escritura tenga resolución de
  nombres.
- \`CTAS\` no entra porque **nacer es un acto del catálogo** (coordenada, tier,
  gobernanza), y sobre algo que ya existe sería un replace destructivo.

Ninguna de estas tres exclusiones dice ya «pendiente de re-medir». Cada una tiene su
motivo, y el motivo está medido.
`;
  writeFileSync('docs/warehouse-sql/carbon-sql-verbos.md', doc, 'utf-8');
  console.log('  → docs/warehouse-sql/carbon-sql-verbos.md\n');
  process.exit(0);
})();
