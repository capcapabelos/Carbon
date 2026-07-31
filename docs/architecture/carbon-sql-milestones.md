# Carbon SQL · Approach por milestones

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
| `lib/warehouse/query/sql-parse.ts` (308 L) | `extractTableNames` · `rewriteDottedFromRefs` · `extractCteNames` · `scanTableRefs` · `extractExplainPrefix` · `extractDmlTarget` · `ALLOWED_TABLE_FUNCTIONS` | **BORRAR** (M2) — lo sustituye el pase sobre el AST |
| `lib/warehouse/query/pre-qualify.ts` (61 L) | `preQualifyForDuck` · `replaceTableToken` | **BORRAR** (M2) — la reescritura pasa a ser estructural |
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

- **Gate:** ✅ `tests/test_m0_pin.py` **13/13** · suite completa **119/119** · el
  comando del Dockerfile verificado en local (manifiesto correcto, `avro` presente).
- **Borra:** la dependencia de egress en el arranque · la regex de extracción de línea.
- **Pendiente:** desplegar. El pin no protege nada hasta que la imagen se reconstruya.

### M1 · Carbon SQL v0 — el contrato, y **medido**
El documento que hoy no existe: qué acepta Carbon SQL, en qué versión, con qué
semántica. **La matriz de capacidades se GENERA ejecutando contra el motor real, no
se escribe a mano** — es lo que falló la vez anterior.

- **Entregable:** `docs/warehouse-sql/carbon-sql-v0.md` (nombre, versión, gramática de
  catálogo cerrada, gramática de query delegada, verbos, funciones de tabla, tipos,
  **estrictez**) + `scripts/duckdb/carbon-sql-conformance.ts` que la produce.
- **Decisión que cierra aquí:** la estrictez (§7.6 de la spec) — qué pasa ante
  desbordamiento, división por cero y casts imposibles. Recomendado: **excepción, no
  `null`**, como Spark 4 ANSI.
- **Gate:** la matriz publicada es salida del harness, con fecha y versión de motor.
- **Borra:** los avisos «SIN VERIFICAR» de `01-` y `02-`, sustituidos por medición.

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

- **M2a · sombra.** El camino nuevo corre junto al viejo, se LOGuea el diff, no decide.
  Responde con datos «¿cuántas veces discrepan?» antes de tocar nada.
- **M2b · decide.** El viejo se retira.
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
Hoy son **15 funciones de regex dispersas en una route de 1126 líneas**. Pasa a ser
una gramática **declarada como datos** (comandos, formas, parámetros), con un
reconocedor único y versionado. Aquí es donde Carbon SQL *es* propio.

- **Entregable:** la gramática (≈6 comandos: `SHOW`, `DESCRIBE`, `ALTER TABLE …
  RENAME`, `CREATE VIEW`, `DROP VIEW`, `information_schema`) + su reconocedor + un
  test por forma.
- **Decisión que cierra aquí:** **se congela** (§7.4 de la spec). Crecer exige decisión
  explícita y versión nueva del contrato, no un `if` más.
- **Gate:** la route baja de 1126 a <300 líneas · cada comando con test · ningún
  reconocedor de catálogo fuera del módulo.
- **Borra:** las 15 funciones listadas en §1.

### M4 · Vistas con dialecto — adoptar la forma del Iceberg View Spec
- **Entregable:** en Index, `dialect` (req.) · `default_catalog` (opt.) ·
  `default_namespace` (req., **lista de niveles**) · `schema_id` · `version_id`
  inmutable. El cuerpo se persiste **cualificado**.
- **Backfill:** las vistas existentes se re-cualifican con el namespace que tuvieran al
  crearse; **las que no resuelvan se MARCAN, no se adivinan**.
- **Gate:** cero vistas sin dialecto · un `CREATE OR REPLACE` crea versión, no machaca.
- **Borra:** `view_definition` como cadena desnuda.

### M5 · `information_schema` y `SHOW`/`DESCRIBE` 100% desde Index
El patrón Unity Catalog: lo sirve el catálogo, por catálogo, **filtrado por
privilegios** — porque el motor no sabe quién pregunta.
- **Gate:** ninguna llamada al motor por metadata · el filtrado por privilegios tiene test.
- **Borra:** `duckColumns` desde `buildInfoSchemaRows`.

### M6 · Publicar la superficie y re-medir los verbos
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
