/**
 * M3 · F0 · Conformidad de la GRAMÁTICA DE CATÁLOGO — mide lo que hay, no lo que
 * creemos que hay.
 *
 * Hermano de `carbon-sql-conformance.ts` (M1), con una diferencia: aquella mide el
 * dialecto contra el MOTOR REAL; ésta mide **nuestra** gramática, que se contesta en
 * Node, así que corre **EN FRÍO** — sin red, sin BD, sin motor, en menos de un segundo.
 *
 * Por qué existe, y por qué en este orden:
 *
 *   Los 11 defectos de `carbon-sql-m3-approach.md` §2.1 los encontró una sonda que NO
 *   estaba en el repo. Eran una tabla en un documento: envejecen igual que la matriz de
 *   capacidades que originó todo esto. Esto los convierte en un TRINQUETE.
 *
 *   Y ejercita **el código de producción** (`lib/warehouse/catalog-sql/`), no una copia.
 *   Ésa fue la razón de sacar los reconocedores de la route en F0: mientras eran
 *   privados de un módulo de Next, medirlos exigía copiarlos — y un instrumento que
 *   mide una copia no mide el sistema. Es la lección que costó una tarde en M2a/M2c.
 *
 * ⚠️ REGLA DEL INSTRUMENTO: este harness debe **reproducir los defectos conocidos ANTES
 * de que se arreglen**. Si un día sale con 0 defectos sin que nadie haya tocado la
 * gramática, el roto es el harness.
 *
 * Correr:
 *   npx tsx scripts/duckdb/carbon-sql-catalog-conformance.ts
 *   … --trinquete   sale con código 1 si los defectos SUBEN de la línea base
 */
import { writeFileSync } from 'node:fs';
import {
  reconocerCatalogo, etiquetaDe, globToRegex, GRAMATICA, CONSULTAS_DECLARADAS, TOPE_OBJETOS,
} from '../../lib/warehouse/catalog-sql/grammar';
import { FORMA_SOPORTADA } from '../../lib/warehouse/catalog-sql/information-schema';
import { quitarComentarios as stripSqlComments } from '../../lib/warehouse/catalog-sql/tokens';

/** Defectos vivos: **CERO desde F3** (11 tras F1 · 6 tras F2). El trinquete pasa a
 *  significar lo de siempre en este repo: **cualquier defecto es una regresión**.
 *
 *  Que la matriz esté a 60/60 no es que el harness sea blando: al cerrarla se le
 *  añadieron **18 sondas adversariales** —formas rotas que un matcher flojo aceptaría, y
 *  formas VECINAS (`ALTER TABLE … ADD COLUMN`, `CREATE TABLE … AS SELECT`, `DROP TABLE`)
 *  que NO son nuestras y que la frontera no puede robarle al path de escritura—. */
const LINEA_BASE = 0;

const TRINQUETE = process.argv.includes('--trinquete');

/**
 * M3 · F5 · LOS LÍMITES, DECLARADOS — con el sitio del código donde viven, para que
 * quien los cambie encuentre este documento y no al revés.
 *
 * Principio Cloudflare: una limitación declarada es una decisión; una callada es un
 * resto. Y el número que se publica es el que hay en el código, no el que nos gustaría:
 * el approach llegó a proponer un tope de 10.000 objetos «como Snowflake» — el real es
 * `TOPE_OBJETOS`, y es el que sale aquí.
 */
const LIMITES: Array<{ que: string; valor: string; donde: string }> = [
  { que: 'Objetos del Warehouse leídos por principal', valor: String(TOPE_OBJETOS), donde: 'catalog-sql/grammar.ts · TOPE_OBJETOS' },
  { que: 'Filas devueltas por ejecución (defecto · máximo)', valor: '100 · 5000', donde: 'sql-editor/execute/route.ts · DEFAULT_LIMIT / MAX_LIMIT' },
  { que: 'Entradas de `DESCRIBE HISTORY` (defecto · máximo)', valor: '20 · 200', donde: 'catalog-sql/handlers.ts · handleDescribe' },
  { que: 'Sentencias por ejecución', valor: '1 (salvo un lote de ALTER TABLE … RENAME TO)', donde: 'catalog-sql/grammar.ts · reconocerCatalogo' },
  { que: 'Niveles de una coordenada en `IN`/`FROM` de un SHOW', valor: '2 (`cat.sch`)', donde: 'catalog-sql/grammar.ts · pieza coord' },
  { que: 'Funciones de tabla admitidas', valor: 'generate_series · range · unnest · repeat', donde: 'warehouse/query/sql-parse.ts · ALLOWED_TABLE_FUNCTIONS' },
  // M6 lo re-midió en dos planos y `UPDATE` entró por evidencia: el «pendiente» que
  // había aquí ya no era pendiente, era un resto que este documento publicaba.
  { que: 'Verbos de escritura del editor', valor: 'DELETE · MERGE · UPDATE (medidos en M6)', donde: 'compute/junction.ts · DML_VERBS_PERMITIDOS' },
  { que: 'Tablas por llamada al plano de metadata del motor', valor: '10 — superficie de DIAGNÓSTICO, no del camino de lectura', donde: 'duck-server/app/routers/metadata.py · MAX_TABLES' },
];

/**
 * M5 · N1 · EL VOCABULARIO DE TIPOS, publicado.
 *
 * Se declara porque **cambió lo que se publica**: hasta N1, `data_type` devolvía el
 * tipo del sistema ORIGEN tal cual lo dejó el adaptador (`character varying`, `text`,
 * `numeric`, `long`), que es un eco, no un contrato. Ahora publica el vocabulario de
 * Carbon SQL — los nombres de Databricks—, derivado del MISMO mapeo que escribió el
 * tipo físico en el lago (`lib/types/iceberg-types.ts`).
 */
const VOCABULARIO: Array<{ tipo: string; precision: string; nota: string }> = [
  { tipo: 'STRING', precision: '—', nota: 'texto, UUID y todo lo semántico serializado a JSON (Stage 0a)' },
  { tipo: 'BOOLEAN', precision: '—', nota: '' },
  { tipo: 'INT', precision: '32 · escala 0', nota: 'Iceberg no tiene 8/16 bits: `Byte` y `Short` aterrizan aquí' },
  { tipo: 'BIGINT', precision: '64 · escala 0', nota: '' },
  { tipo: 'FLOAT', precision: '24 · escala NULL', nota: '' },
  { tipo: 'DOUBLE', precision: '53 · escala NULL', nota: '' },
  { tipo: 'DECIMAL', precision: '38 · escala 9', nota: 'el writer escribe **siempre** `decimal(38,9)`' },
  { tipo: 'DATE', precision: '—', nota: '' },
  { tipo: 'TIME', precision: '—', nota: '' },
  { tipo: 'TIMESTAMP', precision: '—', nota: 'CON zona (Iceberg `timestamptz`) — es donde aterriza todo timestamp' },
  { tipo: 'TIMESTAMP_NTZ', precision: '—', nota: 'sin zona' },
  { tipo: 'BINARY', precision: '—', nota: '' },
];

/** Lo que NO está en v1, con el motivo. Se declara: un hueco callado es un resto. */
const FUERA_DE_V1: Array<{ que: string; motivo: string }> = [
  { que: '`SHOW ALL TABLES`, `duckdb_*()`, `information_schema` **del motor**', motivo: 'el motor sólo ve identidades físicas y no sabe de quién es cada tabla: contestaría con las de todos los tenants. Lo contesta el Warehouse o se rechaza' },
  { que: '`DESCRIBE <consulta>`', motivo: 'forma nativa de DuckDB; describir el resultado de una query exige resolverla antes — es M4/M5, no M3' },
  { que: 'Cruzar `information_schema` con tablas reales', motivo: 'necesita transportar la relación al motor (mecanismo medido, §12 del approach). Vuelve en M5, que reconstruye `information_schema` entero' },
  { que: 'Lista de columnas en `CREATE VIEW v (a, b)`', motivo: 'antes se descartaba en silencio; ahora es un error de forma' },
  { que: '`USE`, `SET`, `PRAGMA`', motivo: 'estado de sesión del motor; Carbon SQL no tiene sesión' },
  { que: 'Agregados en `information_schema` que no sean `count(*)`', motivo: 'el evaluador es cerrado a propósito — el SQL del usuario no se ejecuta contra Index' },
  { que: '`ALTER TABLE` que no sea `RENAME TO`, `CREATE TABLE`, `DROP TABLE`', motivo: 'NO son gramática de catálogo: van al path de escritura y los gobierna M6' },
];

interface Sonda {
  /** nº del defecto en `carbon-sql-m3-approach.md` §2.1, si es uno conocido. */
  n?: number;
  familia: string;
  /** Lo que se publica: la SINTAXIS, no la query concreta. */
  sintaxis: string;
  entrada: string;
  /** La etiqueta que EXIGE el contrato (§4 del approach). */
  espera: string;
  nota?: string;
  /** Por defecto: el despachador de catálogo. Se sobreescribe para medir las
   *  TRANSFORMACIONES (que no reconocen: mutilan). */
  observa?: (sql: string) => string;
}

const reconoce = (sql: string) => etiquetaDe(reconocerCatalogo(sql));
/** Escapa para una celda de tabla markdown: la barra parte columnas y el salto de
 *  línea parte la fila. */
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '␤');

const SONDAS: Sonda[] = [
  // ── SHOW ────────────────────────────────────────────────────────────────────
  { familia: 'SHOW', sintaxis: 'SHOW SCHEMAS', entrada: 'SHOW SCHEMAS', espera: 'show(schemas)' },
  { familia: 'SHOW', sintaxis: 'SHOW DATABASES', entrada: 'SHOW DATABASES', espera: 'show(schemas)' },
  { familia: 'SHOW', sintaxis: 'SHOW TABLES', entrada: 'SHOW TABLES', espera: 'show(tables)' },
  { familia: 'SHOW', sintaxis: 'SHOW VIEWS', entrada: 'SHOW VIEWS', espera: 'show(views)' },
  { familia: 'SHOW', sintaxis: "SHOW TABLES IN <cat>.<sch> LIKE '<glob>'", entrada: "SHOW TABLES IN main.default LIKE 'v*'", espera: 'show(tables, cat=main, sch=default, like=v*)' },
  { familia: 'SHOW', sintaxis: 'SHOW TABLE EXTENDED IN <cat> LIKE …', entrada: "SHOW TABLE EXTENDED IN main LIKE 'v*'", espera: 'show(table_extended, cat=main, like=v*)' },
  { familia: 'SHOW', sintaxis: 'SHOW SCHEMAS EXTENDED', entrada: 'SHOW SCHEMAS EXTENDED', espera: 'show(schemas)' },
  { n: 6, familia: 'SHOW', sintaxis: 'SHOW ALL TABLES', entrada: 'SHOW ALL TABLES', espera: 'rechazo_declarado', nota: 'forma del MOTOR. Caía al motor hasta F3; ahora es rechazo declarado' },
  { n: 7, familia: 'SHOW', sintaxis: 'SHOW COLUMNS IN <tabla>', entrada: 'SHOW COLUMNS IN ventas', espera: 'show(columns, ref=ventas)', nota: 'paridad Databricks. Era un hueco que caía al motor; entra en v1 con F3' },
  { n: 8, familia: 'SHOW', sintaxis: 'SHOW TABLES IN a.b.c (3 niveles)', entrada: "SHOW TABLES IN main.default.extra LIKE 'a'", espera: 'rechazo_declarado', nota: 'descartaba el 3er nivel en silencio hasta F3' },
  { n: 9, familia: 'SHOW', sintaxis: "SHOW TABLES LIKE 'IN ventas'", entrada: "SHOW TABLES LIKE 'IN ventas'", espera: 'show(tables, like=IN ventas)', nota: 'leía el catálogo de DENTRO del literal hasta F2' },

  // ── DESCRIBE ────────────────────────────────────────────────────────────────
  { familia: 'DESCRIBE', sintaxis: 'DESCRIBE <tabla>', entrada: 'DESCRIBE ventas', espera: 'describe(table, ventas)' },
  { familia: 'DESCRIBE', sintaxis: 'DESC <tabla>', entrada: 'DESC ventas', espera: 'describe(table, ventas)' },
  { familia: 'DESCRIBE', sintaxis: 'DESCRIBE TABLE EXTENDED <tabla>', entrada: 'DESCRIBE TABLE EXTENDED ventas', espera: 'describe(extended, ventas)' },
  { familia: 'DESCRIBE', sintaxis: 'DESCRIBE HISTORY <tabla> [LIMIT n]', entrada: 'DESCRIBE HISTORY ventas LIMIT 5', espera: 'describe(history, ventas, limit=5)' },
  { n: 4, familia: 'DESCRIBE', sintaxis: 'DESCRIBE <query>', entrada: 'DESCRIBE SELECT 1', espera: 'rechazo_declarado', nota: 'forma nativa DuckDB. Se capturaba y moría en «Table "SELECT 1" not found» hasta F3' },
  { n: 5, familia: 'DESCRIBE', sintaxis: 'dos sentencias en una ejecución', entrada: 'DESCRIBE t; DESCRIBE u', espera: 'rechazo_declarado', nota: 'el `;` no separaba nada: la ref salía «t; DESCRIBE u». Cerrado en F3' },

  // ── ALTER … RENAME ──────────────────────────────────────────────────────────
  { familia: 'RENAME', sintaxis: 'ALTER TABLE <t> RENAME TO <t2>', entrada: 'ALTER TABLE ventas RENAME TO gold_ventas', espera: 'rename(ventas→gold_ventas)' },
  { familia: 'RENAME', sintaxis: 'lote de renames', entrada: 'ALTER TABLE a RENAME TO b; ALTER TABLE c RENAME TO d', espera: 'rename(a→b · c→d)' },
  { familia: 'RENAME', sintaxis: 'rename con comentario delante', entrada: '-- tiering\nALTER TABLE a RENAME TO bronze_a', espera: 'rename(a→bronze_a)' },
  { n: 10, familia: 'RENAME', sintaxis: 'identificador citado con `;` dentro', entrada: 'ALTER TABLE "a;b" RENAME TO c', espera: 'rename(a;b→c)', nota: 'el split por `;` partía el identificador y el lote se caía. Cerrado en F2' },

  // ── VISTAS ──────────────────────────────────────────────────────────────────
  { familia: 'VIEW', sintaxis: 'CREATE VIEW <v> AS <select>', entrada: 'CREATE VIEW v AS SELECT 1 AS uno', espera: 'create_view(v)' },
  { familia: 'VIEW', sintaxis: 'CREATE OR REPLACE VIEW …', entrada: 'CREATE OR REPLACE VIEW v AS SELECT 1', espera: 'create_view(v)' },
  { familia: 'VIEW', sintaxis: 'DROP VIEW [IF EXISTS] <v>', entrada: 'DROP VIEW IF EXISTS v', espera: 'drop_view(v)' },
  { n: 11, familia: 'VIEW', sintaxis: 'CREATE VIEW <v> (a, b) AS …', entrada: 'CREATE VIEW v (a, b) AS SELECT 1, 2', espera: 'rechazo_declarado', nota: 'la lista de columnas se descartaba EN SILENCIO hasta F3' },

  // ── information_schema (M3 · F1) ────────────────────────────────────────────
  { familia: 'information_schema', sintaxis: 'SELECT … FROM information_schema.columns', entrada: 'SELECT table_name, column_name FROM information_schema.columns', espera: 'info_schema(columns)' },
  { familia: 'information_schema', sintaxis: '… WHERE col LIKE … ORDER BY … LIMIT …', entrada: "SELECT * FROM information_schema.columns WHERE column_name LIKE 'fecha%' ORDER BY table_name LIMIT 10", espera: 'info_schema(columns)' },
  { familia: 'information_schema', sintaxis: 'SELECT count(*) FROM information_schema.columns', entrada: 'SELECT count(*) FROM information_schema.columns', espera: 'info_schema(columns)' },
  { familia: 'information_schema', sintaxis: 'función en la proyección (H·A)', entrada: "SELECT query_to_xml('SELECT 1', false, true, '') FROM information_schema.columns", espera: 'rechazo_declarado', nota: '⛔ la forma que leía el plano de control' },
  { familia: 'information_schema', sintaxis: 'cruce con una tabla real', entrada: 'SELECT * FROM information_schema.columns, ventas', espera: 'rechazo_declarado', nota: 'vuelve en F4, por el motor' },
  { familia: 'information_schema', sintaxis: 'information_schema.tables', entrada: 'SELECT * FROM information_schema.tables', espera: 'info_schema(tables)', nota: 'v1.1 · la relación es la sustancia' },
  { familia: 'information_schema', sintaxis: 'information_schema.views', entrada: 'SELECT * FROM information_schema.views', espera: 'info_schema(views)', nota: 'v1.1' },
  { familia: 'information_schema', sintaxis: 'information_schema.schemata', entrada: "SELECT schema_name FROM information_schema.schemata WHERE num_tables > 10", espera: 'info_schema(schemata)', nota: 'v1.1' },
  { familia: 'information_schema', sintaxis: 'una relación inexistente', entrada: 'SELECT * FROM information_schema.table_privileges', espera: 'rechazo_declarado', nota: 'se rechaza NOMBRANDO las que sí existen' },
  { familia: 'information_schema', sintaxis: 'columna de OTRA relación', entrada: 'SELECT column_name FROM information_schema.tables', espera: 'rechazo_declarado', nota: 'cada relación valida contra SUS columnas' },
  { n: 12, familia: 'information_schema', sintaxis: 'el nombre DENTRO de un literal', entrada: "SELECT 'information_schema.columns' AS x FROM ventas", espera: 'al_motor', nota: 'arreglado en F1: la detección va sobre tokens, no sobre texto' },

  // ── Lo que NO es catálogo ───────────────────────────────────────────────────
  { familia: 'no-catálogo', sintaxis: 'una lectura normal', entrada: 'SELECT * FROM ventas', espera: 'al_motor' },
  { familia: 'no-catálogo', sintaxis: 'CTE', entrada: 'WITH x AS (SELECT 1) SELECT * FROM x', espera: 'al_motor' },
  { familia: 'no-catálogo', sintaxis: 'PIVOT (lectura recuperada en M2b)', entrada: "PIVOT ventas ON tipo IN ('a') USING count(*)", espera: 'al_motor' },
  { familia: 'no-catálogo', sintaxis: 'SUMMARIZE', entrada: 'SUMMARIZE ventas', espera: 'al_motor' },
  { familia: 'no-catálogo', sintaxis: 'DELETE (va al path DML)', entrada: 'DELETE FROM ventas WHERE id = 1', espera: 'al_motor' },

  // ── ADVERSARIALES · añadidas al cerrar F3 ───────────────────────────────────
  //
  // Cuando la matriz se puso en 42/42 hubo que preguntarse si el harness no estaría
  // haciendo sólo preguntas fáciles. Éstas son las difíciles: formas rotas que un
  // matcher flojo aceptaría, y formas VECINAS que NO son nuestras y que no podemos
  // robarle al path de escritura.
  { familia: 'adversarial', sintaxis: 'SHOW a secas', entrada: 'SHOW', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'sobra una palabra', entrada: 'SHOW TABLES IN main.default EXTRA', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'DESCRIBE sin tabla', entrada: 'DESCRIBE', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'LIKE sin comillas', entrada: 'SHOW TABLES LIKE ventas', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'LIMIT no numérico', entrada: 'DESCRIBE HISTORY ventas LIMIT muchas', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'destino de RENAME con 4 niveles', entrada: 'ALTER TABLE a RENAME TO b.c.d.e', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'CREATE VIEW sin cuerpo', entrada: 'CREATE VIEW v AS', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'DROP VIEW sin nombre', entrada: 'DROP VIEW', espera: 'rechazo_declarado' },
  { familia: 'adversarial', sintaxis: 'USE <cat>', entrada: 'USE main', espera: 'rechazo_declarado', nota: 'sesión del motor: no existe en Carbon SQL' },
  { familia: 'adversarial', sintaxis: 'ALTER TABLE … ADD COLUMN', entrada: 'ALTER TABLE a ADD COLUMN x INT', espera: 'al_motor', nota: '⚠️ NO es nuestro: la frontera no puede robarle formas al path de escritura' },
  { familia: 'adversarial', sintaxis: 'CREATE TABLE … AS SELECT', entrada: 'CREATE TABLE t AS SELECT 1', espera: 'al_motor', nota: '⚠️ idem: sólo la VISTA es nuestra' },
  { familia: 'adversarial', sintaxis: 'DROP TABLE', entrada: 'DROP TABLE t', espera: 'al_motor', nota: '⚠️ idem' },
  { familia: 'adversarial', sintaxis: 'minúsculas', entrada: 'show tables', espera: 'show(tables)' },
  { familia: 'adversarial', sintaxis: 'saltos de línea y comentario delante', entrada: '/* nota */\n  SHOW\n  TABLES\n', espera: 'show(tables)' },
  { familia: 'adversarial', sintaxis: 'punto y coma final', entrada: 'DESC ventas;', espera: 'describe(table, ventas)' },
  { familia: 'adversarial', sintaxis: 'un SHOW dentro de un comentario', entrada: 'SELECT * FROM ventas -- SHOW TABLES', espera: 'al_motor' },
  { familia: 'adversarial', sintaxis: 'un SHOW dentro de un literal', entrada: "SELECT 'SHOW TABLES' AS x FROM ventas", espera: 'al_motor' },
  { familia: 'adversarial', sintaxis: 'coordenada citada con puntos dentro', entrada: 'DESCRIBE "main.default.ventas"', espera: 'describe(table, main.default.ventas)', nota: 'UN identificador, no tres niveles' },

  // ── TRANSFORMACIONES · no reconocen, MUTILAN ────────────────────────────────
  {
    n: 1, familia: 'tokenización', sintaxis: "literal con `--` dentro", entrada: "SELECT * FROM t WHERE code = 'A--B'",
    espera: "SELECT * FROM t WHERE code = 'A--B'", nota: 'el pelado de comentarios truncaba el literal — y corre sobre TODA query interna. Cerrado en F2',
    observa: (sql) => stripSqlComments(sql).trim(),
  },
  {
    n: 2, familia: 'tokenización', sintaxis: "literales con `/*` y `*/`", entrada: "SELECT '/*' AS a, x FROM t WHERE y = '*/'",
    espera: "SELECT '/*' AS a, x FROM t WHERE y = '*/'", nota: 'se comía el cuerpo entero de la query. Cerrado en F2',
    observa: (sql) => stripSqlComments(sql).trim(),
  },
  {
    familia: 'tokenización', sintaxis: 'comentario de verdad', entrada: '-- nota\nSELECT 1',
    espera: 'SELECT 1', observa: (sql) => stripSqlComments(sql).trim(),
  },
  {
    familia: 'glob', sintaxis: "LIKE 'v*' (comodín)", entrada: 'v*',
    espera: 'ventas:sí · otra:no', observa: (g) => `ventas:${globToRegex(g).test('ventas') ? 'sí' : 'no'} · otra:${globToRegex(g).test('otra') ? 'sí' : 'no'}`,
  },
  {
    familia: 'glob', sintaxis: "LIKE 'venta?' (un carácter)", entrada: 'venta?',
    espera: 'ventas:sí · venta:no', nota: '`?` no se escapaba: actuaba como cuantificador de la regex. Cerrado en F2',
    observa: (g) => `ventas:${globToRegex(g).test('ventas') ? 'sí' : 'no'} · venta:${globToRegex(g).test('venta') ? 'sí' : 'no'}`,
  },
];

// ── Ejecución ────────────────────────────────────────────────────────────────

interface Resultado extends Sonda { obtenido: string; conforme: boolean }

const resultados: Resultado[] = SONDAS.map((s) => {
  let obtenido: string;
  try {
    obtenido = (s.observa ?? reconoce)(s.entrada);
  } catch (err) {
    obtenido = `THROW ${(err as Error).message}`;
  }
  return { ...s, obtenido, conforme: obtenido === s.espera };
});

const defectos = resultados.filter((r) => !r.conforme);
const familias = [...new Set(SONDAS.map((s) => s.familia))];


const doc = `# Carbon SQL · la gramática de CATÁLOGO — matriz medida

> ## ⚙️ ESTE DOCUMENTO SE GENERA
> Salida de \`scripts/duckdb/carbon-sql-catalog-conformance.ts\`, que ejercita **el
> código de producción** (\`lib/warehouse/catalog-sql/\`), no una copia. No lo edites a
> mano: cámbialo cambiando la gramática, o cambiando el harness.
>
> **Medido:** ${new Date().toISOString().slice(0, 10)} · contrato **v1** ·
> **${SONDAS.length} formas** · **${resultados.length - defectos.length} conformes** ·
> **${defectos.length} defectos** (línea base del trinquete: ${LINEA_BASE}).
>
> ⚠️ A diferencia de la matriz de query ([carbon-sql-v0.md](carbon-sql-v0.md)), aquí
> **no se sella una versión de motor** — y no es un olvido: la gramática de catálogo la
> contesta Index y **no toca el motor jamás**. Sellar una versión de DuckDB aquí sería
> declarar una dependencia que no existe.

---

# La superficie, publicada

**Contrato \`v1\`.** Los comandos de catálogo los contesta **Index** (nunca el motor), y
cada uno declara su esquema de salida. Crecer exige una versión nueva del contrato, no
un \`if\` más.

| Comando | Sintaxis | Devuelve | Desde |
|---|---|---|---|
${GRAMATICA.map((g) => `| **${g.nombre}** | \`${esc(g.sintaxis)}\` | ${g.output.map((o) => `\`${o.name}\``).join(' · ')}${g.outputExtendido ? ` <br>*(EXTENDED: + ${g.outputExtendido.map((o) => `\`${o.name}\``).join(' · ')})*` : ''} | ${g.desde} |`).join('\n')}
${CONSULTAS_DECLARADAS.map((r) => `| **${r.nombre}** | \`${esc(r.sintaxis)}\` | ${r.output.map((o) => `\`${o.name}\``).join(' · ')} | ${r.desde} |`).join('\n')}

Forma completa admitida en cualquiera de ellas:

> ${esc(FORMA_SOPORTADA)}

El \`LIKE\` de un \`SHOW\` es un **glob**, no un LIKE de SQL: \`*\` y \`%\` son «cualquier
cosa» y \`?\` es **un carácter**. El \`IN <cat>[.<sch>]\` es **lenient**: si el nombre no
casa con una coordenada real, se ignora en vez de vaciar el resultado.

## Los límites

| Qué | Valor | Dónde vive |
|---|---|---|
${LIMITES.map((l) => `| ${l.que} | ${l.valor} | \`${l.donde}\` |`).join('\n')}

## El vocabulario de tipos

\`information_schema.columns\`, \`DESCRIBE\` y \`SHOW COLUMNS\` publican **el tipo de
Carbon SQL**, no el que reportó el sistema del que se sincronizó el dato: \`character
varying\`, \`text\` y \`String\` son la misma columna en el lago y salen las tres como
\`STRING\`. La traducción **deriva del mismo mapeo que escribió el tipo físico**, así
que lo publicado describe la tabla real — verificado columna a columna contra el motor
(\`scripts/duckdb/m5-n1-gate.ts\`).

| Tipo | Precisión · escala | Nota |
|---|---|---|
${VOCABULARIO.map((v) => `| \`${v.tipo}\` | ${v.precision} | ${v.nota} |`).join('\n')}

\`numeric_precision\` y \`numeric_scale\` se **derivan** del tipo con la regla de
Databricks (bits para los integrales y flotantes, dígitos para \`DECIMAL\`); **no se le
preguntan al motor**. \`character_maximum_length\` es **NULL por contrato**, igual que
en Databricks (*«Always NULL, reserved for future use»*).

> Una divergencia declarada con el motor: para \`FLOAT\`/\`DOUBLE\` publicamos
> \`numeric_scale = NULL\` (regla de Databricks y de ANSI); DuckDB devuelve \`0\`.

## Lo que NO está en v1 — y por qué

${FUERA_DE_V1.map((f) => `- **${f.que}** — ${f.motivo}`).join('\n')}

> Y una divergencia del **motor** que se publica por el mismo principio: la **división
> por cero** devuelve \`NULL\` (entera) o \`inf\` (flotante) en vez de lanzar. DuckDB no
> tiene palanca para hacerlo ANSI y forzarlo exigiría reescribir el SQL del usuario —
> ver la matriz de query, [carbon-sql-v0.md](carbon-sql-v0.md).

---

# La conformidad, medida

El contrato que se compara está en
[carbon-sql-m3-approach.md §4](../architecture/carbon-sql-m3-approach.md). \`espera\` es
lo que exige el contrato; \`hoy\` es lo que hace el código. Un 🐛 **no es un fallo del
harness: es deuda medida**, y cada uno tiene su número en §2.1 del approach.

Corre en frío: sin red, sin BD, sin motor. Menos de un segundo.

${familias.map((f) => {
  const rs = resultados.filter((r) => r.familia === f);
  return `## ${f}

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
${rs.map((r) => `| ${r.conforme ? '✅' : `🐛${r.n ? ` nº${r.n}` : ''}`} | \`${esc(r.sintaxis)}\` | \`${esc(r.espera)}\` | \`${esc(r.obtenido)}\` | ${r.nota ?? ''} |`).join('\n')}`;
}).join('\n\n')}

---

## Los defectos vivos

${defectos.length === 0 ? '**Ninguno.** Y si esto sale sin que nadie haya tocado la gramática, el roto es el harness.' : defectos.map((r) => `- ${r.n ? `**nº${r.n}** · ` : ''}\`${esc(r.sintaxis)}\` → espera \`${esc(r.espera)}\`, hoy \`${esc(r.obtenido)}\`${r.nota ? ` — ${r.nota}` : ''}`).join('\n')}

**El trinquete** (\`--trinquete\`) falla si suben de **${LINEA_BASE}**. Se BAJA cuando
F2 (tokenizador) y F3 (gramática declarada) aterricen; nunca se sube.
`;

writeFileSync('docs/warehouse-sql/carbon-sql-catalog-v1.md', doc, 'utf-8');

console.log(`\nCarbon SQL · gramática de catálogo — ${SONDAS.length} formas, en frío\n`);
for (const f of familias) {
  const rs = resultados.filter((r) => r.familia === f);
  console.log(`  ${f}: ${rs.filter((r) => r.conforme).length}/${rs.length}`);
}
console.log(`\n  ${resultados.length - defectos.length} conformes · ${defectos.length} defectos (línea base ${LINEA_BASE})\n`);
for (const r of defectos) {
  console.log(`  🐛${r.n ? ` nº${r.n}` : '   '} ${r.sintaxis}`);
  console.log(`        espera : ${r.espera}`);
  console.log(`        hoy    : ${r.obtenido}`);
}
console.log(`\n  → docs/warehouse-sql/carbon-sql-catalog-v1.md\n`);

if (TRINQUETE && defectos.length > LINEA_BASE) {
  console.error(`❌ TRINQUETE: ${defectos.length} defectos > línea base ${LINEA_BASE}. Hay una regresión.`);
  process.exit(1);
}
if (TRINQUETE && defectos.length < LINEA_BASE) {
  console.error(`⚠️  TRINQUETE: quedan ${defectos.length} defectos y la línea base dice ${LINEA_BASE}. BÁJALA (es la única dirección permitida).`);
  process.exit(1);
}
