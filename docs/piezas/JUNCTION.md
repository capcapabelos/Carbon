# 🚪 PIEZA · JUNCTION — la puerta

| | |
|---|---|
| **Versión** | **v0.1** — *capa 1 de N: qué es y sus dos entradas* |
| **Estado** | 🏁 **Viva, y con dos entradas de alcance MUY desigual** |
| **Última medición** | **2026-08-12** |

> ⚠️ **Se traza por capas.** Ésta es la primera: **qué es, sus dos entradas y quién
> las usa**. El camino de escritura, el plano de control y el auditor vienen después.

---

## Qué es

> **Un COMPOSITOR PURO.** No tiene motor propio, no ve rutas ni llaves, no lleva
> lógica de datos: **orquesta piezas que ya existen** y devuelve un objeto
> auto-descrito con los métodos ya enlazados.

Lo dice su propia cabecera y es la clave para entenderla: *«composer puro sobre las
superficies que YA existen — **cero motor nuevo**»*.

```
resolveDatasetRowSource (read-router)   → modo + frescura
resolveDatasetRowSink   (write-router)  → sink + clamp de capacidad + fail-loud
read-client                             → lectura Iceberg (page / stream / aggregate)
iceberg-native-write                    → escritura nativa + plano de control
freshness                               → veredicto de consistencia
datasets.schema + project_files.metadata → descriptor + gobernanza
```

### Qué NO es

- **No es el motor.** Elige y despacha; ejecutar es de [COMPUTE](COMPUTE.md).
- **No es la cara.** La cara pregunta *«¿puede este MOTOR?»*; Junction pregunta
  *«¿puede esta PERSONA?»* y **resuelve la coordenada**.
- **No es un gateway nuevo.** Es **la facade evolucionada** — no envuelve a nadie.
- **No serializa escrituras.** El CAS es del catálogo, siempre.

---

## Capa 1 · Las dos entradas, y su alcance real

```
① loadItemForConsumption(ref, intent, principal, opts) → DatasetHandle
     la puerta ORIGINAL: leer / stream / agregar / escribir un dataset por referencia

② runQuery(sql, principal, opts) → QueryResult
     la 2ª entrada: SQL de usuario en vivo
```

**2.538 líneas · 14 exports · 510 líneas más de contrato** (`contract.ts`, donde vive
la firma y los tipos de rechazo).

### ⚠️ Y el alcance es MUY desigual — medido

| Entrada | Consumidores de producción |
|---|---|
| ⭐ **`loadItemForConsumption`** | **11** — `app/api/datasets` · `model/objects` (×2) · `graphs/explorer` (×2) · `dataspace/item/sample` · `pipelines/[id]/manual-table` · `table-export` · `pipelines/source-resolver` · `sql-source-hydration` · `kuzu-engine` |
| **`runQuery`** | **1** — sólo `app/api/sql-editor/execute` |

*(+5 scripts de gate: `facade-smoke`, `f2-canary`, `pipeline-output-canary`,
`door-write-parity`, `n1-opaque-namespace-gate`.)*

> ⭐⭐ **La facade es la puerta ANCHA —11 superficies del producto entran por ella— y
> `runQuery` es la ESTRECHA, con un solo consumidor.**
>
> Y eso reordena una intuición: todo el trabajo reciente de gobernanza —los verbos,
> el plan que manda, los grants de usuario, el auditor— vive en el camino de
> **`runQuery`**, es decir, en **la entrada que usa una sola superficie**. Las once
> que entran por la facade **no pasan por nada de eso**.

---

## ⛔ Lo que esta capa ya destapa

### El brazo PG de LECTURA sigue cableado contra una tabla que no existe

```ts
interface PgSource { table: 'dataset_rows'; branchId?: string }
const BASE_PG: PgSource = { table: 'dataset_rows' };
…
postgres: () => pgReadPage(datasetId, eff),      // ← rama viva en el dispatch de modo
```

`dataset_rows` **se borró el 2026-07-31** (migración `20261262`). El despacho por modo
conserva su rama `postgres`, y `pgReadPage` / `pgReadStream` / `pgAggregate` siguen
compilando y consultando esa tabla.

⭐ **La mitad de branches SÍ está bien retirada, y se nota la diferencia:**

```ts
// D·3 · El overlay de filas por branch se retiró con el plano: `overlay.active` es
// siempre false … la herencia deja de ser «transparente cuando no hay override»
// para ser la única forma.
const branchSrc: PgSource | null = null;
```

Ahí la retirada es **estructural** —el valor es `null` por construcción, y el
compilador lo sabe—. En el dispatch de modo, en cambio, la rama depende de lo que
devuelva el router **en tiempo de ejecución**.

⇒ **Es el mismo patrón que en [INGESTION](INGESTION.md) con el sink `pg`: el plano
legacy se demolió, y quedaron los enchufes.** Hoy no muerden porque nadie los
resuelve; el día que alguien lo haga, el error dirá *«relation does not exist»*, que
no se parece a la causa.

### Y la cabecera describe un mundo que ya no existe

Sigue anunciando *«lectura completa … con **fallback PG genérico (dataset_rows)**»* y
*«los substrings por columna se empujan a PG como `data->>col ILIKE`»*. **Eso ya no
puede pasar.** Un comentario que describe una capacidad retirada no es ruido: **es la
primera cosa que lee quien viene a entender la pieza**.

---

## Capas pendientes

```
capa 2 · EL CAMINO DE LECTURA   catálogo → plan → tenencia por tabla → despacho
capa 3 · EL CAMINO DE ESCRITURA los tres cerrojos, el destino declarado y el plan que manda
capa 4 · EL PLANO DE CONTROL    ledger, firma del commit, y el auditor en sombra
capa 5 · EL CONTRATO            QueryRejection, los estados terminales y qué promete la puerta
```

---

## Historial

| Versión | Fecha | |
|---|---|---|
| v0.1 | 2026-08-12 | Capa 1: compositor puro con **dos entradas de alcance desigual** (11 consumidores vs 1), y **el brazo PG residual** apuntando a una tabla borrada |
