# Carbon SQL · Approach por milestones

> ## ⚡ ESTADO AL 2026-08-01 — LEER PRIMERO
>
> | Milestone | Estado |
> |---|---|
> | **M0** · pinear el motor | ✅ **hecho y verificado en vivo** |
> | **M1** · Carbon SQL v0 (contrato medido) | ✅ **hecho** — la matriz se GENERA (`carbon-sql-conformance.ts`) |
> | **M2** · una autoridad sintáctica + resolución estructural | ✅ **CERRADO y verificado en `enforce`** |
> | **M3** · gramática de catálogo cerrada | ✅ **CERRADO** — [approach](carbon-sql-m3-approach.md) · F0·F1·F2·F3·F4a·F5 · matriz **60/60**, 2 agujeros de metadata cerrados, una sola lectura de Index, superficie publicada. *(F4b → M5)* |
> | **M4** · vistas con dialecto | ✅ **CERRADO** — contrato del Iceberg View Spec, versiones inmutables por trigger, DEFINER |
> | **M6** · publicar superficie y re-medir verbos | ✅ **CERRADO** — matriz en DOS planos, `UPDATE` admitido, y **M7 gana su beneficio** |
> | **M5** · metadata desde Index | ✅ **CERRADO, DESPLEGADO Y VERIFICADO EN VIVO** — [approach](carbon-sql-m5-approach.md) · commit `f4649a8` |
> | M7 · format-version 3 | 🔬 a evaluar, no comprometido |
>
> **M0–M4 y M6 están cerrados.** M0–M2 desplegados y verificados contra producción; M3
> con sus dos agujeros de metadata cerrados (H·B **verificado en prod** tras desplegar
> duck-server); M4 con su migración aplicada y auto-verificada contra la BD real; M6
> medido en vivo en los dos planos. **Queda M5** —y ha acumulado casi todo lo diferido:
> el filtrado por privilegios (la brecha nº1 del cotejo), la elevación de DEFINER, el
> `schema-id` de las vistas, `information_schema` joinable (F4b) y cortar `duckColumns`.
>
> ### Las tres cosas que este tramo enseñó, y que valen para lo que venga
>
> 1. **Un instrumento que mide una copia no mide el sistema** (F0: los reconocedores
>    eran privados de la route, así que medirlos exigía copiarlos).
> 2. **Cuando algo sale verde a la primera, la pregunta correcta no es «¿ya está?» sino
>    «¿no estaré preguntando sólo lo fácil?»** (las 18 sondas adversariales de F3).
> 3. **El eje que crees que mides casi nunca es el eje real** (M6: el verbo no decidía
>    nada — decidían la tabla y la forma de la sentencia).
>
> ### Lo que hay que saber antes de tocar nada
>
> 1. **El parser del motor DECIDE** si algo lee o escribe (`app/sqlast.py`). La
>    heurística de duck-server sobrevive como **verificador que falla cerrado**: hacen
>    falta AMBOS para que algo sea lectura.
> 2. **El AST del motor RESUELVE** los nombres contra la rebanada autorizada que manda
>    la puerta (`resolve_mode='enforce'`). Lo que no está en ella es un **403**.
> 3. **Node ya NO sustituye texto.** Sigue haciendo el **descubrimiento** de tablas —
>    porque la autorización ocurre aguas arriba y necesita saber qué se toca antes de
>    tocarlo. Por eso `sql-parse.ts` sobrevive; **no es deuda, es su papel**.
> 4. **Dos herramientas de medición, y la primera es la que encuentra:**
>    `services/duck-server/scripts/shadow_differential.py` (clasificador, 109 formas) y
>    `scripts/m2c_differential.py` (resolución, 35 formas). **Corren en frío, sin
>    producción.** `GET /shadow` es la alarma post-flip, no la evidencia.
>
> ### ⚠️ La lección más cara de la sesión
>
> **Los tres instrumentos de medida fallaron antes de acertar** — la sombra que sólo
> escribía en logs (dos veces), el gate que medía su propio filtro, el diferencial que
> comparaba un no-op consigo mismo. Ninguno se detectó razonando: los tres salieron al
> mandar **una sola query de verificación**. Antes de fiarse de cualquier medición
> nueva, verificar el instrumento con un caso cuyo resultado se conozca.

> **Entregable de planificación (2026-07-31).** Convierte la
> [spec del pilar dialecto–formato–parser](warehouse-sql-dialect-spec.md) en un plan
> ejecutable. Regla que gobierna el documento entero: **cada milestone BORRA lo que
> sustituye**. No se arrastran inconsistencias; si un milestone termina y su legacy
> sigue vivo, el milestone no está terminado.

---

## 0 · Qué es Carbon SQL (y qué no)

**Carbon SQL es un contrato de superficie declarado, versionado y medido** — no un
parser propio.

Esta distinción es la que separa un proyecto de ingeniería de una deuda con nombre
bonito, y el cotejo con la industria la deja clara: Databricks, Snowflake y Google
tienen gramática propia **porque son dueños del motor**. Cloudflare, que compra el
motor igual que nosotros, **heredó el dialecto de DataFusion** y puso su ingeniería
en el planificador. Nosotros compramos el motor. Luego:

| Pieza | De quién es | Por qué |
|---|---|---|
| **Gramática de query** | del **motor** (DuckDB) | la única fuente sintáctica que no puede divergir del ejecutor es el ejecutor |
| **Gramática de catálogo** | **nuestra**, cerrada, ~6 comandos | es la superficie que el usuario teclea; forma Databricks a propósito |
| **Contrato** (verbos, tipos, estrictez, límites) | **nuestro**, versionado y **medido** | es lo que hace que «Carbon SQL v1» signifique algo |
| **Resolución de nombres** | **de Index** | no es parsing: es un pase de análisis contra el catálogo |

Paridad Databricks se consigue **en el contrato y en la superficie**, no reescribiendo
un parser. Lo que sí es ingeniería propia —y donde va el esfuerzo— es el analizador
que resuelve contra Index y la puerta que gobierna.

---

## 1 · El inventario de lo que se retira (medido, no estimado)

**34 reconocedores de SQL escritos a mano, en 6 ficheros y 2 lenguajes.**

### Gramática nº 1 — Node (29 funciones, 5 ficheros)

| Fichero | Piezas | Destino |
|---|---|---|
| `lib/warehouse/query/sql-parse.ts` (308 L) | `extractTableNames` · `rewriteDottedFromRefs` · `extractCteNames` · `scanTableRefs` · `extractExplainPrefix` · `extractDmlTarget` · `ALLOWED_TABLE_FUNCTIONS` | ⚠️ **SE QUEDA** — corregido en M2c. Node debe DESCUBRIR las tablas antes de enviar para autorizarlas; eso no puede vivir en el motor. Lo que se fue es la sustitución |
| `lib/warehouse/query/pre-qualify.ts` (61 L) | `preQualifyForDuck` · `replaceTableToken` | ✅ **BORRADO** (M2c) — era la sustitución, o sea el bug de los literales |
| `lib/warehouse/query/duck-plan.ts` (222 L) | `buildDuckReadPlan` · `duckExplainPrefix` | **REESCRIBIR** (M2) sobre AST; conserva la expansión de vistas |
| `lib/compute/junction.ts` | `classifyForRouting` · `dmlVerb` · `ledgerTypeForSql` · `qualifyWriteTarget` · `DML_VERBS_PERMITIDOS` | `classifyForRouting`/`qualifyWriteTarget` **BORRAR** (M2); `DML_VERBS_PERMITIDOS` **RE-MEDIR** (M6) |
| `app/api/sql-editor/execute/route.ts` (1126 L) | `mergeWithCtes` · `isReadOnly` · `unquoteIdent` · `stripSqlComments` · `parseAlterRename(+Batch)` · `parseDescribe` · `ensureLimit` · `parseCreateView` · `parseDropView` · `globToRegex` · `parseInLike` · `parseShow` · `referencesInfoSchema` · `rewriteInfoSchemaRefs` | **BORRAR** (M3) — reemplazadas por la gramática de catálogo declarada |

### Gramática nº 2 — Python, dentro de duck-server (5 funciones)

| Pieza | Destino |
|---|---|
| `classify_statement` · `_clean_sql` · `is_read_only` | **DEGRADAR** (M2): dejan de ser autoridad semántica y pasan a **verificador que falla cerrado** |
| `extract_write_target` · `write_target_matches` | **CONSERVAR** — son el cerrojo de tenencia server-side (F4.2), defensa en profundidad que no debe depender de que Node acierte |

> ⚠️ **`safe_namespace` y `safe_table_fqn` NO se tocan.** No son gramática: son
> validación de identificadores contra inyección (H4). Se quedan.

### Legacy conceptual (no es código)

| Qué | Por qué es obsoleto | Milestone |
|---|---|---|
| **Matriz de capacidades** de `docs/warehouse-sql/01-` y `02-` | medida contra el shim de Postgres, retirado el 2026-07-10 | M1 (se re-genera) |
| **`datasets.view_definition`** como cadena desnuda | sin dialecto, sin `default_namespace`, sin versión, mutable | M4 |
| **`buildInfoSchemaRows` → `duckColumns`** | le pregunta al motor metadata que el catálogo conoce | M5 |
| **Restricción `DELETE`/`MERGE`** | el propio código dice que el motivo ya no existe (`junction.ts:1295`) | M6 |
| ~~Extensiones sin pinear~~ → en realidad: **`avro` transitivo descargado en cada boot** | «un solo parser» exige que parser y ejecutor sean el mismo binario | **M0 ✅** |

---

## 1-bis · Lo que el stack YA DA NATIVO — y estábamos construyendo a mano

> **Medido el 2026-07-31** contra Lakekeeper + R2 reales, vía duck-server (DuckDB 1.5.4).
> Cloudflare no escribió un dialecto: heredó el de DataFusion y puso su ingeniería en el
> planificador. La misma pregunta, hecha a nuestro stack, tiene respuestas incómodas.

| Lo que hacemos a mano | Lo que el stack da nativo | Medición |
|---|---|---|
| `DESCRIBE HISTORY` desde el ledger `dataset_transactions` | **`iceberg_snapshots()`** — `sequence_number`, `snapshot_id`, `timestamp_ms`, `manifest_list`, `operation` | ✅ 1302 ms |
| `row_count` / `size_bytes` estampados en **28 sitios vivos** y **triplicados** (`datasets` + `dataset_transactions` + `iceberg_sync_log`) | **`iceberg_metadata()`** → `record_count` por manifiesto, **sin escanear datos** | ✅ 641 ms |
| `parseDescribe` + `handleDescribe` reconstruyendo columnas desde PG | **`DESCRIBE` nativo** → `column_name`, `column_type`, `null`, `key`, `default`, `extra` — **ya con forma Databricks** | ✅ 261 ms |
| Identidad de fila sintética `__row_index` · `__row_id` · `__created_at`, estampada por `writer.py` | **Row lineage de Iceberg v3** (`_row_id`) — la columna **existe y el motor la expone** | ⚠️ devuelve `null`: nuestras tablas son **format-version 2** |
| Clasificación read/write por regex, en dos lenguajes | el **parser del motor** (`json_serialize_sql`) | ✅ ya en M2 |

### Y el contraejemplo, que importa igual

```
information_schema.tables  →  {"table_schema": "bench", "table_name": "ds_37486fbb4f324dd987beb616115a00f4"}
```

**El motor sólo ve identidades físicas.** No sabe que eso se llama `bronze_customers`,
ni de quién es, ni en qué tier está, ni quién tiene permiso para verlo. Aquí Index **no
es reinvención: es la pieza que falta**, y es exactamente lo que Unity Catalog resuelve
sirviendo el `INFORMATION_SCHEMA` él mismo y filtrado por privilegios.

### La línea, entonces

| Delegar al stack | Sigue siendo nuestro |
|---|---|
| historia de snapshots · estadísticas de tabla · lista de columnas y tipos · identidad de fila (si v3) · parsing y clasificación | mapeo **nombre lógico → identidad física** · tenencia y filtrado por privilegios · tier · linaje y procedencia · la **superficie** que el usuario teclea |

**Por qué se construyó así, y por qué ya no aplica.** Nada de esto fue un error en su
momento: cuando se escribieron, el dato vivía en `dataset_rows` (Postgres), no había
tablas Iceberg que interrogar y DuckDB no estaba cableado. **El suelo se movió debajo**
—plano PG demolido, Iceberg real, motor conectado— y el andamio se quedó de pie. Lo que
sería un error es mantenerlo ahora que el substrato lo da.

### Efecto sobre el plan

- **M1** mide también **qué preguntas contesta el motor gratis**, no sólo qué SQL acepta.
- **M3** (gramática de catálogo) cambia de naturaleza: seguimos siendo dueños de **la
  superficie**, pero los **datos** salen de llamadas nativas (`iceberg_snapshots`,
  `iceberg_metadata`, `DESCRIBE`) cruzadas con Index para nombre, tenencia y tier. Es
  bastante menos código del previsto.
- **M5** gana un objetivo: retirar el `row_count` triplicado — el catálogo ya lo tiene.
- **Milestone nuevo M7 · format-version 3** (ver §3): sin v3 no hay row lineage nativo,
  y con él se puede jubilar la identidad sintética. Es el de mayor alcance y el que
  necesita más evidencia antes de comprometerse.

---

## 2 · Principios innegociables

Salen de la investigación; no se negocian por conveniencia de un milestone.

1. **Una sola autoridad sintáctica.** Ningún milestone puede terminar dejando dos
   piezas que decidan lo mismo y deban coincidir.
2. **El dialecto es un dato.** Todo SQL persistido declara `dialect`,
   `default_catalog`, `default_namespace`, `schema_id`, `version_id`.
3. **La resolución es un pase, contra Index.** Nunca una heurística sobre texto.
4. **El motor queda ciego.** Recibe identidad física e intención declarada; jamás un
   nombre de usuario ni una decisión de política.
5. **La superficie se publica.** Lo no soportado se documenta, como hace Cloudflare.
   Una limitación declarada es una decisión; una no declarada es un resto.
6. **Fail-loud sobre fail-silent**, también en el lenguaje (la lección ANSI de Spark 4).
7. **Cada milestone borra su legacy.** Definición de Hecho = el sustituto vive **y** el
   sustituido no existe.

---

## 3 · Los milestones

### M0 · Pinear el motor — ✅ **HECHO (2026-07-31)**
**Corrección al diagnóstico inicial.** Este documento decía que «las extensiones se
rebajan del repositorio en cada arranque». Medido, la verdad era más precisa y más
interesante: **DuckDB ya estaba pineado** (`duckdb==1.5.4` en `requirements.txt`) y el
Dockerfile ya pre-descargaba `iceberg`/`httpfs`/`icu` a la imagen. El agujero era otro:

> `LOAD iceberg` **arrastra `avro`** de forma transitiva, y el build sólo hacía
> `INSTALL`, nunca `LOAD`. Así que **`avro` se descargaba de `extensions.duckdb.org`
> en cada arranque en frío** — dependencia de egress en el boot, y una versión capaz
> de moverse sin que nadie tocara el repo.

Lo entregado:

1. **El build materializa lo transitivo.** `INSTALL` **y `LOAD`** en el Dockerfile →
   `avro` aterriza en la imagen (verificado: el fichero aparece en el directorio de
   extensiones).
2. **Manifiesto de build.** El Dockerfile escribe `/opt/duckdb-ext/manifest.json` con
   las versiones exactas del build. **No hay hashes escritos a mano en el repo**: el
   manifiesto lo genera el propio build.
3. **Verificación en el arranque** (`verify_extension_pin`). Si en runtime se carga
   algo que no está en el manifiesto, o con otra versión, **se bajó de la red** → el
   motor no es el que creemos y **se falla ruidosamente**. Sin manifiesto (dev local,
   tests) avisa y sigue: el pin es propiedad de la imagen, no del código.
4. **El contrato de dialecto, declarado** (`apply_dialect_contract`, spec §7.6):
   `old_implicit_casting=false` · `ieee_floating_point_ops=true` ·
   `scalar_subquery_error_on_multiple_rows=true` · **`errors_as_json=true`**.
   Se declaran **aunque coincidan con el default**, que es justo la lección de
   `SUPPORT_NESTED_NAMESPACES`: un default ajeno no puede gobernar nuestro contrato.
5. **`parse_duck_error` consume la estructura del motor** — `exception_type`,
   `error_subtype`, `position` y `candidates` («¿quisiste decir…?») — en vez de sacar
   el número de línea con una regex sobre el texto. *(Obligatorio, no opcional:
   activar `errors_as_json` cambia la forma del mensaje.)*

- **Gate:** ✅ `tests/test_m0_pin.py` **15/15** · suite completa **121/121** · el
  comando del Dockerfile verificado en local (manifiesto correcto, `avro` presente).
- **Borra:** la dependencia de egress en el arranque · la regex de extracción de línea.
6. **No-finitos en el sobre JSON.** Bug encontrado **por la verificación en vivo de
   M0**, no por los tests: `SELECT 1/0` devolvía **HTTP 200 con un cuerpo imparseable**
   — `json.dumps` de Python emite `Infinity`/`NaN` crudos y **`JSON.parse` los
   rechaza** (RFC 8259 no tiene no-finitos). Éxito aparente, dato inalcanzable: el
   peor tipo de fallo. Se serializan como **string** (`"Infinity"`, `"NaN"`), no como
   `null`, porque `null` confundiría un `inf` con un `NULL` real y borraría la
   evidencia de la única divergencia ANSI que publicamos. Es lo que hace la API REST
   de BigQuery y es coherente con cómo ya serializamos BIGINT/DECIMAL. **El camino
   Arrow no se toca**: Arrow sí representa no-finitos.

- **Verificado EN VIVO tras el despliegue:** contrato de dialecto activo (los 4
  ajustes) · `avro` presente y el arranque sin lanzar ⇒ el pin casa con el manifiesto ·
  errores estructurados con `error_type=Catalog`, `error_subtype=MISSING_ENTRY` y
  `position`. El reloj de ejecución no se pudo forzar en vivo (DuckDB resuelve
  `count(*) FROM range(…)` en ~18 s, por debajo del umbral) — su comportamiento lo
  fijan los tests unitarios.
- **Pendiente:** re-desplegar con el arreglo de no-finitos.

### M1 · Carbon SQL v0 — el contrato, y **medido** — ✅ **HECHO (2026-07-31)**
El documento que no existía: qué acepta Carbon SQL, en qué versión, con qué semántica.
**La matriz se GENERA ejecutando contra el motor real** — es la corrección al fallo que
originó todo esto (una matriz escrita a mano describiendo un motor muerto).

- **Entregables:** `scripts/duckdb/carbon-sql-conformance.ts` (68 sondas, 9 categorías)
  → `docs/warehouse-sql/carbon-sql-v0.md`, con fecha, versión de motor y de extensiones
  estampadas en cada ejecución. Matriz de escritura tras `--verbos` (tabla scratch en
  `main.test`, con limpieza).
- **Resultado de la 1ª medición: 63/68 conformes.**
- **Gate:** ✅ el doc es salida del harness · lleva la marca «ESTE DOCUMENTO SE GENERA».
- **Borra:** los avisos «SIN VERIFICAR» de `01-`/`02-`, que ahora **apuntan a la matriz
  medida** y quedan como material histórico.

#### Los cinco no-conformes — y sólo uno es del motor

El harness distingue en la propia tabla **quién** rechaza, porque confundirlo falsearía
la matriz: un ❌ del motor es un límite del dialecto; un ⚠️ de nuestra puerta es deuda
propia.

| Sintaxis | Quién rechaza | Qué significa |
|---|---|---|
| `UNPIVOT` · `PIVOT … IN (…)` | ⚠️ **nuestra puerta** | `classify_statement` los toma por ESCRITURA porque no empiezan por `SELECT`/`WITH`. **Son lecturas** (el parser del motor los tipa `SELECT`). Falso positivo del clasificador heurístico — el caso de estudio de por qué existe M2 |
| `RLIKE` | ❌ **el motor** | DuckDB no lo tiene (`syntax error at or near "RLIKE"`). La matriz vieja lo daba por ✅ porque el shim Spark→PG lo traducía a `~`; **al retirarse el shim se perdió y nadie se enteró**. Un hueco real de paridad Databricks, ahora visible |
| División por cero · no-finitos | ⏳ **despliegue pendiente** | el arreglo de serialización (M0) aún no está en la imagen; el harness lo detecta porque **trata un cuerpo JSON imparseable como fallo aunque el HTTP diga 200** |

> #### ✏️ Corrección a este hallazgo (hecha en M2)
>
> Aquí se escribió que `PIVOT` era «un falso positivo del clasificador». Al construir
> el oráculo se midió el tipo que le da el parser y resultó más fino: un **`PIVOT`
> dinámico** (sin `IN`) se tipa **`['CREATE','SELECT']`** — el motor materializa los
> valores distintos de la columna, así que **no es una lectura pura** y rechazarlo está
> bien. La heurística acertaba con él **por el motivo equivocado** (el primer keyword),
> y por eso rechazaba también el **`PIVOT` estático** (`… IN ('a','b') …`), que sí es
> una lectura. El falso positivo era el estático, no los dos.
>
> Se deja escrito porque es la misma lección de siempre: razonar produjo una conclusión
> plausible y equivocada; medir la corrigió.

**Lo que esto demuestra del método:** una matriz medida encuentra en su primera
ejecución tres cosas que una escrita a mano ocultaba durante semanas — una capacidad
perdida (`RLIKE`), un falso positivo de nuestro propio clasificador (`PIVOT`) y un bug
sin desplegar. Ninguna se habría visto redactando.

### M2 · Una sola llamada: parsear · resolver · ejecutar
*(funde los antiguos M2 «oráculo» y M3 «resolución por AST» — decisión ratificada §7.1
de la spec)*

**Por qué se fundieron.** El suelo de un salto Node→duck-server son **221 ms de
mediana**; una lectura real, 236 ms. El salto ES el coste. Un endpoint `/parse`
separado serían dos saltos (~450 ms) y duplicaría la latencia del editor. Parsear,
resolver y ejecutar en la misma llamada da lo mismo por el mismo precio que hoy.

**La forma.** Node manda: SQL lógico · **rebanada de catálogo ya autorizada**
(nombre → identidad física; `buildWarehouseCatalog` ya la construye entera) ·
**intención declarada** (`read` | `write` + destino). duck-server parsea con su propio
parser (`json_serialize_sql`), resuelve estructuralmente contra la rebanada, verifica
que la intención concuerda y ejecuta. **Lo que no está en la rebanada, no existe.**

Lo que esto compra, medido o por construcción:

| | |
|---|---|
| Divergencia parser↔ejecutor | **inexistente** — hay un solo DuckDB |
| Bypass write-as-read | **imposible**: `WITH…INSERT`, `EXPLAIN ANALYZE DELETE`, `ATTACH`, `COPY` los rechaza la gramática del motor, no una regex |
| Tabla no autorizada | **rechazo duro** — hoy un escáner puede no verla y dejarla pasar |
| Latencia | **igual que hoy** (un salto) |

- **M2a · sombra — ✅ HECHO (2026-07-31).** `app/sqlast.py`: el parser del motor como
  autoridad, vía `extract_statements` (el **tipo** que asigna el parser) más
  `json_serialize_sql`/`json_deserialize_sql` para descubrir y reescribir tablas.
  Cableado en `/query`: clasifica en paralelo, **LOGuea el diff y no decide**; un fallo
  suyo se traga (aún no manda). Corre por una **conexión dedicada a parsear** — mismo
  binario, luego la garantía intacta, pero sin competir por el lock del ejecutor.
  Distingue en el log las dos clases de discrepancia: *escritura-colada* (riesgo) y
  *lectura-rechazada* (capacidad perdida).
  **Tests: 43 nuevos, suite 164/164.** Cubren los bypasses históricos
  (`WITH…INSERT`, `EXPLAIN ANALYZE DELETE`, `ATTACH`, `COPY`, comentario anidado), las
  lecturas que la heurística rechazaba, el alcance **anidado** de las CTE —una
  referencia a CTE es un `BASE_TABLE` idéntico al de una tabla real— y el
  deny-by-default estructural: lo que no está en la rebanada autorizada no se reescribe
  y **se delata**.
- **M2a · la sombra es CONSULTABLE — `GET /shadow`.** Escribirla sólo en el log de
  Railway dejaba el gate fuera de alcance: no se podía preguntar desde una sonda, ni
  siquiera confirmar que la sombra corre. Ahora acumula en memoria y se pregunta:
  `total` · `discrepancias` · `tasa` · desglose en las **dos clases, que no son igual
  de graves** (`escritura_colada` = bypass write-as-read, RIESGO; `lectura_rechazada` =
  capacidad perdida) · hasta 25 SQL distintas de muestra. Volátil a propósito: es la
  cuenta del canary, no una auditoría.
- **M2a · la sombra se corrigió A SÍ MISMA (iteración sobre `main.test`).** Al ejercitar
  las tablas grandes salió `escritura_colada = 3` — la clase que señala un bypass. La
  muestra lo desmontó: era `SELECT … WHERE x RLIKE '.'`, sintaxis que DuckDB **no
  tiene**, así que el parser no la reconoce y falla cerrado a `write`. **No era un
  bypass: era SQL inválido.** Se añadió la tercera clase `no_parsea`, que se cuenta
  aparte y **no suma a `discrepancias`**. Sin esa separación, una sola query inválida
  habría bloqueado el gate para siempre.

### ⛔ CORRECCIÓN AL PLAN — el gate de M2b por tráfico NO PUEDE informar

**Lo levantó el owner, y estaba en lo cierto.** El razonamiento: sin más verbos jamás
habrá tráfico real lo bastante rico como para cerrar M2b. Al verificarlo resultó ser
más fuerte todavía.

**Qué reenvía la route del editor a duck-server**, medido en el código:

| Llega al motor | Muere antes |
|---|---|
| `SELECT` · `WITH` · `EXPLAIN` (lo que deja pasar `isReadOnly`) · `DELETE`/`MERGE` con destino resoluble | `SHOW` · `DESCRIBE` · `ALTER … RENAME` · `CREATE`/`DROP VIEW` — **los contesta la propia route** · `PIVOT` · `UNPIVOT` · `SUMMARIZE` · `PRAGMA` — los **rechaza `isReadOnly`** |

Y sobre ese subconjunto exacto **los dos clasificadores coinciden por construcción**:
la heurística no se equivoca con `SELECT`/`WITH`/`EXPLAIN` ni con `DELETE`/`MERGE`.
Luego la sombra, alimentada por usuarios reales, acumula **volumen sin información**, y
un gate de «N días con `escritura_colada` = 0» se satisface con ruido. **Todas** las
discrepancias observadas salieron de sondas golpeando duck-server directamente, por
detrás de la route.

**Segundo corolario, que también se nos había escapado:** flipar el clasificador de
duck-server **no recupera `PIVOT` para el usuario**, porque quien lo rechaza es la
route, aguas arriba. M2b tal como estaba escrito no habría cambiado nada visible.

#### El gate corregido

| | Antes (inservible) | Ahora |
|---|---|---|
| **Evidencia para flipar** | N días de tráfico con `escritura_colada` = 0 | **el diferencial en frío**: 101/101 el parser vs 98/101 la heurística, sobre 109 formas en la frontera, con verdad conocida |
| **Papel del canary** | producir la evidencia | **alarma de regresión DESPUÉS del flip** — para las formas que ningún corpus previó |
| **Alcance de M2b** | «duck-server decide con el parser» | **la ROUTE deja de pre-filtrar con su propia heurística** y delega en el parser. Sin eso, M2 no se nota |

**La lección:** un canary mide *representatividad*; no produce *adversariedad* ni
*diversidad*. Si la superficie estrecha el input antes de instrumentarlo, el
instrumento mide su propio filtro. Esperar más tráfico habría sido esperar a nada.

#### Las `lectura_rechazada` YA EXPLICADAS — no re-litigarlas al leer el canary

El gate de M2b pide que **todas** estén explicadas. Estas tres ya lo están, y van a
aparecer en `/shadow` durante toda la ventana:

| SQL | Por qué discrepa | Veredicto |
|---|---|---|
| `PIVOT … ON … IN (…) USING …` | la heurística mira el primer keyword; el parser lo tipa `SELECT` | **capacidad perdida real** — se recupera con M2b |
| `UNPIVOT … INTO NAME … VALUE …` | ídem | **capacidad perdida real** |
| `PRAGMA version` | el parser lo tipa `SELECT`; la heurística lo manda a `write` **a propósito** desde el arreglo de seguridad | **pérdida ACEPTADA** — el precio de cerrar `PRAGMA memory_limit='1B'`; hay `SELECT version()` |

Lo que hay que mirar en el canary es lo que **no** esté en esta tabla.

#### Lo medido al iterar sobre `main.test` (2026-07-31)

| | |
|---|---|
| **Verbos de escritura** | **7/7** contra Iceberg real: `CTAS` · `INSERT` · `UPDATE` · `DELETE` · `MERGE` · `ALTER … ADD COLUMN` · `ALTER … RENAME TO`. **Es la evidencia que le faltaba a M6**: la restricción a `DELETE`/`MERGE` no la impone el motor |
| **Lectura analítica** | 10/10 sobre las tablas de 99k-112k filas. Join de **5 tablas en 471 ms**; ventana con `QUALIFY` en 292 ms; lo más lento, ingresos por categoría (112k ⋈ 32k) en 3,7 s |
| **Modo estricto en prod** | `DUCK_REQUIRE_WRITE_TARGET` está **activo**: toda escritura debe declarar su destino fuera de banda. El deny-by-default de tenencia no es teórico |
| **Sombra** | 258 sentencias · **0 bypasses reales** · 8 `lectura_rechazada` (todas `PIVOT`/`UNPIVOT`) · 3 `no_parsea` (`RLIKE`) |
- **M2b · decide — ✅ HECHO (2026-07-31).**
  1. **duck-server: el parser DECIDE.** `/query` ya no clasifica con `is_read_only`;
     tipa la sentencia con la gramática que va a ejecutarla. La heurística **no se
     borra**: baja a **verificador que falla cerrado** — hace falta que **ambos** digan
     lectura. Dos opiniones discordantes sobre si algo escribe no se resuelven a favor
     de ejecutar. Y los papeles de la sombra se **invierten**: ahora anota cuánto se
     aparta la heurística de quien manda, para detectar una regresión del parser.
  2. **La route se queda con UNA heurística, y ya no manda.** Se retiró el segundo gate
     (`isReadOnly`, que exigía empezar por `SELECT`/`WITH`/`EXPLAIN`). `classifyForRouting`
     pasa de veredicto a **pista de enrutado**, y gana `PIVOT`/`UNPIVOT`/`SUMMARIZE`/
     `FROM`-primero. `isReadOnly` sobrevive en **un solo uso legítimo**: el cuerpo de
     una vista, que se expande a CTE y por tanto ha de ser sintácticamente un SELECT —
     más estrecho **a propósito**, documentado para que no se lea como incoherencia.

  **Por qué es seguro retirar el gate de Node.** Lo que impide una escritura ya no es un
  regex, es una cadena sin tercera vía:

  | Si `classifyForRouting` dice… | Entonces |
  |---|---|
  | `read` (aunque se equivoque) | `op='read'` → **`allowWrites:false`** → lo rechaza el parser del motor |
  | `write` | `runQuery` **exige** un `writeTarget` autorizado fuera de banda |

  Ninguna rama alcanza el motor con permiso de escritura sin destino declarado **y**
  autorizado. Fijado en `lib/compute/m2b-routing.test.ts` sobre el corpus adversarial.

  - **Gate:** ✅ diferencial en frío 101/101 · ✅ 183/183 pytest · ✅ 6/6 la invariante de
    enrutado · ✅ tsc 0 · ✅ `runquery-write` 26/26 · los 12 fallos de la suite Node
    amplia son **pre-existentes** (verificado apartando los cambios).
  - **Borra:** `isReadOnly` como gate de seguridad · `is_read_only` como decisor.
  - **Pendiente:** desplegar.

- **M2c · resolución ESTRUCTURAL — ✅ HECHA, en sombra (2026-07-31).** La otra mitad:
  dejar de sustituir nombres con expresiones regulares y resolverlos sobre el AST.
  - **duck-server** acepta `catalog_slice` —`{nombre lógico: identidad física}`, el
    mapa que la puerta **ya construye** y acaba de autorizar tabla por tabla— y
    resuelve con `DuckEngine.resolver`: descubre **todas** las tablas en el AST y las
    reescribe; **lo que no está en la rebanada no se reescribe y se DELATA**. En
    `enforce` eso es un 403; en `shadow` se compara con lo que mandó Node y se LOGuea.
  - **Node** manda la rebanada desde el adaptador del motor (`sliceDeCatalogo` sobre
    `req.catalog.entries`), sólo en lecturas y **en sombra**.
  - `_split3` respeta el esquema **multi-nivel** citado (`main.default` es UN nombre
    con un punto dentro): partir por puntos a ciegas es el fallo silencioso de la
    divergencia de cintura de F3 — no da error, apunta a otro sitio.
  - **Gate:** ✅ pytest 188/188 · ✅ vitest 251/251 en `lib/compute` + `lib/warehouse` ·
    ✅ tsc 0.
  - **⭐ Esta sombra SÍ informa** — a diferencia de la del clasificador. Aquella medía
    su propio filtro porque la route sólo dejaba pasar `SELECT`/`WITH`/`EXPLAIN`, donde
    ambos coinciden por construcción. Ésta compara **dos resoluciones de la misma query
    real**, así que **cada `SELECT` que alguien ejecute produce evidencia**.
  - **⚠️ Lo que encontró UNA sola lectura por la puerta (2026-07-31).** Antes de que
    hubiera tráfico, una única query de verificación destapó dos fallos — el segundo se
    habría desplegado y habría dado **403 sobre lecturas válidas** en `enforce`:

    | | |
    |---|---|
    | **Falso positivo de `sin_resolver`** | Node **pre-cualifica antes de enviar**, así que el AST ve identidades **físicas**; la rebanada mapea lógico→físico y un nombre físico nunca casaba una clave. Arreglado: una tabla ya física cuenta como resuelta **si está entre los valores autorizados** — y si es la de otro tenant, **se delata**, que es una comprobación que el escáner de texto no hacía |
    | **Diff cosmético** | `count(*)`→`count_star()`, comillas del identificador… el motor reimprime con su forma canónica. Arreglado comparando contra un **testigo** (la entrada pasada por la MISMA impresora) en vez de normalizar texto a mano: perseguir canonicalizaciones una a una deja falsos positivos que ensucian el gate |

    La lección de método: **verificar el instrumento antes de fiarse de sus datos.** Si
    hubiéramos dejado correr la sombra unos días, `sin_resolver` habría marcado el 100%
    del tráfico y habríamos concluido lo contrario de lo cierto.

  - **⭐ El diferencial en FRÍO de la resolución (2026-07-31).** Encuadre corregido por
    el owner, por segunda vez y con razón: la pregunta de M2c —¿el AST reproduce lo
    que hace el texto?— se contesta con **cobertura de formas**, no con días de
    tráfico. `services/duck-server/scripts/m2c_differential.py` compara las dos
    resoluciones sobre el MISMO SQL lógico y la MISMA rebanada, ambas pasadas por la
    impresora del motor para que lo cosmético no cuente.

    **35 formas · 34 idénticas · `sin_resolver` 0 · `sin_ast` 0.** Y la única
    diferencia resultó ser **el texto equivocándose, no el AST**:

    ```
    el usuario escribe →  SELECT 'animal_events' AS s, count(*) FROM animal_events
    le devuelve        →  s = 'lake."main.test"."ds_38b26211…"'
    ```

    La sustitución por texto **reescribe dentro de las cadenas literales**. Verificado
    en vivo: es un **bug de corrección de datos en producción**, y del peor tipo — no
    falla, miente. El AST no puede cometerlo: un literal es un nodo distinto de una
    referencia a tabla, así que la reescritura ni lo mira. Fijado como regresión.

    El script **no auto-juzga las diferencias**, y ésa es la lección: una diferencia
    significa una de dos cosas opuestas —se equivoca el AST (bloquea) o se equivoca el
    texto (es una razón PARA flipar)—. Bloquea sólo ante `sin_resolver`/`sin_ast`, que
    sí son inequívocos.

  - **✅ FLIP a `enforce` HECHO (2026-07-31).** El motor resuelve; lo que no está en la
    rebanada es un 403. `duck-plan` **deja de sustituir texto** y el SQL sale con los
    nombres lógicos intactos.
    - **`pre-qualify.ts` BORRADO** (y su test). Era la sustitución, o sea el bug.
    - Los 8 tests que fijaban la sustitución **no se debilitaron: se mudaron**. El
      invariante ya no es «el nombre quedó reemplazado» sino «la tabla quedó
      **descubierta y autorizada**» (`plan.baseTables`), que es lo que consume la
      gobernanza. Y los títulos que mentían, corregidos.
    - **Gate:** ✅ pytest 197/197 · ✅ vitest 244/244 · ✅ tsc 0.

  - **⚠️ `sql-parse.ts` NO se puede borrar — el plan prometía de más.** Node necesita
    saber **qué tablas toca la query ANTES de enviarla**, para autorizarlas; el
    descubrimiento no puede vivir en el motor porque la autorización ocurre aguas
    arriba. Lo que se ha ido es la **sustitución**; lo que se queda es el
    **descubrimiento**, y es un papel legítimo, no deuda. Queda documentado en la
    cabecera de `duck-plan.ts` para que nadie lo lea como un olvido.

  - **✅ VERIFICADO EN `enforce` CONTRA PRODUCCIÓN (2026-07-31).**
    ```
    SELECT 'animal_events' AS etiqueta, count(*) FROM animal_events
       →  {"etiqueta":"animal_events","n":"4"}      ← antes devolvía la FQN física
    ```
    Y las formas variadas siguen verdes: join de dos tablas (99.441), CTE + tabla,
    ventana, coordenada cualificada. `sin_resolver 0 · sin_ast 0 · cobertura_ast 1`.

    > ⚠️ **En `enforce`, `difieren` cambia de significado.** Ya no es «discrepan dos
    > resoluciones» sino «el AST hizo trabajo» — Node manda el SQL lógico, así que el
    > resuelto difiere por definición. Lo que sigue significando lo mismo, y es lo que
    > hay que vigilar, es **`sin_resolver`** (sería un 403) y **`sin_ast`** (cobertura).

  - **⇒ M2 CERRADO** con el alcance real: una sola autoridad sintáctica (el parser del
    motor), resolución estructural, y borrado lo que sí sobraba. La promesa de borrar
    `sql-parse.ts` era incorrecta y queda corregida aquí en vez de arrastrada.
- **Gate:** ventana de sombra sin discrepancias inexplicadas · **el corpus red-team de
  `test_redteam.py` pasa entero** · **paridad diferencial** sobre el corpus real de
  queries (`f3-equivalence`, `f1-differential-parity`) · el `EXPLAIN` se pela antes
  (caso cerrado y conocido).
- **Borra:** `sql-parse.ts` y `pre-qualify.ts` **completos** · `classifyForRouting` ·
  `qualifyWriteTarget` · `extractDmlTarget` · `isReadOnly` (route) ·
  `classify_statement`/`is_read_only` como **autoridad** (siguen como verificador que
  falla cerrado). `duck-plan.ts` se reescribe sobre AST.
- **NO borra:** `extract_write_target` / `write_target_matches` (cerrojo de tenencia,
  F4.2) ni `safe_namespace` / `safe_table_fqn` (anti-inyección, H4).

### M3 · La gramática de catálogo — cerrada, declarada, nuestra

> ⚙️ **APPROACH COMPLETO: [carbon-sql-m3-approach.md](carbon-sql-m3-approach.md)**
> (2026-08-01) — cotejo con Spark/Unity Catalog/Snowflake/Trino/Cloudflare, el
> diferencial **en frío** de los 15 reconocedores (**14 formas · 11 defectos**, siete de
> ellos la misma causa: no saben qué es un literal) y las fases con sus gates.
>
> ⚠️ **Y cambia la naturaleza del milestone.** M3 estaba escrito como limpieza; medido,
> es la milestone que **cierra el plano de metadata**. Dos agujeros **vivos**, los dos
> medidos contra producción:
> - **H·A** — el path `information_schema` **ejecuta el SQL del usuario contra el
>   Postgres de Index** (rol `postgres`); el guard sólo mira posiciones de tabla, así
>   que una función en la proyección (`query_to_xml`) lee cualquier tabla.
> - **H·B** — los constructos de catálogo del motor **no son `BASE_TABLE`**, así que
>   atraviesan `resolve_mode=enforce`: una lectura legítima con `(SHOW ALL TABLES)`
>   dentro enumera **las 144 tablas del lago**, de todos los workspaces.
>
> Requieren sesión autenticada (`proxy.ts`/Clerk), luego es **escalada entre tenants**,
> no acceso anónimo. El dato ajeno sigue protegido; la **metadata** no.
>
> ✅ **F1 CERRADO (2026-08-01) — los dos, con test de regresión cada uno.** La route ya
> no ejecuta SQL contra Postgres (nace `lib/warehouse/catalog-sql/`: tokenizador +
> gramática declarada + evaluador puro) y el motor delata los constructos de catálogo
> (`sqlast.refs_de_catalogo`; en `enforce` es un 403). pytest 206/206 · vitest 275/275 ·
> tsc 0. **H·B verificado en producción** tras desplegar duck-server: la petición que
> devolvía las 144 tablas da 403, y `SUMMARIZE`/`DESCRIBE` siguen en 200.
>
> ✅ **F0 CERRADO (2026-08-01) — la matriz de catálogo SE GENERA.** 42 formas en frío
> (`scripts/duckdb/carbon-sql-catalog-conformance.ts` → `docs/warehouse-sql/carbon-sql-catalog-v1.md`)
> con trinquete `npm run check:catalog-sql`: **31 conformes · 11 defectos**, los
> conocidos y ninguno nuevo. Para que existiera, los 10 reconocedores salieron de la
> route —**verbatim, sin arreglar ninguno**— a `catalog-sql/legacy-recognizers.ts`:
> privados de un módulo de Next **no eran medibles sin copiarlos**, y un instrumento que
> mide una copia no mide el sistema. La route: **1113 → 986 líneas**.
>
> ✅ **v1.1 · `information_schema` pasa de 1 relación a 4** (`columns` · `tables` ·
> `views` · `schemata`) — cierra la brecha nº2 del cotejo de cierre (§14/§15 del
> approach): **lo que enseña un `SHOW` ahora se puede consultar** con `WHERE`,
> `ORDER BY` y `count(*)`, que es la lección de Snowflake (`RESULT_SCAN`) y Unity
> Catalog. No costó una consulta más —son proyecciones de la lectura única de F4a— y
> cada relación **valida contra SUS columnas**. Verificado contra datos reales.
> Matriz **64/64** · vitest 317/317.
>
> ✅ **F5 CERRADO (2026-08-01) — la superficie se PUBLICA, y se genera.** El doc de
> catálogo pasa a publicar el contrato derivado de `GRAMATICA`: los 11 comandos con su
> **esquema de salida** y su `desde:`, **los límites con el sitio del código donde
> viven**, y **lo que NO está en v1 con su motivo**. Dos correcciones al publicar: el
> tope que se publica es el del código (**5.000**, no los 10.000 que proponía el
> approach), y `TOPE_OBJETOS` se muda a `grammar.ts` porque el harness que publica la
> superficie **tiene que leerlo sin abrir una conexión** — se vio al ejecutarlo. Y el
> gate se corrige: **no se sella versión de motor**, porque esta gramática no lo toca.
>
> ✅ **F4a CERRADO (2026-08-01) — una lectura de Index, y `SHOW` y `FROM` ya no pueden
> divergir.** Quedaba el mismo pecado que M2 erradicó de los parsers, un piso más
> arriba: **dos lecturas de `datasets`** para la misma pregunta, con distinto tope
> (`.limit(500)` vs ninguno) y distinto orden — con más de 500 objetos, `SHOW TABLES`
> enseñaba tablas que `FROM` no resolvía. `relations.ts` deja UNA y deriva de ella el
> catálogo y las relaciones; el tope pasa a ser **uno y declarado**. Medido con 600
> objetos sintéticos y contra la BD real (106 = 106, **0 divergencias**). **F4b**
> (`information_schema` joinable) **diferido a M5 con el mecanismo medido**: M5
> reconstruye `information_schema` entero, así que montar hoy el transporte al motor es
> construir para un contrato que cambia.
>
> ✅ **F3 CERRADO (2026-08-01) — la gramática se DECLARA como datos.** `grammar.ts`:
> **10 comandos** con su forma, sus parámetros, su **`output`** y su `desde:` (crecer
> exige versión nueva), reconocidos por UN matcher genérico. Los seis defectos que
> quedaban no eran de sintaxis: eran **decisiones de contrato** sin tomar, y tomarlas es
> el entregable — `DESCRIBE <query>`, multi-sentencia, `SHOW ALL TABLES`, `IN a.b.c` y
> la lista de columnas de `CREATE VIEW` pasan a **rechazo declarado con su motivo**, y
> **`SHOW COLUMNS` entra en v1** (paridad Databricks; antes caía al motor). La frontera
> es **estrecha a propósito**: `ALTER TABLE … ADD COLUMN`, `CREATE TABLE … AS SELECT` y
> `DROP TABLE` NO son nuestros. **Matriz 60/60, cero defectos**, con **18 sondas
> adversariales** añadidas al cerrarla porque 42/42 sin preguntas difíciles no prueba
> nada. La route: **1148 → 439 líneas** (los handlers se van con la gramática). ⚠️ El
> gate «<300 líneas» del plan era irreal y queda corregido: la route también es el modo
> external y la orquestación HTTP.
>
> ✅ **F2 CERRADO (2026-08-01) — el tokenizador entra, y caen CINCO defectos de golpe**
> (nº1, nº2, nº9, nº10 y el `?` del glob): eran la misma causa, así que no se
> arreglaron uno a uno — se les cambió el suelo. **La matriz va por 36/42.** Lo que más
> importa no es de catálogo: `stripSqlComments` corría sobre **toda query interna**, así
> que una lectura con `--` o `/*` dentro de un literal llegaba **mutilada** al motor
> (`… code = 'A--B'` → `… code = 'A`). Vitest 302/302 · pytest 206/206 · tsc 0.

Hoy son **15 funciones de regex dispersas en una route de 1148 líneas, con cero
tests**. Pasa a ser una gramática **declarada como datos** (comandos, formas,
parámetros, **y esquema de salida**), con un reconocedor único y versionado. Aquí es
donde Carbon SQL *es* propio — y la forma la valida Spark: un comando de catálogo es un
`RunnableCommand` con `output` declarado que contesta el catálogo, **no el motor**.

- **Entregable:** la gramática (≈6 comandos: `SHOW`, `DESCRIBE`, `ALTER TABLE …
  RENAME`, `CREATE VIEW`, `DROP VIEW`, `information_schema`) + su reconocedor + un
  test por forma.
- **Decisión que cierra aquí:** **se congela** (§7.4 de la spec). Crecer exige decisión
  explícita y versión nueva del contrato, no un `if` más.
- **Gate:** la route baja de 1126 a <300 líneas · cada comando con test · ningún
  reconocedor de catálogo fuera del módulo.
- **Borra:** las 15 funciones listadas en §1.

### M4 · Vistas con dialecto — adoptar la forma del Iceberg View Spec

> ⚙️ **APPROACH: [carbon-sql-m4-approach.md](carbon-sql-m4-approach.md)** (2026-08-01),
> con el censo medido y el estado del arte. **Tres correcciones al plan:**
> 1. **El backfill es UNA fila** — hay **1 vista en todo el sistema**. M4 pasa de «el
>    caro por el backfill» a **el más barato que queda**, y la ventana se cierra sola.
> 2. **Falta una decisión que el plan no contemplaba: ¿DEFINER o INVOKER?** Trino,
>    Databricks y Postgres resuelven la vista con los permisos de **su dueño**; nosotros
>    somos **INVOKER por accidente** (la vista se expande a CTE y la resuelve la rebanada
>    del LECTOR). Una vista DEFINER es gobernanza; una INVOKER es azúcar. Hay que
>    elegirlo **antes de M5**.
> 3. **El destino ya existe**: Lakekeeper implementa la spec REST completa **incluidas
>    las vistas** (con undrop). «Cuando migren algún día» era futuro; es una decisión.
>
> Estado medido: **0 de 5 campos del spec**, cuerpo **sin cualificar**
> (`from bronze_order_items`), `iceberg_namespace` NULL, y `CREATE OR REPLACE`
> **machaca sin dejar rastro**.
- **Entregable:** en Index, `dialect` (req.) · `default_catalog` (opt.) ·
  `default_namespace` (req., **lista de niveles**) · `schema_id` · `version_id`
  inmutable. El cuerpo se persiste **cualificado**.
- **Backfill:** las vistas existentes se re-cualifican con el namespace que tuvieran al
  crearse; **las que no resuelvan se MARCAN, no se adivinan**.
- **Gate:** cero vistas sin dialecto · un `CREATE OR REPLACE` crea versión, no machaca.
- **Borra:** `view_definition` como cadena desnuda.

### M5 · `information_schema` y `SHOW`/`DESCRIBE` 100% desde Index

> ⚙️ **APPROACH COMPLETO: [carbon-sql-m5-approach.md](carbon-sql-m5-approach.md)**
> (2026-08-01) — la doctrina de Unity Catalog leída en su manual, tres censos en vivo y
> las fases N0–N5 con sus gates.
>
> ⚠️ **Y cambia la naturaleza del milestone, otra vez.** M5 estaba escrito como higiene.
> Medido, **una de sus tres premisas es falsa y otra es una indisponibilidad viva**:
>
> | | Lo que el plan suponía | Lo medido |
> |---|---|---|
> | cortar `duckColumns` | higiene arquitectónica | ⛔ **`information_schema.columns` retiene 65,7 s el ÚNICO lock del motor** — `columns_for` hace un `LIMIT 0` por tabla (92 tablas × ~713 ms) sobre el mismo `threading.Lock` que serializa TODAS las queries. Cualquier usuario autenticado deja el motor sin servicio más de un minuto, a todos los tenants |
> | filtrar por privilegios | «cambia lo que la gente ve» — el motivo por el que M3 lo aplazó | ✅ **delta = 0 objetos** (1 workspace · 1 creador · 106 objetos). Hoy es gratis; cada creador nuevo lo encarece |
> | «Index puede contestar» | quizá una copia rancia | ⚠️ **deriva estructural 0** (los nombres coinciden al 100 %) y **deriva de VOCABULARIO 50/50**: `STRING→VARCHAR`, `LONG→BIGINT`, `TIMESTAMP→TIMESTAMP WITH TIME ZONE`. No es un bug de datos: **no hay vocabulario decidido** |
>
> **Y lo que compra ese minuto, Databricks lo publica como NULL:**
> `character_maximum_length` es *«Always NULL, reserved for future use»* en UC —y el
> motor lo devuelve `null` en las 830 columnas—, mientras `numeric_precision`/`scale`
> son **función pura del tipo**. Ni un dato de los 65 s es irreducible.
>
> **La lección nueva, y viene del manual de UC: `BROWSE` — ver NO es leer.** Es un
> privilegio propio (*«discover objects, view their metadata … without needing USE
> CATALOG or USE SCHEMA»*). Hoy los confundimos, y es exactamente la distinción que hace
> falta cuando el filtro sube de dueño a workspace: al ver más objetos, hay que poder
> ver **sin** poder leer. Por eso M5 entrega **dos** predicados, no un `.eq()` cambiado.
>
> **Frontera que resuelve la cola de M4 sin romper el gate:** *al motor se le pregunta
> al **escribir**, una vez, y lo que dice se persiste; nunca al **leer***. Es lo que hace
> el Iceberg View Spec con el `schema-id`.
>
> ### ✅ N1 CERRADO (2026-08-01) — el motor, fuera del camino de lectura
>
> ```
> information_schema.columns   65.656 ms  ⇒  222 ms   (×296)
> columnas perdidas                                0
> tipos que NO describen la tabla física       0 / 630
> ```
>
> **Y no publica una copia: reproduce una derivación que ya ocurrió.** La traducción no
> se inventó — `resolveIcebergType` (`lib/types/iceberg-types.ts`) es la **misma función
> que el worker aplicó antes de que se creara la tabla física**, así que el token Iceberg
> que devuelve *es* el del lago. Por eso el contraste da 630/630 y no «casi todas»; y por
> eso la precisión de los `DECIMAL` sale exacta (el writer manda **todo** decimal a
> `decimal(38,9)`).
>
> Se declaran tres cosas en la superficie generada: el **vocabulario** (nombres
> Databricks), `character_maximum_length` **NULL por contrato**, y que `numeric_scale` de
> `FLOAT`/`DOUBLE` es **NULL** (Databricks y ANSI) aunque DuckDB devuelva `0` — 11
> columnas, publicadas como divergencia.
>
> ⚠️ **Dos correcciones al plan, hechas al ejecutar:** (1) el endpoint `/columns` **no se
> borra** — este mismo plan promete un trinquete de deriva y esa era su única verdad de
> referencia; se saca de producción (`metadata-client.ts` borrado, el cuerpo va al
> harness) y su tope baja de **200 a 10** tablas, que ya no puede tumbar el servicio.
> (2) `DESCRIBE` y `SHOW COLUMNS` publicaban el tipo **crudo** mientras la relación
> publicaba el canónico: dos piezas que debían coincidir, unificadas.
>
> 🔁 **El gate falló antes de acertar, por cuarta vez en este pilar.** Señalaba
> `bronze_customers.customer_id` como tipo equivocado; el error era suyo — hay **dos**
> `bronze_customers` (el hallazgo de M4) y el instrumento indexaba sin la coordenada, así
> que comparaba una tabla contra el esquema de la otra.
>
> ### ✅ N2 CERRADO (2026-08-01) — el sujeto, y no era «cambiar un `.eq()`»
>
> N2 estaba escrito como *«subir el filtro de `created_by` a workspace»*. Al abrir la
> route apareció que **el filtro no era una frontera: era un parámetro**.
>
> ```
> route.ts   const { userId } = body;               ← el sujeto, del CUERPO
> route.ts   grep de auth/clerk/requireWorkspace →  0
> ```
>
> La route **no tenía ni una llamada de autenticación**. Clerk garantiza que haya *una*
> sesión; la identidad con la que se construía el catálogo la escribía el cliente. Y ese
> catálogo no gobierna sólo metadata —como H·A/H·B de M3—: gobierna la **resolución de
> `FROM`**, o sea el dato. `runQuery` valida tenencia **entre las tablas**, no que quien
> pregunta pertenezca al workspace — porque hasta N2 no había un «quien pregunta» que no
> viniera del body.
>
> Y un segundo desajuste, de corrección: la unicidad de nombre se comprobaba contra
> `created_by` mientras el índice de la BD es `(workspace_id, schema_id, lower(name))`.
> **Tres ámbitos para la misma pregunta.**
>
> Lo entregado: `PrincipalWarehouse {userId, workspaceId}` derivado de la **sesión**;
> **autoría y tenencia separadas** (`userId` sólo estampa, nunca filtra); `runQuery`
> **exige** el workspace y además comprueba que el de las tablas es el del principal —
> cierto por construcción tras N2, y por eso mismo se comprueba; y el `userId` del cuerpo
> se **contrasta**, con **403 `principal_mismatch`** si no casa.
>
> **Gate:** delta en vivo **re-medido** (0 ganados · 0 perdidos) · la función de
> producción devuelve **el mismo universo exacto** (630 filas, 92 tablas) · 6 sondas con
> **dos principales**, incluida la que un test ingenuo no coge —**dos objetos que se
> llaman igual en workspaces distintos**, donde sin filtro B resolvería el de A y leería
> otro tenant **sin error**— y verificadas en la dirección de fallo · vitest **369/369**.
>
> **Lo que N2 no hace:** el rol no se mira. Un `viewer` y un `owner` ven lo mismo — que
> es correcto para *ver* y está por decidir para *leer*. Eso es **N3**.
>
> ### ✅ N3 CERRADO (2026-08-01) — ver ≠ leer, con un caso REAL
>
> El approach se había puesto el riesgo por escrito: *«se queda en dos funciones que
> devuelven lo mismo»*. Medido antes de escribir nada: **14 de 106 objetos se VEN y no
> se pueden LEER** — filas de catálogo heredadas del plano PG demolido, sin tabla
> detrás. Y de los 14, **uno es la única vista del sistema, que SÍ es legible** (una
> vista no necesita coordenada física): mirar sólo el namespace se la habría llevado por
> delante.
>
> **El «antes», medido en vivo** — el usuario teclea un nombre lógico y recibe una
> identidad física que nunca escribió, más un «did you mean» de otra tabla:
> ```
> → Table with name ds_b60865d3… does not exist! Did you mean "ds_51685d44…"?
> ```
> **El «después»:** `reason = not-readable` · *«existe en tu Warehouse pero no tiene
> datos materializados»*.
>
> La forma: el objeto **se registra marcado, no se esconde** —esconderlo daría «no
> existe», que es falso y peor mensaje—, el plan lo rechaza con `unreadableToken`, y
> Junction lo tipa como **`not-readable`**, un motivo nuevo que NO se colapsa en
> `unresolved-table`. El motivo cruza el cuerpo de una vista: una vista sobre una tabla
> sin materializar no es «una vista rota».
>
> ⚠️ **La elevación de DEFINER NO se activa, y ahora con el motivo medido.** Elevar es
> leer a través de la vista algo que no puedes leer directamente; tras N2 eso sólo pasa
> si la atadura apunta a otro workspace —que es tenencia, no privilegio, y debe seguir
> fallando—, y lo único que niega una lectura dentro del workspace es que no haya datos,
> que ninguna elevación conjura. **No hay a quién elevar** mientras no existan grants por
> objeto. Queda escrito en el sitio donde se notaría.
>
> **Gate:** 10 sondas · vitest **379/379** · el gate de N1 verde otra vez (630 filas, 0
> perdidas) · matriz 64/64 · tsc 0.
>
> ### ✅ N4 CERRADO (2026-08-01) — y destapó que NINGUNA VISTA SE PODÍA LEER
>
> El hueco de metadata era **una fila**: 92 tablas legibles con columnas, 13 sin
> materializar sin ellas (correcto, N3 las marca) y **la vista sin esquema de salida**.
> O sea, la cola que M4 mandó aquí. La desbloquea una frontera declarada: **al motor se
> le pregunta al ESCRIBIR, una vez, y se persiste; nunca al LEER** — que es literalmente
> lo que hace el Iceberg View Spec con el `schema-id`. Migración `20261264` (aditiva,
> **auto-verificada**), el esquema sellado con la versión, y el `schema-id` **se comparte
> cuando la salida no cambia**: un `CREATE OR REPLACE` que sólo toca el `WHERE` no
> invalida a un consumidor pineado. El backfill **crea versión** (el trigger de M4
> prohíbe el UPDATE): la vista quedó en **v3 · 17 columnas** y `information_schema.columns`
> pasó de 630 a **647 filas**.
>
> ⛔ **Y al pedirle al motor la forma del cuerpo saltó lo importante:**
> `SELECT * FROM gold_order_risk_episodes` → **403 en producción**. La única vista del
> sistema no se podía consultar. **Tres hipótesis fueron falsas antes de acertar** (el
> plan estaba bien; el resolutor del repo resolvía en frío; el desplegado sí maneja CTEs
> anidadas —y devolvía 200 con el SQL exacto—). Lo que quedaba era mirar qué manda
> Junction, y ahí estaba: en `enforce` se resolvía **`logical_sql`**, donde la vista
> aparece por su NOMBRE — y el nombre de una vista nunca está en la rebanada, porque la
> rebanada son sus tablas base. Peor como gobernanza: resolver el lógico dejaba **las
> tablas de dentro del cuerpo sin comprobar**, que es justo lo que la rebanada existe
> para comprobar. Arreglado: en enforce se resuelve **el SQL que se ejecuta**;
> `logical_sql` conserva su papel en sombra. 5 tests de regresión.
>
> ### ✅ N5 CERRADO (2026-08-01) — `information_schema` cruzable, por una vía más barata
>
> M3 §12 había medido el mecanismo: inyectar la relación en el `cte_map` del AST y tocar
> `_split3`. Tras N4 **ya no hace falta ninguna de las dos**: `buildDuckReadPlan` sabe
> anteponer CTEs (es como expande una vista), `mergeViewCtes` sabe fundirlas con el
> `WITH` del usuario, y el motor gobierna el SQL que ejecuta, donde una CTE es una CTE.
> **Una relación de metadata es, para el plan, una vista de cuerpo literal** — cero
> código nuevo en el motor.
>
> **Gate: ✅ 5/5 EN VIVO tras desplegar** (`f4649a8`) — joins entre relaciones, agregados
> libres (lo que el evaluador cerrado no hace), un `WITH` del usuario, el cruce con una
> tabla REAL, y la lectura normal intacta. Literal medido: **86 KB**; tope declarado
> 20.000 filas.
>
> ### ✅ DESPLIEGUE VERIFICADO (2026-08-01) — por COMPORTAMIENTO, no por `/health`
>
> *«Un health-check dice que el proceso vive; sólo un e2e que ejerza el camino dice que
> el camino existe.»* La sonda del despliegue fue **leer la vista**, que era lo que
> estaba roto:
>
> | | Antes | Después |
> |---|---|---|
> | `SELECT * FROM gold_order_risk_episodes` | **403** `tabla_no_autorizada` | ✅ **17 columnas** |
> | N5 · `information_schema` ⋈ tabla real | ❌ | ✅ |
> | N1 · `information_schema.columns` | 65.656 ms | ✅ **408 ms** · 0 perdidas · 630/630 tipos |
>
> ⚠️ Y una precisión que no hay que confundir: `/columns` pasa a tardar 9,2 s con 92
> tablas, **y no es por el tope** — el motor ya tiene esas tablas cargadas en el proceso,
> así que no vuelve a pagar el coste *lazy*. Los 65 s eran el coste **en frío**, que es
> el caso de un usuario que consulta por primera vez.
>
> ⚠️ **Un hueco que N5 abría, cerrado en el mismo commit:** una lectura sólo-metadata
> llega con la rebanada vacía, y duck-server hacía `if body.catalog_slice:` — falso con
> `{}` en Python, así que **se saltaba el resolutor entero**. Pasa a `is not None`: una
> rebanada vacía significa «nada autorizado», no «no compruebes».

El patrón Unity Catalog: lo sirve el catálogo, por catálogo, **filtrado por
privilegios** — porque el motor no sabe quién pregunta.
- **Gate:** ninguna llamada al motor en el camino de **lectura** de metadata · el
  filtrado por privilegios tiene test **con dos principales de verdad conocida**.
- **Borra:** `duckColumns` · `metadata-client.ts` · `/columns` y `columns_for` de
  duck-server · el filtro por `created_by` como tenencia.

### M6 · Publicar la superficie y re-medir los verbos — ✅ **HECHO (2026-08-01)**

> **La matriz se GENERA, en DOS planos: [carbon-sql-verbos.md](../warehouse-sql/carbon-sql-verbos.md)**
> (`scripts/duckdb/m6-verb-matrix.ts`). Medir sólo el motor —como hizo M1— no contesta
> la pregunta de M6: **un verbo que el motor ejecuta pero que la puerta rechaza no
> existe para el usuario**. Así que se mide el motor Y la puerta, y **se anota qué gate
> responde primero**, sin colapsar los motivos (`verb-not-allowed` ≠ `write-not-enabled`
> ≠ `unresolved-table`): colapsarlos mediría el filtro y no el verbo.
>
> ### ⭐ Lo que enseñó, y no era lo que esperábamos: **el verbo no es el eje**
>
> | Verbo | Motor | Puerta | Qué decide de verdad |
> |---|---|---|---|
> | `DELETE` · `MERGE` | ✅ | **PASA** | — |
> | **`UPDATE`** | ✅ | *«Update on a sorted iceberg table is not supported yet»* | **la TABLA**: el guard del SortOrder sobre `__row_index` **sigue vivo en el corpus existente**. Funciona en una tabla creada limpia |
> | **`INSERT`** | ✅ | fuera | **la FORMA**: su `SELECT … FROM …` no se resuelve — el write-path cualifica el DESTINO pero no lo que LEE |
> | `CTAS` | ✅ | `unresolved-table` | nacer es un acto del catálogo, no un DML |
> | `ALTER …` | ✅ | no se enruta | evolución de ESQUEMA (o del OBJETO, que es M3) |
>
> **`DML_VERBS_PERMITIDOS` = `DELETE` · `MERGE` · `UPDATE`.** Se admite `UPDATE` porque
> bloquearlo castigaría a las tablas nuevas por el pasado de las viejas, y el error del
> motor es cierto y accionable. `INSERT` **no entra, y no por el verbo** — entra cuando
> la escritura tenga resolución de nombres. **Ninguna exclusión dice ya «pendiente de
> re-medir»: cada una tiene su motivo, y el motivo está medido.**
>
> ### ⭐⭐ Y M6 le da a M7 el beneficio que le faltaba
>
> M7 era *«el único cuyo beneficio aún no está probado»*. Ya lo está: **sin jubilar la
> identidad sintética no hay `UPDATE`** sobre las tablas que ya tenemos. Deja de ser una
> mejora teórica y pasa a ser una capacidad bloqueada, medida y con el mensaje del motor
> como prueba.
>
> ### Dos notas de método
>
> 1. **Las sondas de la puerta eran no-op por construcción (`WHERE 1 = 0`) — y menos
>    mal:** `DELETE` y `MERGE` **se ejecutaron de verdad** (ese dataset tiene el canary
>    flipeado). `row_count` intacto en 4; sí quedaron dos filas de ledger. Si las sondas
>    hubieran sido «normales», la medición habría modificado datos.
> 2. **El instrumento falló antes de acertar, otra vez.** La primera pasada dio `ALTER
>    RENAME` ❌ en el motor. Era la sonda: mandaba el destino CUALIFICADO y DuckDB lo
>    quiere PELADO. Con la forma correcta, 200. Verificado con las dos antes de creérselo.

#### El enunciado original
- **Entregable:** los límites de Carbon SQL publicados (como hace Cloudflare con R2
  SQL) + la matriz de verbos **re-medida** contra el motor actual.
- **Gate:** si la medición lo permite, `DML_VERBS_PERMITIDOS` se amplía **por
  evidencia**; si no, la restricción se documenta **con su motivo real**. Lo que no
  sobrevive es el estado actual: una restricción cuyo propio código dice que el motivo
  ya no existe.
- **Borra:** el resto no medido.

### M7 · Format-version 3 — jubilar la identidad sintética *(a evaluar, no comprometido)*
Nuestras tablas son **v2**, así que `_row_id` existe en el motor pero llega `null`.
Iceberg v3 trae **row lineage nativo**; DuckDB 1.5.3+ y Snowflake ya soportan v3.

- **Pregunta a responder ANTES de comprometer nada:** ¿el `_row_id` de v3 sirve para
  nuestra **paginación keyset**, que hoy depende de que `__row_index` sea monótono? Si
  no ordena igual, esto no es un reemplazo: es otra cosa.
- **Entregable de la evaluación:** una tabla v3 en `main.test`, escrita por el writer y
  leída por el motor, midiendo identidad, orden y visibilidad de deletes.
- **Riesgo:** toca el escritor (`writer.py`), la paginación, la resolución
  `objects.dataset_row_id` y toda tabla existente. **Es el milestone más caro del plan
  y el único cuyo beneficio aún no está probado.**
- **Si sale que no:** se documenta por qué la identidad sintética se queda, y deja de
  ser deuda para pasar a ser una decisión.

### Diferido · Substrait
Cuando haya un segundo motor, el plan viaja como IR y el dialecto deja de ser el
contrato de portabilidad. **No antes**: hoy sería complejidad sin consumidor.

---

## 4 · Orden, y por qué

```
M0 pinear ──▶ M1 contrato ──▶ M2 una sola llamada ──▶ M3 gramática de catálogo
  (base)        (mide)        (parse+resuelve+ejecuta)      (lo propio)
                                        │
                          M4 vistas ◀───┤  (necesitan la resolución para cualificar)
                          M5 metadata ◀─┘
                                        │
                                   M6 publicar        M7 format-v3 (a evaluar)
```

- **M0 antes que nada:** sin pineado, «un solo parser» es falso.
- **M1 antes que M2:** hay que saber qué se promete antes de cambiar quién lo decide.
- **M3 después de M2:** la gramática de catálogo se diseña sabiendo qué queda fuera.
- **M4/M5 dependen de M2:** cualificar vistas y servir metadata necesitan la resolución.

---

## 5 · Riesgos

| Riesgo | Mitigación |
|---|---|
| El oráculo rechaza SQL que hoy funciona (`EXPLAIN` y similares) | M2a en sombra: se descubre **antes** de decidir, con datos |
| La reescritura por AST cambia semántica sutilmente | paridad diferencial sobre corpus real como gate de M3 |
| `/parse` añade un salto de red por query | medir en M2a; si duele, cachear por hash de SQL — **nunca** mover el parser fuera del ejecutor |
| El backfill de vistas resuelve mal | marcar, no adivinar; una vista sin resolver es un fallo visible |
| M4 se convierte en un dialecto por acumulación | la gramática se **congela** en M4; crecer exige versión nueva |
| Deriva de versión del motor | M0, y CI que falla ante deriva |

---

## 6 · Definición de Hecho (aplica a todos)

Un milestone está terminado cuando:

1. el sustituto está vivo **y** el sustituido **no existe en el repo**;
2. su gate está verde **medido**, no argumentado;
3. los docs que describían el comportamiento viejo están actualizados en el mismo
   commit — no en «una pasada de limpieza» posterior;
4. lo que quedó fuera de alcance está **escrito**, no recordado.

> El punto 3 no es burocracia. Este plan nace en parte de que
> `docs/warehouse-sql/engine.md` describió durante semanas un motor que ya no existía.
