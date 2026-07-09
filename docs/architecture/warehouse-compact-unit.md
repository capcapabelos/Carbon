# El Warehouse como unidad compacta de primera clase (Punto 1)

> ⚠️ **PARCIALMENTE OBSOLETO (predata 2026-07-09).** Estado real y vigente: [`docs/INFRA.md`](../INFRA.md). Correcciones: **catálogo activo = Lakekeeper (`type=rest`); SqlCatalog RETIRADO** (P2.5); el modelo de credencial **`vended` está ROTO sobre R2 → la ruta es remote-signing** (no vended). Queda como registro de diseño.

> **Entregable del Punto 1** de [`warehouse-unification-program.md`](warehouse-unification-program.md).
> **Objetivo:** convertir el Warehouse de una estructura *implícita* (repartida entre
> `datasets`, `dataset_rows`, la facade, los routers, el ml-runner) en una **unidad compacta
> de primera clase**: un modelo **atómico** de entidades + **un solo contrato de acceso**.
> **Todo lo de abajo está cotejado en el código** (fichero:línea). No se propone reescribir —
> se propone **nombrar los átomos, fijar el contrato y cerrar los bypass**.
>
> **Marco:** [`warehouse-as-narrow-waist.md`](warehouse-as-narrow-waist.md) — el Warehouse ES
> el control-plane/cintura; el cómputo es plural detrás de la puerta.

---

## 1 · Los átomos del Warehouse (el modelo de objetos canónico)

El Warehouse se descompone en **cinco átomos**. Cuatro existen ya en el esquema; el quinto
(**Volume**) se **promueve a primera clase** (decidido). Cada átomo = una entidad de gobierno
con una coordenada y (si aplica) un respaldo físico en el tridente.

| Átomo | Respaldo en código (hoy) | Qué lo define | Estado |
|---|---|---|---|
| **Catalog** | tabla `public.catalogs` (`20261231:44-56`) | contenedor top por workspace; `name` + `slug`; semilla `'main'` | ✅ versionado |
| **Schema** | tabla `public.schemas` (`20261231:69-83`) | namespace dentro de un catalog; = **Iceberg namespace**; `slug`; semilla `'default'` | ✅ versionado |
| **Table** | fila `datasets` con `view_definition IS NULL`, respaldada por tabla Iceberg `ds_<uuid>` | datos tabulares; schema SSOT en `datasets.schema` (jsonb) | ✅ (respaldo Iceberg canary) |
| **View** | fila `datasets` con `view_definition IS NOT NULL` (`20261243:24`) | SELECT almacenado; **sin** respaldo físico; hereda coordenada/tenencia | ✅ versionado |
| **Volume** | hoy dataset file-backed / manifiesto (`kind='media_set'\|'unstructured_dataset'`, `consumption-contract.ts:153`) → **se promueve a átomo**: coordenada propia + bytes en R2, **sin** tabla Iceberg | datos **no tabulares** (ficheros/media) | 🔨 a introducir (paridad UC/OneLake) |

### 1.1 · La coordenada (el addressing) — `lib/warehouse/qualified-name.ts`
- **Clave interna estable:** `datasetId` (la llave de la facade). **Nunca** cambia; el FQN es
  una capa de *display/addressing* encima (`qualified-name.ts:14-15`).
- **Coordenada:** `WarehouseCoordinate { catalog, schema, prefix=`${catalog}.${schema}` }`
  (`:33-52`), derivada del embed `schemas(name, catalogs(name))` vía `datasetCoordinate(row)`
  (`:46-52`); `null` si el dataset aún no está colocado en la jerarquía.
- **FQN:** `qualifiedName(row) = `${prefix}.${table}`` (`:59-65`); `parseQualifiedName` exige 3
  segmentos (`:78-87`); `buildQualifiedNameIndex` mapea name/display/prefixed → datasetId
  (`:100-123`).

### 1.2 · El respaldo físico de un átomo Table — el tridente
Cada **Table** = un triple, uno por capa (declarado en `consumption-contract.ts:8`):
1. **Bytes** — Parquet en **R2** (`s3://lakehouse/warehouse`, path-style, FileIO PyArrow
   client-side — `writer.py:585-624`).
2. **Punteros** — la tabla Iceberg `{namespace}.ds_{uuid-sin-guiones}`
   (`writer.py:416-419`), catalogada. Namespace por defecto `'datasets'`; multinivel objetivo
   `{catalog.slug}.{schema.slug}` (`20261233:11`, `writer.py:519-540`).
3. **Metadata + gobernanza** — la fila `datasets` (schema SSOT, `row_count`,
   `current_transaction_id`, `tier`, `schema_id`) + `project_files.metadata` (carrier de
   gobernanza).

**Columnas de identidad reservadas** (estampadas en toda fila, ocultas al usuario): `__row_index`
(cursor keyset), `__row_id` (id estable, `uuid5` para keyed), `__created_at`. SSOT dual:
`writer.py:157-172` (Python) + `lib/types/iceberg-types.ts:102-119` (TS).

**Mapa de tipos** (autoridad única, TS): `BASE_TYPE_TO_ICEBERG` (`iceberg-types.ts:23-41`); el
ml-runner es executor mecánico Iceberg→pyarrow.

### 1.3 · Lo canónico vs lo bridge/legacy (lo que "atomizar" debe resolver)
La estructura hoy arrastra puentes que **impiden** que sea compacta:
- `datasets.schema_id` es **nullable** (`20261231:97`) — un dataset puede no tener coordenada;
  la siembra W0 es **inerte** (`:21-22`). Los punteros legacy `project_id`/`file_id` coexisten.
- `datasets.iceberg_namespace` **nullable, `NULL`=legacy `'datasets'`** (`20261233:38`) — el
  namespace físico aún no es `{catalog.slug}.{schema.slug}`.
- La **tabla base `datasets` no está versionada** en el repo (`20261231:24-26`) — su contrato
  es implícito.
- `Volume` no es átomo (§6).

---

## 2 · El contrato único de acceso (la puerta) — `loadItemForConsumption`

**Una sola función** por la que pasa toda lectura y escritura
([item-consumption.ts:650](../../lib/lakehouse/item-consumption.ts), tipos en
[consumption-contract.ts](../../lib/lakehouse/consumption-contract.ts)):

```ts
loadItemForConsumption(ref: ItemRef, intent: Intent, principal: Principal, opts?: LoadOpts)
  : Promise<DatasetHandle>
```

- **`ItemRef`** — `{ datasetId }` | `{ workspaceId, nameOrId }` (+ `namespace?`, `branchId?`)
  (`contract:70-72`). Resuelve un átomo por clave o por coordenada.
- **`Intent`** — `'read' | 'write' | 'stream'` (`:49`).
- **`Principal`** — `{ portId?, readerId?, writerId?, workspaceId?, userId?, purpose? }`;
  registries reader/writer **disjuntos** (`:79-90`). **Aquí vive la tenencia.**
- **`DatasetHandle`** = `DatasetDescriptor` + 5 verbos enlazados:

| Verbo | Firma | Nota |
|---|---|---|
| `read` | `(PageQuery) → Page` (`item-consumption.ts:521`) | keyset (`afterRowIndex`) + posicional (`offset`), filtros pushdown |
| `stream` | `(StreamQuery) → AsyncIterable<Row>` (`:553`) | NDJSON, memory-bounded |
| `aggregate` | `(AggQuery) → AggResult` (`:572`) | distinct/contains |
| `write` | `(WriteRequest) → CommitResult` (`:587`) | **lanza si el sink=postgres** — frontera Paso 6 (`:600-606`) |
| `schemaOnly` | `() → DatasetDescriptor` (`:635`) | descriptor sin tocar bytes |

- **`DatasetDescriptor`** (auto-descrito, `contract:149-179`): `datasetId, name?, kind?, tier?,
  namespace, schema: ItemSchemaColumn[], rowCount?, currentTransactionId?, branchId?,
  freshness, governance, credential?`.
- **Gobernanza en el handle** (§ engine-agnostic): `GovernanceBlock { service?, tags?,
  classification?, provenance?, schemaVersionId? }` (`:126-134`); `ProvenanceBlock { origin?,
  sourceDatasetIds?, counterparty?, edcTransferId?, agreementId?, … }` (`:113-124`). Se
  **hidrata** de `datasets.service` + `project_files.metadata` (`item-consumption.ts:237-247`)
  y se **propaga** en `write()` uniendo la procedencia de los `sourceRefs` (`:255-281`).
- **Credencial:** `CredentialSlot { kind:'proxied'|'vended', token?, expiresAt?, scopePath? }`
  (`:141-146`) — hoy siempre `'proxied'` (`:510`); el **vending real** (scoped, expira) es el
  gancho del Punto 2.

---

## 3 · Estado de convergencia (qué ya es puerta, qué falta)

Tracker vivo: [`port-migration.md`](port-migration.md). Estado declarado: **"2c CERRADO"** —
todos los readers analíticos rutan por la facade.

**Puertos ya en la puerta (lectura):** `sdk.rows` (notebooks), `datasets.browse`,
`dataspace.preview`, `datasets.export.legacy`, `model.schema.infer`, `objects.sync`,
`graph.explorer.*`, `graph.kuzu`, `export.stream`, `pipeline.source`, `dashboards.aggregate`,
`sql-editor.query` (vía `resolveSqlSource`). **Escritura por la puerta:** `pipeline.output`,
`manual.table`, `sync.full/incremental/append`.

**Lo que aún fragmenta (los bypass a cerrar):**
- **LIVE-SQL conserva el literal `dataset_rows`** — SQL Editor (`route.ts:921`) y Dashboards
  QUERY (`dashboards/query/route.ts:175,385`) corren SQL arbitrario; su enchufe es
  *hydrate-to-inline-jsonb* (path PG allowlisted). Es el caso del **Punto 4** (motor detrás de
  la puerta).
- **Paso 6 (escritura) abierto** — el brazo iceberg de `pipeline.output` + transform-paths
  están rutados por `resolveDatasetRowSink` pero el cómputo sigue en PG (`writer-flags.ts:109-117`).
- **Residuos** — `mediaset.item` (NO-EXEC), `datasets.rows.lookup` (DORMANT), `studio.*` (SEAM,
  falta `sample()` en el contrato), `ingest.stream`/`row.edit` (RAW-PG, diferidos a Karma),
  substring `data::text ILIKE` de `datasets.browse` (isla RAW-PG catalogada).
- **Accesos directos a `dataset_rows`** fuera de la facade (grep `from('dataset_rows')`):
  mayormente writers control-plane/mutación (`datasets/rows`, `ingest`, `parse`, manifests,
  `delete-dataset`) + el propio `read-router`.

**El catálogo aún NO es abierto:** hoy **PyIceberg `SqlCatalog` sobre Postgres** (default
`'sql'`, `writer.py:643-648,665`); `RestCatalog`/Lakekeeper existe como slot **gated/futuro**
(`:627-642`). → es exactamente el **Punto 2**.

---

## 4 · Qué produce "atomizar" (el trabajo del Punto 1)

Cuatro entregables concretos, en orden:

- **A1 · Definición canónica del objeto Warehouse (versionada).** ✅ Redactado:
  [`warehouse-object-model.md`](warehouse-object-model.md) — declara los 5 átomos (Catalog,
  Schema, Table, View, **Volume**) con campos canónicos e invariantes, el sketch de tipo TS
  (`warehouse-object-model/v1`), y los **deltas de migración D1–D6** (versionar `datasets`,
  `schema_id` NOT NULL, namespace `{catalog.slug}.{schema.slug}` para las 82, introducir
  `Volume`, retirar punteros legacy, unicidad de coordenada global).
- **A2 · Congelar y versionar el contrato de la puerta.** Estampar una versión al
  `loadItemForConsumption`/`DatasetHandle` (hoy v1.1 informal) y declararlo **la única
  interfaz** de acceso. Sin cambiar su forma — dándole estatus de contrato.
- **A3 · Hacer autoritativa la coordenada.** Plan para volver `schema_id` **no-nullable**
  (todo dataset colocado en la jerarquía) y migrar el namespace físico a
  `{catalog.slug}.{schema.slug}` (retirar el `NULL`=legacy `'datasets'`). Canary, como el
  resto.
- **A4 · Cerrar los bypass estructurales.** Inventario→cierre de los accesos directos a
  `dataset_rows` que **no** son control-plane, migrándolos a la puerta (alimenta el Punto 3).
  Los control-plane (manifests, delete, parse) se documentan como excepción legítima.

**Nota de handoff al Punto 2:** el *credential slot* (`'proxied'`→`'vended'`) y la superficie
de resolución de la puerta son exactamente lo que se expone como **Iceberg REST + credential
vending** en el Punto 2. A1–A4 dejan la puerta lista para volverse el estándar abierto.

---

## 5 · Las invariantes que definen la unidad compacta

Las reglas que, una vez ciertas, hacen del Warehouse **una** cosa y no muchas:

1. **Un addressing.** Todo átomo tiene una coordenada `catalog.schema.name`; `datasetId` es la
   clave estable. (Hoy: coordenada opcional — A3 la vuelve obligatoria.)
2. **Un respaldo.** Toda Table = exactamente un triple del tridente; columnas de identidad
   reservadas y ocultas.
3. **Una puerta.** Todo acceso (lectura y escritura) pasa por `loadItemForConsumption`; ningún
   lector/escritor toca `dataset_rows`/R2 fuera de ella, salvo control-plane documentado.
4. **Una serialización de escritura.** Toda escritura commitea atómicamente en el catálogo
   (CAS del puntero de metadata), fail-loud, sin fallback silencioso (`write-router.ts:11-17`).
5. **Una gobernanza, engine-agnostic.** Tenencia (workspace), `tier`, procedencia/linaje y
   (futuro) ACLs viajan en el `DatasetHandle` y se resuelven en la puerta — no en el motor.

---

## 6 · No-goals y decisiones abiertas

**No-goals (Punto 1):** exponer REST/vending (es el Punto 2); migrar cada puerto (es el Punto
3); el motor SQL detrás de LIVE-SQL (Punto 4); reescribir la base `datasets` (solo versionar su
contrato).

**Decisiones tomadas (2026-07-08):**
- **`Volume` = átomo de primera clase.** Paridad con Unity Catalog / OneLake: object type
  propio para datos no tabulares, con coordenada propia y bytes en R2 (sin tabla Iceberg). Se
  introduce en A1 (§4). Los `kind='media_set'|'unstructured_dataset'` de hoy migran a Volume.
- **Namespace físico: migrar TODAS.** Las ~82 tablas `datasets.ds_*` se re-catalogan al
  namespace `{catalog.slug}.{schema.slug}` (canary, por dataset) — un solo esquema de namespace
  coherente, con job de migración cuidadoso sobre prod. (Retira el `'datasets'` legacy.)

**Decisiones abiertas (sub-detalle):**
- **`schema_id` no-nullable:** ¿backfill total antes de la constraint, o constraint diferida
  con un job de reconciliación? (mismo patrón que la reconciliación de `tier`.) → se resuelve
  en A3.
- **Identidad de la View:** las vistas comparten el índice de coordenada de las tablas
  (`datasets_view_coordinate_unique`, `20261243:32-34`); confirmar que una View y una Table no
  puedan colisionar en `catalog.schema.name` (y decidir si Volume comparte ese espacio de
  nombres o tiene el suyo).
