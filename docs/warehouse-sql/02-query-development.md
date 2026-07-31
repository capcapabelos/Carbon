# Bloque 2 — Desarrollo de Consultas

> ## ⚠️ Esta matriz está SIN VERIFICAR contra el motor actual
>
> Los estados (✅ hoy / ⚠️ parcial / 🔜) se midieron contra el **shim de Postgres**
> —traducción a CTE sobre `dataset_rows` + traductor de dialecto Spark→PG— que se
> **retiró el 2026-07-10** (F3-RETIRO); la tabla que lo sostenía se soltó el
> 2026-07-31. Hoy ejecuta **DuckDB sobre Iceberg**, que habla otro dialecto y tiene
> otras capacidades: hay cosas marcadas 🔜 que probablemente ya funcionen, y
> equivalencias de shim que ya no aplican.
>
> **Trátalo como histórico hasta que se re-mida contra DuckDB.** El contrato de
> dialecto que gobernará esa re-medición está en
> [warehouse-sql-dialect-spec.md](../architecture/warehouse-sql-dialect-spec.md).


> **El lenguaje con el que el usuario le habla al Warehouse.** Este bloque no es
> "features del motor" (el motor lo reemplaza **Karma**): es el **set de comandos**
> + el **direccionamiento `catalog.schema.tabla`** con que se desarrolla una
> consulta. Eso es **durable** — sobrevive al cambio de ejecutor.
>
> Estado: 🚧 **En construcción** (el lenguaje, no el motor).
> Índice: [README](README.md) · Motor: [engine.md](engine.md) · Anterior:
> [01 — Exploración y Análisis](01-exploration-analysis.md)

Los ejemplos usan el dominio de demo (flujos migratorios de estorninos), servido
por el **motor de sources nativo** de Carbon (no Fivetran — no hay columnas
`_fivetran_*`; consultas las columnas de negocio directamente). Recuerda la
[convención de coordenada](README.md#cómo-funciona-en-una-frase): en `FROM` el
nombre resuelve solo; en filtros de datos usa tu coordenada real (`SHOW SCHEMAS`).

---

## 0. Cómo se resuelve una consulta — el modelo de 3 fases

Cuando envías una consulta, **no** ocurre solo un "validar y correr". Ocurren tres
cosas, y la frontera entre ellas es lo que hace el diseño sostenible:

```
Consulta del usuario
   │
   ├─ ①  RESOLVER   nombres → dataset real vía el catálogo          ┐
   │        bare · catalog.schema.tabla · display-name              │  DURABLE
   │                                                                │  (el lenguaje
   ├─ ②  VALIDAR    seguridad: solo-lectura · tenencia por usuario  │   + el contrato)
   │        (created_by) · la tabla existe                          ┘
   │
   └─ ③  EJECUTAR   correr la consulta resuelta contra los datos    ← AQUÍ INVIERTE KARMA
            hoy: CTE-shim sobre Postgres  →  mañana: nativo Iceberg    (desechable)
```

- **① Resolver** y **② Validar** son el **lenguaje y el contrato de seguridad** del
  Warehouse. No dependen de con qué motor ejecutes. Son lo que este bloque
  construye y endurece.
- **③ Ejecutar** es el ejecutor. Hoy es **DuckDB sobre Iceberg**, por la puerta
  (`Junction`). El shim de traducción a CTE Postgres que ocupaba este sitio se
  retiró en el F3-RETIRO (2026-07-10). El ejecutor es intercambiable por política
  de la puerta; la frontera ①②|③ es lo que no cambia.

> Mapa a código (hoy): ① `buildWarehouseCatalog` + `resolveCatalogRef` (resuelve
> por bare / FQN / display-name). ② `classifyForRouting` + tenencia por tabla en la
> puerta. ③ `buildDuckReadPlan` → `runQuery` → duck-server. La costura ①②|③ es la
> frontera que hereda cualquier motor futuro (ver [engine.md §4](engine.md)).

---

## 1. Direccionamiento durable — `catalog.schema.tabla`

El **direccionamiento** es la pieza más durable del lenguaje: es *idéntico* al
namespacing nativo de Iceberg, así que Karma lo habla sin traducir. Tres formas de
nombrar una tabla, todas resueltas por la fase ①:

| Forma | Ejemplo | Cuándo |
|---|---|---|
| **Bare** | `FROM flujos_migratorios_estorninos` | una tabla, sin ambigüedad |
| **Cualificada (FQN)** | `FROM main.default.flujos_migratorios_estorninos` | desambiguar por catálogo/esquema |
| **FQN citada** | `FROM "main.default.flujos"` | un solo identificador citado (equivalente) |

La FQN sin comillas (`a.b.c`) no es un identificador válido de Postgres, así que la
fase ① la reescribe a su segmento `tabla` y resuelve por el catálogo
(`rewriteDottedFromRefs`). Si el `catalog.schema` no casa con tu coordenada real
(p. ej. pegas `workspace.public.x` estilo Databricks), **cae al segmento pelado** y
resuelve igual. En Karma la FQN es nativa: no habrá reescritura.

**Cross-catalog / cross-schema (punto 26 de Databricks).** El mismo
direccionamiento cubre consultar tablas de distintos catálogos/esquemas en una
misma query — cada `FROM`/`JOIN` se resuelve independientemente:

```sql
SELECT f.especie_nombre_comun, i.prioritaria
FROM main.default.flujos_migratorios_estorninos f
JOIN main.default.informes_especies i
  ON i.especie = f.especie_nombre_comun;
```

> La federación real a fuentes **externas** (Lakehouse Federation) es otra cosa —
> vive en el motor de sources nativo (conectores) y en el Bloque 9 (Integración).
> Aquí, "cross-catalog" es dentro del Warehouse.

---

## 2. El set de comandos

El vocabulario que la consola del Warehouse entiende hoy. Los verbos de **query**
son el corazón del desarrollo de consultas; los de **metadatos** y **DDL curado**
se documentan en sus bloques y se listan aquí por completitud del lenguaje.

| Categoría | Comandos | Bloque |
|---|---|---|
| **Query** | `SELECT` · `WITH [RECURSIVE]` · set ops · subconsultas · `JOIN` · window fns · `EXPLAIN` | **2** (este) |
| **Vistas (objeto del catálogo)** | `CREATE [OR REPLACE] VIEW … AS SELECT` · `DROP VIEW [IF EXISTS]` · `SHOW VIEWS` · `DESCRIBE <vista>` | **2** (§4.8) |
| Metadatos / discovery | `SHOW SCHEMAS\|TABLES [EXTENDED]` · `DESCRIBE [EXTENDED\|HISTORY]` · `information_schema.columns` | [1](01-exploration-analysis.md) |
| DDL curado (tiering) | `ALTER TABLE … RENAME TO bronze_\|silver_\|gold_…` | [1](01-exploration-analysis.md) · [medallion](../architecture/medallion-tiers.md) |
| DML / objetos | `INSERT`/`UPDATE`/`DELETE` · `CREATE TABLE` | 3–4 (planificados) |

Todo lo que **no** sea un comando curado o un `SELECT`/`WITH`/`EXPLAIN` se rechaza
en la fase ② (modo interno = solo lectura).

---

## 3. Los 35 puntos de Databricks — cobertura

Databricks organiza "Desarrollo de Consultas" en 35 áreas. Este es el mapa de
cobertura del lenguaje del Warehouse. Leyenda de estado:

- ✅ **hoy** — expresable y **ejecuta hoy** (vía el shim PG); Karma lo hará nativo.
- 🌱 **lenguaje durable** — elemento del lenguaje/direccionamiento que este bloque **fija**.
- ⚠️ **parcial** — expresable con equivalente PG; la forma Spark nativa llega con Karma.
- 🔜 **Karma** — el lenguaje lo admite, pero la ejecución seria es del ejecutor nativo.
- ↗ **otro bloque** — pertenece a otro de los 13 bloques (cross-ref).

| # | Área Databricks | Estado | Dónde / nota |
|---|---|---|---|
| 1 | Escritura y prueba de SQL complejo | ✅ hoy | núcleo de este bloque (§4) |
| **2** | Desarrollo iterativo · **vistas nombradas** | 🌱 **objeto del catálogo** | `CREATE/DROP VIEW` + `SHOW VIEWS` (§4.8); temp tables/variables de sesión 🔜 Karma |
| 3 | CTEs (incl. recursivos) | ✅ hoy | `WITH [RECURSIVE]`; jerarquías §4.4 |
| 4 | Subconsultas avanzadas | ✅ hoy | scalar/`IN`/`EXISTS`/correlacionadas §4.1; `LATERAL` ⚠️ |
| 5 | JOINs entre múltiples tablas | ✅ hoy | INNER/LEFT/RIGHT/FULL/CROSS/SELF/semi/anti; join **hints** 🔜 Karma |
| 6 | Agregaciones y transformaciones | ✅ hoy | `GROUP BY`/`GROUPING SETS`/`ROLLUP`/`CUBE`, agg. condicional |
| 7 | Window functions | ✅ hoy | [B1 §4](01-exploration-analysis.md#4-consultas-ad-hoc-y-avanzadas); `NTILE`, frames |
| 8 | Optimización · query plans | 🌱 `EXPLAIN` (§4.5) | plan real / pushdown / pruning = 🔜 Karma |
| 9 | Queries parametrizadas | ↗ Bloque 5 | el lenguaje de parámetros/widgets |
| 10 | Operaciones set-based | ✅ hoy | `UNION[ ALL]`/`INTERSECT`/`EXCEPT` §4.2 |
| 11 | Funciones analíticas avanzadas | ✅ hoy | percentiles, rolling, cumulative, YoY/MoM, cohortes (patrón SQL) |
| 12 | Datos semi-estructurados (JSON/VARIANT) | ✅ hoy (parcial) | `get_json_object` ✅ (§4.6); `explode`/`from_json`/`VARIANT` 🔜 Karma |
| 13 | Regex y pattern matching | ✅ hoy | `RLIKE`→`~`, `REGEXP_EXTRACT`, `REGEXP_REPLACE` (§4.7) |
| 14 | Nulos y lógica condicional | ✅ hoy | `COALESCE`/`NULLIF`/`CASE`; null-safe `<=>` ⚠️ |
| 15 | Funciones de string avanzadas | ✅ hoy | `CONCAT`/`SUBSTRING`/`TRIM`/`UPPER`…; `SPLIT`/`EXPLODE` 🔜 |
| 16 | Fecha/tiempo complejas | ⏳ re-medir | nativas de DuckDB (ya no hay shim); timezones/fiscal sin verificar |
| 17 | Geoespaciales (`ST_*`) | 🔜 Karma | PostGIS-like; ejecutor nativo |
| 18 | Pivoting / unpivoting | ⚠️ parcial | `CASE`-based hoy; `PIVOT` nativo 🔜 Karma (B1 documentado) |
| 19 | Validación de datos | ✅ hoy | [B1 §3](01-exploration-analysis.md#3-validación-de-calidad-de-datos) |
| 20 | Reconciliación | ✅ hoy | source vs target, delta, conteos (set ops + agregación) |
| 21 | Subquery factoring / materialization | ✅/🔜 | CTEs ✅ hoy; temp tables/caching 🔜 Karma |
| 22 | Queries de metadata | 🌱 lenguaje | `SHOW`/`DESCRIBE`/`information_schema` ([B1](01-exploration-analysis.md)) |
| 23 | Simulación / what-if | ✅ hoy | escenarios/proyección (SQL-expresable) |
| 24 | Sampling avanzado | 🔜 Karma | `TABLESAMPLE` diferido; `WHERE random()<x` hoy |
| 25 | Text analytics | ⚠️ parcial | word freq / n-grams (split+agg); sentiment 🔜 |
| **26** | **Cross-database / cross-catalog** | 🌱 **direccionamiento** | `catalog.schema.tabla` (§1) |
| 27 | Performance testing | 🔜 Karma | benchmarking/concurrencia = ejecutor |
| 28 | Debugging | ✅ hoy | inspección fila a fila, resultados intermedios |
| 29 | Reporting | ✅ hoy | summaries, drill-down, roll-up, variance |
| 30 | Data lineage | 🌱 durable | Warehouse-epicentro; dependencias ↗ Gobernanza (B7) |
| 31 | Complex filtering | ✅ hoy | multi-condición, rangos, listas, exclusiones, clave compuesta |
| 32 | ML prep | ✅ hoy | feature eng., splits, one-hot vía `CASE` (SQL-expresable) |
| 33 | Change tracking (SCD) | ⚠️ / ↗ | delta detection ✅ hoy; SCD/versioning ↗ DML (B4) + time-travel Karma |
| 34 | Hierarchy management | ✅ hoy | `WITH RECURSIVE` (org charts, BOM, paths) §4.4 |
| 35 | Data profiling | ✅ hoy | [B1 §profiling](01-exploration-analysis.md#3-validación-de-calidad-de-datos) |

**Lectura del mapa:** de los 35, la mayoría son **SQL que el lenguaje ya expresa** y
ejecuta hoy sobre el shim; **5 son elementos durables que este bloque fija**
(2·vistas-como-objeto-del-catálogo, 8·EXPLAIN, 22·metadata, 26·direccionamiento,
30·lineage); el resto son **inversión de Karma** (motor nativo, time-travel,
geoespacial, sampling, semi-estructurado). Ninguno pide hacer el shim "más motor" —
piden fijar el lenguaje.

---

## 4. Capacidades propias del bloque (ejemplos nativos)

### 4.1 Subconsultas y derived tables

```sql
-- Scalar: comparar contra un agregado global
SELECT especie_nombre_comun, velocidad_promedio_kmh
FROM bronze_flujos
WHERE velocidad_promedio_kmh > (SELECT AVG(velocidad_promedio_kmh) FROM bronze_flujos)
ORDER BY velocidad_promedio_kmh DESC;

-- EXISTS correlacionada: especies con al menos un informe
SELECT DISTINCT f.especie_nombre_comun FROM bronze_flujos f
WHERE EXISTS (SELECT 1 FROM bronze_informes i WHERE i.especie = f.especie_nombre_comun);

-- Derived table: el alias externo (t) NO se confunde con una tabla del Warehouse
SELECT t.clima, t.n, ROUND(100.0 * t.n / SUM(t.n) OVER (), 2) AS pct
FROM (SELECT clima, COUNT(*) AS n FROM bronze_flujos GROUP BY clima) t
ORDER BY t.n DESC;
```

### 4.2 Operaciones de conjunto

`UNION[ ALL]`, `INTERSECT`, `EXCEPT`. Cada rama resuelve su tabla (fase ①), así que
combinas tablas distintas. Ramas con mismo nº de columnas y tipos compatibles.

```sql
-- Especies en flujos pero SIN informe (huérfanas)
SELECT especie_nombre_comun AS especie FROM bronze_flujos
EXCEPT
SELECT especie FROM bronze_informes;
```

### 4.3 Agregación avanzada — GROUPING SETS / ROLLUP / CUBE

Nativos en Postgres (ejecutan hoy), Spark-compatibles:

```sql
-- Subtotales por clima, por especie y total (ROLLUP)
SELECT clima, especie_nombre_comun, COUNT(*) AS n
FROM bronze_flujos
GROUP BY ROLLUP (clima, especie_nombre_comun)
ORDER BY clima NULLS LAST, especie_nombre_comun NULLS LAST;
```

### 4.4 Jerarquías — CTEs recursivos (punto 34)

El motor detecta `WITH RECURSIVE`, excluye la CTE recursiva de la resolución de
tablas y antepone su propia CTE del dataset base — la recursión corre nativa.

```sql
-- Recorrido padre→hijo sobre una tabla de organigrama de especies
WITH RECURSIVE arbol AS (
  SELECT id, nombre, padre_id, 1 AS nivel
  FROM taxonomia_especies WHERE padre_id IS NULL
  UNION ALL
  SELECT t.id, t.nombre, t.padre_id, a.nivel + 1
  FROM taxonomia_especies t
  JOIN arbol a ON t.padre_id = a.id
)
SELECT nivel, nombre FROM arbol ORDER BY nivel, nombre;
```

### 4.5 Plan de ejecución — `EXPLAIN` (punto 8)

`EXPLAIN` va delante de cualquier `SELECT`/`WITH`; el motor lo **separa**, traduce
el cuerpo y lo re-antepone a la sentencia completa (Postgres exige que preceda al
`WITH` del motor).

| Forma | Qué hace |
|---|---|
| `EXPLAIN <query>` | plan estimado (no ejecuta) |
| `EXPLAIN ANALYZE <query>` | ejecuta y añade tiempos reales (read-only → seguro) |
| `EXPLAIN VERBOSE <query>` · `EXPLAIN (FORMAT JSON) <query>` | + detalle / JSON |

```sql
EXPLAIN ANALYZE
SELECT especie_nombre_comun, COUNT(*) FROM bronze_flujos GROUP BY especie_nombre_comun;
```

> El plan es el de **DuckDB sobre la tabla Iceberg física** — ya no el del shim
> sobre `dataset_rows`. Lo que ves es el plan real del motor que ejecuta.

### 4.6 Datos semi-estructurados — `GET_JSON_OBJECT` (punto 12)

El motor de sources **nativo** aterriza los objetos/arrays anidados como **jsonb
anidado** bajo la columna. `get_json_object(col, '$.ruta')` extrae un campo por su
JSONPath Spark y devuelve **text** (como Spark). Opera sobre columnas tipadas
`Object`/`Array`/`Map` (o incluso un string con JSON serializado — el cast a jsonb
es defensivo).

```sql
-- payload := {"sensor":{"id":"A12","bateria":0.83},"tags":["migracion","alpha"]}
SELECT
  GET_JSON_OBJECT(payload, '$.sensor.id')      AS sensor_id,
  GET_JSON_OBJECT(payload, '$.sensor.bateria') AS bateria,
  GET_JSON_OBJECT(payload, '$.tags[0]')        AS primer_tag
FROM lecturas_estacion
WHERE GET_JSON_OBJECT(payload, '$.sensor.id') RLIKE '^A';
```

Soporta `.clave`, `[n]` (índice de array) y `['clave']`. Un JSONPath no parseable
deja la llamada intacta (error claro, no resultado falso).

> ⚠️ `explode(array)`, `from_json(col, schema)` y el tipo `VARIANT` se **difieren a
> Karma**: el primero es table-generating (cambia cardinalidad → `CROSS JOIN
> LATERAL` a mano hoy), el segundo pide un schema DDL sin equivalente inline. Para
> desanidar un array hoy: `CROSS JOIN LATERAL jsonb_array_elements(col::jsonb)`.

### 4.7 Regex — `REGEXP_EXTRACT` / `REGEXP_REPLACE` (punto 13)

Completa el pattern-matching que empieza con `RLIKE` (→ `~`). Paridad Spark:
`REGEXP_REPLACE` reemplaza **todas** las ocurrencias (flag `g`) y traduce backrefs
`$1`→`\1`; `REGEXP_EXTRACT` usa el grupo `1` por defecto (`idx=0` = match completo),
y sin match devuelve `''`.

```sql
-- Normalizar y extraer sobre el código de anilla
SELECT
  REGEXP_REPLACE(codigo_anilla, '\s+', '')            AS limpio,        -- quita espacios
  REGEXP_EXTRACT(codigo_anilla, '([A-Z]{2})\d+', 1)   AS pais,          -- prefijo país
  REGEXP_EXTRACT(codigo_anilla, '\d{1,4}$')           AS numero         -- coma en {1,4} OK
FROM anillamientos
WHERE codigo_anilla RLIKE '^[A-Z]{2}';
```

### 4.8 Vistas nombradas — objeto del catálogo (punto 2)

Una **vista** es una consulta **registrada en el catálogo** (no un truco de
sesión): una fila del Warehouse con su `SELECT` almacenada, que aparece en el árbol
como objeto propio (icono 👁), se resuelve por su nombre/coordenada, y sobrevive a
Karma como una *view* nativa. Desarrollas por partes nombrando pasos reutilizables.

```sql
-- Crear (o reemplazar) una vista sobre tablas del Warehouse
CREATE OR REPLACE VIEW flujos_2024 AS
SELECT especie_nombre_comun, velocidad_promedio_kmh, clima
FROM bronze_flujos
WHERE fecha_avistamiento >= '2024-01-01';

-- Consumirla como cualquier tabla (se EXPANDE a su SELECT al ejecutar)
SELECT clima, AVG(velocidad_promedio_kmh) AS vel_media
FROM flujos_2024 GROUP BY clima;

-- Componer vistas sobre vistas (resolución recursiva, con guard de ciclos)
CREATE VIEW flujos_rapidos_2024 AS
SELECT * FROM flujos_2024 WHERE velocidad_promedio_kmh > 60;

SHOW VIEWS;                    -- lista las vistas + preview de su definición
DESCRIBE flujos_2024;         -- columnas + el texto SQL de la vista (# View Text)
DROP VIEW IF EXISTS flujos_rapidos_2024;
```

**Cómo se resuelve** (las 3 fases §0): al ejecutar `FROM flujos_2024`, el motor
① resuelve la vista por el catálogo, ② valida (read-only, tenencia, existe), y ③
la **expande a una CTE** con su `SELECT` traducida, resolviendo recursivamente sus
tablas base (orden topológico: dependencias primero). Fases ①② durables; ③ = Karma.

> **Detalles.** La vista se **co-ubica** con su primera fuente (mismo
> catálogo/esquema). `CREATE OR REPLACE` actualiza; sin `OR REPLACE` sobre un
> nombre existente da error. No puede tapar una tabla con el mismo nombre. El
> cuerpo debe ser un `SELECT` read-only que referencie ≥1 objeto del Warehouse.
> `CREATE TEMP VIEW` se acepta pero se persiste como vista de catálogo (no hay
> sesión; su alcance es el usuario). Las **columnas** de la vista aún no se
> proyectan al schema (follow-up); su valor hoy es el direccionamiento + la
> definición.

---

## 5. Matices y límites

- **La fase ③ es de Karma.** No se endurece el shim más allá de desbloquear las
  formas comunes; el rigor de ejecución (pushdown, pruning, time-travel, geoespacial,
  VARIANT) es inversión del motor nativo, no de aquí.
- **Reuso nombrado = vistas (§4.8), no sesión.** El reuso entre queries se hace con
  **vistas** (objeto del catálogo), no con estado efímero. Lo que sí difiere a
  Karma: temp tables y variables SQL de sesión. Dentro de una sola query, `WITH`
  (CTEs) sigue siendo el equivalente stateless.
- **Columnas de vista no proyectadas aún** (§4.8): `DESCRIBE <vista>` muestra su
  texto SQL pero el schema de columnas se rellena vacío (follow-up).
- **`information_schema`** no se une aún con tablas reales en la misma query
  ([B1](01-exploration-analysis.md#12-information_schemacolumns--buscar-columnas-en-n-tablas)).
- **Motor de sources nativo**, no Fivetran: las tablas no llevan columnas
  `_fivetran_*`; consulta las columnas de negocio directamente. Lo anidado aterriza
  como **jsonb** bajo la columna → `get_json_object` lo lee directamente.
- **JSON / regex (§4.6–4.7):** `get_json_object` devuelve **text** y opera sobre
  jsonb (cast defensivo); `explode`/`from_json`/`VARIANT` diferidos a Karma.
  `REGEXP_REPLACE` es **global** (flag `g`, como Spark); `REGEXP_EXTRACT` sin match
  devuelve `''` (no NULL).
- El motor es **regex-heurístico**: la composición común está cubierta; SQL muy
  exótico puede topar con bordes que resuelve Karma.

---

## 6. Referencia rápida

```text
DIRECCIONAMIENTO  bare · catalog.schema.tabla · "catalog.schema.tabla"   (fase ①)
                  cross-catalog: cada FROM/JOIN resuelve por separado (#26)
QUERY             SELECT · WITH [RECURSIVE] · subquery(scalar/IN/EXISTS/correl.)
                  JOIN(INNER/LEFT/RIGHT/FULL/CROSS/SELF/semi/anti)
                  UNION[ALL]/INTERSECT/EXCEPT · window OVER() · NTILE
AGREGACIÓN        GROUP BY · GROUPING SETS · ROLLUP · CUBE · agg. condicional (CASE)
SEMI-ESTR./REGEX  GET_JSON_OBJECT(col,'$.a.b') · REGEXP_EXTRACT(str,pat[,idx]) · REGEXP_REPLACE(str,pat,repl)   (#12·#13)
JERARQUÍA         WITH RECURSIVE …  (org charts, BOM, path enumeration)  (#34)
VISTAS            CREATE [OR REPLACE] VIEW n AS SELECT … · DROP VIEW [IF EXISTS] n
                  SHOW VIEWS · DESCRIBE n     (objeto del catálogo; se expande a CTE)  (#2)
PLAN              EXPLAIN [ANALYZE|VERBOSE|(FORMAT JSON)] <SELECT|WITH>   (#8)
CONTRATO          ① resolver (catálogo) → ② validar (read-only·tenencia·existe) → ③ ejecutar (Karma)
DIFERIDO→KARMA    temp views/tables · VARIANT/explode · ST_* · TABLESAMPLE · join hints · pushdown
```
