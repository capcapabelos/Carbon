# 📒 PIEZA · CATALOG-STORE — quién guarda la verdad de una tabla

| | |
|---|---|
| **Versión** | **v0.1** — *capa 1 de 5* |
| **Estado** | 🚧 **En trazado** · capa 1 medida |
| **Última medición** | **2026-08-12** |

> Se traza por capas: **1 el sustrato · 2 el commit · 3 el ciclo de vida · 4 quién
> entra · 5 el contrato**. Cada capa se mide antes de escribirse.

---

## Qué es

> **Un proceso Rust con una base de datos Postgres propia, que guarda la verdad
> de cada tabla Iceberg y serializa los cambios sobre ella.**

Es la pieza que hace que el lakehouse sea un lakehouse: sin ella, R2 es una
carpeta con Parquet dentro.

### Qué NO es

- ⛔ **No es la cara.** [ICEBERG-FACE](ICEBERG-FACE.md) es *nuestro* endpoint REST
  que autoriza y reenvía; **esto es a quién reenvía**. La cara pregunta *«¿puede
  este motor?»*; el catálogo responde *«ésta es la tabla»*.
- ⛔ **No es Index.** Index gobierna; el catálogo registra. El invariante que los
  separa es literal y físico: **son dos Postgres distintos, en dos proveedores
  distintos** — Index vive en Supabase, esto en Railway. *Index nunca serializa
  escrituras.*
- ⛔ **No es el storage.** [DATA-STORAGE](DATA-STORAGE.md) guarda los bytes. Este
  guarda **qué bytes cuentan**, y es donde ocurre lo que el storage no puede
  hacer: la atomicidad.
- **No es nuestro código.** Es **Lakekeeper**, Apache-2.0, desplegado tal cual.
  Lo nuestro son las decisiones de configuración — y ésas sí son de esta pieza.

---

## Capa 1 · El sustrato

### El proceso

```bash
curl -s https://heroic-victory-production-41dd.up.railway.app/health        # 200, sin token
curl -sH "Authorization: Bearer $TOK" …/management/v1/info
```

| | |
|---|---|
| **Lakekeeper** | `0.13.0` · licencia `Apache-2.0` · `bootstrapped: true` |
| **Dónde** | Railway, proyecto `cozy-comfort` — **el mismo donde viven el writer, Duck, Keycloak y OpenFGA** |
| **Identidad del servidor** | `server-id 019f17ea-…` · un solo proyecto, el `Default Project` (`0000…`) |
| **Colas declaradas** | `tabular_expiration` · `tabular_purge` · `task_log_cleanup` |
| **Backend de autorización** | **`openfga`** — no `allow-all`. `/health` lo reporta sano |

⚠️ **Ese `authz-backend: openfga` merece un aviso ahora y una capa entera después**
(capa 4): es **el interruptor de Lakekeeper**, no el de Carbon. Que estén los dos y
se llamen casi igual es exactamente cómo se lee mal el estado de un sistema.

### Su base de datos

```bash
npx @railway/cli variables -s lakekeeper --kv | grep PG_DATABASE_URL   # host, sin credenciales
```

| | |
|---|---|
| **Motor** | PostgreSQL **18.4**, servicio `Postgres` de Railway, volumen propio |
| **Base** | `railway` · **16 MB** · **44 tablas**, todas en `public` |
| **Pools** | `PG_DATABASE_URL_READ` y `_WRITE` … **al mismo servidor**: son dos pools, **no hay réplica de lectura** |
| **Secretos** | `PG_ENCRYPTION_KEY` — la credencial de R2 vive **cifrada** en su tabla `secret` |
| ⚠️ **Vecindad** | En **ese mismo servidor** está la base `openfga` (9,4 MB). Keycloak sí tiene el suyo aparte (`postgres-wkk`) |
| ⚠️ **Exposición** | Además del `postgres.railway.internal` privado, el servicio tiene **proxy TCP público** (`reseau.proxy.rlwy.net:41704`). OpenFGA, en cambio, sólo escucha en la red interna |

> ⚠️ **La base de datos del catálogo y la de la autorización comparten servidor.**
> No es un fallo de diseño —son bases separadas— pero sí es un **radio de
> explosión**: lo que tumbe ese Postgres deja el lakehouse sin verdad *y* sin
> política a la vez.

### ⭐⭐ Qué guarda de verdad — y no es «un puntero»

La frase que llevamos meses repitiendo es *«el catálogo guarda un puntero por
tabla, y el commit es un compare-and-swap sobre él»*. **Medido, es más que eso.**

```
tabular.metadata_location  ← el puntero, sí existe: s3://…/metadata/00003-….json
```

…pero al lado, **la metadata de Iceberg está descompuesta en tablas relacionales**:

| Tabla | Filas | Qué es |
|---|---|---|
| `table_metadata_log` | 851 | el historial de metadata files |
| `table_snapshot` | 625 | **cada snapshot, con su `manifest_list` y su `summary`** |
| `table_properties` | 613 | las propiedades por tabla |
| `table_snapshot_log` | 598 | el log de snapshots |
| `table_schema` | 450 | cada versión de esquema |
| `table_sort_order` | 241 | los sort orders |
| `tabular` / `table` / `table_partition_spec` | 194 | la tabla, su identidad y sus specs |
| `table_refs` | 181 | ramas y tags |
| `endpoint_statistics` | 1.381 | cuántas veces se llamó a cada endpoint |

Y la prueba de que **no es una caché**: la columna `table.metadata` es un `jsonb`
**vacío en las 194 filas**. Si esto fuera un índice sobre el fichero, el blob
estaría ahí. No está: **la forma normalizada es la única forma que hay dentro.**

> ⭐ El `metadata.json` de R2 y las filas de este Postgres **dicen lo mismo por dos
> caminos**. Cuál de los dos manda —y por tanto qué pasa si divergen— es
> exactamente la pregunta de la **capa 2**, y no se responde mirando el esquema:
> se responde mirando el commit.

### El tamaño, y lo que dice

| | |
|---|---|
| El catálogo | **16 MB** |
| El warehouse que describe | **18,77 MB** |

**El registro pesa casi lo mismo que el dato registrado.** No invalida la tesis —el
catálogo crece con el número de tablas y de snapshots, no con las filas, y por eso
*un commit de 1 TB y uno de 1 KB le cuestan lo mismo*— pero la afina:

> ⭐ **Crece con la HISTORIA, no sólo con el inventario.** 188 tablas producen 625
> snapshots, 851 entradas de metadata-log y 598 de snapshot-log. Con 174 tablas de
> mediana **1 snapshot** y una de **195**, lo que engorda esta base no es tener
> muchas tablas: es **reescribir mucho la misma**.

Y eso enlaza con la [retención](DATA-STORAGE.md#nada-borra-un-byte): expirar
snapshots **no libera un byte de R2**, pero **sí encoge esto** — que es, de las dos
cosas, la que hoy está creciendo de verdad.

---

## Lo que falta por trazar

| Capa | La pregunta que responde |
|---|---|
| **2 · el commit** | Dónde ocurre exactamente el CAS, qué lo serializa, y qué manda si el fichero y la fila discrepan. (`warehouse.version`, `idempotency_record` y `POST /transactions/commit` son las pistas) |
| **3 · el ciclo de vida** | Las tres colas: qué hace `tabular_purge` con `push-s3-delete-disabled: true`. **Hay 6 tablas que expiran el 2026-08-13** — se mira en vivo |
| **4 · quién entra** | `authz-backend: openfga` con **`roles: []`** y 11 asignaciones directas sobre 4 cuentas de servicio. Qué puede cada una, y por qué el writer tiene `modify` y no `select` |
| **5 · el contrato** | Los **25 endpoints** que declara (frente a los `[]` de nuestra cara), qué no existe (`…/plan`), y qué de eso nos ata |

---

## Historial

| Versión | Fecha | |
|---|---|---|
| **v0.1** | 2026-08-12 | Capa 1 medida. **El hallazgo: no guarda un puntero — guarda la metadata Iceberg normalizada en 44 tablas**, con el `jsonb` de respaldo vacío en las 194 filas. Y dos hechos de sustrato que no estaban escritos: **su Postgres comparte servidor con el de OpenFGA y está expuesto por proxy TCP público**, y **el catálogo pesa casi lo mismo (16 MB) que el warehouse que describe (18,77 MB)** — porque crece con la historia, no con el inventario |
