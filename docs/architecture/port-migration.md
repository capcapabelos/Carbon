# 🔌 Registro de Migración de Puertos — al Data Space paradigm

> **Tracker vivo.** El objetivo: cada building block / recurso de Carbon deja de hablar PG crudo y pasa a ser un **enchufe del Data Space** vía la facade `loadItemForConsumption` ([dataspace-router.md](dataspace-router.md)). Approach por fases: [source-of-truth.md](source-of-truth.md).
>
> **Estados:** `FACADE` = usa `loadItemForConsumption` (paradigma pleno) · `SEAM` = usa `resolveDatasetRowSource/Sink` (enchufe a nivel seam, correcto pero no facade) · `DORMANT` = cableado al seam, executor Iceberg listo, en modo gated · `NO-EXEC` = registrado en el seam pero sin executor Iceberg → siempre PG · `RAW-PG` = habla PG crudo, **bypass** del Data Space · `N/A` = no aplica (file-backed / control-plane).
>
> Actualizado 2026-07-03.

---

## Lectura (readers)

| Puerto (readerId) | Consumidor | Estado | Nota / siguiente |
|---|---|---|---|
| `dataspace.preview` | **Interfaz Data Space** (`components/workspace/tabs/dataspace`) | ✅ **FACADE** | `item`/`sample` routes → `loadItemForConsumption`. Nuevo (2026-07-03). |
| `export.stream` | **Table export** (snapshot read) | ✅ **FACADE** | Migrado 2026-07-03 (`run-export.ts` streamRows). Delta/ledger sigue RAW-PG (sin equivalente en contract). |
| `objects.sync` | Object sync / bulk-create | 🟢 SEAM (iceberg, activo) | Ya sirve Iceberg (gated identityReady). Candidato a facade. |
| `datasets.browse` | **DatasetTab / DataAssetView / ExploreSource** (hub de lectura) | 🟡 DORMANT (STRICT) | **PRÓXIMO objetivo** — el hub del workspace. Migrar a `loadItemForConsumption(...).read()`. |
| `datasets.rows.lookup` | Lookup de fila por id | 🟡 DORMANT (STRICT) | Executor `icebergRowIdLookup` listo. |
| `graph.explorer.data` | Graph explorer (nodos/edges) | 🟡 DORMANT (STRICT) | keyset + readDatasetPage. |
| `graph.explorer.search` | Graph explorer (faceted search) | 🟡 DORMANT (STRICT) | contains post-scan. |
| `graph.explorer.values` | Graph explorer (distinct values) | 🟡 DORMANT (STRICT) | `aggregate` executor. |
| `graph.kuzu` | Kuzu graph hydration | 🟡 DORMANT (EVENTUAL) | bulk node/edge load. |
| `dashboards.aggregate` | Dashboards (AGGREGATE path) | 🟡 DORMANT (EVENTUAL) | solo path agg. |
| `studio.digest` / `studio.training_pairs` | AI Studio samplers | 🟢 SEAM (EVENTUAL) | flip-ready. |
| `datasets.export.legacy` | CSV export legacy | 🟡 DORMANT (EVENTUAL) | |
| `sdk.rows` | SDK v1 rows API | 🔴 NO-EXEC | seam llamado, sin executor → PG. |
| `sdk.files.list` · `mediaset.item` · `model.schema.infer` · `pipeline.expectations` | varios | 🔴 NO-EXEC | registrados sin executor → PG. |
| — (sourceCte) | **Pipelines compute** (input) | ⛔ **RAW-PG (LINCHPIN)** | `lib/pipelines/sourceCte.ts:101` hardcodea `FROM dataset_rows`, **esquia el seam**. Bloqueo duro (Opción A hydrate-to-temp / B Karma). |
| — (objects_resolved) | **Objects grid** | ⛔ RAW-PG (vista) | lee la vista PG `objects_resolved` (Track A base_properties). |
| — | **ML training** | ↪️ externo | ml-runner Python resuelve su tier (snapshot ref). |

## Escritura (writers)

| Puerto (writerId) | Productor | Estado | Nota / siguiente |
|---|---|---|---|
| `sync.full` · `sync.incremental` · `sync.append` | Data Gateway ingest | 🟢 SEAM (iceberg_native default) | Ya nativo R2 por defecto. |
| `cdc.append` | **CDC syncs** (4 conectores) | 🟢 SEAM (iceberg_native default) | Ya enchufado (`cdc/sink.ts`). Append-only. Facade `.write()` espera **paso 6**. |
| (native) | **EDC landing** | 🟢 nativo | `writeIcebergNativeFromParquet` siempre R2. |
| (facade native) | **Facade `write()` (rows/parquet)** | ✅ FACADE (solo iceberg) | Verificado E2E. PG-sink **LANZA** (frontera del paso 6). |
| `pipeline.output` | Pipeline / model outputs | 🔴 RAW-PG | maxMode=pg (diferido). Necesita **paso 6** + fix sourceCte. |
| — (transform-paths) | transform/join/split outputs | ⛔ RAW-PG (bypass seam) | `INSERT INTO dataset_rows` directo — **fuga de seam a cerrar**. |
| `manual.table` | Tabla manual | 🟡 mixto (flippable) | maxMode=iceberg_native, default pg. |
| `ingest.stream` · `row.edit` | streaming / edición punto | 🔴 RAW-PG (diferido) | sin primitiva Iceberg (open/commit, point-DELETE) → Karma. |
| `dataset.manifest` | **Media sets** (manifiesto) | ⚪ N/A (PG por diseño) | file-backed; los manifiestos son control-plane, NO van a Iceberg. |

---

## Los dos tracks

- **READERS → migran LIMPIO** a `loadItemForConsumption(...).read()/.stream()` (la facade tiene lectura completa con fallback PG). Orden sugerido: `datasets.browse` (hub del workspace) → `graph.explorer.*` → notebooks/SDK → dar executor a los `NO-EXEC`. Cada migración es reversible (canary-gated).
- **WRITERS → esperan el PASO 6** = unificar el PG-write en la facade `write()` (hoy lanza en PG-sink, `item-consumption.ts`). Hasta entonces, los writers ya-nativos (sync/cdc/EDC) son enchufes a nivel seam; los rezagados (pipeline.output, transform-paths, manual, ingest.stream, row.edit) siguen PG.

## Blockers de fondo (no por-puerto)
- **`sourceCte` (linchpin):** rutar por la facade (resuelve PG=no-op hoy) para quitar el único bypass hardcodeado antes de que `pipeline.output` flipee → sin split-brain.
- **transform-paths:** cerrar la fuga de `INSERT INTO dataset_rows` directo (rutar por el write-seam).
- **Fase D (gobernanza):** propagar `mergeUpstreamProvenance` en los chokepoints de creación (`createDatasetArtifact` + transform-paths + model-node) — el helper ya existe en `item-consumption.ts`.

---

*Tracker vivo — actualizar al migrar cada puerto.*
