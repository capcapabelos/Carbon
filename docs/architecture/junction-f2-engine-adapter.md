# Junction F2 — abstracción de motor (`EngineAdapter`) + substrato ⊥ motor

> **Entregable de F2 (2026-07-10).** Companion de [junction.md](junction.md) + [junction-execution-map.md](junction-execution-map.md). F2 = la **capa-2 de Furnace**: convertir el binario `'postgres'|'iceberg'` (que hoy MEZCLA substrato y ejecutor) en dos ejes limpios, y dar a cada motor (DuckDB / Karma / pyiceberg / PG) un **adaptador intercambiable** detrás de la puerta. Inert-first: se establece el contrato + los adaptores, sin reescribir los ~30 call-sites. El primer consumidor real = `runQuery` (F4).

---

## 1 · El modelo afinado: substrato ⊥ motor

El hecho que F2 corrige (verificado en `read-router.ts:54,109` y `write-router.ts:64,118`): el enum `'postgres'|'iceberg'` es el **SUBSTRATO** (dónde viven los bytes), y el **MOTOR** que ejecuta el substrato `iceberg` es hoy **implícito** — el closure `iceberg` que CADA caller pasa a `run<T>({postgres, iceberg})` llama siempre a ml-runner (`read-client`/`iceberg-native-write`).

```
SUBSTRATO (dónde viven los bytes)     MOTOR (quién computa)
  pg       → JSONB en dataset_rows      →  pg   (la query PG del caller — legacy, en retiro)
  iceberg  → Parquet/Iceberg en R2      →  { mlrunner | duckdb | karma }   ← PLURAL
```

**La clave:** la pluralidad de motor vive en el substrato **iceberg** — los tres motores hablan Iceberg sobre la misma cintura (Lakekeeper + FQN física). PG es el substrato legacy con su propio motor (la query JSONB). Así, `EngineAdapter` abstrae los **motores de iceberg**; el motor `pg` queda como el closure legacy que se retira a medida que los datasets pasan a nativo.

`Substrate` (`pg`|`iceberg`) y `Engine` (`mlrunner`|`duckdb`|`karma`|`pg`) ya existen como tipos (añadidos en F1, `lib/compute/contract.ts`). F2 los CONECTA al código.

---

## 2 · El contrato `EngineAdapter` (el corazón de F2)

Un adaptador por motor, detrás de la MISMA frontera. Es lo que `runQuery` (stub de F1) despachará:

```ts
// lib/compute/engine-adapter.ts
export interface EngineCapabilities {
  substrate: Substrate;                 // sobre qué substrato opera (iceberg | pg)
  read: boolean;                        // ¿ejecuta SELECT/agregación?
  write: boolean;                       // ¿ejecuta DML (CTAS/INSERT/UPDATE/DELETE/MERGE)?
  sqlDialect: 'duckdb' | 'spark' | 'pg' | 'none';
  features?: string[];                  // lista blanca de features (§capability-check, F3)
}

export interface EngineAdapter {
  readonly engine: Engine;
  capabilities(): EngineCapabilities;
  /** Ejecuta una query gobernada (SQL ya cualificado + binding + gobernanza). El
   *  read devuelve filas; el write (DML) devuelve QueryResult.commit. */
  runQuery(req: QueryRequest): Promise<QueryResult>;
}
```

**Adaptadores (todos envuelven clientes YA construidos — cero motor nuevo):**
| Engine | Adapter envuelve | Estado |
|---|---|---|
| `duckdb` | `lib/warehouse/query/duck-client.ts` (`duckQuery`, `write_target`, envelope tipado) + `duck-plan`/`fqn` (pre-cualificación) | ✅ construido (F3-RETIRO/F4.1/F4.2) — el adapter es un wrapper delgado |
| `mlrunner` | `read-client.ts` (`/lakehouse/read`) + `iceberg-native-write.ts` (`withNativeControlPlane`) | ✅ construido — wrapper |
| `karma` | `karma-server` `/sql` (Substrait) | stub (repo aparte; adapter vacío hasta acoplar) |
| `pg` | el closure `postgres` legacy de `run<T>` | legacy; se retira con el substrato pg |

El **registry** `lib/compute/engines/index.ts` mapea `Engine → EngineAdapter`. `runQuery` selecciona el adapter por la política de selección (capa-3, hoy: iceberg→duckdb para live-SQL; F4).

---

## 3 · Touch-points EXACTOS (inert-first)

**Tipos (`lib/compute/contract.ts`):**
- `FreshnessVerdict.source: 'postgres'|'iceberg'` (`:102`) → `Substrate` (rename de valor `postgres`→`pg`).
- `CommitResult.sink: 'postgres'|'iceberg'` (`:267`) → `Substrate`.

**Routers (mantienen su rol: resuelven SUBSTRATO; ganan el campo `engine`):**
- `read-router.ts`: `DatasetRowSource.source` (`:54`) → `Substrate`; añadir `engine: Engine` al resuelto (default `pg` si substrato pg, `port.engine ?? 'mlrunner'` si iceberg). `run<T>` (`:63,151`) — **firma sin cambio en F2** (los closures `{postgres, iceberg}` siguen; el `engine` viaja en el resolved para observabilidad + para que `runQuery` sepa a qué adapter ir).
- `write-router.ts`: `DatasetRowSink.sink` (`:64`) → `Substrate`; añadir `engine: Engine`. Idem `run<T>` (`:74,135`).
- `junction.ts` (composer): los `sink: 'iceberg'` (`:623,635`) → alinear al `Substrate` + estampar `engine`. `.run<T>({postgres, iceberg})` (`:533,579,603`) sin cambio.

**Registro (`port-registry.ts`):** `ReaderPort`/`WriterPort` ganan `engine?: Engine` + `capabilities?: EngineCapabilities` (hoy NUNCA declaran motor — el gap de capa-3). Default: iceberg→`mlrunner`.

**Nuevo:** `lib/compute/engine-adapter.ts` (el contrato) + `lib/compute/engines/{duckdb,mlrunner,karma,pg}.ts` (adaptores) + `lib/compute/engines/index.ts` (registry). Todo **inerte** — nada los llama hasta `runQuery` (F4).

**Migración `'postgres'`→`'pg'`:** rename de valor mecánico, verificable por tsc, en los 6 sitios del enum + comparaciones (`=== 'postgres'`, `=== 'iceberg'`). Limpia el legacy que mezclaba los ejes.

---

## 4 · Las 2 decisiones de F2

1. **¿Reescribir los `run<T>` ahora, o solo establecer el contrato?**
   - ✅ **Recomendado — inert-first:** F2 ESTABLECE `Substrate`⊥`Engine` en los tipos + `EngineAdapter` + registry + adaptores (wrappers de los clientes existentes) + el campo `engine` en el resolved, **SIN** tocar los ~30 caller-closures de `run<T>`. Primer consumidor = `runQuery` (F4). Los readers/writers estructurados migran a adaptores mucho después (o nunca — siguen con sus closures; el adapter es para el path `runQuery`/live-SQL). Cero riesgo.
   - ❌ Eager: reescribir los ~30 `run<T>` a un mapa keyed-por-motor ahora = gran churn, riesgo, poco valor inmediato (el único motor de iceberg hoy es ml-runner).

2. **`'postgres'`→`'pg'`:** ¿migrar el valor del enum en F2 (alinear a `Substrate`, limpiar el legacy) o dejar `'postgres'` y solo añadir el eje `engine`? Recomendado: **migrar** (es la limpieza que el owner pidió; tsc lo blinda). Coste: rename mecánico en 6 ficheros.

---

## 5 · Plan de F2 (inert-first, verificable)

- **F2.0 · tipos:** conectar `Substrate` a `source`/`sink` (rename `postgres`→`pg`) + añadir `engine` a `DatasetRowSource`/`Sink` + a `ReaderPort`/`WriterPort`. tsc verde (el rename es mecánico).
- **F2.1 · `EngineAdapter` + registry** (`lib/compute/engine-adapter.ts` + `engines/`). Contrato + los 4 adaptores (duckdb/mlrunner wrappers reales; karma/pg stubs). Test unitario del registry + capabilities.
- **F2.2 · estampar `engine` en el resolved** (routers) — default por substrato/port. Inerte (solo observabilidad hasta F4).
- Gate: cero cambio de comportamiento observable; tsc + tests verdes. Nada sirve por adapter hasta que `runQuery` (F4) lo consuma.

---

## 6 · Cómo encaja con lo ya construido

F2 no construye motores — **envuelve los clientes que ya existen**: el adapter `duckdb` es un wrapper de `duck-client` (que ya hace query tipado + `write_target` + el clasificador de F4.2); el `mlrunner` envuelve `read-client` + `iceberg-native-write` (el control-plane de escritura). Así, cuando `runQuery` (F4) despache por `EngineAdapter`, reutiliza TODO el stack de F3-RETIRO/F4 sin reimplementar. El `EngineAdapter` es la junta que convierte "duck-server es un servicio que llamo a pelo" en "DuckDB es un motor intercambiable detrás de la puerta".

---
*Doc vivo. F2 = capa-2 de Furnace (abstracción de motor), inert-first. Pendiente de confirmar las 2 decisiones (§4) antes de tocar código. Luego F3 (equivalence harness) → F4 (absorber sql-editor por `runQuery`, el primer consumidor de `EngineAdapter`).*
