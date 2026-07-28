# HANDOFF — Junction (el Furnace de Carbon). Estado + cómo continuar (F2)

> **Lee esto primero.** Handoff completo (2026-07-10) para retomar el hilo al instante. Estamos construyendo **Junction** = la puerta única y agnóstica de motor de Carbon (el equivalente-Furnace de Foundry), creciendo de la facade que ya existe. **F1 está HECHO y desplegado; F2 está CONFIRMADO y listo para implementar.** El siguiente paso concreto está en §7.

---

## 0 · TL;DR (dónde estamos)

- **Misión:** Junction = **la facade EVOLUCIONADA** (`loadItemForConsumption`), NO un fichero nuevo que la envuelve. Una puerta, dos caras (read/write) + una 2ª entrada `runQuery` (live-SQL), motores plurales detrás de la cintura estrecha (catálogo Iceberg+Lakekeeper). Se extrapola a TODA la plataforma (sql-editor, pipelines, jupyter, dashboards), no solo al SQL Editor.
- **F1 HECHO** (commit `599ae66`, desplegado, INERTE): Junction reubicado a su hogar `lib/compute/` + contrato `v1.2` (la firma de `runQuery` + `GovernanceContext` + ejes `Substrate`/`Engine`). Cero cambio de comportamiento.
- **F2 CONFIRMADO** (por el owner): abstracción de motor (`EngineAdapter`) + separar substrato⊥motor. Ambas decisiones cerradas: **inert-first** + **rename `'postgres'`→`'pg'`**. Plan en [junction-f2-engine-adapter.md](junction-f2-engine-adapter.md). **← EMPEZAR AQUÍ el siguiente chat.**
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

## 4 · F2 — CONFIRMADO, listo para implementar (el siguiente trabajo)

**Deliverable: [junction-f2-engine-adapter.md](junction-f2-engine-adapter.md).** F2 = capa-2 de Furnace (abstracción de motor).

**Modelo:** substrato (`pg`|`iceberg` — dónde viven los bytes, lo resuelve el router) ⊥ motor (`mlrunner`|`duckdb`|`karma`|`pg` — quién computa). **La pluralidad vive en el substrato `iceberg`** (los 3 motores hablan Iceberg); PG es legacy en retiro. Hoy el motor es IMPLÍCITO (el closure `iceberg` de `run<T>` llama siempre a ml-runner); F2 lo hace explícito y plural.

**El contrato `EngineAdapter`** (`lib/compute/engine-adapter.ts`): `{ engine, capabilities(), runQuery(QueryRequest)→QueryResult }`. Cada adapter **envuelve un cliente que YA existe**: `duckdb`→`duck-client` (+ duck-plan/fqn), `mlrunner`→`read-client`+`iceberg-native-write`, `karma`→stub, `pg`→closure legacy. Registry en `lib/compute/engines/index.ts`.

**DECISIONES CERRADAS (owner, 2026-07-10):**
1. ✅ **inert-first** — F2 ESTABLECE tipos + `EngineAdapter` + registry + adaptores (wrappers) + campo `engine` en el resolved, SIN reescribir los ~30 `run<T>` caller-closures. Primer consumidor = `runQuery` (F4).
2. ✅ **rename `'postgres'`→`'pg'`** en el enum (6 ficheros), verificable por tsc.

**Plan F2 (inert-first):**
- **F2.0 · tipos:** conectar `Substrate` a `source`/`sink` (rename `postgres`→`pg`) en los 6 sitios: `contract.ts:102` (`FreshnessVerdict.source`), `:267` (`CommitResult.sink`), `read-router.ts:54,109,151`, `write-router.ts:64,118,135`, `junction.ts:533,579,603,623,635`, `sql-source-hydration.test.ts:15`. + añadir `engine: Engine` a `DatasetRowSource`/`DatasetRowSink`. tsc verde.
- **F2.1 · `EngineAdapter` + registry** (`lib/compute/engine-adapter.ts` + `engines/{duckdb,mlrunner,karma,pg}.ts` + `index.ts`). Adaptores duckdb/mlrunner = wrappers reales; karma/pg = stubs. Test del registry + capabilities.
- **F2.2 · estampar `engine`** en el resolved de los routers + `ReaderPort`/`WriterPort` ganan `engine?`+`capabilities?` (`port-registry.ts`). Inerte (observabilidad hasta F4).
- Gate: cero cambio observable; tsc + tests verdes.

**Después de F2:** F3 (equivalence harness query-semántica) → **F4** (absorber el SQL Editor: su `duckQuery` a pelo pasa por `runQuery` — el PRIMER consumidor de `EngineAdapter`; cerrar el bypass duck-direct en el mismo PR; el write-path = el DML gobernado) → F5 (write bajo la puerta, retirar el throw PG) → F6 (dashboards/preview al mismo gateway).

---

## 5 · Infra / motores / secretos (lo que hay que saber)

- **Cintura estrecha = catálogo/formato:** **Lakekeeper** (Iceberg REST `type=rest`), vivo en Railway; **R2** (Parquet). La fórmula FQN física está DUPLICADA a mano `lib/warehouse/query/fqn.ts:32` ≡ `services/ml-runner/app/lakehouse/writer.py:416` → **prerequisito**: unificar a 1 artefacto + test de conformidad CI antes del 2º motor (§D del execution-map).
- **Motores:** **DuckDB** = `services/duck-server` (FastAPI, vivo en `duck-production-ef4a.up.railway.app`, DuckDB **1.5.4**, Arrow IPC, guard read-only, `allow_writes`+`write_target` reservados al stack) — el motor interactivo. **Karma** = repo APARTE `C:\Karma` (read nativo, Substrait) — futuro. **pyiceberg** = `services/ml-runner` (writer bulk + `/lakehouse/read`). **PG** = JSONB legacy en retiro.
- **Credenciales:** vending `vended` de Lakekeeper→motor **ROTO sobre R2** (#792/lakekeeper#1630) → hoy **UNA god-key R2 estática compartida** por todos los workspaces (`ACCESS_DELEGATION_MODE 'none'`). La tenencia se enforcea aguas arriba (Node) + deny-by-default server-side (F4.2). Norte = remote-signing (`CredentialSlot` reservado, inerte).
- **Secretos para correr harnesses:** `DUCK_SERVER_URL` + `DUCK_JWT_SECRET` los pasa el OWNER inline (NO están en `.env.local`). `ML_RUNNER_URL` + `ML_RUNNER_TOKEN` + `LAKEHOUSE_*` SÍ están en `.env.local`.
- **Deploy:** `main` → Railway (duck-server) **y** Vercel (Next) auto-despliegan. tsc del proyecto es grande → usar `NODE_OPTIONS=--max-old-space-size=8192` (si no, OOM/exit 134).

---

## 6 · Convenciones y ojos (no tropezar)

- **Idioma: responder al owner en ESPAÑOL.**
- **El working tree tiene WIP PRE-EXISTENTE del owner** (dashboard, pipelines/route, projects/route, sql-editor/execute/route(WIP), sign-in/sign-up, components/*, next.config, package.json). **NO commitear eso** — al commitear, añadir SOLO los ficheros propios explícitamente (`git add <lista>`, nunca `git add -A`).
- **Harnesses de verificación** (patrón del proyecto: harness-first): `scripts/duckdb/f*.ts`. El owner los corre con su secret o me lo pasa.
- **Pendientes de primera clase antes de servir escritura autoritativa:** el **reconcile-from-catalog daemon** (f4 §3.1, catálogo=verdad/PG=proyección, ratificado, NO construido); la **unificación FQN** (§3 execution-map); rotar las llaves R2 filtradas.
- **Disciplina docs+memoria:** cada iteración, barrer a estado vigente (INFRA.md = ancla infra). Docs SUPERSEDED marcados: `compute-integration.md` (framing viejo de gateway).

---

## 7 · Cómo arrancar F2 al INSTANTE (el siguiente chat)

1. Leer [junction-f2-engine-adapter.md](junction-f2-engine-adapter.md) (el plan) + este handoff §4.
2. **F2.0**: en `lib/compute/contract.ts`, `lib/lakehouse/read-router.ts`, `lib/lakehouse/write-router.ts`, `lib/compute/junction.ts` — conectar `Substrate` (rename valor `'postgres'`→`'pg'` en los 6 sitios) + añadir `engine: Engine` al `DatasetRowSource`/`DatasetRowSink`. Correr tsc (`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit`) + vitest lakehouse.
3. **F2.1**: crear `lib/compute/engine-adapter.ts` + `lib/compute/engines/{duckdb,mlrunner,karma,pg}.ts` + `index.ts` (registry), inertes. Test.
4. **F2.2**: estampar `engine` en el resolved + `port-registry` gana `engine?`/`capabilities?`.
5. Commitear SOLO los ficheros de F2 (recordar el WIP del owner). Verde tsc+tests. Deploy inerte si el owner lo pide.

Estado de decisiones del owner (todas cerradas): runQuery peer · home `lib/compute/` · GovernanceContext objeto nuevo · Lakekeeper=verdad física · F2 inert-first · rename postgres→pg. Filosofía del owner: **limpieza y escalabilidad DESDE EL FUNDAMENTO; construir la pieza UNA vez y reutilizarla; elegancia = requisito.**

---
*Handoff vivo. Ancla: junction.md (qué/por qué) · junction-execution-map.md (touch-points) · junction-f2-engine-adapter.md (F2) · f4-governed-dml-approach.md (DML) · sql-editor-duckdb-migration.md (DuckDB). Memoria: [[router-junction]], [[sql-editor-duckdb-migration]], [[duckdb-engine-decision]], [[warehouse-narrow-waist]].*
