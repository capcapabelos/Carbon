# Extraer el writer del warehouse de `ml-runner` — el censo

> **Por qué.** [B6 del perímetro](storage-perimeter.md): la credencial que reescribe el
> warehouse comparte proceso con el código que entrena modelos, llama a LLMs externos e
> importa datos de terceros. El proceso que commitea no debe ser el que corre código de
> usuario — es la línea que separan Databricks y Snowflake.
>
> **Qué es este doc.** El acoplamiento **medido**, para saber si la extracción es una tarde
> o un trimestre antes de comprometerse. Medido el 2026-07-31.

---

## El veredicto, primero

**La extracción es viable y sorprendentemente barata.** El módulo está mucho más aislado de
lo que su ubicación sugiere: vive dentro de un monolito, pero **no está enredado con él**.

```
   ~4.089 líneas a mover        3 dependencias hacia fuera        6 endpoints en uso real
```

---

## 1 · El tamaño

| | Líneas |
|---|---|
| `app/lakehouse/` (13 módulos) | **2.955** |
| `app/routers/lakehouse.py` | **1.134** |
| **Total** | **~4.089** |

Los 13 módulos: `writer` (1.170) · `ingest_service` · `read_service` · `verify_service` ·
`register_service` · `namespace_migration_service` · `parquet_source` · `checksum_service` ·
`bench_service` · `health` · `decode` · `types` · `__init__`.

## 2 · El acoplamiento hacia fuera — **sólo tres**

Todo `app/lakehouse/**` + el router importan, de fuera de sí mismos:

| Import | Qué es | Coste de mover |
|---|---|---|
| `..config` | settings del servicio | **trivial** — el servicio nuevo tiene las suyas |
| `..auth` | `require_token` | **trivial** — ~1 fichero |
| `..pg` | `AsyncPgClient` | ⬅ el único interesante |

**Y `..pg` sólo lo usan DOS endpoints**: `/lakehouse/verify` y `/lakehouse/checksum`. Los
dos son de **diagnóstico** (comparan el estado de Iceberg contra el control-plane), no del
camino de escritura.

> ⇒ **El writer no necesita Postgres para escribir.** Eso es lo que hace la extracción
> barata: el servicio nuevo puede nacer sin conexión al control-plane, y los dos endpoints
> de diagnóstico o se quedan en `ml-runner`, o se llevan una credencial de **sólo lectura**.

## 3 · La superficie real de uso

El router expone **19 endpoints**. Desde Node se invocan **6**:

| Endpoint | Usos | Camino |
|---|---|---|
| `/lakehouse/read` | 4 | lectura |
| `/lakehouse/ingest` | 1 | **escritura** |
| `/lakehouse/ingest-parquet` | 1 | **escritura** |
| `/lakehouse/inspect-parquet` | 1 | lectura |
| `/lakehouse/operation-status` | 1 | JOP |
| `/lakehouse/compensate` | 1 | JOP |

Los otros **13 no los llama Node** — o son de scripts/diagnóstico (`bench`, `verify`,
`checksum`, `migrate-namespace`, `register`, `expire-snapshots`, `config`, `health`…) o son
superficie que quedó sin consumidor. **Merecen un censo propio antes de mover nada: puede
que parte de la extracción sea simplemente borrado.**

---

## 4 · El plan, y su orden

La clave es que **el objetivo no es mover código: es mover la LLAVE**. Se puede conseguir el
90% del valor de seguridad antes de tocar una línea de Python.

### ✅ Fase 1 · Separar la llave — **HECHA (2026-07-31)**

`warehouse-writer-production.up.railway.app` · `SERVICE_PROFILE=warehouse`. `ml-runner`
pasó a `compute` y **ya no tiene `LAKEHOUSE_S3_*`**. Node resuelve por
`WAREHOUSE_WRITER_URL`. Verificado: `/lakehouse/*` da **404** en `ml-runner` (y 422/405 su
compute), el writer escribe, y `facade-smoke` pasa de punta a punta.

<details><summary>El plan original</summary>

Crear el servicio `warehouse-writer` con **el mismo código** —el repo entero de `ml-runner`
desplegado dos veces si hace falta— pero con configuraciones distintas:

| | `ml-runner` | `warehouse-writer` |
|---|---|---|
| routers activos | todos menos `lakehouse` | **sólo `lakehouse`** |
| `LAKEHOUSE_S3_*` | **ninguna** | read-write |
| `ANTHROPIC_API_KEY` etc. | sí | **ninguna** |

Node reapunta a `warehouse-writer` los 6 endpoints. **Sin refactor, sin riesgo de
regresión, y la llave ya no está en el proceso que corre código de usuario.**

</details>

### Fase 2 · Podar

Censar los 13 endpoints sin consumidor y borrar los que no lo tengan. Es previsible que
reduzca el 4.089 de forma notable, y borrar es más barato que mover.

### Fase 3 · Partir el repo *(opcional)*

Sólo si la Fase 1 demuestra que la separación se sostiene. Extraer `app/lakehouse/` +
el router a su propio proyecto, llevándose `config` y `auth`, y dejando fuera los dos
endpoints de diagnóstico que necesitan Postgres.

---

## 5 · Lo que NO decide este doc

**Qué motor escribe.** Hoy es pyiceberg; podría ser DuckDB (que tiene DML Iceberg
completo). Esa decisión es de la spec del plano de datos — y **no hace falta resolverla
para separar el servicio**. Primero sale la llave de `ml-runner`; luego se decide qué vive
dentro del servicio nuevo.

**Si `duck-server` debería escribir.** No: acaba de recibir una credencial de sólo lectura
precisamente para separar roles. Darle escritura desharía ese trabajo. Consulta y escritura
son dos servicios, no uno con dos permisos.

---

## 6 · Lo legacy que la extracción destapa

`ml-runner` conserva `LAKEHOUSE_CATALOG_TYPE` y `LAKEHOUSE_CATALOG_URI` — la configuración
del **`SqlCatalog`**, que el propio `writer.py` documenta como *«LEGACY (retirado como modo
de runtime); prod corre 'rest' (Lakekeeper)»*. Sigue siendo un DSN de Postgres configurado
en producción para un modo que ya no se usa.

Candidato claro a irse con la extracción: el servicio nuevo nace **sólo** con `rest`, y la
rama `sql` del writer se borra con él.

---
*Cruza con: [storage-perimeter.md](storage-perimeter.md) (B6, de donde sale) · [warehouse-infrastructure-priorities.md](warehouse-infrastructure-priorities.md) · [INFRA.md](../INFRA.md).*
