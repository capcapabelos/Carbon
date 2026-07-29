# Carbon Compute Integration — acoplar Karma como plano de cómputo de primera clase

> ⚠️ **SUPERSEDED por [`junction.md`](junction.md) (2026-07-10) para la ARQUITECTURA de Junction.** Este doc queda como **registro de diseño del eje READ/Karma** (Photon/Substrait/equivalence-harness), pero su framing de gateway fue corregido:
> - **Junction ES la facade evolucionada, UNA puerta** — NO un `lib/compute/gateway.ts` **nuevo** que envuelve la facade (como decía §1/§3). Un router delante de otro router es indirección sin responsabilidad.
> - **Read y write NO son "ejes distintos"** (como decía §0/§3) — Junction los UNIFICA (Furnace hace ambos); el DML es eje unificado, ya no un no-goal de Karma.
> - `reader-flags.ts` **se fusionó en `port-registry.ts`** (ya no es fichero vivo).
> - `dialect.ts` + `translateQuery` **ya fueron BORRADOS** (F3-RETIRO, 2026-07); el "shim a retirar al final" ya no existe.
> - El live-SQL entra por el **intent/peer `runQuery`** (ver junction-execution-map.md), no por un gateway que se sienta "encima" de la facade.
>
> **PARCIALMENTE OBSOLETO (predata 2026-07-09):** estado infra real = [`docs/INFRA.md`](../INFRA.md). El hop `/lakehouse/plan-files` está **suprimido**; catálogo activo = Lakekeeper (`type=rest`); el vending **`vended` está ROTO sobre R2 → ruta = remote-signing**. El acople de Karma sigue siendo implementación de cero.

> **Estado:** spec de diseño (v0). Reemplaza el *seam* de estrés Build 5 (suprimido).
> **Alcance:** el acople de LECTURA/cómputo (quién ejecuta el `SELECT`/agregación).
> Ortogonal al write-path 2d.1 (dónde aterrizan las filas). Comparten catálogo y gate
> de frescura; son ejes distintos.
> **Fuentes:** destilado de Photon (SIGMOD 2022), Spark Connect, Unity Catalog / Iceberg
> REST, Substrait, Arrow Flight SQL, DataFusion/Ballista, Velox/Gluten. Citas al pie.
>
> **⬆️ Marco superior:** [`warehouse-as-narrow-waist.md`](warehouse-as-narrow-waist.md) — el
> punto único de la plataforma es el **catálogo/formato (la cintura)**, no un motor. Karma es
> *un* motor de cómputo enchufado **detrás** de esa cintura (reemplaza solo el ejecutor),
> subordinado a `loadItemForConsumption` + el catálogo. Esta spec detalla ese enchufe.

---

## 0 · Por qué esta spec existe

El primer acople (Build 5) se hizo bajo estrés: un *seam* mínimo en `route.ts` que
**intentaba Karma y, si cualquier cosa fallaba, caía al shim PG por-query**, con un hop
`plan-files` al ml-runner como atajo para no provisionar un catálogo REST. Eso **no es una
integración de cómputo** — es un `try/catch` sobre un servicio externo. El estado del arte
(Databricks/Photon) trata el acople del motor como **una pieza de software en sí misma, con
su propia spec de producto**: aceleración transparente, equivalencia de resultados
*garantizada y testeada*, separación de capas por interfaces estables, y un rollout
shadow→canary. Photon no "intenta y reza": es un reemplazo de nodos del plan físico con
fallback a nivel de operador y una suite de *differential testing* que garantiza resultado
idéntico a Spark.[^photon]

Tenemos el motor (Karma: formato de índice + SQL front Substrait + read-path R2, probados
en aislamiento) y tenemos la plataforma (Carbon: Warehouse sobre Iceberg/R2, catálogo, gate
de frescura). Lo que falta es **el plano de cómputo que los une correctamente**. Eso es lo
que especifica este documento.

---

## 1 · Principios rectores (del estado del arte)

Los que **vinculan el diseño** (el destilado completo de 12, al pie[^principles]):

1. **Aceleración transparente / drop-in.** El usuario no cambia su SQL ni su API; el motor
   es un detalle de implementación bajo la misma superficie. Opt-in por dataset/tenant.[^photon]
2. **Un contrato de plan estable, serializado y versionado como frontera.** El seam entre
   "front-end SQL" y "motor" es un plan, no strings SQL en el hot path interno. Karma ya usa
   **Substrait** como IR portable (Doberman-swappable, diffable).[^sparkconnect][^substrait]
3. **Separación catálogo / cómputo / almacenamiento por interfaces estables.** El cómputo
   **resuelve tablas vía el catálogo** (Iceberg REST: `loadTable` → `metadata-location` +
   credenciales temporales con scope) y luego lee Parquet del object store. Gobernanza
   (tenancy, tier, ACLs) vive en el catálogo, **nunca** en paths hardcodeados ni en un hop
   ad-hoc.[^uc][^icebergrest]
4. **Equivalencia de resultados garantizada y TESTEADA por differential/shadow testing.**
   Correr motor nuevo y de referencia sobre las mismas queries y **comparar**, con
   *whitelist* de divergencias inevitables (decimales, cast int→float, timezone DB). Es la
   pieza **no negociable** — y la que el acople de estrés no tenía.[^photon]
5. **Fallback graceful, pero como muleta de migración, no fin de estado.** Photon cae a
   nivel de operador porque Spark SQL es un *moving target* permanente. En Carbon el
   fallback es **por-query/por-dataset** (PG-sobre-JSONB e Iceberg son dos substratos
   físicos distintos, no dos ejecutores sobre los mismos batches columnar). Su razón de ser
   es el periodo en que PG sigue siendo autoritativo; **desaparece** cuando un dataset es
   Iceberg-nativo y Karma cubre su superficie SQL.[^photon]
6. **Motor como servicio: cliente delgado + cómputo stateless, con datos columnar.** Cliente
   fino en Carbon; `karma-server` stateless, escala horizontal; resultados idealmente en
   **Arrow** (hoy JSON — camino de upgrade a Flight SQL/ADBC).[^sparkconnect][^flightsql]
7. **Observabilidad / EXPLAIN que expone la frontera.** El plan debe mostrar qué corre en
   Karma vs PG; métricas por query; EXPLAIN pasa por el motor, no se excluye.[^photon]
8. **Rollout parcial → shadow → canary → opt-in.** Enviar antes de cobertura total gracias
   al gate de capacidad; comparar en sombra; flipear per-dataset por reader-flags.[^photon]

---

## 2 · Arquitectura objetivo

Cinco componentes nombrados. El acople **es** estos cinco, no un `if` en un route handler.

```
   ┌─────────────────────────────────────────────────────────────────────┐
   │  SUPERFICIES LIVE-SQL (Carbon)                                        │
   │  SQL Editor · Dashboards QUERY · Pipeline preview                     │
   └───────────────┬─────────────────────────────────────────────────────┘
                   │  (1) llaman a UNA frontera, no cada una a su shim
                   ▼
   ┌─────────────────────────────────────────────────────────────────────┐
   │  (1) COMPUTE GATEWAY   lib/compute/gateway.ts                         │
   │      · capability check (¿Karma cubre esta query? ¿todo Iceberg?)     │
   │      · governance context (tenant, tier, límites, read-only)          │
   │      · shadow-diff hook (4)   · EXPLAIN routing (ppio 7)              │
   │      · decide Karma | PG-shim  (ppio 5: fallback = muleta)            │
   └───────────────┬───────────────────────────────────┬─────────────────┘
                   │ SQL + catálogo gobernado           │ (fallback)
                   ▼                                     ▼
   ┌───────────────────────────────────┐   ┌─────────────────────────────┐
   │  (3) ENGINE SERVICE  karma-server │   │  PG shim  (dialect.ts +      │
   │      POST /sql  (stateless)        │   │  translateQuery)             │
   │      SQL → Substrait → DataFusion  │   │  — se retira al final        │
   │      + Karma pruning → Arrow       │   └─────────────────────────────┘
   └───────────────┬───────────────────┘
                   │ (2) resuelve tablas por catálogo REST, NO por hop ad-hoc
                   ▼
   ┌───────────────────────────────────┐   ┌─────────────────────────────┐
   │  (2) CATALOG BINDING              │──▶│  R2 (Parquet Iceberg)        │
   │      Iceberg REST spec:            │   │  lectura directa con creds   │
   │      loadTable → metadata + creds  │   │  vendidas (scope, expiran)   │
   │      (Lakekeeper / PG-SqlCatalog   │   └─────────────────────────────┘
   │       expuesto por REST)           │
   └───────────────────────────────────┘

   (5) EL CONTRATO — versionado: entra {SQL, catálogo gobernado, sesión};
       sale {columns+tipos explícitos, filas/Arrow, plan Substrait}. Interno
       Doberman-swappable = Substrait.
```

### (1) Compute Gateway — el choke-point compartido

> **Nombre canónico: `Junction`** (2026-07-09). El Compute Gateway ES el ROUTER de
> Carbon — el Furnace-equivalente (plan↔ejecución desacoplado, cómputo plural). Al
> construirlo (F1) la pieza se llama `Junction` (`lib/compute/gateway.ts`). NO es el
> catálogo (eso es Doberman/Lakekeeper) ni un motor (Karma va detrás). Se rechazó
> "Índex" por colisión con `karma-index` (el subsistema de pruning) y por difuminar
> router-vs-catálogo.

**El hallazgo del mapa de Carbon:** el read-compute está **disperso** (SQL Editor,
Dashboards y Pipeline tienen cada uno su propio traductor JSONB→SQL paralelo), pero la
resolución de *fuente* ya **converge** en el oráculo de frescura + reader-flags
(`read-router.ts`, `reader-flags.ts`). El Gateway promueve ese patrón: **una sola frontera**
que las tres superficies invocan **antes** de su shim. No es el `tryKarmaSql` disperso de
antes; es el equivalente al *Serverless Gateway* de Databricks[^gateway] — el punto único que
decide, gobierna y observa el cómputo.

Responsabilidades: (a) *capability check* — ¿el dataset es Iceberg-nativo (mismo gate de
frescura que el path PG) **y** la query usa solo features que Karma cubre?; (b) empaquetar
el **contexto de gobernanza** (tenant/`created_by`, `tier`, auto-LIMIT, `READ ONLY`); (c)
invocar el Engine Service o el shim; (d) en modo shadow, disparar el diff (4); (e) enrutar
EXPLAIN por Karma.

### (2) Catalog Binding — la corrección arquitectónica central
El acople de estrés resolvía tablas con `POST /lakehouse/plan-files` al ml-runner (Python) —
un hop ad-hoc elegido para **evitar provisionar un catálogo REST**. El estado del arte es lo
contrario: el cómputo **resuelve por la Iceberg REST Catalog spec**, que le devuelve
`metadata-location` + `metadata` + **credenciales temporales con scope** (header
`X-Iceberg-Access-Delegation: vended-credentials`), y el motor lee Parquet directo de
R2.[^icebergrest][^credvend] Karma **ya tiene** el `RestResolver` (feature `rest-catalog`,
hoy off) para exactamente esto. Decisión: **provisionar Lakekeeper** (o exponer el PyIceberg
SqlCatalog existente por REST) y cablear `RestResolver`; retirar el hop ml-runner. La
gobernanza (tenancy, tier) viaja como **contexto de catálogo**, no como lógica en el motor.

### (3) Engine Service — `karma-server`, reformado
Stateless, escala horizontal (ya es así). Cambios respecto al de estrés: (a) resolver por
**Catalog Binding (2)**, no por `MlRunnerResolver`; (b) **activar el pruning** — hoy pasa
`index_fields` vacío (`NoIndex`) y reconstruye el sidecar con full-read por query; **el índice
de Karma** zone-map/bloom (su diferenciador) debe entrar al path servido vía footer-stats
(`build_zonemap_from_stats`) o sidecars Puffin persistidos; (c) camino de upgrade del wire
de JSON a **Arrow** (Flight SQL/ADBC, ppio 6). El contrato interno sigue siendo Substrait.

### (4) Equivalence Harness — la pieza no negociable
Antes de que Karma sirva **un solo dataset autoritativo**, debe existir el arnés que garantiza
resultado idéntico al motor de referencia (PG). La industria converge en la misma receta —
Photon (tres niveles),[^photon] Velox (fuzzers),[^velox] Presto Verifier (dos clusters):[^verifier]

- **Oráculo diferencial reusando el corpus existente.** Igual que Photon corre sobre *toda la
  suite de tests SQL de Spark* como oráculo,[^photon] Carbon **reusa su propio corpus de
  queries reales** (SQL Editor + Dashboards) como banco diferencial — no hay que inventar
  queries, ya existen en el tráfico.
- **Diferencial end-to-end (shadow), estilo Verifier.** Cada query elegible corre en **ambos**
  (PG-shim y Karma); se comparan resultados con las salvaguardas de Presto Verifier:[^verifier]
  **checksum** de resultado, **redondeo de floats**, **normalización de orden de arrays/filas**
  (sort-before-compare), y un **guard de no-determinismo** (si el row-count supera un umbral o
  la query no es determinista, se excluye del veredicto). **No sirve Karma** — PG es
  autoritativo — hasta divergencia ~0 sostenida para el dataset.
- **Fuzzing de datos+queries + equivalencia de planes.** Generador aleatorio contra ambos
  motores; además, verificar que **formas de plan lógicamente equivalentes coinciden** (Velox:
  single-agg vs partial→final, etc.),[^velox] con **seed determinista** para reproducir cada
  fallo.
- **Whitelist de divergencias inevitables** (el *behavior whitelist* de Photon[^photon]):
  decimales (scale/precision), cast int→float (Java vs C++/Rust), timezone DB, `''` vs `NULL`
  en regex, semántica JSONB `#>>` vs `get_json_object`, window frames. Cada entrada
  documentada y justificada.

Esto es lo que convierte "correcto por suerte" en "correcto por construcción" — y es
precisamente lo que el acople de estrés no tenía. Base de código sobre la que crece:
`lib/lakehouse/parity.ts` (hoy solo count/checksum a nivel dataset) → elevado a
**query-semántica**.

### (5) El Contrato — versionado
- **Wire Carbon→Karma:** `{ sql, catalog: <coordenadas gobernadas>, session: {tenant, tier,
  limit, readOnly} }`. SQL crudo (dialecto nativo), no shim-rewritten.
- **Salida:** `{ columns: [{name, type}], rows | arrow, plan: <substrait bytes> }` — columnas
  y tipos **explícitos** (arregla la inferencia débil del cliente); el plan Substrait se
  persiste/diffea.
- **IR interno:** Substrait — la frontera Doberman-swappable y diffable.
- **Versionado:** el contrato lleva versión; forward-compat por convención (campos aditivos),
  al estilo Spark Connect.[^sparkconnect]

---

## 3 · Mapeo al código real de Carbon

| Componente | Vive en | Reemplaza / se apoya en |
|---|---|---|
| (1) Compute Gateway | **nuevo** `lib/compute/gateway.ts` | promueve el patrón de `read-router.ts:134` + `reader-flags.ts:16`; lo llaman `sql-editor/execute/route.ts`, `dashboards/query/route.ts:301`, `pipelines/runtime.ts` (preview) |
| — gate de elegibilidad | reusa | oráculo de frescura `icebergFreshness` (`freshness.ts`) + `loadItemForConsumption` (`item-consumption.ts:650`) — el mismo veredicto que el path PG, sin divergir |
| (2) Catalog Binding | Lakekeeper (infra) + Karma `crates/karma-parquet/src/rest.rs` (`RestResolver`, hoy gated) | retira el hop `plan-files` (ya suprimido) |
| (3) Engine Service | `C:\Karma` `crates/karma-server` | reforma `MlRunnerResolver`→`RestResolver`; activa `index_fields` |
| (4) Equivalence Harness | **nuevo** `lib/compute/shadow/` + generador | usa la maquinaria de paridad existente `lib/lakehouse/parity.ts` como base, elevada a nivel de **query-semántica** (hoy es solo count/checksum a nivel dataset) |
| (5) Contrato | `lib/compute/contract.ts` (tipos) + Karma `session.rs`/`karma-server` | versiona el shape de `/sql` |
| Superficie de catálogo | `lib/warehouse/qualified-name.ts` (FQN `catalog.schema.table`) + jerarquía `catalogs›schemas›datasets` (mig. `20261231`) | el namespace de 3 niveles = análogo a Unity Catalog[^uc] |
| Se retira al final | `lib/warehouse/query/dialect.ts` + `translateQuery` (`route.ts`) | cuando (4) valida un dataset, su shim PG muere |

**No tocar (eje distinto):** el write-path 2d.1 (`lib/pipelines/native-output-write.ts`,
`lib/lakehouse/write-router.ts`) — mueve *dónde aterrizan las filas*, no *quién ejecuta*.

---

## 4 · Secuencia de construcción (rollout seguro)

Cada fase aterriza valor y desriesga la siguiente. Nada sirve tráfico autoritativo hasta la Fase 3.

| # | Fase | Entrega | Gate para avanzar |
|---|---|---|---|
| **0** | **Catalog Binding** | Provisionar Lakekeeper (o REST sobre el SqlCatalog PG); cablear `RestResolver`; `karma-server` resuelve por catálogo + creds vendidas. Retirar el hop ml-runner (hecho). | Karma lee una tabla real de R2 vía REST, e2e. |
| **1** | **Compute Gateway (inerte)** | El helper compartido `lib/compute/gateway.ts`; las 3 superficies lo llaman; capability check + governance context; **modo `off` por defecto** (comportamiento idéntico a hoy). | Cero cambio de comportamiento observable; tests verdes. |
| **2** | **Equivalence Harness + SHADOW** | Diferencial e2e (PG↔Karma) por query en sombra + fuzzing + whitelist. Corre sobre tráfico real **sin servir Karma**. | Divergencia ~0 (fuera de whitelist) sostenida para un conjunto de datasets. |
| **3** | **Canary per-dataset** | Flip por reader-flags: Karma **sirve** los datasets validados en (2); el resto sigue en PG. EXPLAIN por Karma. | p50/p95 ≥ PG; cero incidentes de correctitud. |
| **4** | **Pruning en el path + Arrow wire** | `build_zonemap_from_stats` / sidecars Puffin persistidos (el diferenciador de rendimiento); upgrade JSON→Arrow Flight SQL. | El benchmark de poda se materializa en serving. |
| **5** | **Retirar el shim** | Borrar `dialect.ts` + `translateQuery` por dataset a medida que (2) los valida; extender el Gateway a Dashboards y Pipeline. | Superficie LIVE-SQL sobre Karma; PG = scratch/caché. |

---

## 5 · No-goals y decisiones abiertas

**No-goals (v0):** fallback a nivel de operador estilo Photon (no aplica con datos en dos
substratos — ppio 5); ejecución distribuida (Ballista) — `karma-server` stateless basta a la
escala de Carbon; mutaciones/DML nativas (diferidas a Karma, eje write); `PIVOT`/`EXPLODE`/
`VARIANT`/time-travel (follow-ons del motor, no del acople).

**Decisiones abiertas:**
- **Catálogo REST:** ¿Lakekeeper (nuevo servicio) o exponer el PyIceberg SqlCatalog existente
  por REST? Lakekeeper es la interfaz canónica que Karma ya consume; el SqlCatalog evita un
  servicio nuevo. → decidir en Fase 0.
- **Granularidad del capability check:** ¿lista blanca de features SQL soportadas por Karma,
  o intentar-y-medir en shadow? Recomendado: lista blanca explícita (determinista) + shadow
  como red.
- **Gobernanza en el wire:** ¿tenancy como filtro en el contexto de catálogo (resolver-scoped,
  como hoy) o como credential vending con scope por tabla (estilo UC)? El segundo es más
  estado-del-arte pero requiere el catálogo REST maduro.
- **Wire Arrow:** ¿Flight SQL/ADBC completo, o Arrow IPC sobre el `POST /sql` actual? El
  segundo es un paso intermedio barato.

---

[^photon]: Behm et al., *Photon: A Fast Query Engine for Lakehouse Systems*, SIGMOD 2022 —
    integración a nivel de nodo del plan físico (§5.1–5.2), equivalencia por differential
    testing + fuzzing con whitelist (§5.6), rollout parcial como objetivo de diseño (§3.5),
    nativo vs JIT/GC (§3.2), vectorizado-interpretado (§3.3).
    https://people.eecs.berkeley.edu/~matei/papers/2022/sigmod_photon.pdf ·
    https://docs.databricks.com/aws/en/compute/photon
[^sparkconnect]: Spark Connect — plan lógico no resuelto (protobuf) sobre gRPC como contrato
    cliente-servidor, forward-compat por convención de protobuf.
    https://spark.apache.org/docs/latest/spark-connect-overview.html ·
    https://spark.apache.org/docs/latest/app-dev-spark-connect.html
[^substrait]: Substrait — IR relacional portable, referencias de campo posicionales; adoptado
    por DataFusion, DuckDB, Velox, Gluten. https://substrait.io/ · https://substrait.io/faq/
[^uc]: Unity Catalog — namespace REST de 3 niveles `catalog.schema.object`, API de metadatos
    (control plane) separada del data plane, compat Iceberg REST.
    https://docs.databricks.com/aws/en/data-governance/unity-catalog/ · https://docs.unitycatalog.io/
[^icebergrest]: Iceberg REST Catalog spec — `loadTable` → `metadata-location` + `metadata` +
    `config`/`storage-credentials`; `X-Iceberg-Access-Delegation: vended-credentials`.
    https://github.com/apache/iceberg/blob/master/open-api/rest-catalog-open-api.yaml
[^credvend]: Credential vending — credenciales cortas con scope al path/tabla, gobernadas por
    privilegios. https://docs.databricks.com/aws/en/external-access/credential-vending
[^velox]: Velox (Meta) — librería de ejecución C++ reusable, engine-agnostic; fuzzers que
    verifican equivalencia entre formas de plan lógicamente equivalentes + contra un DB de
    referencia (DuckDB/Presto), con `--seed` reproducible.
    https://facebookincubator.github.io/velox/develop/testing/fuzzer.html · https://www.vldb.org/pvldb/vol15/p3372-pedreira.pdf
[^verifier]: Presto Verifier — arnés diferencial de dos clusters (control vs test): checksum,
    redondeo de floats, normalización de orden de arrays, guard de no-determinismo por
    row-count. https://prestodb.io/docs/current/admin/verifier.html
[^flightsql]: Arrow Flight SQL / ADBC — protocolo columnar (Arrow IPC sobre gRPC) para motores
    como servicio. https://arrow.apache.org/docs/format/FlightSql.html · https://arrow.apache.org/adbc/current/
[^gateway]: Databricks Serverless Gateway — enruta por tamaño estimado del plan / utilización /
    latencia; Spark Connect da la separación app↔infra.
    https://www.databricks.com/blog/rethinking-distributed-systems-serverless-performance-and-reliability
[^principles]: Los 12 principios completos (aceleración transparente; integración a nivel de
    plan; fallback por operador; equivalencia testeada; IR versionado; columnar compartido;
    separación catálogo/cómputo/almacenamiento; motor-como-servicio; nativo vectorizado;
    EXPLAIN/observabilidad; rollout shadow→canary; reusabilidad como librería) están en el
    informe de investigación de esta sesión, cada uno con su fuente.
