# 🚰 PIEZA · INGESTION — de la fuente al bucket

| | |
|---|---|
| **Versión** | **v0.1** — primera imagen trazada en código |
| **Estado** | ⚠️ **Vive en el paradigma ANTERIOR al cluster** |
| **Última medición** | **2026-08-12** — trazado en código, extremo a extremo |

---

## Qué es

> **El único camino por el que entra dato nuevo al lakehouse.** Lee una fuente
> externa, acuña su coordenada en Index y aterriza Parquet en R2.

### Qué NO es

- **No es Spark.** El cómputo del cluster **no participa**: la extracción es Node y
  la escritura es Python/PyIceberg. La ingesta se quedó en el paradigma anterior.
- **No es el write-path del SQL Editor.** Aquél entra por la puerta (Junction) y
  escribe con el motor. Éste es un carril **separado**, con otras piezas y otras
  garantías.
- ⛔ **No está gobernada por la cara.** Ver §«Lo que el trazado destapa».

---

## El flujo, tal como está en el código

```
 ① FUENTE — el Postgres del cliente
    credencial en Index · su `metadata` lleva el destino (catálogo + esquema)
      │
 ② EXTRACCIÓN — Node
    lib/workers/polling/postgresql-polling-worker.ts   → PostgreSQLPollingWorker
    lib/workers/polling/base-polling-worker.ts         → el motor común de sondeo
    lib/workers/adapters/database/postgresql-adapter.ts → introspección + lotes
    ⭐ v7: `fetch batch → yield` — streaming. El límite en Node es UNA fila
      │
 ③ COORDENADA — Index          lib/workers/polling/dataset-writer.ts
    findOrCreateDataset() ─▶ acuña (workspace, schema_id, name)
    ⭐ Aquí, y sólo aquí, la ingesta toca gobernanza: el dataset NACE con su sitio
      │
 ④ EL DESVÍO                   resolveDatasetRowSink(dataset)
    ├── 'iceberg'  ⇒ el camino vivo
    └── 'pg'       ⇒ ⛔ CAMINO MUERTO (ver abajo)
      │
 ⑤ TRANSPORTE — Node → Python  lib/lakehouse/iceberg-native-write.ts
    writeIcebergNativeSnapshot  (un POST)   ·  writeIcebergNativeFanout (por particiones)
    lib/lakehouse/ingest-client.ts
      └─ POST {WAREHOUSE_WRITER_URL}/lakehouse/ingest   · NDJSON en streaming
         (meta + una fila por línea; Node nunca sostiene el dataset en memoria)
      │
 ⑥ ESCRITURA — warehouse-writer (Railway)  services/ml-runner/app/lakehouse/writer.py
    PyIceberg · build_catalog(type='rest', uri = LAKEHOUSE_REST_URI)
    ⛔ LAKEHOUSE_REST_URI = https://heroic-victory-…/catalog  →  LAKEKEEPER DIRECTO
    PyArrow → Parquet   ·   catálogo → commit del snapshot
      │
 ⑦ BYTES — Cloudflare R2 (bucket `lakehouse`, WEUR)
```

---

## Lo que el trazado destapa

### ⛔⛔ ① La ingesta NO pasa por la cara — ninguna puerta la gobierna

El escritor de producción lee `LAKEHOUSE_REST_URI` de **su propio entorno de
Railway**, y apunta a **Lakekeeper directamente**, no a `/api/iceberg`.

```bash
railway variables -s warehouse-writer | grep LAKEHOUSE_REST_URI
# → https://heroic-victory-production-…   (Lakekeeper, no la cara)
```

⇒ **Las dos puertas de gobernanza se saltan enteras:** ni la de la cara (*«¿puede
este motor?»*) ni la de Junction (*«¿puede esta persona?»*). La ingesta escribe con
la identidad `lakekeeper-warehouse-writer` contra el catálogo, y **nadie le pregunta
nada**.

> Es exactamente la advertencia que `catalog-authz.ts` lleva escrita en su cabecera:
> *«No cierra la red. Si los motores pueden seguir apuntando a Lakekeeper
> directamente, esto no aplica nada.»* **No era una hipótesis: es el camino por el
> que entra todo el dato.**

### ⛔ ② El sink `pg` es código muerto que fallaría en caliente

`dataset-writer.ts` conserva SQL contra **`dataset_rows`** —`DELETE FROM`,
`INSERT INTO`, `SELECT data FROM`— y esa tabla **ya no existe**: se borró el
2026-07-31 (migración `20261262`). Su propio log todavía dice *«dataset_rows WILL be
written»*.

Hoy no se ejecuta porque el sink resuelve a `iceberg`. Pero si un dataset resolviera
a `pg` —un pin de entrada de pipeline, un flag rancio en un worker sin reiniciar— la
ingesta moriría con `relation "dataset_rows" does not exist`, que **no se parece en
nada a la causa**. Es la lección ya registrada: *borrar código no lo caza el
compilador*.

### ⚠️ ③ Spark no está en el camino

Ni Spark Connect ni el puente participan. La ingesta es **Node (extracción) +
PyIceberg (escritura)**, y el cluster no se entera. ⇒ el paradigma de cómputo del
cluster **cubre el SQL Editor y no la ingesta**, que es donde entra el 100 % del dato
nuevo.

### ✅ ④ Lo que sí está bien resuelto, y no hay que tocar

- **El streaming es real**: `fetch batch → yield` en la extracción y NDJSON en el
  transporte. Una sincronización de millones de filas **no cabe en memoria en ningún
  punto**, y eso ya está medido y en producción.
- **La coordenada se acuña en Index** (`findOrCreateDataset`), no en el motor ni en
  el catálogo. Es el único punto donde la ingesta toca gobernanza, y está en el sitio
  correcto.
- **El fan-out por particiones** para tablas grandes existe y es paralelo.

---

## Lo que falta — con su gate

| | Qué | Gate |
|---|---|---|
| ⛔⛔ | **Meter la ingesta por la cara** — que `warehouse-writer` apunte a `/api/iceberg` en vez de a Lakekeeper | Una escritura de ingesta que deje **asiento en `access_events`**. Hoy no deja ninguno |
| ⛔ | **Retirar el sink `pg`** y su SQL contra `dataset_rows` | `grep dataset_rows lib/workers/` → 0 · y el trinquete que lo mantenga a 0 |
| 🟡 | **Contrato en la ingesta** (ODCS) — que el dataset nazca con su semántica y sus etiquetas | Un dataset ingerido llega con clasificación, no sólo con columnas |
| 🟡 | ¿Debe la ingesta pasar a Spark? | **Decisión abierta**: hoy PyIceberg funciona y hace streaming. Migrar sin motivo medido sería mover por uniformidad |

---

## Historial

| Versión | Fecha | |
|---|---|---|
| v0.1 | 2026-08-12 | Primera imagen, trazada extremo a extremo en código. Destapa que **la ingesta no pasa por la cara** y que el sink `pg` es código muerto |
