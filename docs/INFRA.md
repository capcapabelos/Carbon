# INFRA · Topología del runtime (única fuente de verdad)

> **Por qué existe este fichero.** El repo NO es el runtime desplegado: prod se
> configura con env vars en Railway, invisibles al repo. Leer solo el repo (o los
> *defaults* del código, o lo committeado como docker-compose sin vars lakehouse)
> lleva a conclusiones falsas ("Lakekeeper no está en pie"). Este doc declara
> **qué corre dónde y en qué modo**; se actualiza cuando cambia la topología.
> (P2.5: los defaults de catálogo del código ya se alinearon a `rest` para no
> mentir — pero la verdad sigue siendo el runtime, no el default: `/lakehouse/config`.)

## Regla de oro (para no volver a confundirse)

| Fuente | Es verdad de… |
|---|---|
| **El sistema vivo** (Railway) | el **ESTADO** (datos, catálogo, qué modo corre) |
| **El repo** (este doc + `.env.example`) | el **CÓDIGO** y el **CONTRATO** (nombres de vars + valores de MODO) |
| **`GET /lakehouse/config`** | el **puente**: un probe autenticado = el modo real en vivo |
| **Railway dashboard** | los **SECRETOS** (y solo ahí) |

**Nunca deduzcas el modo de prod del default del repo. Haz el probe.**

## Cómo leer el estado en vivo (1 comando cada uno)

```bash
# ¿En qué modo corre el ml-runner? (catalog_type, warehouse, vending, namespace, auth)
curl -sS -H "Authorization: Bearer $ML_RUNNER_TOKEN" "$ML_RUNNER_URL/lakehouse/config"

# ¿Lakekeeper vivo?
curl -sS https://heroic-victory-production-41dd.up.railway.app/health
```

## Topología (Railway = prod)

| Servicio | Qué | Estado (act. 2026-07-29) |
|---|---|---|
| **ml-runner** | plano de datos Python (materialize/train/predict + tridente lakehouse) | vivo; `app.main:app`; catálogo **`type=rest` → Lakekeeper** |
| **Lakekeeper** | catálogo Iceberg REST (`quay.io/lakekeeper/catalog:v0.13.0`) | vivo `heroic-victory-production-41dd…/catalog`; `/health`→200; warehouse `lakehouse` poblado (namespaces `datasets`/`bench`/`main.default`/`main.test`) |
| **Postgres (lakekeeper)** | metastore propio de Lakekeeper | vivo (read_pool/write_pool ok) |
| **Keycloak** | OIDC delante de Lakekeeper | vivo `charming-consideration-pro…` |
| **karma-server** | motor SQL Rust (Karma) | vivo `karma-production-fbed…`; **INERTE** (falta `KARMA_SQL_URL`); NO consume vended-creds aún |
| **duck-server** | motor SQL/DML embebido (DuckDB + extensión `iceberg`) | vivo `duck-production-ef4a…`; **es quien sirve hoy el tráfico del SQL Editor** por la puerta (F4a) y ejecuta el DML gobernado (F4b, canary por dataset). ⚠️ Ni DuckDB ni su extensión están **pineados** |
| **workers** | el cluster de workers de Node — polling de fuentes, schedulers del lakehouse (`ratify`, retención, reconciliador), colas | ⚠️ **el repo declara el servicio pero INFRA no lo nombraba.** Se construye con **`Dockerfile.workers`** y arranca `npm run workers` → `scripts/start-workers.ts`. **Es el servicio donde viven TODAS las env-vars `ENABLE_LAKEHOUSE_*` y `INDEX_BIRTH_DOOR_POLLING`** — no el frontend de Vercel ni ml-runner. El nombre exacto del servicio en Railway hay que leerlo del dashboard: identifícalo por su *build source* (`Dockerfile.workers`) o su *start command* (`npm run workers`) |
| **Postgres-wk_K**, **Redis** | soporte | vivos |
| **Supabase** | **INDEX** — el pilar 3: gobernanza, linaje, metadata (ver abajo) | prod; sello D2+D6b aplicado aquí directo. **Sin tracker de migraciones → el schema vivo DERIVA de `supabase/migrations` y puede driftar**: léelo con `scripts/dataspaces/audit-migration-drift.ts`, no con los ficheros ([runbook](runbooks/controlplane-db-drift.md)) |

**La puerta:** ningún servicio de arriba se alcanza directamente desde una superficie. **Junction** (`lib/compute/junction.ts`) es la puerta única y agnóstica de motor: resuelve identidad → puntero → modo → frescura → gobernanza, y **selecciona** qué motor ejecuta. Ver [architecture/junction.md](architecture/junction.md).

## ml-runner: el catálogo

**PROD corre `LAKEHOUSE_CATALOG_TYPE=rest` → Lakekeeper** (confirmado por las env
vars de Railway + `/health` en vivo). El contrato completo de env está en
[`services/ml-runner/.env.example`](../services/ml-runner/.env.example).

**P2.5 · SqlCatalog RETIRADO como modo de runtime.** El default del código se
alineó a `rest` (3 sitios en `writer.py`), y la rama `SqlCatalog` de `build_catalog`
quedó como `elif` **LEGACY** con `else: raise` (fail-loud ante un type desconocido).
Lo único que aún la mantiene viva es el tool de adopción one-shot
(`register_service.py` / `scripts/register_tables.py`, ya consumido = break-glass).
La eliminación física de la rama + del DSN `iceberg_catalog` Postgres se hará al
desmantelar ese Postgres.

- **Vending (`LAKEHOUSE_REST_VENDING`): OFF — y debe seguir OFF (diferido).** Prod corre
  **metadata-only**: Lakekeeper gobierna el catálogo, el FileIO usa la llave R2 estática
  (`LAKEHOUSE_S3_*`). Se probó `=1` (2026-07-09) y **rompió READS y WRITES**: R2 rechaza
  las creds que vende Lakekeeper (writes → `CreateMultipartUpload` 400; reads → `HeadObject`
  400). Causa: la temp-cred de R2 no concede multipart ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630);
  la Temp-Credentials API de R2 aún no soporta `actions`) + probable storage-profile sin R2
  Admin token válido; los overrides de cliente son **inertes** (el config del catálogo manda).
  **Ruta SOTA (diferida, con las escrituras) = REMOTE-SIGNING** — Lakekeeper firma cada request
  con creds plenas (incluido multipart); requiere `FsspecFileIO` + `s3.signer`, NO
  vended-credentials. Interim actual = llaves estáticas (funciona).
- El **layout de tablas** pone `data/` y `metadata/` bajo un prefijo único por
  tabla (`s3://lakehouse/warehouse/<ns>/ds_<uuid>/…`) → un cred R2 scoped a la
  tabla cubre ambos (validado en `writer.py:494`).

## Los tres pilares (antes «el tridente»)

```
FUENTE ──sync/ingest──▶ ml-runner ─┬─ ① BYTES (Parquet)     ──▶ R2  (s3://lakehouse/warehouse/…/data|metadata)
                                    └─ ② PUNTERO (metadata.json current, CAS) ──▶ LAKEKEEPER (su Postgres)

app Next.js / workers ──────────────── ③ INDEX ─────────────────▶ SUPABASE PG
```

**③ INDEX = el pilar de gobernanza** (nuestro Unity Catalog). Y dentro de él la distinción que **este diagrama antes ocultaba**, porque metía todo bajo «METADATA»:

| Lo que es de Index (se queda) | Lo que es ANDAMIO (sale) |
|---|---|
| `schema` SSOT, `tier`, la coordenada `catalog.schema.name`, linaje, procedencia/dataspace, permisos, ontología, versiones de esquema, y la **intención** del ledger | `row_count`, `size_bytes`, `column_count`, `current_transaction_id`, `status`/`last_sync_at`, `iceberg_sync_log`, `iceberg_freshness()`, `lakehouse_*_flags` |

La regla: **Index guarda lo que el catálogo no puede saber; lo que el catálogo sabe, se le pregunta.** Inventario completo en [architecture/warehouse-index.md](architecture/warehouse-index.md); el plan de retirada, en [architecture/warehouse-scaffolding-retirement.md](architecture/warehouse-scaffolding-retirement.md).

⚠️ **`row_count` está hoy TRIPLICADO** (`datasets` + `dataset_transactions` + `iceberg_sync_log`) y lo estampan 28 sitios vivos. Es el ejemplo canónico de andamio: el catálogo ya lo tiene en el `total-records` del snapshot.

Endpoints que disparan el tridente en el ml-runner: `POST /lakehouse/sync`
(mirror), `/lakehouse/ingest` (native), `/lakehouse/table/{init,stage,commit}`
(fan-out). Todos sobre el catálogo resuelto por `catalog_config_from_env()`.

## Dev vs prod (política: prod = verdad, dev por namespace)

Una sola FORMA de runtime (`rest`→Lakekeeper); dev/prod se separan por **namespace**,
no por otra config. Convención en el warehouse `lakehouse`:

| Namespace | Uso | Datasets (2026-07-09) |
|---|---|---|
| **`main.default`** | **PROD** — el estado real | **78** |
| **`main.test`** | **DEV / PRUEBAS** (el sufijo `-test` a nivel de catálogo) | **6** |
| `bench` | instrumentación (latency bench) | tooling |
| `datasets` | **LEGACY pre-D3** (congelado; se retira con D3.2) | — |
| `<NULL>` | sin `iceberg_namespace` (PG-only / no materializadas) | **13** |

La convención **ya es real en los datos** (78 prod / 6 dev). ⚠️ **Trampa latente:** el
env de prod es `LAKEHOUSE_NAMESPACE=datasets` (fallback plano legacy), no `main.default`
— una escritura sin namespace resuelto caería en `datasets`. FIX (1 env-var en Railway):
**`LAKEHOUSE_NAMESPACE=main.default`**. El estado real se ve en `/lakehouse/config`.

- **Dev/pruebas** = mismo Lakekeeper, `LAKEHOUSE_NAMESPACE=main.test` → aislado de
  prod, cero infra nueva. Nunca mezclar en `main.default`.
- **Ojo (no es solo el default):** el namespace de escritura se resuelve del
  **`datasets.iceberg_namespace`** del dataset (born-in-place D3), no de un default
  de código; `'datasets'` es fallback de último recurso. Por eso la separación
  dev/test se hace por env explícito (`main.test`), **NO** cambiando ese default
  (redirigiría datasets legacy no-pinneados al namespace de test).
- **¿En qué namespace estoy?** `GET /lakehouse/config` → campo `namespace`.

### Decoys retirados ✅ (2026-07-09)

- **Spike SQLite local** — BORRADOS `scripts/iceberg_spike.py`,
  `scripts/chunked_ingest_smoke.py`, `scripts/requirements-spike.txt`,
  `app/main_lakehouse.py`, `Dockerfile.lakehouse`, `requirements-lakehouse.txt`.
  La TERCERA forma (catálogo SQLite) que despistaba ya NO existe en el repo.
- **`services/ml-runner/.env.lakehouse`** — los scripts EDC/dataspaces migrados a
  leer las creds R2 de `.env.local` (`services/edc-service/*.sh`,
  `scripts/dataspaces/*`), así que el fichero **ya NO tiene ninguna referencia en
  el repo**. ⚠️ **Acción del operador:** borrar el fichero local + **rotar las
  claves R2** (estuvieron filtradas en chat).
- **`docker-compose.yml`** ml-runner — no setea vars lakehouse a propósito (sirve
  compute local, no el camino lakehouse); NO es un decoy. El modo real siempre se
  lee por `GET /lakehouse/config`.
