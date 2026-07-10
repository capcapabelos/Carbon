# F4 · Escritura DML gobernada sobre el Warehouse (DuckDB) — singularidad + approach

> **Naturaleza + approach (2026-07-10).** Síntesis de un workflow de 8 lectores del código + 3 investigadores SOTA + 2 críticos adversariales (grounding + robustez), con verificación puntual de la migración de coordenada y la versión desplegada de DuckDB. Cruzar con: [duckdbengine.md](duckdbengine.md) · [sql-editor-duckdb-migration.md](sql-editor-duckdb-migration.md) (F3-RETIRO hecho) · [compute-integration.md](compute-integration.md) (Junction). Memoria: [[duckdb-engine-decision]], [[warehouse-narrow-waist]], [[warehouse-sealed-controlplane]], [[gaia-x-edc-connector]].

## 0 · Tesis (corregida por los críticos)
El motor de lectura ya es DuckDB (F3-RETIRO). Para escritura, el hecho central es: **el path de escritura ya existe físicamente y está latente** — el `ATTACH` de duck-server no es read-only y un DML corre por el mismo `con.execute` que una lectura; el único freno es de aplicación (whitelist de primer keyword + `allow_writes`, cableado end-to-end). **PERO** (corrección del crítico de grounding) que el proceso sea escribible **NO prueba** que la extensión iceberg de DuckDB commitee de verdad contra *nuestro* Lakekeeper+R2 con `ACCESS_DELEGATION_MODE 'none'` — eso es una **hipótesis a validar empíricamente en F4.0**, no un hecho. F4 no es "construir el write-path": es **gobernar y validar** ese path latente, sin ruta directa UI→duck-server.

**Suelo de versión — RESUELTO empíricamente:** el duck-server desplegado corre **DuckDB 1.5.4** (`/health`), ≥ 1.5.3 → tiene `MERGE INTO`, `ALTER TABLE RENAME`, writes particionados (`bucket`/`truncate`) y deletion-vectors V3 (Puffin). La *capacidad* del motor está; lo que falta es probarla contra el catálogo+storage reales.

---

## 1 · La singularidad del Warehouse (lo que lo hace único, y las restricciones DURAS que impone)

El Warehouse es una **cintura estrecha en el catálogo/formato** (Iceberg vía **Lakekeeper REST `type=rest`** sobre **R2**), **no en un motor**. El único punto de commit atómico es el **CAS de Lakekeeper sobre el puntero `metadata.json`**; el cómputo es plural: **ml-runner/PyIceberg y duck-server/DuckDB son dos motores detrás del MISMO catálogo, escribiendo la MISMA tabla física**. La identidad física es una fórmula determinista compartida bit-a-bit: `{catalog.slug}.{schema.slug}.ds_<uuid sin guiones>` (`writer.py:416-419` ≡ `fqn.ts:18-20`, confirmado 1:1).

Cinco rasgos únicos, cada uno una restricción dura sobre F4:

1. **Identidad reservada *prepend* (no estándar Iceberg).** Toda tabla nativa lidera con `__row_index` (long monotónico → keyset pagination + pruning min/max), `__row_id` y `__created_at` (`writer.py:157-172`; `has_identity:true` en `iceberg-native-write.ts:221`). Las filas de negocio entran SIN identidad; ml-runner la estampa. **DURA:** un DML de DuckDB no conoce estas columnas → un `INSERT`/`CTAS` debe proyectarlas explícitamente o degrada la paginación y la resolución `objects.dataset_row_id`; un `UPDATE`/`DELETE` puede romper la monotonía de `__row_index`.

2. **Control-plane = dual-write de TRES almacenes, deliberadamente NO-transaccional.** El bundle (`withNativeControlPlane`, `iceberg-native-write.ts:155-288`) es: ledger `dataset_transactions` (open→committed) + `iceberg_sync_log` `status='succeeded'` (el oráculo de frescura) + stats de `datasets`, TODO como llamadas `supabaseAdmin` (PostgREST) **separadas**, alrededor de un paso `ingest` **pluggable**. La ÚNICA atomicidad dura es el snapshot Iceberg (all-or-nothing); los efectos PG se reconcilian por re-apply idempotente (replace). **La atomicidad se concentra en el catálogo; PG es proyección.** **DURA:** F4 debe reproducir el bundle o el snapshot es invisible a los lectores STRICT, y el sync-poller re-espejaría un `dataset_rows` vacío encima (salta `is_native` por `metadata.sink='iceberg_native'`, `sync-poller.ts:154-166`).

3. **Un control-plane, N data-planes, por un solo closure.** `withNativeControlPlane` varía SOLO el `ingest` (snapshot streamed / fan-out particionado / from-Parquet R2 / filas-en-memoria del tridente). **DuckDB es el 4º data-plane natural detrás del MISMO control-plane** — el punto de extensión de F4, no algo a evitar.

4. **Gobernanza 100% en Node/facade, ciega en storage y motor.** `loadItemForConsumption` es el único PDP/PEP; todo el write corre con `supabaseAdmin` (service role) → **RLS estructuralmente FUERA del path**. **UNA sola llave R2 estática compartida por TODOS los workspaces** (`duck.py:121-130`, `ACCESS_DELEGATION_MODE 'none'`) → el object store **no aísla tenants**; la tenencia se aplica pre-cualificando el FROM + JWT de workspace. `purpose`/`CredentialSlot` son reservas INERTES. **DURA:** F4 enforcea RLS/purpose/tenencia **aguas arriba**; duck-server/ml-runner son ejecutores tontos.

5. **Doble autoridad de unicidad + asimetría fail-loud/fail-safe.** La coordenada `(workspace, schema_id, name)` está sellada por **DOS mecanismos** (`20261250_datasets_coordinate_unique.sql`, verificado):
   - un **trigger `warehouse_dataset_name_unique` (BEFORE INSERT/UPDATE)** que ante colisión **MUTA** el nombre al siguiente `base (N)` libre — **renombra en silencio, NO rechaza**;
   - un **índice UNIQUE `datasets_coordinate_unique`** que solo dispara en la carrera concurrente (entre el SELECT del trigger y el write del índice).
   Además existe una **segunda autoridad** de unicidad (el PG interno de Lakekeeper). El sink 'iceberg' NUNCA cae a PG (`write-router.ts:143`, fail-loud); el read sí (fail-safe). Read-your-writes es síncrono **solo** para el row-reader gateado por el oráculo; **el read-path DuckDB de la consola NO consulta el oráculo** y pinnea el snapshot lazily → dos read-paths con garantías distintas. El **tier** es ortogonal: el gesto `RENAME` estampa `datasets.tier` en PG pero **el rename físico Iceberg NO se hace hoy** (divergencia a reconciliar).

---

## 2 · El approach (moderno, robusto, corregido)

Path de ejecución: **UI → route Node (gate PDP/PEP) → control-plane (hermano de `withNativeControlPlane`) → duck-server `allow_writes` → Lakekeeper (CAS) → R2**. Nunca UI→duck-server directo.

### 2.1 · [CRÍTICO] Autorización del destino FUERA DE BANDA — no confiar en el parser
El fallo de mayor severidad que introduce F4: hoy la tenencia descansa en que Node pre-cualifica el FROM (parser SQL hecho a mano) + un JWT de workspace, ejecutando contra **una god-key R2 estática compartida** con RLS fuera del path. El gate `allow_writes` solo mira el **primer keyword** — **no acota QUÉ tabla se escribe**. Cualquier fallo del parser (una tabla escondida en un CTE/subquery, un FQN forjado, `INSERT INTO otro_tenant SELECT …`, interpolación) ejecuta un **WRITE/DELETE cross-tenant**, no una fuga de lectura.
- **Regla:** la autorización del **destino** NO puede depender de parsear el SQL del usuario. El `datasetId` destino se resuelve y autoriza **fuera de banda** (explícito en el contrato de la route), ANTES de componer el DML.
- **Deny-by-default server-side:** duck-server solo puede tocar el **namespace destino pre-autorizado**, enforzado en el servidor, no por confianza de Node.
- **Prerrequisito de prod:** `allow_writes` sigue `false` en prod hasta que exista esto **+ rotación de las llaves R2 filtradas** (INFRA.md:120-122). El norte es **remote-signing / vended credentials** por-workspace (hoy roto, #792).

### 2.2 · Registrar un writer port + gate de gobernanza (INERTE por defecto)
`sql-editor.query` es READER; reader/writer son namespaces disjuntos → registrar **`sql-editor.dml`** en `port-registry.ts` con `maxMode='iceberg_native'`, `defaultMode='pg'` (canary opt-in, como `pipeline.output`). El sink sigue binario `postgres|iceberg`; **DuckDB no es un tercer sink**, es el motor detrás del sink 'iceberg' (la pluralidad de motor pertenece al Junction). Hereda fail-loud. En la route: un **clasificador DML** (CTAS / INSERT…SELECT / UPDATE…WHERE / DELETE…WHERE / MERGE) + el gate que enforcea RLS/purpose/tenencia aguas arriba y resuelve cada FROM/USING→datasetId (para autorizar lecturas Y derivar `sourceRefs` de lineage). Inerte porque `defaultMode='pg'` resuelve al PG-sink que lanza (fail-loud seguro).

### 2.3 · Reúso del CONTROL-PLANE, no de `write()`
`facade.write()` STREAMEA filas Node→motor (kind `rows`/`parquet`) y su arm PG LANZA; no tiene forma `UPDATE`/`DELETE`/`MERGE` y un DML engine-side no produce AsyncIterable. **Decisión:** F4 invoca un **hermano adelgazado de `withNativeControlPlane`** cuyo closure `ingest` es "firmar JWT de workspace → `duckQuery(allowWrites=true)` con el DML ya cualificado y con destino autorizado → parsear el CommitResult (filas afectadas + snapshot nuevo)". Es el 4º data-plane detrás del MISMO control-plane. **Se reúsa el control-plane, NO `write()`; el contrato de la facade no cambia de forma.**
- **Ajuste crítico de stats:** el paso 6 hace `row_count = result.rows` asumiendo **snapshot completo**; un `UPDATE`/`DELETE` parcial reporta filas *afectadas*, no el total → F4 debe **RE-CONTAR el total** (count(*) sobre el snapshot nuevo, o `total-records` del metadata Iceberg) antes de estampar `datasets.row_count`. El `type` del ledger: `CTAS`/`INSERT`-a-tabla-nueva = `SNAPSHOT`; `INSERT`/`UPDATE`/`DELETE`/`MERGE` sobre existente = una clase **DML/MUTATE** que downstream NO debe tratar como `replace`.

### 2.4 · Huecos a cerrar en duck-server (F4.1, inerte)
(a) devolver **count de filas afectadas / commit-result** en el envelope (hoy `query_typed` devolvería la fila/columna Count como dato ordinario, sin extracción semántica de affected-rows); (b) **crear namespace parent-first** para CTAS (no existe el equivalente a `_ensure_namespace` de ml-runner, `writer.py:554-567`, en `duck.py`); (c) validar **multipart-en-R2 por httpfs** (path distinto al PyArrow/botocore de ml-runner y su hack de checksum `when_required` exclusivo). Flags de compatibilidad REST a considerar en el ATTACH si Lakekeeper cumple el spec parcialmente: `STAGE_CREATE_TABLES=false`, `DISABLE_MULTI_TABLE_COMMIT=true`.

### 2.5 · CTAS con identidad + reserva de coordenada (hard-reject, staged-create)
`facade.write()` toma un dataset EXISTENTE (`resolveIdentity` lanza si no existe) → CTAS (create-then-write) **NO está cubierto**. Chokepoint de creación NUEVO con **STAGED-CREATE** (patrón FLIP-305 / stageCreate):
1. **RESERVAR** la coordenada con un **constraint hard-reject PROPIO** (fila PENDING con `operation_id`) — **NO el trigger de nombre** (que MUTA a `base (N)` en silencio, verificado): CTAS debe respetar la semántica SQL "table already exists", así que la reserva usa una UNIQUE dedicada que **RAISE** en conflicto, distinta del trigger user-facing que intencionadamente renombra;
2. DuckDB escribe data+metadata **staged** a R2 y el `createTable` de Lakekeeper (**CAS-desde-null**) es el **ÚLTIMO** paso atómico que fija identidad/visibilidad — `AlreadyExistsException` en reintento con el **mismo `operation_id`** = éxito idempotente (reconciliar), con otro op_id = conflicto real;
3. finalizar ledger/sync_log/stats a COMMITTED.
Un fallo parcial deja **a lo sumo ficheros huérfanos barribles**, nunca tabla medio-visible. Estampar identidad (`__row_index` vía `ROW_NUMBER()`/secuencia, `__row_id` uuid, `__created_at` now()), `inheritedTier`, y `sourceRefs` de provenance.

### 2.6 · Reconciliación cross-motor (doble-escritor) — SINGLE-WRITER por LEASE, no por flag
Ambos motores escriben la MISMA tabla; el CAS de Lakekeeper hace seguro el **puntero de metadata** — **pero NO** el contenido semántico de las columnas de identidad ni un doble-apply no-idempotente en 409-retry. Hazards e invariantes:
- **Identidad:** el DML DuckDB estampa `__row_index/__row_id/__created_at` explícitamente o degrada paginación/resolución.
- **Concurrencia:** el `catalog_lock` (RLock) de ml-runner solo serializa **in-process**; duck-server es otro proceso → los writes cross-engine dependen SOLO del OCC de Lakekeeper (el 2º commit recibe 409 → **retry con backoff+jitter+max-attempts**, hoy inexistente). **Invariante:** *single-writer-por-tabla* pero **enforzado por un lease cross-proceso real** (keyed en la tabla), NO por un flag de poller-skip (convención) — la corrección de `__row_index` y la idempotencia dependen de ello. Alternativa: recomputar `max(__row_index)` **dentro del mismo intento OCC** y fallar cerrado si el snapshot base cambió.
- **Formato:** `add_files` (pyiceberg) mapea by-name; DuckDB escribe con field-ids → **validar lectura cruzada** en F4.0. DuckDB escribe **solo MoR** (positional-deletes; V3 = Puffin) → el read-path/Karma DEBE resolver deletes o lee filas borradas (bloqueante conocido: Puffin no unido al read-path de Karma).

### 2.7 · Frescura, tier, lineage
- **Read-your-writes:** el DML DEBE escribir `iceberg_sync_log 'succeeded'` con `pg_transaction_id = txnId` del ledger o los lectores STRICT sirven PG stale. Tras un commit gobernado, **forzar a la conexión duck-server ejecutora a re-resolver** (nueva transacción / DETACH-ATTACH) antes del siguiente read, porque DuckDB pinnea el snapshot lazily → en la consola interactiva el mismo usuario podría no ver su propia escritura.
- **Tier:** `withNativeControlPlane` NO toca `datasets.tier` → un re-snapshot lo preserva; para CTAS estampar `inheritedTier(fuentes)` overridable por el prefijo del nombre (`tierFromName`). Reconciliar el gesto medallón: `ALTER TABLE RENAME` físico (DuckDB 1.5.4 lo soporta — **validar contra Lakekeeper**) **o** desacoplar formalmente nombre de tier.
- **Lineage:** derivar `sourceRefs` del FROM/USING y pasarlos a `mergeUpstreamProvenance` (metadata del ledger + dataset nuevo). **HOY el path SQL DML NO captura procedencia — solo el wiring de pipeline lo hace: es un GAP.** **Gate:** ningún flip de escritura sin captura de provenance cableada (procedencia faltante = fallo de validación duro, no best-effort).

---

## 3 · Frontera atómica (riesgo #1: split-brain) — recomendación

**HÍBRIDO con jerarquía clara** (rechazado 2PC/XA: el REST catalog no expone participante enlistable):

1. **PRIMARIO — catalog-as-source-of-truth + reconcile-from-catalog DAEMON.** Lakekeeper (CAS sobre `metadata.json`) es la **autoridad del hecho físico**; `iceberg_sync_log`/`dataset_transactions` pasan a **proyección reconciliada FROM el catálogo** por snapshot-id/metadata-location. **Corrección del crítico de robustez:** esto no es un eslogan — es un **daemon programado, alertado y probado**, con su **propia fase**, que periódicamente diffea Lakekeeper vs ledger/sync_log y **hereda-adelante** (open→committed, sync_log faltante→insertar succeeded, marcar `datasets` native para que el poller salte). El canary se gatea en que **este loop esté vivo**, no solo en que el snapshot commitee.
2. **HABILITADOR TRANSVERSAL — commit-uuid / idempotent-replay (OBLIGATORIO, no opcional).** El re-apply idempotente vigente asume **REPLACE**; un DML no idempotente (append/delete relativo) **NO** se sana por re-run. Por eso: persistir un `operation_id`/commit-uuid en `dataset_transactions` **antes/junto** al commit, estamparlo en el **snapshot summary** Iceberg, y ante CUALQUIER fallo ambiguo (5xx/timeout/409) **NUNCA** reintentar a ciegas ni borrar metadata — hacer **read-back del current-metadata** (¿mi snapshot por commit-uuid ya aterrizó?) antes de decidir. Neutraliza el bug de corrupción de Iceberg REST (#13867 'not planned' / #9227: respuesta perdida → 409 leído como fallo → borrado del manifest que la snapshot ya referencia).
3. **COMPONENTE SAGA — reserva hard-reject + sweep por LEASE.** La reserva de coordenada (§2.5) con constraint hard-reject; el barrido de huérfanos por **heartbeat/lease, NO por TTL de edad fija** (un write lento-pero-vivo no debe ser recolectado bajo un `createTable` retrasado): el writer renueva un lease; el sweep solo reclama ficheros cuyo lease expiró Y cuya reserva no está COMMITTED; `createTable` verifica existencia de los staged (o re-stagea) como precondición.

**Matriz de fallo parcial a codificar:** (a) R2-sí/catálogo-no → orphan files, barrer por lease; (b) catálogo-sí/ledger-PENDING → heredar-adelante a COMMITTED (catálogo=verdad); (c) ledger-COMMITTED/catálogo-sin-puntero → `register_table`.

**End-state estratégico (diferido):** **WAP branch + publish fast-forward** elimina el dual-write de raíz (publish = ref update atómico dentro del catálogo), pero requiere soporte de branch en Lakekeeper + tooling no cableado.

---

## 4 · Plan por fases (inert-first, corregido en el orden)

- **F4.0 · VALIDACIÓN-FIRST (gate bloqueante) — ✅ VERDE (2026-07-10).** `scripts/duckdb/f4-write-harness.ts` contra el motor+catálogo REALES (duck-server 1.5.4 + Lakekeeper + R2), tabla scratch aislada en `main.test`, con cleanup. **CONFIRMADO empíricamente:** el guard bloquea DDL sin `allow_writes`; **CTAS** crea+commitea (⇒ principal keycloak tiene `commit/createTable` OpenFGA **y** la llave R2 tiene `PutObject` — habría fallado si no); **INSERT/UPDATE/DELETE/MERGE INTO** commitean; **visibilidad de positional-delete** (MoR) correcta en la relectura de DuckDB; estado final acumulado exacto sobre todos los snapshots; `DROP` limpia. **Resuelve las hipótesis principales de §6** (el motor SÍ escribe nuestro catálogo con llaves estáticas). **NO cubierto aún (a fases siguientes):** visibilidad de deletes **cross-engine** (que pyiceberg/ml-runner Y el read-path/Karma resuelvan los positional-deletes que ESCRIBIÓ DuckDB — el harness solo probó DuckDB leyendo sus propios deletes); `DELETE` sobre tablas **particionadas**; `ALTER TABLE RENAME` físico; columnas de identidad `__row_index`; concurrencia/OCC-409; `add_files` by-name ↔ field-ids. **Pendiente de prod (no del harness):** ROTAR las llaves R2 filtradas antes de cualquier `allow_writes` en la route.
- **F4.1 · Primitivas en duck-server (inerte) — ✅ CÓDIGO + TEST LOCAL (2026-07-10).** `DuckEngine.execute_write` (extrae `rows_affected`, asegura namespace parent-first, retry OCC-409 con backoff+jitter — `max_retries=0` por defecto = inerte, con aviso de correctitud: emparejar con commit-uuid/read-back antes de subirlo) + `ensure_namespace` (CREATE SCHEMA IF NOT EXISTS parent-first — llena el hueco vs ml-runner `_ensure_namespace`) + `_is_conflict`/`_extract_affected` (`duck.py`); write-path en `query.py` (`allow_writes && !read` → `execute_write` → envelope `{write, rows_affected}`); settings `duck_write_max_retries`/`duck_write_retry_base_ms` (`config.py`); Node `duck-client.ts` maneja el envelope de escritura + `ensureNamespace`. **Verificado local:** `services/duck-server/tests/test_write.py` **16/16** (affected en INSERT/UPDATE/DELETE/CTAS, DDL→None, `_is_conflict` +/-, retry solo-conflicto/agota/no-conflicto-no-retry/default-0, parent-first idempotente) contra DuckDB 1.5.4 + tsc 0. **✅ E2E VERDE en vivo (2026-07-10, tras deploy `bd2db30`→Railway):** `scripts/duckdb/f4-primitives-live-check.ts` contra Lakekeeper+R2 real — **CTAS `rows_affected=6`, INSERT=2, UPDATE=2, DELETE=1, `ensure_namespace` honrado**, cleanup DROP. El envelope de escritura y el count de filas afectadas funcionan contra el catálogo real.
- **F4.2 · Writer port + route gobernada (sin flip).** `sql-editor.dml` en port-registry + clasificador DML + gate (autorización de destino **fuera de banda**, §2.1) + cableado al hermano adelgazado de `withNativeControlPlane`. Inerte (defaultMode=pg → PG-sink lanza).
- **F4.3 · Reconcile-from-catalog DAEMON + chokepoint CTAS.** El daemon (§3.1) como fase de primera clase, programado y alertado. Reserva hard-reject + staged-create (§2.5). Reconciler de PENDING (heredar-adelante / limpieza por lease).
- **F4.4 · Primer canary — SOLO CTAS/replace (idempotente).** Flip de UN dataset. Ejercitar **solo CTAS/replace** (la única clase idempotente). Verificar read-your-writes en AMBOS read-paths. Enforzar single-writer por **lease** (no flag). *Corrección:* el `INSERT…SELECT` **NO es idempotente** → NO va aquí.
- **F4.5 · DML mutante (INSERT/UPDATE/DELETE/MERGE) con token de idempotencia.** commit-uuid en ledger + snapshot summary; read-back-on-ambiguous; RE-CONTAR total tras DML parcial. Aquí el DML no idempotente se vuelve seguro.
- **F4.6 · Compactación (prerrequisito de DML sostenido).** Positional-deletes/Puffin MoR se acumulan → `OPTIMIZE`/rewrite. Owner: ml-runner vs DuckDB vs job separado.
- **F4.7 · Reconciliación de rename físico (medallón).** `ALTER TABLE RENAME` vía DuckDB (1.5.4, validar contra Lakekeeper) **o** desacoplar nombre de tier.

---

## 5 · Decisiones del owner (antes de implementar)
1. **Autoridad de coordenada:** ✅ **RATIFICADO (2026-07-10, owner): Lakekeeper = verdad física; control-plane PG = valla lógica/gobernanza (proyección); el reconciler cura la divergencia en UNA sola dirección** (nunca PG→catálogo para la existencia física). Es lo que el código ya hace de facto (snapshot durable primero, PG después).
2. **Forma del reúso:** ¿`write()` gana un arm `kind:'dml'`, o F4 invoca `withNativeControlPlane` directo alrededor del duck DML? Recomendación: lo segundo (reusar control-plane, no `write()`).
3. **Enforcement point de RLS+purpose:** ¿route/clasificador aguas arriba, o extender la puerta para leer `principal.purpose` (hoy inerte)? El path UI→duck-server directo está prohibido; el punto exacto no está fijado.
4. **Autorización del destino (CRÍTICO):** confirmar el contrato de destino fuera-de-banda + deny-by-default server-side (§2.1). Es el prerequisito de seguridad del flip.
5. **Coordinación cross-engine:** ¿lease cross-proceso real (recomendado) o basta el OCC + invariante single-writer? Hoy NO hay lock cross-motor.
6. **Identidad en tablas escritas por DuckDB:** ¿estampar `__row_index/__row_id/__created_at` (preserva keyset+resolución) o aceptar identidad degradada?
7. **Lineage:** ¿emitir la arista al nodo Warehouse (write-side) o basta provenance-metadata + derivación read-side?
8. **Tier:** ¿rename físico Iceberg (`ALTER TABLE`) o desacoplar nombre de tier?
9. **Auth de duck-server para DML:** ¿basta el JWT de workspace HS256 (bearer compartido) o el DML necesita identidad de caller por-verbo (anti-IDOR)?
10. **Idempotencia interina:** ratificar **read-back-on-ambiguous** como garantía cross-store mientras Lakekeeper no honre `Idempotency-Key` (#13867 'not planned').

---

## 6 · Hipótesis externas — estado tras F4.0
- ✅ **CONFIRMADO** — la extensión iceberg de DuckDB (1.5.4) **commitea de verdad** CTAS/INSERT/UPDATE/DELETE/MERGE contra **nuestro** Lakekeeper+R2 con `ACCESS_DELEGATION_MODE 'none'` (llaves estáticas). *(F4.0 harness verde.)*
- ✅ **CONFIRMADO (infra)** — el principal keycloak tiene `commit/createTable` (OpenFGA) y las llaves R2 tienen `PutObject/DeleteObject`. *(CTAS+DROP habrían fallado si no.)*
- ✅ **CONFIRMADO (self + CROSS-ENGINE)** — DuckDB resuelve sus propios positional-deletes, **Y pyiceberg 0.11.x (ml-runner, el read-path de PROD Node→ml-runner→pyiceberg) TAMBIÉN los resuelve**. *(F4.0b `scripts/duckdb/f4-cross-engine-delete-harness.ts` verde 2026-07-10: DuckDB borra ids {2,4} de una tabla `ds_<hex>` en `main.test`; `/lakehouse/bench` da `num_rows=4` y `/lakehouse/read` devuelve `[1,3,5,6]` sin los borrados.)* **No hay landmine de filas-fantasma cross-engine.** Sub-abierto menor: no se verificó explícitamente format-version v2(Parquet posicional) vs v3(Puffin) — la lectura cruzada funciona igual; para el read-path de **Karma** (repo aparte, Puffin no unido) sigue pendiente.
- ⏳ **ABIERTO** — `ALTER TABLE RENAME` físico contra Lakekeeper (F4.7); `DELETE` sobre tablas **particionadas** (doc Cloudflare lo marca no soportado en R2 Data Catalog — verificar contra Lakekeeper); columnas de identidad `__row_index`; concurrencia/OCC-409-retry. *(No cubiertos por F4.0 — tabla scratch plana, single-writer.)*

---
*Doc vivo. Fuente base: workflow `f4-warehouse-singularity-and-approach` (8 obs + 3 SOTA + 2 críticos), 2026-07-10. El motor de lectura ya es DuckDB (F3-RETIRO); el DML del motor está probado aislado. F4 = gobernar y validar el path latente sin reintroducir split-brain ni brecha de tenencia.*
