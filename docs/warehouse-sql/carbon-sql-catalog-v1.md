# Carbon SQL · la gramática de CATÁLOGO — matriz medida

> ## ⚙️ ESTE DOCUMENTO SE GENERA
> Salida de `scripts/duckdb/carbon-sql-catalog-conformance.ts`, que ejercita **el
> código de producción** (`lib/warehouse/catalog-sql/`), no una copia. No lo edites a
> mano: cámbialo cambiando la gramática, o cambiando el harness.
>
> **Medido:** 2026-08-01 · contrato **v1** ·
> **64 formas** · **64 conformes** ·
> **0 defectos** (línea base del trinquete: 0).
>
> ⚠️ A diferencia de la matriz de query ([carbon-sql-v0.md](carbon-sql-v0.md)), aquí
> **no se sella una versión de motor** — y no es un olvido: la gramática de catálogo la
> contesta Index y **no toca el motor jamás**. Sellar una versión de DuckDB aquí sería
> declarar una dependencia que no existe.

---

# La superficie, publicada

**Contrato `v1`.** Los comandos de catálogo los contesta **Index** (nunca el motor), y
cada uno declara su esquema de salida. Crecer exige una versión nueva del contrato, no
un `if` más.

| Comando | Sintaxis | Devuelve | Desde |
|---|---|---|---|
| **SHOW SCHEMAS** | `SHOW { SCHEMAS \| DATABASES } [EXTENDED] [{IN\|FROM} <cat>] [LIKE '<glob>']` | `catalog` · `schema` <br>*(EXTENDED: + `num_tables`)* | v1 |
| **SHOW TABLE EXTENDED** | `SHOW TABLE EXTENDED [{IN\|FROM} <cat>[.<sch>]] [LIKE '<glob>']` | `database` · `tableName` · `tier` · `rows` · `size_bytes` · `location` · `owner` · `service` | v1 |
| **SHOW TABLES** | `SHOW TABLES [EXTENDED] [{IN\|FROM} <cat>[.<sch>]] [LIKE '<glob>']` | `database` · `tableName` · `isTemporary` · `tier` <br>*(EXTENDED: + `rows` · `size_bytes` · `location` · `owner` · `service`)* | v1 |
| **SHOW VIEWS** | `SHOW VIEWS [{IN\|FROM} <cat>[.<sch>]] [LIKE '<glob>']` | `database` · `viewName` · `isTemporary` · `definition` | v1 |
| **SHOW COLUMNS** | `SHOW COLUMNS {IN\|FROM} <tabla>` | `col_name` · `data_type` · `nullable` | v1 |
| **DESCRIBE HISTORY** | `DESCRIBE HISTORY <tabla> [LIMIT <n>]` | `txn` · `operation` · `status` · `row_count` · `size_bytes` · `committed_at` | v1 |
| **DESCRIBE** | `DESCRIBE [TABLE] [EXTENDED] <tabla>` | `col_name` · `data_type` · `nullable` <br>*(EXTENDED: + `# Detailed Table Information`)* | v1 |
| **ALTER TABLE … RENAME TO** | `ALTER TABLE <tabla> RENAME TO <tabla>` | `action` · `from` · `to` · `tier` | v1 |
| **CREATE VIEW** | `CREATE [OR REPLACE] [TEMPORARY] VIEW [IF NOT EXISTS] <vista> AS <select>` | `action` · `name` · `tier` | v1 |
| **DROP VIEW** | `DROP VIEW [IF EXISTS] <vista>` | `action` · `view` | v1 |
| **information_schema.columns** | `SELECT … FROM information_schema.columns [WHERE …] [ORDER BY …] [LIMIT n]` | `table_catalog` · `table_schema` · `table_name` · `column_name` · `data_type` · `ordinal_position` · `is_nullable` · `column_default` · `character_maximum_length` · `numeric_precision` · `numeric_scale` | v1 |
| **information_schema.tables** | `SELECT … FROM information_schema.tables [WHERE …] [ORDER BY …] [LIMIT n]` | `table_catalog` · `table_schema` · `table_name` · `table_type` · `table_owner` · `created` · `location` · `row_count` · `size_bytes` · `tier` | v1.1 |
| **information_schema.views** | `SELECT … FROM information_schema.views [WHERE …] [ORDER BY …] [LIMIT n]` | `table_catalog` · `table_schema` · `table_name` · `view_definition` | v1.1 |
| **information_schema.schemata** | `SELECT … FROM information_schema.schemata [WHERE …] [ORDER BY …] [LIMIT n]` | `catalog_name` · `schema_name` · `num_tables` | v1.1 |

Forma completa admitida en cualquiera de ellas:

> SELECT { * \| count(*) \| col [AS alias], … } FROM information_schema.{columns\|tables\|views\|schemata} [WHERE cond {AND\|OR cond}] [ORDER BY col [ASC\|DESC], …] [LIMIT n] — cond: col {= <> != < <= > >=} valor \| col [NOT] LIKE\|ILIKE 'patrón' \| col [NOT] IN ('a','b') \| col IS [NOT] NULL

El `LIKE` de un `SHOW` es un **glob**, no un LIKE de SQL: `*` y `%` son «cualquier
cosa» y `?` es **un carácter**. El `IN <cat>[.<sch>]` es **lenient**: si el nombre no
casa con una coordenada real, se ignora en vez de vaciar el resultado.

## Los límites

| Qué | Valor | Dónde vive |
|---|---|---|
| Objetos del Warehouse leídos por principal | 5000 | `catalog-sql/grammar.ts · TOPE_OBJETOS` |
| Filas devueltas por ejecución (defecto · máximo) | 100 · 5000 | `sql-editor/execute/route.ts · DEFAULT_LIMIT / MAX_LIMIT` |
| Entradas de `DESCRIBE HISTORY` (defecto · máximo) | 20 · 200 | `catalog-sql/handlers.ts · handleDescribe` |
| Sentencias por ejecución | 1 (salvo un lote de ALTER TABLE … RENAME TO) | `catalog-sql/grammar.ts · reconocerCatalogo` |
| Niveles de una coordenada en `IN`/`FROM` de un SHOW | 2 (`cat.sch`) | `catalog-sql/grammar.ts · pieza coord` |
| Funciones de tabla admitidas | generate_series · range · unnest · repeat | `warehouse/query/sql-parse.ts · ALLOWED_TABLE_FUNCTIONS` |
| Verbos de escritura del editor | DELETE · MERGE · UPDATE (medidos en M6) | `compute/junction.ts · DML_VERBS_PERMITIDOS` |
| Tablas por llamada al plano de metadata del motor | 10 — superficie de DIAGNÓSTICO, no del camino de lectura | `duck-server/app/routers/metadata.py · MAX_TABLES` |

## El vocabulario de tipos

`information_schema.columns`, `DESCRIBE` y `SHOW COLUMNS` publican **el tipo de
Carbon SQL**, no el que reportó el sistema del que se sincronizó el dato: `character
varying`, `text` y `String` son la misma columna en el lago y salen las tres como
`STRING`. La traducción **deriva del mismo mapeo que escribió el tipo físico**, así
que lo publicado describe la tabla real — verificado columna a columna contra el motor
(`scripts/duckdb/m5-n1-gate.ts`).

| Tipo | Precisión · escala | Nota |
|---|---|---|
| `STRING` | — | texto, UUID y todo lo semántico serializado a JSON (Stage 0a) |
| `BOOLEAN` | — |  |
| `INT` | 32 · escala 0 | Iceberg no tiene 8/16 bits: `Byte` y `Short` aterrizan aquí |
| `BIGINT` | 64 · escala 0 |  |
| `FLOAT` | 24 · escala NULL |  |
| `DOUBLE` | 53 · escala NULL |  |
| `DECIMAL` | 38 · escala 9 | el writer escribe **siempre** `decimal(38,9)` |
| `DATE` | — |  |
| `TIME` | — |  |
| `TIMESTAMP` | — | CON zona (Iceberg `timestamptz`) — es donde aterriza todo timestamp |
| `TIMESTAMP_NTZ` | — | sin zona |
| `BINARY` | — |  |

`numeric_precision` y `numeric_scale` se **derivan** del tipo con la regla de
Databricks (bits para los integrales y flotantes, dígitos para `DECIMAL`); **no se le
preguntan al motor**. `character_maximum_length` es **NULL por contrato**, igual que
en Databricks (*«Always NULL, reserved for future use»*).

> Una divergencia declarada con el motor: para `FLOAT`/`DOUBLE` publicamos
> `numeric_scale = NULL` (regla de Databricks y de ANSI); DuckDB devuelve `0`.

## Lo que NO está en v1 — y por qué

- **`SHOW ALL TABLES`, `duckdb_*()`, `information_schema` **del motor**** — el motor sólo ve identidades físicas y no sabe de quién es cada tabla: contestaría con las de todos los tenants. Lo contesta el Warehouse o se rechaza
- **`DESCRIBE <consulta>`** — forma nativa de DuckDB; describir el resultado de una query exige resolverla antes — es M4/M5, no M3
- **Cruzar `information_schema` con tablas reales** — necesita transportar la relación al motor (mecanismo medido, §12 del approach). Vuelve en M5, que reconstruye `information_schema` entero
- **Lista de columnas en `CREATE VIEW v (a, b)`** — antes se descartaba en silencio; ahora es un error de forma
- **`USE`, `SET`, `PRAGMA`** — estado de sesión del motor; Carbon SQL no tiene sesión
- **Agregados en `information_schema` que no sean `count(*)`** — el evaluador es cerrado a propósito — el SQL del usuario no se ejecuta contra Index
- **`ALTER TABLE` que no sea `RENAME TO`, `CREATE TABLE`, `DROP TABLE`** — NO son gramática de catálogo: van al path de escritura y los gobierna M6

> Y una divergencia del **motor** que se publica por el mismo principio: la **división
> por cero** devuelve `NULL` (entera) o `inf` (flotante) en vez de lanzar. DuckDB no
> tiene palanca para hacerlo ANSI y forzarlo exigiría reescribir el SQL del usuario —
> ver la matriz de query, [carbon-sql-v0.md](carbon-sql-v0.md).

---

# La conformidad, medida

El contrato que se compara está en
[carbon-sql-m3-approach.md §4](../architecture/carbon-sql-m3-approach.md). `espera` es
lo que exige el contrato; `hoy` es lo que hace el código. Un 🐛 **no es un fallo del
harness: es deuda medida**, y cada uno tiene su número en §2.1 del approach.

Corre en frío: sin red, sin BD, sin motor. Menos de un segundo.

## SHOW

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `SHOW SCHEMAS` | `show(schemas)` | `show(schemas)` |  |
| ✅ | `SHOW DATABASES` | `show(schemas)` | `show(schemas)` |  |
| ✅ | `SHOW TABLES` | `show(tables)` | `show(tables)` |  |
| ✅ | `SHOW VIEWS` | `show(views)` | `show(views)` |  |
| ✅ | `SHOW TABLES IN <cat>.<sch> LIKE '<glob>'` | `show(tables, cat=main, sch=default, like=v*)` | `show(tables, cat=main, sch=default, like=v*)` |  |
| ✅ | `SHOW TABLE EXTENDED IN <cat> LIKE …` | `show(table_extended, cat=main, like=v*)` | `show(table_extended, cat=main, like=v*)` |  |
| ✅ | `SHOW SCHEMAS EXTENDED` | `show(schemas)` | `show(schemas)` |  |
| ✅ | `SHOW ALL TABLES` | `rechazo_declarado` | `rechazo_declarado` | forma del MOTOR. Caía al motor hasta F3; ahora es rechazo declarado |
| ✅ | `SHOW COLUMNS IN <tabla>` | `show(columns, ref=ventas)` | `show(columns, ref=ventas)` | paridad Databricks. Era un hueco que caía al motor; entra en v1 con F3 |
| ✅ | `SHOW TABLES IN a.b.c (3 niveles)` | `rechazo_declarado` | `rechazo_declarado` | descartaba el 3er nivel en silencio hasta F3 |
| ✅ | `SHOW TABLES LIKE 'IN ventas'` | `show(tables, like=IN ventas)` | `show(tables, like=IN ventas)` | leía el catálogo de DENTRO del literal hasta F2 |

## DESCRIBE

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `DESCRIBE <tabla>` | `describe(table, ventas)` | `describe(table, ventas)` |  |
| ✅ | `DESC <tabla>` | `describe(table, ventas)` | `describe(table, ventas)` |  |
| ✅ | `DESCRIBE TABLE EXTENDED <tabla>` | `describe(extended, ventas)` | `describe(extended, ventas)` |  |
| ✅ | `DESCRIBE HISTORY <tabla> [LIMIT n]` | `describe(history, ventas, limit=5)` | `describe(history, ventas, limit=5)` |  |
| ✅ | `DESCRIBE <query>` | `rechazo_declarado` | `rechazo_declarado` | forma nativa DuckDB. Se capturaba y moría en «Table "SELECT 1" not found» hasta F3 |
| ✅ | `dos sentencias en una ejecución` | `rechazo_declarado` | `rechazo_declarado` | el `;` no separaba nada: la ref salía «t; DESCRIBE u». Cerrado en F3 |

## RENAME

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `ALTER TABLE <t> RENAME TO <t2>` | `rename(ventas→gold_ventas)` | `rename(ventas→gold_ventas)` |  |
| ✅ | `lote de renames` | `rename(a→b · c→d)` | `rename(a→b · c→d)` |  |
| ✅ | `rename con comentario delante` | `rename(a→bronze_a)` | `rename(a→bronze_a)` |  |
| ✅ | `identificador citado con `;` dentro` | `rename(a;b→c)` | `rename(a;b→c)` | el split por `;` partía el identificador y el lote se caía. Cerrado en F2 |

## VIEW

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `CREATE VIEW <v> AS <select>` | `create_view(v)` | `create_view(v)` |  |
| ✅ | `CREATE OR REPLACE VIEW …` | `create_view(v)` | `create_view(v)` |  |
| ✅ | `DROP VIEW [IF EXISTS] <v>` | `drop_view(v)` | `drop_view(v)` |  |
| ✅ | `CREATE VIEW <v> (a, b) AS …` | `rechazo_declarado` | `rechazo_declarado` | la lista de columnas se descartaba EN SILENCIO hasta F3 |

## information_schema

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `SELECT … FROM information_schema.columns` | `info_schema(columns)` | `info_schema(columns)` |  |
| ✅ | `… WHERE col LIKE … ORDER BY … LIMIT …` | `info_schema(columns)` | `info_schema(columns)` |  |
| ✅ | `SELECT count(*) FROM information_schema.columns` | `info_schema(columns)` | `info_schema(columns)` |  |
| ✅ | `función en la proyección (H·A)` | `rechazo_declarado` | `rechazo_declarado` | ⛔ la forma que leía el plano de control |
| ✅ | `cruce con una tabla real` | `rechazo_declarado` | `rechazo_declarado` | vuelve en F4, por el motor |
| ✅ | `information_schema.tables` | `info_schema(tables)` | `info_schema(tables)` | v1.1 · la relación es la sustancia |
| ✅ | `information_schema.views` | `info_schema(views)` | `info_schema(views)` | v1.1 |
| ✅ | `information_schema.schemata` | `info_schema(schemata)` | `info_schema(schemata)` | v1.1 |
| ✅ | `una relación inexistente` | `rechazo_declarado` | `rechazo_declarado` | se rechaza NOMBRANDO las que sí existen |
| ✅ | `columna de OTRA relación` | `rechazo_declarado` | `rechazo_declarado` | cada relación valida contra SUS columnas |
| ✅ | `el nombre DENTRO de un literal` | `al_motor` | `al_motor` | arreglado en F1: la detección va sobre tokens, no sobre texto |

## no-catálogo

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `una lectura normal` | `al_motor` | `al_motor` |  |
| ✅ | `CTE` | `al_motor` | `al_motor` |  |
| ✅ | `PIVOT (lectura recuperada en M2b)` | `al_motor` | `al_motor` |  |
| ✅ | `SUMMARIZE` | `al_motor` | `al_motor` |  |
| ✅ | `DELETE (va al path DML)` | `al_motor` | `al_motor` |  |

## adversarial

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `SHOW a secas` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `sobra una palabra` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `DESCRIBE sin tabla` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `LIKE sin comillas` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `LIMIT no numérico` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `destino de RENAME con 4 niveles` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `CREATE VIEW sin cuerpo` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `DROP VIEW sin nombre` | `rechazo_declarado` | `rechazo_declarado` |  |
| ✅ | `USE <cat>` | `rechazo_declarado` | `rechazo_declarado` | sesión del motor: no existe en Carbon SQL |
| ✅ | `ALTER TABLE … ADD COLUMN` | `al_motor` | `al_motor` | ⚠️ NO es nuestro: la frontera no puede robarle formas al path de escritura |
| ✅ | `CREATE TABLE … AS SELECT` | `al_motor` | `al_motor` | ⚠️ idem: sólo la VISTA es nuestra |
| ✅ | `DROP TABLE` | `al_motor` | `al_motor` | ⚠️ idem |
| ✅ | `minúsculas` | `show(tables)` | `show(tables)` |  |
| ✅ | `saltos de línea y comentario delante` | `show(tables)` | `show(tables)` |  |
| ✅ | `punto y coma final` | `describe(table, ventas)` | `describe(table, ventas)` |  |
| ✅ | `un SHOW dentro de un comentario` | `al_motor` | `al_motor` |  |
| ✅ | `un SHOW dentro de un literal` | `al_motor` | `al_motor` |  |
| ✅ | `coordenada citada con puntos dentro` | `describe(table, main.default.ventas)` | `describe(table, main.default.ventas)` | UN identificador, no tres niveles |

## tokenización

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `literal con `--` dentro` | `SELECT * FROM t WHERE code = 'A--B'` | `SELECT * FROM t WHERE code = 'A--B'` | el pelado de comentarios truncaba el literal — y corre sobre TODA query interna. Cerrado en F2 |
| ✅ | `literales con `/*` y `*/`` | `SELECT '/*' AS a, x FROM t WHERE y = '*/'` | `SELECT '/*' AS a, x FROM t WHERE y = '*/'` | se comía el cuerpo entero de la query. Cerrado en F2 |
| ✅ | `comentario de verdad` | `SELECT 1` | `SELECT 1` |  |

## glob

| | Sintaxis | Espera | Hoy | Nota |
|---|---|---|---|---|
| ✅ | `LIKE 'v*' (comodín)` | `ventas:sí · otra:no` | `ventas:sí · otra:no` |  |
| ✅ | `LIKE 'venta?' (un carácter)` | `ventas:sí · venta:no` | `ventas:sí · venta:no` | `?` no se escapaba: actuaba como cuantificador de la regex. Cerrado en F2 |

---

## Los defectos vivos

**Ninguno.** Y si esto sale sin que nadie haya tocado la gramática, el roto es el harness.

**El trinquete** (`--trinquete`) falla si suben de **0**. Se BAJA cuando
F2 (tokenizador) y F3 (gramática declarada) aterricen; nunca se sube.
