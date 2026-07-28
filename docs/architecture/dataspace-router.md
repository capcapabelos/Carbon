# 🪨 La Piedra Fundamental — El Dataspace como Router Global

> ⚠️ **PARCIALMENTE OBSOLETO (predata 2026-07-09).** Estado real y vigente: [`docs/INFRA.md`](../INFRA.md). Corrección clave para este doc: el modelo de credencial **`vended` está ROTO sobre R2 → la ruta es remote-signing** (no vended-credentials). Catálogo activo = Lakekeeper (`type=rest`). Queda como registro de diseño.

> **El fundamento común del que cuelga todo.** Un único **router de datos gobernado** (la fuente de verdad) al que **cada building block y cada recurso de Carbon se enchufa como un puerto**, limpio y trazable. Sin lógica de datos por-bloque, sin pérdida de datos, coherente en todo el ciclo de vida.
>
> Diseño validado contra la industria (Unity Catalog, Snowflake Polaris, Iceberg REST spec, Palantir Foundry, data mesh) y grounded en el substrato **verificado** de Carbon (2026-07-03). Approach/fases: [source-of-truth.md](source-of-truth.md) · valor/gobernanza: [../dataspaces/VALUE.md](../dataspaces/VALUE.md).

---

## 1. La piedra, en una frase

**Una única puerta a cualquier item de datos:**

```ts
loadItemForConsumption(ref, intent, principal, opts) → DatasetHandle
```

Un **descriptor auto-descrito + métodos ya enlazados** a la fuente/sink resuelta, el schema, el snapshot y el veredicto de frescura. Ningún puerto vuelve a orquestar a mano schema + puntero + frescura + seam + decode. **La facade lo hace una vez y devuelve un handle listo para consumir.** Es la única puerta — no hay bypass.

---

## 2. Validación de industria — tu instinto es correcto (con una corrección)

El patrón se llama **"headless data architecture" / catalog-mediated governed access plane**: un **catálogo abierto** (Iceberg REST) actúa de **Policy Enforcement Point**, y cada motor/app es un **puerto intercambiable** que se enchufa por el mismo protocolo con **credential vending**. Convergen ahí:

| Sistema | El router | El contrato de puerto | Gobernanza / credenciales |
|---|---|---|---|
| **Databricks Unity Catalog** | namespace 3-niveles, engine-agnostic (Iceberg REST endpoint) | `name → {metadata, snapshot, credencial efímera path-scoped}` | UC = PDP+PEP; **credential vending** (tokens cortos); el motor no tiene llaves |
| **Snowflake Horizon + Apache Polaris** | Iceberg REST catalog abierto | el **protocolo Iceberg REST** (`loadTable` = puerto de lectura; commit = escritura) | STS mint per-access; RBAC catalog/namespace/table |
| **Palantir Foundry** | Ontología sobre el data layer + build graph | OSDK: objetos tipados + **Actions** (escrituras gobernadas) | la app hereda política, no lleva llaves; **el linaje NO se evapora en derivación** ← lo que a Carbon le falta |
| **Data mesh / headless** | tabla abierta (Iceberg) + catálogo abierto = plano compartido | output ports con contrato explícito (schema, SLA, política) | **federated computational governance**: reglas globales aplicadas en cada puerto, no lógica ad-hoc por consumidor |

### Veredicto: **parcialmente correcto — norte correcto, substrato correcto, ~60-70% construido.**
- ✅ **Carbon está inusualmente bien posicionado:** **Lakekeeper ES un Iceberg REST catalog** — el mismísimo primitivo-router que UC/Polaris estandarizaron. Y ya tienes los seams, la forma de lectura uniforme, un contrato de frescura STRICT/EVENTUAL explícito y un control plane de escritura compartido — cosas que la mayoría de sistemas caseros nunca construyen.
- ⚠️ **Lo que "esto es lo que hace Databricks" omite** (los 3 mecanismos que hacen router a UC/Polaris y que a Carbon le faltan):
  1. **Credential vending** — UC/Polaris vende en cada `loadTable` un token **corto y path-scoped**; Carbon enruta por código de app y aún no vende tokens (aunque sus puertos internos tampoco llevan llaves → no es inseguro, solo aún no es router para motores externos).
  2. **No-bypass** — "fuente única de verdad" exige que el router sea la **única puerta**; sigue existiendo el `FROM dataset_rows` hardcodeado en `sourceCte.ts:101` + 6 readers registrados-sin-executor + escrituras partidas.
  3. **Propagación de gobernanza** — hoy se estampa al entrar pero **se evapora en la derivación** (el output guarda solo `source_dataset_id`).

**La fundación recomendada es exactamente el delta de "tiene las piezas" a "es el router que son Databricks/Polaris".**

---

## 3. El modelo de 5 capas (canónico) mapeado a Carbon

```
┌─ PORTS ───────────────────────────────────────────────────────────────────────┐
│  building blocks (pipelines·notebooks·ontología·training·apps·dashboards·graph) │
│  + utilidades (exports·queries·SQL editor·SDK) + agentes + motores externos     │
│                      cada uno enchufa por UNA sola llamada                       │
└───────────────────────────────┬────────────────────────────────────────────────┘
                                 ▼  loadItemForConsumption(ref, intent, principal)
┌─ (4) ROUTER SEAM ─ la facade ─ LA PIEDRA ──────────────────────────────────────┐
│  resuelve identidad→puntero, modo+frescura, hidrata gobernanza, enlaza métodos   │
└───────────────┬───────────────────────────┬────────────────────────┬────────────┘
                ▼                            ▼                        ▼
┌─ (3) CONTROL / GOBERNANZA ─┐  ┌─ (2) CATÁLOGO / PUNTEROS ─┐  ┌─ (1) STORAGE ───────┐
│ PG: datasets.schema+PK,     │  │ Lakekeeper (Iceberg REST): │  │ R2: bytes Parquet    │
│ project_files.metadata,     │  │ namespace.ds_{id} →        │  │ (ningún puerto lo     │
│ ledger, sync_log, flags,    │  │ metadata.json → data files │  │  toca directamente)   │
│ freshness oracle, lineage   │  │ = LOS PUNTEROS             │  │                       │
└─────────────────────────────┘  └────────────────────────────┘  └─────────────────────┘
```

Las capas 1-3 **ya existen y están verificadas**. La capa 5 (ports) existe pero enchufa fragmentado. **La pieza que falta es la capa 4: el seam único — la facade.**

---

## 4. El contrato de puerto (la API)

```ts
// lib/lakehouse/consumption-contract.ts  — LA PIEDRA: estos tipos son de lo que cuelga todo
async function loadItemForConsumption(
  ref: ItemRef,               // { datasetId } | { workspaceId, nameOrId } — identidad LÓGICA, nunca un path
  intent: 'read' | 'write' | 'stream',
  principal: Principal,       // { portId, workspaceId, userId?, purpose? } — portId = id del registry reader/writer
  opts?: LoadOpts,            // freshness override, writeMode, sourceRefs (para linaje de derivación), namespace
): Promise<DatasetHandle>

interface DatasetHandle {
  // ── descriptor (auto-descrito; el consumidor nunca re-deriva) ──
  datasetId: string
  schema: SchemaColumn[]                 // datasets.schema SSOT, incl. isPrimaryKey / cols de identidad
  identityReady: boolean                 // icebergIdentityReady — gate para keyset/id
  freshness: { source: Substrate /* 'pg'|'iceberg' — F2 */, caughtUp, hasSnapshot, snapshotId, reason }  // contrato de consistencia EXPLÍCITO
  governance: { tags, classification, lineage, provenance }   // hidratado de project_files.metadata (propagado, no solo ingress)
  credential?: { kind: 'vended'|'proxied', token?, expiresAt?, scopePath? }  // slot OPCIONAL, vacío hasta el vending de Lakekeeper

  // ── métodos (ya enlazados a la fuente/sink/schema/snapshot resueltos) ──
  read(q): Promise<Page>                 // projection, filters[], keyset(afterRowIndex), order, includeIdentity  (wraps readDatasetPage)
  stream(q): AsyncIterable<Row>          // memory-bounded  (wraps readDatasetFromIcebergStream)
  aggregate(a): Promise<AggResult>       // wraps /lakehouse/aggregate
  write(w): Promise<CommitResult>        // rows|parquet + replace|upsert|append → resolveDatasetRowSink → withNativeControlPlane; fail-loud
  schemaOnly(): DatasetDescriptor        // el descriptor sin tocar bytes
}
```

**Cubre TODAS las access-shapes del inventario (30 puertos):** `read→read()` · `stream→stream()` · `aggregate→aggregate()` · `keyset→read({afterRowIndex})` · `write/read_write→write()+read()` · `schema_only→schemaOnly()` · `mixed (agentes)→el handle completo`. Una llamada, una puerta.

---

## 5. Responsabilidades del router (las 8 que hace la facade)

1. **Resolución de identidad** — `ItemRef` lógico → `namespace.ds_{id}` + snapshot actual. Ningún puerto ve un path de R2 ni una llave. El layout de storage puede cambiar sin tocar un solo puerto.
2. **Única puerta (no-bypass)** — es el único punto que resuelve un dataset para consumo. Envuelve `resolveDatasetRowSource`/`Sink`. El fix del linchpin (`sourceCte`) pasa **por** aquí, no alrededor.
3. **Gate de modo + frescura** — resuelve el spec por `principal.portId`, consulta los flag registries (precedencia dataset>workspace>global>default, TTL 10s) + el oráculo (`caughtUp`/`hasSucceededSnapshot`) + `icebergIdentityReady`, y **expone el veredicto STRICT/EVENTUAL como campo del handle** — nunca una adivinanza silenciosa.
4. **Forma de lectura uniforme** — una page API (projection, filters, keyset, order, includeIdentity) para todos los puertos de lectura.
5. **Escritura gobernada por el control plane** — toda escritura por `resolveDatasetRowSink → withNativeControlPlane` (ledger → ingest → commit → sync_log → stats → schema version), fail-loud, sin fallback PG (anti-split-brain). La facade es la única autoridad → el ledger es autoritativo.
6. **Estampado + propagación de gobernanza** — hidrata `governance` de `project_files.metadata` en lectura; en una escritura de derivación, **mergea la unión de los `project_files.metadata` de los items fuente** (linaje/tags de política) en el output — así la procedencia nunca colapsa a solo `source_dataset_id`. (Reúsa `lib/lineage` / `app/api/data-lineage`.)
7. **Frontera de credencial (vending-ready)** — hoy devuelve un reader/writer proxied source-bound (ninguna llave se filtra); posee el `credential` slot para que, cuando Lakekeeper venda tokens R2 cortos path-scoped, los puertos externos/SDK reciban `{snapshot, credencial-scoped}` por el **mismo** contrato.
8. **Observabilidad** — lleva la razón de resolución (modo, veredicto de frescura, clamp, fuente) en cada handle, para logging/canary. Un solo sitio donde ver por qué cada lectura/escritura fue donde fue.

---

## 6. La forma: híbrido facade-first (la decisión clave)

| | A · Facade in-process | B · Servicio access-plane | **C · Híbrido (recomendado)** |
|---|---|---|---|
| Qué | función TS `loadItemForConsumption` | `POST /dataspace/resolve` | facade AHORA como impl de referencia de un contrato serializable; veneer de servicio + slot de vending DESPUÉS |
| Puntos | 9 | 6 | **10** |
| Fuerte | construíble esta semana, no-breaking, mata la fragmentación, cubre ~90% (puertos Node) | única forma para puertos cross-lang (ml-runner Python, SDK, agentes, motores externos); hogar del vending | lo mejor de ambos sin un segundo cerebro; el slot de credencial reservado día 1 → el vending de Lakekeeper entra sin cambiar contrato |
| Débil | no sirve puertos cross-lang | pesado, hop de red por lectura, SPOF, prematuro | exige disciplina: el servicio es **veneer puro** sobre la misma facade, nunca una segunda implementación |

**Es exactamente la forma UC/Polaris: el protocolo primero (`loadTable`), el transporte (REST) después.** La facade de Carbon es `loadTable`; el servicio es el veneer REST; Lakekeeper es el router real por debajo.

---

## 7. El orden "piedra primero" (no nos precipitamos)

1. **Definir los TIPOS del contrato primero** (`lib/lakehouse/consumption-contract.ts`): `ItemRef`, `Principal`, `DatasetDescriptor`, `DatasetHandle` — **con el slot de `credential` y el bloque `governance` desde el día 1**. Esto es la piedra; todo cuelga de estos tipos.
2. **Construir `loadItemForConsumption` como composer puro** sobre las 5 superficies existentes (read-router/write-router + freshness + identityReady + fetch de schema + binding del read-client). **Cero lógica de datos nueva** — solo orquesta lo que existe. Ship inert-but-ready (idéntico comportamiento a hoy).
3. **Cablear la hidratación + propagación de gobernanza** dentro de la facade (read: hidrata de `project_files.metadata`; write: mergea linaje aguas arriba en derivación). En la piedra, para que ningún puerto pueda saltárselo.
4. **Arreglar el linchpin (`sourceCte.ts:101`)**: que `buildNamedSourceCTE` resuelva su fuente **por la facade** en vez de hardcodear `FROM dataset_rows`. Hoy resuelve a PG = no-op; pero cuando `pipeline.output` flipee a nativo, lectura y escritura ya están en lockstep (sin ventana de split-brain).
5. **Migrar puertos uno a uno, el más barato primero** (los EVENTUAL ya en el seam: export.stream, dashboards.aggregate, objects.sync…), cambiando su orquestación a mano por **una** llamada. Cablear los 6 registrados-sin-executor conforme se migran. Cada migración es shippable y reversible sola.
6. **Unificar las escrituras rezagadas** por `write()` (pipeline.output materialiser, manual.table) → el ledger se vuelve plenamente autoritativo. `row.edit`/`ingest.stream` quedan clamped a PG (maxMode) hasta que aterricen Karma / staging-append.
7. **Solo entonces**, el veneer de servicio opcional (`POST /dataspace/resolve`) como wrapper de transporte sobre la **misma** facade → ml-runner Python, SDK, agentes y motores externos se vuelven puertos de primera clase.
8. **Lo último: credential vending real** (tokens R2 cortos path-scoped de Lakekeeper) llenando el slot — la pieza de máxima paridad de industria, diferida porque **no cambia ningún contrato, solo el contenido del slot**.

---

## 8. Decisiones abiertas (con recomendación)

| Decisión | Recomendación |
|---|---|
| Facade-first vs service-first | **Facade-first.** Construíble ya, no-breaking, cubre ~90%. El servicio es veneer, se añade en el paso 7 cuando un puerto cross-lang lo necesite. Evita un hop de red por lectura interna. |
| Dónde vive la gobernanza propagada | **`project_files.metadata` + merge en derivación ahora**; tabla de política dedicada solo si tags/clasificación necesitan ser query-ables a escala. (`datasets` no tiene columna metadata; añadirla = migración + segundo carrier que sincronizar.) |
| Vending ahora o diferido | **Slot reservado día 1, vending el último.** Los puertos internos ya no llevan llaves (proxy Node→ml-runner). Llenar el slot no cambia contrato. |
| Cómo sabe la facade el portId/freshness | **`Principal.portId` explícito** en cada call site. El registry sigue siendo la única fuente de política; serializa trivial para el servicio. |
| Timing del linchpin `sourceCte` | **Rutar por la facade ya** (resuelve a PG = no-op hoy). Quita el único bypass hardcodeado → sin ventana de split-brain cuando `pipeline.output` flipee. |
| `ingest.stream` / `row.edit` | **Rutar por la facade por uniformidad, pero clamped a `pg` (maxMode)** hasta que existan las primitivas Iceberg (streaming open/commit, point-DELETE). No bloquear la fundación en ellas. |

---

## 9. Anti-patrones que esta piedra elimina (los pitfalls de industria)

- ❌ **Seam bypass** (`FROM dataset_rows` hardcodeado) — un solo bypass vuelve ficción la "fuente única de verdad". El router solo funciona si es la **única** puerta.
- ❌ **Gobernanza que se evapora en derivación** — el fallo exacto que Foundry evita con su build graph propagante.
- ❌ **Puertos registrados-sin-executor** — la ilusión de routing mientras todo acceso sigue pegando a PG.
- ❌ **Credenciales largas/amplias** — romper least-privilege; el vending corto path-scoped es el estándar.
- ❌ **Lógica de datos por-consumidor** — N caminos sutilmente distintos, sin un sitio único donde enforcar política.
- ❌ **Escrituras partidas** — unas nativas, otras a PG → el ledger no es autoritativo y lectores divergen de escritores.
- ❌ **Catálogo como SPOF/bottleneck** — exige caching (TTL, ya está) y availability.

---

## 10. Lo que Carbon YA tiene (verificado — la fundación no parte de cero)

- **Storage plane:** R2 Parquet. **Catálogo/punteros:** Lakekeeper = Iceberg REST catalog (OIDC) — *el primitivo-router exacto de UC/Polaris, ya en producción.*
- **Read seam** `resolveDatasetRowSource` (17 readers, precedencia de modo, TTL 10s, gate de frescura, fallback PG) · **Write seam** `resolveDatasetRowSink` (11 writers, maxMode clamp, fail-loud).
- **Control plane de escritura** `withNativeControlPlane` (ledger→ingest→commit→sync_log→stats→schema version), reusado por 3 entradas.
- **Forma de lectura uniforme** `readDatasetPage`/`…Stream`/`aggregate` (projection, filters, keyset, order, includeIdentity).
- **Contrato de frescura explícito** `icebergFreshness` + `icebergIdentityReady` (STRICT/EVENTUAL) — lo que la mayoría de caseros nunca construyen.
- **Identidad** `__row_index`/`__row_id`/`__created_at` server-stamped.
- **Carrier de gobernanza** `project_files.metadata` + `lib/lineage` + `app/api/data-lineage`.
- **2 puertos ya activos en Iceberg por el seam** (objects.sync, export.stream) — prueba de que el seam funciona E2E.

> **La piedra no es motor nuevo: es el seam único que unifica lo que ya existe, reserva los slots (credencial, gobernanza) para la paridad de industria, y hace que cada building block sea un puerto que mama de la fuente de verdad — limpio y trazable.**

---

*Documento de arquitectura fundacional. La piedra de la que cuelga [source-of-truth.md](source-of-truth.md) (approach/fases) y el módulo de gobernanza [../dataspaces/VALUE.md](../dataspaces/VALUE.md).*
