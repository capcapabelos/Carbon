# Cerrar el espectro de escritura de la puerta

> **Entregable (2026-07-29).** Prerequisito de la migración de los escritores. Hoy la puerta sabe escribir **una fracción** de lo que cada escritor escribe a mano, así que «migrar» significa *escribir un brazo de Iceberg*, no *quitarlo*. Este documento define qué le falta a la puerta, en qué orden cerrarlo, y **la decisión de fondo que determina si la migración centraliza algo o solo lo reordena**.
>
> Contexto medido: [junction-write-paradigm.md](junction-write-paradigm.md).

---

## 1 · Qué sabe escribir la puerta hoy

`DatasetHandle.write(w: WriteRequest)` (`lib/compute/junction.ts:609`), con `WriteRequest` = una unión de **dos** formas (`contract.ts:263`):

| Eje | Valores soportados | Dónde acaba |
|---|---|---|
| **Fuente** | `rows` (AsyncIterable) · `parquet` (path R2) | `writeIcebergNativeSnapshot` · `writeIcebergNativeFromParquet` |
| **Modo** | `replace` · `append` · `upsert` (parquet: solo replace/append) | `writeMode` del ingest |
| **Régimen** | **uno solo**: single-shot | — |
| **Substrato** | solo `iceberg` | el brazo `postgres` **lanza a propósito** |

Y añade lo que ningún brazo a mano añade: propagación de procedencia (`sourceRefs` → `mergeUpstreamProvenance`) y, por debajo, el control-plane JOP completo.

---

## 2 · Qué escriben los brazos a mano — el espectro real

| # | Forma de escritura | Quién | Cubierta por la puerta |
|---|---|---|---|
| 1 | rows single-shot `replace`/`upsert`/`append` | `DatasetWriter.writeDatasetIcebergNative` · `cdc/sink` · rutas de ingest | ✅ **es literalmente la misma llamada** |
| 2 | parquet server-side | EDC landing | ✅ |
| 3 | compute-SQL → `replace` | pipelines (`native-output-write`) | ✅ *(el único que ya pasa por la puerta)* |
| 4 | **fan-out particionado** | `base-polling-worker:1431` | ❌ `writeIcebergNativeFanout` **no es alcanzable** desde `write()` |
| 5 | re-deploy `upsert` / `append` | estrategias (`nativeReplayMode`) | ⚠️ el modo sí; la **decisión** la toma el materialiser |
| 6 | **`append_new`** (anti-join contra las PK del target) | estrategia `append-new` | ❌ no hay modo; hoy es leer-por-la-puerta + filtrar + `append` a mano |
| 7 | **dual-target** (split escribe 2 salidas) | `transformPaths` / `split` | ❌ dos escrituras sin atomicidad conjunta |
| 8 | **delta incremental** (ventana temporal) | materialiser | ❌ solo PG — *«delta is never native here»* (`types.ts:99`) |
| 9 | **DML por SQL** (CTAS/INSERT/UPDATE/DELETE/MERGE) | `sql-editor.dml` | ❌ registrado e **inerte**; `runQuery` rechaza DML (F4b) |
| 10 | PG puro sobre `dataset_rows` | todo lo no flipeado | ❌ **la puerta lanza** |

---

## 3 · Las tres brechas (y solo una es de verdad estructural)

### Brecha A · el brazo PG lanza — **la que bloquea la migración**

Hoy, para que un escritor pase por la puerta, **su dataset tiene que estar ya en `iceberg_native`**. Migrar el escritor y flipear el dataset son **dos riesgos distintos, en calendarios distintos**, y están acoplados. Por eso la migración no arranca: cada escritor espera a que sus datasets estén flipeados, y flipear un dataset exige que su escritor tenga brazo nativo… escrito a mano.

> Es un empate: no puedes soltar el brazo hasta flipear, y flipear exige el brazo.

### Brecha B · el régimen de ejecución lo elige el llamante

`base-polling-worker` decide si una escritura va **single-shot o fan-out** (cuántas particiones, con qué concurrencia). Eso no es una decisión del escritor: es **cómo** se ejecuta un plan, y desacoplar plan de ejecución es literalmente para lo que existe Junction. Mientras la elija el llamante, cada escritor grande tiene que volver a razonarla.

### Brecha C · faltan modos y fuentes

`append_new`, el delta, el dual-target, la fuente `query`. Son trabajo real, pero **acotado y aditivo**: cada uno se añade sin tocar a los demás. No bloquean nada estructural.

---

## 4 · La decisión de fondo: flip-first vs door-first

**El repo hoy asume flip-first.** Está escrito en `lib/compute/engines/pg.ts`:

> *«Cuando el último writer rezagado enrute por la puerta y el brazo PG de `write()` desaparezca, este fichero se va con él.»*

Es decir: el brazo PG nunca se implementa, se **extingue**. Coherente… si el objetivo fuera solo llegar a Iceberg. Pero el objetivo que se ha pedido es otro: **quitar el individualismo de los escritores**. Y con flip-first el individualismo es lo **último** que desaparece — cada escritor conserva sus dos brazos hasta que el último de sus datasets esté flipeado.

| | **A · flip-first** (lo asumido hoy) | **B · door-first** (recomendado) |
|---|---|---|
| Orden | flipear dataset → migrar escritor | migrar escritor → flipear dataset |
| El brazo PG de la puerta | nunca existe; lanza hasta desaparecer | **delega** en el escritor PG que ya existe |
| Cuándo muere el individualismo | al final, cuando todo está flipeado | **al principio**, y el flip pasa a ser un flag |
| Riesgo por paso | acoplado (dos cambios a la vez) | separado (primero forma, luego substrato) |
| Reversibilidad | flipear atrás = tocar código | flipear atrás = tocar un flag |

**Recomendación: B.** El coste es un brazo PG en la puerta — pero **delegando, no reimplementando**. `DatasetWriter` ya sabe escribir PG; la puerta no debe volver a aprender a hacerlo.

**Y encaja en lo que F2 ya construyó.** `EngineAdapter` tiene una extensión por capacidad (`SqlEngineAdapter.runQuery`). La escritura es la **tercera**:

```ts
export interface WriteEngineAdapter extends EngineAdapter {
  write(req: ResolvedWrite, opts?: { signal?: AbortSignal }): Promise<CommitResult>;
}
```

Con eso `pg` deja de ser «el motor que el caller ejecuta» y pasa a ser un motor como los demás, detrás de la puerta. El fichero `engines/pg.ts` sigue muriendo el día que no queden datasets en PG — pero **la migración de los escritores ya no depende de ese día**.

---

## 5 · El contrato propuesto: tres ejes ortogonales

Hoy `WriteRequest` mezcla fuente y modo en una unión, y el régimen no existe. La forma que cubre el espectro medido:

```
write({ source, mode, governance })

source : rows | parquet | partitioned | query
mode   : replace | append | upsert | append_new
```

Y **el régimen (single-shot · chunked · fan-out) lo decide la puerta**, no el escritor: es una elección de ejecución que depende del volumen y del motor, no de quién escribe.

```mermaid
flowchart LR
    W["escritor<br/><i>declara QUÉ</i>"] --> R["<b>puerta</b><br/>resuelve régimen + motor"]
    R --> M1["single-shot"]
    R --> M2["fan-out"]
    R --> M3["parquet"]
    M1 & M2 & M3 --> J["JOP<br/><i>open · operation_id · ratify</i>"]
    J --> S{"substrato"}
    S -->|iceberg| I["pyiceberg / duckdb"]
    S -->|pg| P["DatasetWriter<br/><i>delegado, no reimplementado</i>"]
```

La regla que lo resume: **el escritor declara la forma del dato y la semántica del aterrizaje; la puerta decide el régimen y el motor.**

---

## 6 · Plan por fases

- **W·0 · GATE — el brazo PG delega.** `WriteEngineAdapter` + `pgEngine.write()` delegando en `DatasetWriter`. **Gate:** un escritor cualquiera pasa por `handle.write()` con su dataset en PG y el resultado es byte-a-byte el de hoy. ⚠️ **Cuidado con el ciclo de imports** (`junction → DatasetWriter → write-router → junction`): se resuelve por **registro** en el registry de motores, no por import directo. Sin W·0, todo lo demás sigue exigiendo flipear.
- **W·1 · El régimen lo elige la puerta.** Absorber `writeIcebergNativeFanout` detrás de `write()`, con el umbral y la concurrencia como política de la puerta. **Gate:** `base-polling-worker` deja de importar el fan-out.
- **W·2 · `source: 'partitioned'`.** Formalizar el plan de particiones como una fuente del contrato (hoy es un parámetro del orquestador).
- **W·3 · Modos que faltan.** `append_new` (anti-join server-side o compuesto read+write **dentro** de la puerta, que ya tiene ambos) y el dual-target del split como una escritura con dos destinos.
- **W·4 · `source: 'query'`.** Une F4b y `sql-editor.dml`: el DML gobernado deja de ser un caso aparte y pasa a ser una fuente más.
- **W·5 · Retirada.** Escritor a escritor, **borrando** su brazo. El ratchet (`scripts/check-dataset-rows-seam.ts`) aprieta solo a medida que caen.

*El delta incremental (#8) queda fuera a propósito: depende de una ventana temporal sobre `dataset_rows` que Iceberg no expresa hoy. Es trabajo de motor (Karma/DuckDB), no de puerta.*

---

## 7 · Cómo se prueba

El patrón que ya funcionó dos veces en este proyecto (F3 y F4a): **harness diferencial**. La misma escritura por el brazo viejo y por la puerta, comparando el resultado con el comparador de `lib/compute/equivalence.ts`.

- Sujeto: `main.test`, como el canary del `replace`.
- Invariante duro: **paridad de filas y de contenido**, y el ledger con **una** transacción por escritura (ni cero ni dos).
- Y una comprobación que esta semana demostró que hace falta: **que el commit sea atribuible** — `ratify` debe poder confirmarlo por su id. El brazo del fan-out tiraba el `operationId` y nadie lo vio hasta preguntarle al catálogo.

---

## 8 · Decisiones para el owner

1. **¿A o B (§4)?** Recomendación: **B, door-first**. Es lo que hace que «migrar un escritor» sea borrar código en vez de escribirlo, y desacopla la migración del flip. Coste: un brazo PG en la puerta que el diseño actual daba por inexistente — delegado, no reimplementado.
2. **¿El régimen fan-out como política de la puerta?** Recomendación: **sí**, con el umbral configurable. Coste: la puerta gana una decisión de rendimiento que hoy vive en el orquestador y está afinada allí.
3. **¿Se toca `WriteRequest` (contrato v1.2 → v1.3)?** Recomendación: **sí, y de una vez** — pasar de la unión actual a los tres ejes. Cambiar el contrato dos veces cuesta más que cambiarlo bien una.

---
*Cruza con: [junction-write-paradigm.md](junction-write-paradigm.md) (la foto medida) · [junction.md](junction.md) · [junction-f2-engine-adapter.md](junction-f2-engine-adapter.md) (el eje motor) · [paso6-write-approach.md](paso6-write-approach.md) (el approach previo, por tiers).*
