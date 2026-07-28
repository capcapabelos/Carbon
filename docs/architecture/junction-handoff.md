# HANDOFF — Junction (el Furnace de Carbon). Estado + cómo continuar (F3)

> **Lee esto primero.** Handoff completo (act. **2026-07-28**) para retomar el hilo al instante. Estamos construyendo **Junction** = la puerta única y agnóstica de motor de Carbon (el equivalente-Furnace de Foundry), creciendo de la facade que ya existe. **F1 y F2 están HECHOS (inertes).** El siguiente paso concreto está en §7.

---

## 0 · TL;DR (dónde estamos)

- **Misión:** Junction = **la facade EVOLUCIONADA** (`loadItemForConsumption`), NO un fichero nuevo que la envuelve. Una puerta, dos caras (read/write) + una 2ª entrada `runQuery` (live-SQL), motores plurales detrás de la cintura estrecha (catálogo Iceberg+Lakekeeper). Se extrapola a TODA la plataforma (sql-editor, pipelines, jupyter, dashboards), no solo al SQL Editor.
- **F1 HECHO** (commit `599ae66`, desplegado, INERTE): Junction reubicado a su hogar `lib/compute/` + contrato `v1.2` (la firma de `runQuery` + `GovernanceContext` + ejes `Substrate`/`Engine`). Cero cambio de comportamiento.
- **F2 HECHO** (2026-07-28, INERTE): substrato ⊥ motor cableado + `EngineAdapter`/`SqlEngineAdapter` + registry de motores. tsc 0 · 1030/1030 (seam) · 12/12 (registry). **Dos premisas del plan resultaron FALSAS al contrastarlas con el código y se corrigieron** — ver §4.
- **F3 HECHO** (2026-07-28): el comparador puro `lib/compute/equivalence.ts` + las 25 sondas `feature-probes.ts` + la **cintura unificada** (`defaultIcebergNamespace()`, que cerró una divergencia VIVA) + el harness e2e `scripts/duckdb/f3-equivalence-harness.ts`. tsc 0 · **1117/1117**. Entregable: [junction-f3-equivalence.md](junction-f3-equivalence.md).
- **ACCIÓN PENDIENTE DEL OWNER:** correr el harness (necesita `DUCK_JWT_SECRET`) → su salida es la línea `features: [...]` que se pega en `lib/compute/engines/duckdb.ts`. Hasta entonces la whitelist sigue vacía y `supportsFeatures` responde "no consta".
- **SIGUIENTE = F4** (absorber el SQL Editor por `runQuery` — el primer consumidor de `SqlEngineAdapter` — y cerrar el bypass duck-direct en el MISMO PR). **← EMPEZAR AQUÍ el siguiente chat.**
- **Todo lo que Junction consume (motores) ya está construido**: DuckDB (duck-server, vivo), el clasificador/write-target de F4.2, el control-plane de escritura. F2/runQuery lo ENVUELVEN, no lo reimplementan.

---

## 1 · Qué ES Junction (la definición exacta)

La puerta única donde cualquier superficie declara QUÉ quiere —un item que consumir, o una query que ejecutar— con un contexto de gobernanza, y recibe datos **sin saber qué motor ejecutó ni dónde viven los bytes**. Desacopla plan↔ejecución (arquetipo Furnace: 3 capas — plan unificado / abstracción de motor / selección automática). **NO es** el catálogo (Lakekeeper), **NO es** un motor (DuckDB/Karma/pyiceberg van detrás), **NO es** storage (R2). Doc canónico: **[junction.md](junction.md)**. Mapa de touch-points: **[junction-execution-map.md](junction-execution-map.md)**.

**Los dos ficheros que SON Junction** (reubicados en F1 a `lib/compute/`):
- `lib/compute/contract.ts` — LA PIEDRA (solo tipos, todo deriva de aquí). Contrato `v1.2`.
- `lib/compute/junction.ts` — el COMPOSER PURO (`loadItemForConsumption` + `runQuery` stub). Cero motor propio; compone read-router/write-router/read-client/iceberg-native-write/freshness.

---

## 2 · El arco COMPLETO construido esta sesión (con commits, todos en `main`)

Contexto: veníamos migrando el SQL Editor a DuckDB y abriendo la escritura sobre el Warehouse; eso desembocó en Junction.

| Bloque | Commit(s) | Qué |
|---|---|---|
| **F3-RETIRO** (SQL Editor) | `3592f9f` | Borrado del shim PG (dialect.ts/translateQuery/baseCteString/jsonbCast + shadow.ts). **DuckDB = motor de lectura ÚNICO**. Nuevos `lib/warehouse/query/duck-plan.ts` (expande vistas a CTEs + EXPLAIN nativo) + `sql-parse.ts`. |
| **F4 diseño + gates** | `84a551b` | [f4-governed-dml-approach.md](f4-governed-dml-approach.md) (approach DML gobernado). **F4.0** (`scripts/duckdb/f4-write-harness.ts`): DuckDB 1.5.4 commitea CTAS/INSERT/UPDATE/DELETE/MERGE contra Lakekeeper+R2 real ✅. **F4.0b** (`f4-cross-engine-delete-harness.ts`): pyiceberg resuelve los positional-deletes de DuckDB ✅. |
| **F4.1** primitivas duck-server | `bd2db30`, `5857f65` | `execute_write` (rows_affected + ensure_namespace parent-first + retry OCC-409) + write-path en `/query`. E2E vivo ✅. |
| **F4.2** deny-by-default de tenencia | `5f908fe`, `10110e6` | **Clasificador read/write ROBUSTO** `classify_statement` (comentarios anidados, `EXPLAIN (ANALYZE)`, CTEs) + enforcement `write_target` (deny-by-default). Red-team adversarial: **63 bypasses → 0**, regresión permanente `tests/test_redteam.py`. Validado en vivo ✅. |
| **Junction entregable** | `84a551b`(doc), `e8245b2` | [junction.md](junction.md) + [junction-execution-map.md](junction-execution-map.md); `compute-integration.md` marcado SUPERSEDED. |
| **Junction F1** | `599ae66` | Reubicación a `lib/compute/` + contrato `v1.2` (`runQuery` peer + `GovernanceContext` + `Substrate`/`Engine`). Inerte. |

Verificación de todo: tsc 0 + vitest verdes en cada paso (duck-plan 14/14, duck-server 76/76 incl. red-team, lakehouse/query 72/72).

---

## 3 · El estado EXACTO ahora (F1 hecho, inerte)

- **`lib/compute/contract.ts`** (`v1.2`): tiene `Intent='read'|'write'|'stream'` (SIN `'query'`), `DatasetHandle` (read/stream/aggregate/write/schemaOnly), `LoadItemForConsumption`, y lo NUEVO: `GovernanceContext`, `CatalogBinding`/`CatalogBindingEntry`, `QueryRequest`, `QueryResult`, `RunQuery`, `RunQueryOpts`, y los tipos `Substrate = 'pg'|'iceberg'` + `Engine = 'duckdb'|'karma'|'mlrunner'|'pg'` (añadidos, aún NO conectados al código — eso es F2).
- **`lib/compute/junction.ts`**: `loadItemForConsumption` (real) + `runQuery` (stub que lanza `JunctionNotWiredError` — el dispatch por `EngineAdapter` es F2/F4). `DOOR_CONTRACT_VERSION='v1.2'`.
- **Inconsistencia deliberada que F2 resuelve:** el tipo `Substrate` dice `'pg'`, pero el código existente (read-router/write-router `source`/`sink`) aún dice `'postgres'|'iceberg'`. F2 los conecta (rename `postgres`→`pg`).
- **`runQuery`'s write-path ES la "capa Node de F4.2"** (el ejecutor DML gobernado) que originalmente salimos a construir — encontró su hogar elegante.

---

## 4 · F2 — ✅ HECHO (2026-07-28) + las 2 correcciones que salieron al implementarlo

**Deliverable: [junction-f2-engine-adapter.md](junction-f2-engine-adapter.md)** (actualizado con §2·bis y §3·bis). F2 = capa-2 de Furnace (abstracción de motor).

### Lo que se construyó
- **F2.0** — `Substrate` cableado a `FreshnessVerdict.source` / `CommitResult.sink` / `DatasetRowSource.source` / `DatasetRowSink.sink`, rename `'postgres'`→`'pg'`.
- **F2.1** — `lib/compute/engine-adapter.ts` (contrato base `EngineAdapter` + extensión `SqlEngineAdapter` + `isSqlEngine` + `EngineCapabilityError`/`EngineUnavailableError` + `bindingOverlaySchema`) y `lib/compute/engines/{duckdb,mlrunner,karma,pg}.ts` + `index.ts` (registry TOTAL `Record<Engine,…>`). `duckdb` es un wrapper REAL de `duck-client`; los otros tres declaran capacidades sin wrapper hueco.
- **F2.2** — ambos routers estampan `engine` en el resuelto; `ReaderPort`/`WriterPort` ganan `engine?: Engine`.

### ⚠️ Las 2 premisas que resultaron FALSAS (leer antes de fiarse de un plan futuro)
1. **"Los 4 motores implementan `runQuery`"** → **NO.** `mlrunner` **no tiene endpoint SQL** (solo ops estructuradas `/lakehouse/{read,aggregate,ingest,…}`; no hay `/query`) y `pg` no es un servicio al que mandar SQL (es la query JSONB del propio caller — el shim que F3-RETIRO borró). Por eso `runQuery` es una **extensión** (`SqlEngineAdapter`), no un método del contrato base. Añadido un 3er eje: **`available` ⊥ capacidades** (Karma sabe SQL pero no está cableado) → `EngineCapabilityError` ("no sabe") vs `EngineUnavailableError` ("no está desplegado").
2. **"Rename mecánico en ~6 ficheros, verificable por tsc"** → **NO.** Fueron **14 ficheros**, y **2 tsc no los detectaba** porque el valor se degrada a `string` en la frontera: `WarehouseTab.tsx:107` (habría degradado la UI a `'—'` **en silencio**; re-tipado a `Record<Substrate,string>` exhaustivo) y `app/api/dataspace/item/sample/route.ts:45` (el substrato **cruza el wire**). Lo que hizo el rename seguro: el valor **no se persiste en ningún sitio** (solo un log estructurado en `dataset-writer.ts:923`) → sin migración de datos ni ventana de skew.
   **Lección:** "verificable por tsc" solo vale donde el valor viaja tipado; en UI/wire/logs hay que **re-tipar la frontera**.

**Modelo:** substrato (`pg`|`iceberg` — dónde viven los bytes, lo resuelve el router) ⊥ motor (`mlrunner`|`duckdb`|`karma`|`pg` — quién computa). **La pluralidad vive en el substrato `iceberg`** (los 3 motores hablan Iceberg); PG es legacy en retiro. Hoy el motor es IMPLÍCITO (el closure `iceberg` de `run<T>` llama siempre a ml-runner); F2 lo hace explícito y plural.

**El contrato implementado** (`lib/compute/engine-adapter.ts`): base `EngineAdapter { engine, capabilities() }` + extensión `SqlEngineAdapter { runQuery(QueryRequest) → QueryResult }` + `isSqlEngine()`. Adaptores en `lib/compute/engines/`: `duckdb` = wrapper REAL de `duck-client` (mapea `QueryRequest`→`DuckQueryOpts`, `DuckQueryResult`→`QueryResult` incl. el envelope de escritura de F4.1, deriva `ensureNamespace` del `writeTarget`); `mlrunner`/`pg`/`karma` = declaración honesta de capacidades **sin wrapper hueco** (su cara estructurada ya la consume el composer). Registry TOTAL en `lib/compute/engines/index.ts` (`getEngineAdapter` · `getSqlEngine` · `availableSqlEngines`).

**DECISIONES CERRADAS (owner, 2026-07-10) — ambas respetadas:**
1. ✅ **inert-first** — se estableció el contrato + registry + adaptores + campo `engine` en el resolved, SIN tocar los ~30 `run<T>` caller-closures. Primer consumidor = `runQuery` (F4).
2. ✅ **rename `'postgres'`→`'pg'`** (14 ficheros, no 6 — ver arriba).

**Después de F2:** **F3** (equivalence harness query-semántica — puebla `features`) → **F4** (absorber el SQL Editor: su `duckQuery` a pelo pasa por `runQuery` — el PRIMER consumidor de `SqlEngineAdapter`; cerrar el bypass duck-direct en el mismo PR; el write-path = el DML gobernado) → F5 (write bajo la puerta, retirar el throw PG) → F6 (dashboards/preview al mismo gateway).

---

## 5 · Infra / motores / secretos (lo que hay que saber)

- **Cintura estrecha = catálogo/formato:** **Lakekeeper** (Iceberg REST `type=rest`), vivo en Railway; **R2** (Parquet). La fórmula FQN física sigue existiendo en dos lenguajes (`lib/warehouse/query/fqn.ts` ≡ `services/ml-runner/app/lakehouse/writer.py:416`), pero **F3.2 ya cerró el prerequisito**: el default de namespace es UNO (`defaultIcebergNamespace()`, que respeta `LAKEHOUSE_NAMESPACE` — antes el path DuckDB lo ignoraba y podía apuntar a otra tabla física) y `fqn-conformance.test.ts` falla en CI si TS y Python vuelven a divergir. ✅
- **Motores:** **DuckDB** = `services/duck-server` (FastAPI, vivo en `duck-production-ef4a.up.railway.app`, DuckDB **1.5.4**, Arrow IPC, guard read-only, `allow_writes`+`write_target` reservados al stack) — el motor interactivo. **Karma** = repo APARTE `C:\Karma` (read nativo, Substrait) — futuro. **pyiceberg** = `services/ml-runner` (writer bulk + `/lakehouse/read`). **PG** = JSONB legacy en retiro.
- **Credenciales:** vending `vended` de Lakekeeper→motor **ROTO sobre R2** (#792/lakekeeper#1630) → hoy **UNA god-key R2 estática compartida** por todos los workspaces (`ACCESS_DELEGATION_MODE 'none'`). La tenencia se enforcea aguas arriba (Node) + deny-by-default server-side (F4.2). Norte = remote-signing (`CredentialSlot` reservado, inerte).
- **Secretos para correr harnesses:** `DUCK_SERVER_URL` + `DUCK_JWT_SECRET` los pasa el OWNER inline (NO están en `.env.local`). `ML_RUNNER_URL` + `ML_RUNNER_TOKEN` + `LAKEHOUSE_*` SÍ están en `.env.local`.
- **Deploy:** `main` → Railway (duck-server) **y** Vercel (Next) auto-despliegan. tsc del proyecto es grande → usar `NODE_OPTIONS=--max-old-space-size=8192` (si no, OOM/exit 134).

---

## 6 · Convenciones y ojos (no tropezar)

- **Idioma: responder al owner en ESPAÑOL.**
- **El working tree tiene WIP PRE-EXISTENTE del owner** (dashboard, pipelines/route, projects/route, sql-editor/execute/route(WIP), sign-in/sign-up, components/*, next.config, package.json). **NO commitear eso** — al commitear, añadir SOLO los ficheros propios explícitamente (`git add <lista>`, nunca `git add -A`).
- **Harnesses de verificación** (patrón del proyecto: harness-first): `scripts/duckdb/f*.ts`. El owner los corre con su secret o me lo pasa.
- **Pendientes de primera clase antes de servir escritura autoritativa:** (1) el **cierre del control-plane en el write de DuckDB** — el adapter commitea en el catálogo pero NO registra `dataset_transactions`/`row_count`/sync-log, así que el oráculo de frescura diría "no caught up" tras una escritura correcta y los lectores STRICT caerían a PG para siempre (anotado en `lib/compute/engines/duckdb.ts` y en el entregable F2 §2·ter); (2) el **reconcile-from-catalog daemon** (f4 §3.1, catálogo=verdad/PG=proyección, ratificado, NO construido); (3) rotar las llaves R2 filtradas. *(La unificación FQN ya NO está pendiente: la cerró F3.2.)*
- **Disciplina docs+memoria:** cada iteración, barrer a estado vigente (INFRA.md = ancla infra). Docs SUPERSEDED marcados: `compute-integration.md` (framing viejo de gateway).

---

> ### ✅ F4a HECHO (2026-07-28) — Junction YA NO ES INERTE
> `runQuery` sirve el read path del SQL Editor y **el bypass duck-direct está cerrado**. Gate en vivo: `scripts/duckdb/f4a-door-parity.ts` → **11/11 paridad + 5/5 rechazos**. Entregable: [junction-f4-sql-editor.md](junction-f4-sql-editor.md).
>
> **SIGUIENTE = F4b (write).** Sigue BLOQUEADA por un prerequisito duro: el adapter `duckdb` **no cierra el control-plane** (`dataset_transactions`/`row_count`/sync-log), así que un DML por la puerta dejaría el oráculo de frescura diciendo "no caught up" tras una escritura correcta → lectores STRICT a PG para siempre. Hay que exportar/adelgazar `withNativeControlPlane` (`iceberg-native-write.ts:156`) y cablear DuckDB como **4º data-plane** ([f4-governed-dml-approach.md](f4-governed-dml-approach.md) §2.3). Hoy `runQuery` rechaza todo DML con `write-not-enabled`, a propósito.
>
> Lo de abajo es el contexto con el que se arrancó F4 (se conserva por su análisis de las 7 ramas, que sigue vigente).

## 7 · Contexto de arranque de F4 (histórico — F4a ya entregado)

**⭐ ENTREGABLE COMPLETO: [junction-f4-sql-editor.md](junction-f4-sql-editor.md) — LEER ANTES DE TOCAR CÓDIGO.** Corrige el encuadre heredado, que estaba mal dimensionado.

**El encuadre heredado ("su `duckQuery` a pelo pasa por `runQuery`") es engañoso.** La route son **1159 líneas** y eso es **una de SIETE ramas**: `external` (la BD del usuario, fuera de Junction) · `ALTER RENAME` · `CREATE/DROP VIEW` · `DESCRIBE` · `SHOW` (las cuatro = **CATÁLOGO**, y junction.md §0 dice que el catálogo NO es la puerta → **no deben ir por `runQuery`**) · `information_schema` (⚠️ **sigue ejecutando SQL en POSTGRES**, `:1052` — desmiente el "DuckDB = motor único" de los docs) · y por fin `buildDuckReadPlan`→`duckQuery` (`:1092`,`:1109`), **que es la única rama que absorbe `runQuery`**.

**F4 se PARTE, y solo la primera mitad es desbloqueable:**
- **F4a · READ (desbloqueada, ~80% del valor).** `runQuery` deja de lanzar; la route sustituye SOLO su rama 7; se cierra el bypass en el mismo PR.
- **F4b · WRITE (BLOQUEADA).** Prerequisito duro: cablear DuckDB como 4º data-plane de `withNativeControlPlane` (§5 pendientes). Sin eso, **cualquier** escritura por la puerta produce deriva de frescura.

**Los 4 huecos reales que F4a debe resolver** (detalle en el entregable §2): dos clasificadores read/write y el de Node es el débil · la tenencia se resuelve por USUARIO pero se firma por WORKSPACE (una query cross-workspace se firma con uno y lee ambos) · `QueryResult` no transporta `tablesResolved` ni el error estructurado del que dependen **los markers de Monaco** · el write bloqueado.

**3 decisiones del owner pendientes** (entregable §4): destino de `information_schema` · rechazar o no el cruce de workspaces · si se entrega F4a sola.

⚠️ **Coordinación:** `app/api/sql-editor/execute/route.ts` tiene **WIP del owner sin commitear** (derivación de tier en `CREATE VIEW`). No colisiona con la rama 7, pero hay que commitear o rebasar antes de editarlo.

Estado de decisiones del owner (todas cerradas): runQuery peer · home `lib/compute/` · GovernanceContext objeto nuevo · Lakekeeper=verdad física · F2 inert-first · rename postgres→pg. Filosofía del owner: **limpieza y escalabilidad DESDE EL FUNDAMENTO; construir la pieza UNA vez y reutilizarla; elegancia = requisito.**

---
*Handoff vivo. Ancla: junction.md (qué/por qué) · junction-execution-map.md (touch-points) · junction-f2-engine-adapter.md (F2) · f4-governed-dml-approach.md (DML) · sql-editor-duckdb-migration.md (DuckDB). Memoria: [[router-junction]], [[sql-editor-duckdb-migration]], [[duckdb-engine-decision]], [[warehouse-narrow-waist]].*
