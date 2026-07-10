# 🦆 DuckDB como motor de cómputo+escritura del Warehouse (detrás de Junction)

> **SPEC + HANDOFF (2026-07-09).** Decisión tomada tras deep-research (14 claims verificados adversarialmente). Este doc **drena el contexto** para que el siguiente chat retome la estrategia al instante. Cruzar con: [compute-integration.md](compute-integration.md) (Junction) · [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) (cómputo plural) · [paso6-write-approach.md](paso6-write-approach.md) + [2d3-tier-b-approach.md](2d3-tier-b-approach.md) (write-terrain nativo ya construido). Memoria: [[router-junction]], [[karma-engine-repo]], [[warehouse-narrow-waist]], [[facade-contract-review]].

---

## 0 · La decisión (una línea)

**Cómputo PLURAL detrás de Junction, por naturaleza de la operación:**

| Operación | Motor | Por qué |
|---|---|---|
| **Lectura acelerada** (analítica sub-segundo a escala) | **Karma** | Su diferencial real = el índice zonemap/bloom/puffin. Es un acelerador de LECTURA. |
| **Cómputo + ESCRITURA/DML** (SELECT interactivo, `CTAS`/`INSERT`/`MERGE`/`UPDATE`/`DELETE`) | **DuckDB (al 100%)** | Único motor embebible con **DML Iceberg COMPLETO hoy** sobre Lakekeeper+R2. |
| **ML** (train/predict) | **ml-runner** (Python) | Ya existe; ortogonal. |
| **Escritura nativa de pipelines** (write-terrain Tier B) | **ml-runner/PyIceberg hoy → candidato a converger en DuckDB** | Ver §6 (oportunidad de consolidación). |

**El norte del major:** el **SQL Editor deja de ser un shim JSONB-sobre-PG read-only** y pasa a ser un **motor de verdad sobre el Warehouse** — SQL real sobre Iceberg, `information_schema` real del catálogo, y **DML completo** — con DuckDB como ejecutor detrás de Junction. Karma queda como acelerador de lectura enchufado por la misma puerta.

---

## 1 · Por qué DuckDB (la evidencia del research)

**Confianza:** DuckDB-DML + iceberg-rust-append-only + Lakekeeper/R2 = **verificados 3-0** (votación adversarial). Trino/Spark/StarRocks = source-attested primario (verificación cortada por límite de sesión). Fuentes al pie.

- **DuckDB tiene DML Iceberg COMPLETO** (2025–2026): `INSERT`+`CTAS` en v1.4.0, `UPDATE`+`DELETE` en v1.4.2, **`MERGE INTO` en v1.5.3** (may-2026), `ALTER TABLE`. Contra un **catálogo Iceberg REST**, con **Lakekeeper y R2 nombrados explícitamente**. Solo **merge-on-read (positional deletes)**, sin copy-on-write. Licencia **MIT**. Binario/librería único → **embebible, ops-cero** (encaja con soberano + equipo de 3).
- **DataFusion / iceberg-rust (el cimiento de Karma) es WRITE-INMADURO:** Read + Insert/append + equality-deletes + (0.9.0) `CREATE TABLE`, pero **SIN `MERGE`/`UPDATE`/`DELETE`/`CTAS`**; su `insert_into` DataFusion es **append-only**. ⇒ construir DML completo sobre Karma = **reimplementar lo que DuckDB ya trae**. Por eso Karma NO es el motor de escritura del editor.
- **Trino/Spark** hacen DML maduro pero son **clúster JVM** → chocan con soberano/embebible/3-personas. **StarRocks 4.0** = 1er MPP con DML real, pero sobredimensionado a ≤50M.

**Fuentes primarias:** [DuckDB Iceberg writing](https://duckdb.org/docs/current/core_extensions/iceberg/writing) · [DuckDB new-iceberg-features (may-2026)](https://duckdb.org/2026/05/29/new-iceberg-features) · [DuckDB REST catalogs](https://duckdb.org/docs/lts/core_extensions/iceberg/iceberg_rest_catalogs) · [apache/iceberg-rust 0.9.0](https://iceberg.apache.org/blog/apache-iceberg-rust-0.9.0-release/) · [JanKaul/iceberg-rust](https://github.com/JanKaul/iceberg-rust) · [Lakekeeper engines](https://docs.lakekeeper.io/docs/0.9.x/engines/) · [StarRocks 4.0](https://docs.starrocks.io/releasenotes/release-4.0/). Informe completo en el historial del chat (síntesis manual desde `tasks/wgvqiwi6i.output`).

---

## 2 · De dónde partimos (el SQL Editor HOY)

`app/api/sql-editor/execute/route.ts` — dos modos:
- **External:** contra la BD propia del usuario (Postgres/MySQL real). No es el Warehouse. Se queda.
- **Internal (el Warehouse) = el shim a retirar:**
  - **Reads:** SELECT/WITH/EXPLAIN read-only sobre **`dataset_rows` (JSONB)** + traducción dialecto Spark→PG (`lib/warehouse/query/dialect.ts`) + hydrate-to-inline-jsonb para nativos. Las "tablas" son filas JSONB tras una capa de traducción, NO tablas SQL.
  - **Catálogo:** `SHOW`/`DESCRIBE`/`information_schema` **sintetizados a mano** desde Supabase `datasets` (forma fija, parcial). **Síntoma:** `SELECT character_maximum_length FROM information_schema.columns` → `column does not exist` (el shim tiene 8 columnas fijas; `route.ts:1167`).
  - **Writes:** **casi ninguna** — solo metadata (`ALTER TABLE … RENAME` para tiering medallion, `CREATE VIEW`). Todo DML de datos lo **rechaza** el gate read-only (`route.ts:1135`).

**La inversión irónica:** el write-terrain de pipelines ya es Iceberg nativo (Tier B, cerrado esta sesión), pero el SQL Editor sigue en un shim read-only. DuckDB lo cierra.

---

## 3 · Arquitectura objetivo

```
Usuario → SQL Editor (UI)
             │  SQL
             ▼
        JUNCTION  (lib/compute/gateway.ts — el router, plan↔ejecución desacoplado)
             │
     ┌───────┼───────────────────────────┐
     ▼       ▼                           ▼
  KARMA    DuckDB                    ml-runner
 (lectura  (cómputo + DML:          (ML train/predict)
  índice)   SELECT/CTAS/INSERT/
            MERGE/UPDATE/DELETE)
             │
             ▼
   Lakekeeper (Iceberg REST catalog)  ←── commit atómico (la cintura)
             │
             ▼
        R2 (Parquet + metadata Iceberg)
```

- **DuckDB adjunta el catálogo Lakekeeper** (Iceberg REST) → `information_schema`/`SHOW`/DDL **REALES** del catálogo (adiós al shim sintetizado). Lee/escribe Iceberg en **R2** (S3-compat, endpoint override).
- **DuckDB es cómputo STATELESS** — las tablas viven en Iceberg/R2, no en un fichero DuckDB local. Se puede escalar/reciclar sin estado.
- **Junction** decide el motor por operación: lectura hot-path indexada → Karma; SELECT general + todo DML → DuckDB. Un solo contrato, cómputo plural (patrón narrow-waist verificado vs UC/Foundry).

---

## 4 · El spec de integración (qué se construye)

1. **Deployment de DuckDB (RESUELTA 2026-07-09 → servicio dedicado):** un **"duck-server"** que espeja `karma-server` (Railway/on-prem, el SQL Editor le llama por HTTP/Arrow-Flight) — separación limpia, escala aparte, **aísla el binario nativo del serverless de Vercel** (donde chocaría con límites de tamaño/cold-start), y encaja con Junction como router de servicios. Descartado el embebido in-process (`@duckdb/node-api` en Next) por acoplar el motor al web tier. **F0 es agnóstico** (smoke por script); el servicio se materializa en F1+.
2. **Catalog binding:** DuckDB `ATTACH` al Lakekeeper REST (`LAKEHOUSE_REST_URI`, auth OIDC keycloak) + creds R2 (§7 vending). Reemplaza el `information_schema` sintetizado por el real.
3. **Read path:** el SELECT interno del SQL Editor → DuckDB (SQL Iceberg real). **Retirar el shim** `dialect.ts` + hydrate-to-inline-jsonb + el `information_schema` a mano.
4. **Write path (lo nuevo):** habilitar `CTAS`/`INSERT`/`MERGE`/`UPDATE`/`DELETE` en el editor → DuckDB. Reutiliza/converge con el write-terrain (§6). El gate read-only (`route.ts:1135`) se abre para DML gobernado.
5. **Junction:** DuckDB se enchufa por **ADBC / Arrow(-Flight-SQL)** — su **Substrait es débil** (extensión community, solo producer), así que Junction le habla **SQL/Arrow, NO planes Substrait** (a Karma sí Substrait). Documentar esta asimetría en el contrato de Junction.
6. **Gobernanza:** la puerta (`loadItemForConsumption`) sigue siendo el punto de política (RLS, purpose, lineage). DuckDB ejecuta DENTRO de ese marco, no lo esquiva.

---

## 5 · Fases (rollout seguro, inert-first)

- **F0 · Stand up DuckDB + attach Lakekeeper (inerte): ✅ VERDE (2026-07-09, DuckDB 1.5.4).** Script `scripts/duckdb/f0-smoke.sql` + runner `f0_smoke.py`. Validado contra el Lakekeeper de prod: `ATTACH` OK (OIDC keycloak) · 23 tablas · `lake.bench.ds_*` → 1.500 filas y `SELECT *` devolvió **data real de R2 con creds estáticas, sin 403** (workaround al vending confirmado). **Hallazgos (aplican a fases siguientes):** (a) un catálogo Iceberg REST adjunto **NO expone `information_schema`** → la introspección real (F2) va por **`duckdb_tables()`/`duckdb_columns()`**; (b) namespaces Lakekeeper = **schemas planos** (`bench`/`datasets`/`main`), no `main.default`; (c) **`LOAD icu` obligatorio** (las `ds_*` llevan `__created_at TIMESTAMPTZ`); (d) materializar tz a Python pide `pytz` → el **duck-server debe devolver Arrow**; (e) **`count(*)` es metadata Iceberg** (no prueba read de datos) — el `SELECT *` sí. Cero cambio en el editor.
- **F1 · duck-server + read shadow:**
  - **Vehículo ✅ CONSTRUIDO Y VALIDADO (2026-07-09):** `services/duck-server/` — servicio FastAPI (lean, espeja ml-runner) que reutiliza el setup DuckDB de F0. Endpoints `/health` (+`?deep=1`), `POST /query` (→ **Arrow IPC**, guard read-only, `allow_writes` para F4), `/tables`, `/config`. Probado localmente contra el Lakekeeper de prod: los 4 endpoints verdes, data real vía Arrow (sin pytz), write-guard bloquea CREATE/DROP con 400. Extensiones pre-descargadas en la imagen (Dockerfile). **✅ DESPLEGADO Y VIVO en Railway** (`duck-production-ef4a.up.railway.app`, branch `feat/duck-server`, Root Directory `services/duck-server`): `/health?deep=1` → 23 tablas, `/query` devuelve data real de R2 — **networking intra-Railway duck-server→Lakekeeper→R2 validado**.
  - **Read shadow (sub-paso siguiente):** el SQL Editor internal-mode enruta el SELECT a duck-server **en sombra** (diff vs el path JSONB actual) — como el harness diferencial que se pidió para Karma. Gate por-query.
- **F2 · `information_schema`/`SHOW` reales:** servir el catálogo desde DuckDB/Lakekeeper → **arregla el bug de `character_maximum_length`** de raíz (deja de ser un shim).
- **F3 · Flip read:** DuckDB pasa a autoritativo en lecturas; **retirar el shim** `dialect.ts` + hydrate + info_schema sintetizado.
- **F4 · DML (la bestia):** habilitar `CTAS`/`INSERT`/`MERGE`/`UPDATE`/`DELETE` gobernado. Converger con el write-terrain (§6).
- **F5 · Junction formal:** el editor deja de tener lógica de motor propia; llama a Junction (`lib/compute/gateway.ts`), que enruta Karma(read)/DuckDB(write+compute).
- **F6 · Compactación:** job de mantenimiento (los MoR positional-deletes se acumulan) — `OPTIMIZE`/rewrite periódico.

---

## 6 · Oportunidad de consolidación (write-terrain ↔ DuckDB)

**Clave estratégica:** acabamos de construir el write-terrain nativo (Tier B) que escribe Iceberg vía **ml-runner/PyIceberg** (replace/upsert/append/append_new/delta/model). DuckDB hace **el mismo DML nativo** sobre el mismo catálogo. Como la cintura es el catálogo (cualquier motor que hable Iceberg REST escribe seguro por el commit atómico), **DuckDB y ml-runner coexisten hoy** y **DuckDB es candidato a SUBSUMIR el rol de escritura de ml-runner** más adelante (una sola ruta de write DML para pipelines Y editor). NO forzar ahora (el write-terrain funciona); es una consolidación futura que reduce superficie. Registrarlo como norte, no como bloqueo.

---

## 7 · Decisiones abiertas / riesgos (para el siguiente chat)

1. **Deployment: RESUELTA 2026-07-09 → servicio dedicado (duck-server)**, espeja `karma-server`. Refuerzo sobre la rec original: el **binario nativo de DuckDB no encaja en el serverless de Vercel** (tamaño/cold-start) → el embebido queda descartado. F0 es agnóstico (script); el servicio llega en F1+.
2. **Creds R2: RESUELTA 2026-07-09 → llaves estáticas interim; vending diferido como norte.** ⚠️ **Hallazgo (deep-research 2026-07-09):** DuckDB **NO consume bien el credential-vending de Lakekeeper hoy** — con `ACCESS_DELEGATION_MODE=vended_credentials` la metadata carga pero **leer los data files da 403**, porque DuckDB reutiliza las creds *scoped al `metadata_path`* para el `data_path` sin re-pedir creds de datos (PyIceberg sí lo hace bien). Bug activo/sin fix: [duckdb-iceberg #792](https://github.com/duckdb/duckdb-iceberg/issues/792) (scope metadata≠data), [#670](https://github.com/duckdb/duckdb-iceberg/issues/670) (remote-signing, abierto sin milestone), [duckdb #19185](https://github.com/duckdb/duckdb/discussions/19185). El release v1.5.3 (may-2026) NO lo toca. ⇒ **F0 usa las `LAKEHOUSE_S3_*` estáticas** que ml-runner ya usa (DuckDB sí lee data con SECRET s3 + `ACCESS_DELEGATION_MODE none`). El **vending SOTA** ([[openface-sota-lakekeeper]]) queda **gated en #792/#670**; re-validar cada release DuckDB. (Ojo: el R2 Data Catalog *nativo* de Cloudflare sí vende OK con DuckDB≥1.4, pero **no es nuestro catálogo** — usamos Lakekeeper por soberanía + OIDC/OpenFGA.)
3. **Merge-on-read only:** sin copy-on-write → positional-deletes se acumulan → **compactación** obligatoria (F6). A ≤50M manejable.
4. **Single-node:** techo si algún día >100M/distribuido (ahí Trino/StarRocks). Fuera de scope mid-market.
5. **Substrait débil en DuckDB:** tensión con Junction-Substrait. Junction habla Arrow/ADBC a DuckDB, Substrait a Karma. Definir el contrato de Junction para 2 dialectos de plan.
6. **Versión DuckDB:** el DML es MUY reciente (MERGE en v1.5.3, may-2026) → **fijar versión ≥1.5.3** y re-validar cada release (espacio vivo).
7. **Reconciliar con el contrato de la puerta:** DuckDB ejecuta bajo `loadItemForConsumption`/Junction (gobernanza, RLS, lineage) — NO como bypass. El seam/ratchet `dataset_rows` no aplica (DuckDB no toca PG; escribe Iceberg).
8. **Karma re-scope:** Karma pasa de "motor SQL" a **acelerador de lectura**; su harness diferencial (bloqueante ya identificado) sigue siendo el gate para servir lecturas en serio.

---

## 8 · START HERE (para el siguiente chat)

**Estado de esta sesión (write-terrain):** Tier B CERRADO — `pipeline.output` nativo espectro completo, pusheado a `main` (`2d41494`). Junction registrado como nombre del router.

**Decisión de este handoff:** Karma=read, **DuckDB=cómputo+escritura al 100%**, detrás de Junction. El SQL Editor → motor real.

**F0 ✅ VERDE (2026-07-09, DuckDB 1.5.4):** `ATTACH` al Lakekeeper vivo (`heroic-victory-production-41dd…/catalog`, warehouse `lakehouse`, OIDC keycloak) con creds R2 estáticas + `ACCESS_DELEGATION_MODE none`, y **lectura real de R2** (23 tablas; `lake.bench.ds_*` → 1.500 filas vía `SELECT *`, sin 403). Artefacto: `scripts/duckdb/f0-smoke.sql` + `f0_smoke.py`. Los 5 hallazgos en §5.

**§7.1/§7.2 RESUELTAS.** **F1 duck-server ✅ DESPLEGADO Y VIVO en Railway (2026-07-09):** `services/duck-server/` (FastAPI, `/query`→Arrow, guard read-only, `/tables`, `/config`, `/health`) en `duck-production-ef4a.up.railway.app` (branch `feat/duck-server`) — `/health?deep=1`→23 tablas, `/query`→data real de R2. **SIGUIENTE:** (1) **read-shadow** — cablear el SELECT internal-mode del SQL Editor (`app/api/sql-editor/execute/route.ts`) a duck-server en sombra (diff vs JSONB); (2) opcional PR `feat/duck-server`→main.

**Punteros:** este doc · el research (chat / `tasks/wgvqiwi6i.output`) · `compute-integration.md` (Junction/gateway) · `app/api/sql-editor/execute/route.ts` (el shim a retirar) · `lib/warehouse/query/dialect.ts` (a borrar en F3) · [[karma-engine-repo]] (Karma re-scope a lectura) · [[warehouse-narrow-waist]] (por qué cómputo plural).

---

*Spec viva. La bestia = DuckDB (DML completo, embebible, MIT) para cómputo+escritura + Karma (índice) para lectura, ambos detrás de Junction sobre Lakekeeper+R2. Mantener al día conforme aterrice cada fase.*
