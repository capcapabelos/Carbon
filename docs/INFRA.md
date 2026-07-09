# INFRA · Topología del runtime (única fuente de verdad)

> **Por qué existe este fichero.** El repo NO es el runtime desplegado. Los
> *defaults* del código (p.ej. `LAKEHOUSE_CATALOG_TYPE` default `sql` en
> `writer.py`) y lo committeado (docker-compose sin vars lakehouse) **no
> reflejan prod** — prod se configura con env vars en Railway, invisibles al
> repo. Leer solo el repo lleva a conclusiones falsas ("Lakekeeper no está en
> pie"). Este doc declara **qué corre dónde y en qué modo**. Se actualiza cuando
> cambia la topología.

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

| Servicio | Qué | Estado (2026-07-09) |
|---|---|---|
| **ml-runner** | plano de datos Python (materialize/train/predict + tridente lakehouse) | vivo; `app.main:app`; catálogo **`type=rest` → Lakekeeper** |
| **Lakekeeper** | catálogo Iceberg REST (`quay.io/lakekeeper/catalog:v0.13.0`) | vivo `heroic-victory-production-41dd…/catalog`; `/health`→200; warehouse `lakehouse` poblado (namespaces `datasets`/`bench`/`main.default`/`main.test`) |
| **Postgres (lakekeeper)** | metastore propio de Lakekeeper | vivo (read_pool/write_pool ok) |
| **Keycloak** | OIDC delante de Lakekeeper | vivo `charming-consideration-pro…` |
| **karma-server** | motor SQL Rust (Karma) | vivo `karma-production-fbed…`; NO consume vended-creds aún (swap = implementación real, no un flip) |
| **Postgres-wk_K**, **Redis** | soporte | vivos |
| **Supabase** | control-plane (tabla `datasets`, `dataset_transactions`, RLS) | prod; el sello D2+D6b se aplicó aquí directo |

## ml-runner: el catálogo

**PROD corre `LAKEHOUSE_CATALOG_TYPE=rest` → Lakekeeper** (confirmado por las env
vars de Railway + `/health` en vivo). El SqlCatalog quedó **dormante**. El
contrato completo de env está en [`services/ml-runner/.env.example`](../services/ml-runner/.env.example).

- **Vending** (`LAKEHOUSE_REST_VENDING`): la var está SETEADA en Railway; su
  valor (0/1) lo dice `GET /lakehouse/config` → campo `vending`. (Pendiente de
  leer y anotar aquí.)
- El **layout de tablas** pone `data/` y `metadata/` bajo un prefijo único por
  tabla (`s3://lakehouse/warehouse/<ns>/ds_<uuid>/…`) → un cred R2 scoped a la
  tabla cubre ambos (validado en `writer.py:494`).

## El tridente (cómo se sincroniza la data)

```
FUENTE ──sync/ingest──▶ ml-runner ─┬─ BYTES (Parquet)      ──▶ R2  (s3://lakehouse/warehouse/…/data|metadata)
                                    ├─ PUNTERO (metadata.json current, CAS) ──▶ LAKEKEEPER (su Postgres)
                                    └─ (control-plane lo escribe la app Next.js/TS)
app Next.js / workers ── METADATA (datasets: schema SSOT, tier, coordenada, row_count) ──▶ SUPABASE PG
```

Endpoints que disparan el tridente en el ml-runner: `POST /lakehouse/sync`
(mirror), `/lakehouse/ingest` (native), `/lakehouse/table/{init,stage,commit}`
(fan-out). Todos sobre el catálogo resuelto por `catalog_config_from_env()`.

## Dev vs prod (política: prod = verdad, dev por namespace)

- **Prod** = única fuente de verdad de estado. Escribe en el namespace
  **`main.default`**.
- **Dev / pruebas** = el mismo Lakekeeper, namespace **`main.test`** (ya existe)
  → aislado, cero infra nueva, misma FORMA de config (`type=rest`).
- **NO** hay tres formas de runtime. Una sola forma (`rest`→Lakekeeper),
  distinta solo en valores.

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
