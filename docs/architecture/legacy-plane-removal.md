# Suprimir el plano de datos de Postgres — el entregable, medido

> **Entregable de dimensionado (2026-07-30).** Decisión del owner: **Iceberg + Parquet son el plano de datos; Postgres se queda en gobernanza con Index. Separación completa de responsabilidades.** Los datasets actuales son prescindibles.
>
> Esto no es un plan de diseño —ése es [warehouse-clean-cut.md](warehouse-clean-cut.md)— sino **la medida exacta de lo que hay que tocar**, fichero a fichero, para que el trabajo se pueda repartir y seguir.

---

## 0 · Cómo se llegó a «Postgres disfrazado de Iceberg», y por qué hay que suprimirlo

### 0.1 · La cadena de evidencia, en el orden en que apareció

No se partió de una tesis. Se partió de una pregunta operativa —*«¿por qué el SQL Editor no puede hacer `INSERT`?»*— y **la respuesta la dio el propio código, eslabón a eslabón**:

**① El mensaje de rechazo de la puerta nombra al culpable.** `junction.ts`, literal:

> *«Sólo `DELETE` y `MERGE`, que son los verbos que **preservan la identidad de fila (`__row_index`/`__row_id`)**, de la que dependen **la paginación** y el pruning.»*

**② Tirando del hilo, la cadena se cierra sobre sí misma:**

```
no hay INSERT ← la puerta lo rechaza          (D·2, decisión nuestra)
              ← rompería la monotonía de __row_index
              ← y la extensión de DuckDB rehúsa escribir en tablas ORDENADAS
              ← y TODA tabla nativa declara SortOrder ASC sobre __row_index
              ← porque read_service.py:133-138 LANZA si se pide lectura ordenada sin él
              ← porque así paginaba dataset_rows, la tabla POSTGRES a la que sustituye
```

**③ El esquema es una copia, columna a columna, de la tabla Postgres.** No es una coincidencia de nombres: es un mapeo 1:1 documentado en `writer.py` y en `warehouse-scaffolding-retirement.md` §1.

| `dataset_rows` (Postgres) | La tabla «Iceberg» | Para qué |
|---|---|---|
| `row_index` | `__row_index` | que la paginación keyset siguiera funcionando **sin tocar un lector** |
| `id` | `__row_id` | que «editar esta fila» siguiera resolviendo |
| `created_at` | `__created_at` | simetría — y hoy **cero consumidores** |

**④ Se reimplementó una capacidad de Postgres que el object store no da.** Un contador monótono entre escritores concurrentes es gratis en PG (una secuencia). Sobre R2 no existe — así que se construyó un **protocolo distribuido de reserva de rangos**: `2**40` por partición, con una columna de control `row_index_base` (`20260643`). **Nadie construye eso salvo para preservar una propiedad de Postgres.**

**⑤ Postgres decide si Iceberg se puede leer.** `iceberg_freshness()` compara **dos tablas de Postgres** (`iceberg_sync_log` contra el ledger) para autorizar una lectura del lakehouse. La autoridad sobre el lakehouse **no está en el lakehouse**.

**⑥ Y el escritor nativo se disfraza para pasar ese control.** No hay sincronización que reportar en una escritura nativa, y aun así inserta una fila de `iceberg_sync_log` con `status='succeeded'`. El código lo dice sin rodeos (`iceberg-native-write.ts:14`): *«this is what makes the Stage 0b read-seam oracle report the dataset caught-up»*.

**⑦ El remate: la identidad sintética no cumple lo que promete.** Medido — es estable en datasets espejados y en nativos `upsert` **con clave**; pero en `replace`/`append` **sin clave** se re-acuña un `uuid4` por fila **en cada snapshot**, y `__row_index` se re-estampa desde 0. **Justo en las tablas que no tienen clave —las únicas que necesitarían un identificador sintético— la identidad cambia entera en cada sincronización.**

> **La conclusión no es interpretativa: la tabla no es una tabla Iceberg que arrastra deuda. Es una tabla Postgres cuyo almacenamiento se cambió a Parquet, conservando su esquema de identidad, su semántica de paginación, su contador monótono y su autoridad de lectura.** Cambiar dónde se guardan los bytes no cambia el contrato — y es el contrato, no el almacenamiento, lo que decide quién puede participar.
>
> **Nada de esto fue un error.** Iceberg llegó como **espejo**, y la migración tenía que ser invisible para decenas de lectores ya escritos. **El disfraz era la funcionalidad.** El problema es que la factura sigue llegando cuando la razón —que hubiera datos que preservar— ya no existe: son **6.039 filas**.

### 0.2 · La razón de peso para suprimirlo

Si el objetivo es un plano de datos **Iceberg + Parquet puro**, con Postgres reducido a Index, hay una razón que no es de limpieza y que subsume a las demás:

> ### **Hoy Postgres no sólo guarda dato: DECIDE si el lakehouse se puede leer y qué forma tiene cada fila. Mientras eso siga siendo cierto no hay separación de responsabilidades — hay una jerarquía con Postgres arriba.**

Y de ahí cuelgan cuatro consecuencias, todas verificadas en este repo:

**1 · La cintura estrecha no aguanta, y ése era el argumento entero.** [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) sostiene que el punto único es el **formato**, para que los motores sean plurales. Pero `__row_index` **no es una columna: es un protocolo**. Un motor nuevo no necesita hablar Iceberg — necesita implementar **nuestra** reserva distribuida de rangos. **Metimos un contrato propietario y no documentado dentro de un formato abierto**, que es exactamente lo que prohíbe el invariante 5 de [index-frontier.md](index-frontier.md): *«el día que hable sólo lo suyo, es lock-in con otro nombre»*.

**2 · Es la causa directa de que el producto no pueda escribir.** No es una limitación de Iceberg ni de DuckDB: **6 de 10 verbos los cerramos nosotros**, y el motivo escrito en el rechazo es proteger una propiedad emulada de Postgres. La paridad con Snowflake/Databricks/Neon es inalcanzable mientras el contrato sea más ancho que el formato.

**3 · Cuesta correctitud, no sólo elegancia.** Cada hecho que un escritor tiene que *reportar* es un hecho que puede *mentir*, y ya ha mentido: `has_identity` era un literal `true` sin comprobar; `iceberg_snapshot_id` se estampaba `null`; y los dos substratos **divergen hoy** (`fighter_jets`: 20 filas en PG, 40 en el catálogo) con lectores que servirían la mitad **sin error**.

**4 · Inhabilita el formato que se ha pagado.** Time travel, branches de tabla, evolución de esquema, `MERGE`, compactación, particionado oculto, row lineage v3: Iceberg los da. **No se pueden usar** porque nuestras tablas llevan encima una capa de identidad hecha a mano y los lectores no van al formato — van a la emulación. **Estamos pagando el precio de un lakehouse y usando la funcionalidad de una tabla Postgres.**

> **Y el corolario que ordena el trabajo:** las tres columnas de identidad son **gobernanza untada sobre las filas**. La identidad, la clave y la procedencia son cosas que el catálogo no puede saber — y por eso son de Index, que ya las tiene (`isPrimaryKey` vive en `datasets.schema`). Suprimir el plano legacy no es sólo borrar tablas: es **devolver cada responsabilidad a su pilar**. Iceberg *es* el dato; Index *sabe* del dato. Hoy Postgres hace las dos cosas, y por eso ninguna de las dos está limpia.

---

## 1 · La asimetría que define el trabajo

```
   DATOS a suprimir                  CÓDIGO a reescribir
   ────────────────                  ───────────────────
   6.039 filas                       94 ficheros de producción tocan dataset_rows
   (todo lo demás: 0)                43 ficheros tocan la identidad de fila
                                     ~20 funciones RPC dentro de Postgres
```

**El dato es un error de redondeo. El código es el entregable.** Toda la dificultad está en que el producto sabe leer una forma que va a dejar de existir.

### Los datos, tabla por tabla (medido en la BD viva)

| Tabla | Filas | Veredicto |
|---|---|---|
| `dataset_rows` | **6.039** | el plano de datos legacy, entero |
| `dataset_branch_rows` | **0** | el overlay Lazy-COW **nunca se usó para datos** |
| `dataset_row_staging` · `sdk_file_staging` · `lakehouse_sync_partitions` | **0** | vacías |
| `iceberg_sync_log` | 131 | control, no dato |
| `lakehouse_read_flags` · `write_flags` · `read_parity` | 19 · 47 · 20 | control |
| `iceberg_sync_cursor` | 1 | control |
| `objects` · `object_links` | **27.042** · 24 | ⚠️ **la ontología — NO se toca, ver §3** |
| `dataset_transactions` | 884 | la mitad *intención* se queda (Index) |
| `sdk_dataset_transactions` · `pipeline_build_transactions` | 5 · 8 | anecdóticos |

---

## 2 · Los paquetes de trabajo, con su superficie exacta

### P·1 · La paginación pasa a ser del RESULTADO — **10 ficheros** ⭐
El keystone: mientras exista, `__row_index` no se puede quitar y la matriz de verbos sigue cerrada.

```
app/api/datasets/route.ts                    app/api/graphs/explorer/data/route.ts
app/api/graphs/explorer/search/route.ts      app/api/model/objects/sync.ts
lib/compute/contract.ts                      lib/compute/junction.ts
lib/lakehouse/port-registry.ts               lib/lakehouse/read-client.ts
services/ml-runner/app/lakehouse/read_service.py
services/ml-runner/app/routers/lakehouse.py
```

⚠️ `read_service.py:133-138` **lanza** si se pide lectura ordenada sin `__row_index`: hay que quitar la exigencia, no sólo dejar de pasarla.

### P·2 · Direccionar la fila por CLAVE PRIMARIA — **17 ficheros tocan `__row_id`/`dataset_row_id`**, pero sólo 5 *direccionan*
Los que de verdad resuelven «esta fila»: `app/api/datasets/rows/route.ts` · `app/api/model/objects/route.ts` · `app/api/model/objects/sync.ts` · `lib/graphs/kuzu-engine.ts` · `lib/workers/table-export/run-export.ts`. El resto sólo transporta la columna.

**Bloqueante propio: 25 de 106 datasets no tienen clave primaria declarada** (67 sí, 14 sin esquema). Para ésos hay que decidir —§4·2 de [warehouse-writes-parity.md](warehouse-writes-parity.md)— y **`lib/graphs/kuzu-engine.ts` es el caso duro**: usa `__row_index` como `PRIMARY KEY`.

### P·3 · La asignación (el protocolo de rangos) — **8 ficheros, y cae SOLO**
```
lib/lakehouse/fanout-client.ts               lib/lakehouse/sync-partition-manifest.ts
lib/pipelines/transformPaths.ts              lib/workers/polling/base-polling-worker.ts
lib/workers/polling/fanout-orchestrator.ts   lib/workers/polling/partition-plan.ts
services/ml-runner/app/lakehouse/ingest_service.py
services/ml-runner/app/routers/lakehouse.py
```
Reservar rangos disjuntos de `2**40` por partición sólo existe para que `__row_index` sea monótono entre escritores concurrentes. **Nadie estampa lo que nadie lee**: con P·1 hecho, esto es borrado puro.

### P·4 · Los accesos crudos a `dataset_rows` — **21 catalogados, ya inventariados**
`scripts/check-dataset-rows-seam.ts` lleva la lista curada **con el motivo de cada uno**. Por familia:

| Familia | Ficheros | Qué pasa al suprimir el plano |
|---|---|---|
| write de pipeline (materialise) | `runtime.ts` · `transformPaths.ts` · las 3 `dataset-write-strategies` | → escriben Iceberg (es paso 6 / Fase 4, ya empezado) |
| SQL de grafos (PG-native) | `ir-lowering-sql.ts` · `pg-executor.ts` · `pg-edge-resolver.ts` | → DuckDB, o el grafo deja de compilar a SQL de PG |
| defaults *source-respecting* | `dashboards/query` · `sql-editor/execute` · `expectations/_shared` | **desaparecen solos**: el literal es la rama PG de un `if` |
| ciclo de vida | `delete-dataset.ts` · `projects/route.ts` | → `DROP TABLE` en Iceberg |
| espejo y canario | `sync-worker.ts` · `canary.ts` | **se borran enteros** |
| externo | `services/kuzu-service/src/hydrator.ts` | ⚠️ **paquete aparte, no puede importar el seam** |

Más **39 ficheros con conteo pineado** que el trinquete ya vigila.

### P·5 · Las funciones RPC dentro de Postgres — **~20, y el trinquete NO las ve**
Dos familias, y las dos con **cero o casi cero filas**:
- **SDK transaccional:** `sdk_append_dataset_rows`, `sdk_commit_dataset_transaction(_v2)`, `sdk_abort_*`, `sdk_commit_file_batch`… (`sdk_dataset_transactions` = **5 filas**)
- **Branches y PRs:** `create_workspace_branch`, `merge_pull_request`, `compute_pr_diff`, `close_pull_request`, `reap_archived_branch_overlays`… (`dataset_branch_rows` = **0 filas**)

**33 migraciones mencionan `dataset_rows`.**

### P·6 · La demolición
Tablas del plano de datos + poller del espejo + oráculo (`iceberg_freshness`) + `iceberg_sync_log` + las tres tablas de flags + el cursor + las tres columnas de identidad + los 106 datasets de prueba.

---

## 3 · Lo que resulta que NO es un bloqueante (y se creía que sí)

**La ontología — 27.042 objetos — sobrevive intacta.** La migración `20261228` **ya la desacopló**: denormalizó los datos de fila en `objects.base_properties` y, en sus propias palabras, *«the ontology stops touching `dataset_rows`»*. Lo que queda de `dataset_row_id` son **tres usos**, y ninguno lee la fila:

| Sitio | Uso |
|---|---|
| `app/api/model/objects/route.ts:355` · `sync.ts:282` | lo **escribe** al crear el objeto (puntero de procedencia) |
| `app/api/data-lineage/route.ts:104` | lo **muestra** en el linaje |
| `app/api/datasets/rows/route.ts:112,182` | la **cascada** de borrado — que desaparece con `dataset_rows` |

⇒ **No hay que migrar la ontología. Hay que reapuntar un puntero** (a la clave primaria) o retirarlo.

**Las branches y los PRs no tienen datos.** `dataset_branch_rows` = **0**. Hay 5 branches y 1 PR, pero el overlay Lazy-COW nunca se llenó. **La feature se retira o se rediseña sobre branches de Iceberg — no hay estado que preservar.**

**Las tablas de staging están vacías.** `dataset_row_staging`, `sdk_file_staging`, `lakehouse_sync_partitions`: cero.

---

## 4 · Lo que sí es duro, sin adornos

1. **`lib/graphs/kuzu-engine.ts`** — usa `__row_index` como `PRIMARY KEY` del grafo. Es el acoplamiento más profundo y probablemente el que marca el calendario.
2. **`services/kuzu-service/src/hydrator.ts`** — paquete externo que **no puede importar el seam**; su acceso a `dataset_rows` es crudo por construcción.
3. **Los 3 ficheros de SQL de grafos** (`ir-lowering-sql`, `pg-executor`, `pg-edge-resolver`) compilan a SQL de Postgres sobre `dataset_rows`. Suprimir el plano obliga a decidir **sobre qué motor compila el grafo**.
4. **25 datasets sin clave primaria** — sin ella no hay direccionamiento de fila. Es decisión de producto, no técnica.
5. **La SDK v1 es superficie publicada.** Sus RPC transaccionales tienen 5 filas de uso, pero **si hay clientes externos, el contrato es un compromiso.** *No lo puedo medir desde aquí — es la única pregunta abierta que bloquea el dimensionado.*
6. **El browse filtrado** (`data::text ILIKE`) está documentado como capacidad Postgres-only. DuckDB lo hace, pero hay que escribirlo.

---

## 5 · El orden, y el marcador

| | Paquete | Superficie | Desbloquea |
|---|---|---|---|
| **1** | P·1 paginación por resultado | 10 ficheros | **la matriz de verbos entera** |
| **2** | P·3 borrar la asignación | 8 ficheros | — (cae solo tras P·1) |
| **3** | P·2 direccionar por PK | 5 ficheros + decisión | edición de fila, ontología, export |
| **4** | P·4 los 21 bypasses | 21 ficheros catalogados | que `dataset_rows` no tenga lectores |
| **5** | P·5 las RPC + branches/SDK | ~20 funciones | que no tenga escritores |
| **6** | P·6 demolición | DDL | — |

**El marcador es la matriz de 10 verbos** de [warehouse-writes-parity.md](warehouse-writes-parity.md) §1, como harness ejecutable sobre una tabla limpia. **Hoy: 4/10.** P·1 debería llevarla a 8/10 (todo menos el DDL); P·4-P·6 no la mueven — retiran el camino viejo.

**Guardas ya puestas y que sirven tal cual:** `check:dataset-rows-seam` (sólo puede bajar) y `check:dataset-births` (14 → 1). Falta una tercera: **un trinquete de `__row_index`**, con la misma forma, que empiece en 43 ficheros y sólo pueda bajar.

---

## 6 · Lo que NO se puede medir desde el repo

- **Si la SDK v1 tiene consumidores externos.** Bloquea P·5.
- **Si los 5 branches / 1 PR representan trabajo de un usuario** o son pruebas.
- **Coste de reescribir Kuzu** — hace falta leer `kuzu-engine.ts` a fondo, que no entra en este dimensionado.
- **Latencia de la paginación nueva.** Nada medido, ni de lo viejo ni de lo nuevo.

---
*Cruza con: [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) (la tesis que el disfraz rompe) · [warehouse-clean-cut.md](warehouse-clean-cut.md) (por qué se corta) · [warehouse-writes-parity.md](warehouse-writes-parity.md) (el objetivo y el marcador) · [pasarela.md](pasarela.md) (qué es lo que se demuele) · [warehouse-index.md](warehouse-index.md) (lo que se queda en PG).*
