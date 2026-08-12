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

## De dónde sale la credencial, y quién decide su destino

```
 ⓪ EL ALTA — app/api/integrations/[service]/connect/route.ts
    Paso 1 del asistente → `user_credentials`  (encrypted_data · workspace_id · created_by)
    Paso 2 del asistente → el DESTINO en el Warehouse (catálogo + esquema)
       └─ se guarda en `user_credentials.metadata.warehouse_destination`
          { catalogId · schemaId · catalogName · schemaName }
      │
 ③′ QUIÉN LO LEE — DatasetWriter.ensureWorkspaceId()
    lee la credencial UNA vez y se lleva de paso el destino
       └─ ensureTargetSchemaId():
            1. `warehouse_destination.schemaId`   ← lo que eligió el usuario
            2. si no hay → el `main.default` del workspace   ← decisión IMPLÍCITA
```

⇒ **El destino lo decide el usuario en el alta, y si no lo decide, lo decide el
código.** No hay un tercer sitio: la coordenada se acuña en `findOrCreateDataset` con
lo que salga de ahí.

### Lo medido (2026-08-12)

```
user_credentials ............ 26
   con warehouse_destination .  9      ⇒ 17 fuentes (65 %) SIN destino elegido
datasets sin schema_id ......  0      ✅ la coordenada está completa
```

⚠️ **Las 17 sin destino no están rotas: están en `main.default`.** Pero es un destino
que **nadie eligió** — y como el paso 2 del asistente es opcional y se persiste
*best-effort* (un fallo sólo escribe un `warn`), **la diferencia entre «lo eligió» y
«se lo pusimos» no queda registrada en ninguna parte**.

### ⛔ Y un bug real en el camino de respaldo

`dataset-writer.ts` resuelve el workspace desde la credencial; si no la hay, cae a
«el workspace que este usuario posee»:

```ts
.from('workspace_members').select('workspace_id')
.eq('created_by', this.userId)      // ⛔ esa columna NO EXISTE
.eq('role', 'owner')
```

**`workspace_members` es `(workspace_id, user_id, role, invited_by, invited_at,
joined_at)`** — no tiene `created_by`. Quien lo tiene es `user_credentials`, de donde
probablemente se copió. El predicado correcto es `user_id`.

⇒ Ese respaldo **no puede funcionar nunca**, y el error que produce —*«No credential
and no owned workspace found»*— **manda a buscar al sitio equivocado**: dice que no
hay workspace cuando lo que hay es una columna mal escrita. Hoy no muerde porque
todas las rutas llegan con credencial.

---

## Cómo se descubre el esquema, y cómo se traducen los tipos

```
 ②′ DESCUBRIMIENTO — lib/workers/adapters/database/postgresql-adapter.ts
    information_schema.tables  ⚠️ MULTI-ESQUEMA a propósito: NO se ancla al
                                  `schema` configurado en la credencial
    + FKs en una sola consulta (table_constraints ⋈ key_column_usage ⋈
      constraint_column_usage) — con su bandera de «la introspección falló»

 ②″ TRADUCCIÓN — dos saltos y medio, y cada uno tiene dueño distinto
    ① tipo SQL de la fuente ──normalizeDbType──▶ BASE_TYPE   (el tipo lógico de Carbon)
    ② BASE_TYPE ──BASE_TYPE_TO_ICEBERG──▶ tipo Iceberg        lib/types/iceberg-types.ts
    ③ tipo Iceberg ──────────────────────▶ pyarrow            ml-runner (mecánico)
```

⭐ **El reparto de dueños está bien pensado, y conviene decirlo:** TypeScript posee el
mapeo **de dominio** (`BASE_TYPE → Iceberg`) porque **deriva con `BASE_TYPES`**;
ml-runner posee el **mecánico** (`Iceberg → pyarrow`) porque **es la spec y no
deriva**. La consecuencia buscada: *ml-runner es un ejecutor tonto que no sabe nada de
`BASE_TYPES`*.

### Lo que se pierde por el camino

| | Qué | Consecuencia |
|---|---|---|
| ⛔ | **Un tipo desconocido cae a `string`** — `DEFAULT_ICEBERG_TYPE`, sin aviso | La tabla se crea igual, con una columna de texto donde había otra cosa. **Nada lo registra** |
| ⛔ | **`Decimal → decimal(38,9)`**, escala **FIJA** | Una fuente `numeric(20,10)` **pierde un dígito de escala**, en silencio |
| ⚠️ | **12 tipos complejos → `string` JSON** — `Object · Map · Array · Vector · TimeSeries · GeoPoint · Geohash · Geometry · Geoshape · Attachment · Media · MediaReference` | El lakehouse **no ve estructura, ve texto**. Se decodifica al leer, pero **el SQL no puede operar sobre ellos**: no hay `WHERE datos->'campo'` |
| ⚠️ | **`Timestamp → timestamptz` siempre** | Un `timestamp without time zone` de la fuente sale **marcado con zona** |
| — | `Byte`/`Short` → `int` | Correcto y documentado: Iceberg no tiene enteros de 8/16 bits |

### ⛔ Y el espejo que sostiene un comentario

La lista de los 12 tipos JSON existe **dos veces**: `JSON_ENCODED_BASE_TYPES` en
`lib/types/iceberg-types.ts` y en `services/ml-runner/app/lakehouse/decode.py`, con un
`# MUST mirror` encima.

**Hoy coinciden** — verificado, 12 y 12, mismos nombres. Pero:

```bash
# los trinquetes que SÍ existen en el repo:
check:sdk-spec · check:pipeline-drift · check:iceberg-freshness · check:dataset-rows-seam
check:storage-perimeter · check:cedar · check:namespace-resolution · check:dataset-births
check:row-index-seam · check:catalog-sql · check:carbon-sql-contract · check:plan-diferencial
# ⛔ ninguno compara estas dos listas
```

⇒ **El mismo conocimiento en dos lenguajes, sostenido por un comentario.** Es la clase
de bug que este repo ya documenta que le costó una fase — y aquí el fallo sería
especialmente feo: si divergen, una columna se escribiría codificada y se leería sin
decodificar (o al revés), **devolviendo texto JSON donde el usuario espera un objeto,
sin ningún error**.

### ⭐⭐ Y aquí es exactamente donde NACERÍA el contrato

Este tramo **ya sabe** lo que un contrato ODCS necesita: los nombres, los tipos de
origen, la nulabilidad (`IcebergIngestField.nullable`) y **las claves foráneas**. Todo
eso se resuelve, se usa para crear la tabla… y **se tira**: acaba como un `schema` en
`datasets`, no como un contrato con semántica, calidad y clasificación.

> **No falta información para el contrato. Falta el objeto donde ponerla.**

---

## El commit — y quién reconcilia

El plano de control envuelve al de datos, y está factorizado en **una sola función**
(`withNativeControlPlane`) que comparten el POST único y el fan-out: *sólo difiere el
paso 2*.

```
 ⑥′ withNativeControlPlane      lib/lakehouse/iceberg-native-write.ts
    1. abre la txn en `dataset_transactions`            → status 'open'
    2. ESCRIBE el snapshot  (el único paso que difiere entre POST único y fan-out)
    3. commitea la txn                                  → status 'committed'
    4. registra en `iceberg_sync_log` = 'succeeded'     ← lo que hace que el oráculo
                                                          de frescura diga «al día»
    5. actualiza `datasets` (row_count · schema · size · FKs · versión de esquema)
```

⭐⭐ **Y la pieza que hace posible reconciliar:** el `operationId` **es el id de esta
misma txn de ledger**, y se graba **DENTRO del commit Iceberg** (`snapshot_properties`)
junto a los datos. ⇒ la pregunta *«¿aterrizó la MÍA?»* **se le contesta al catálogo**,
no por correlación temporal.

### ⭐ Los tres estados terminales, y el que ya no se escribe

| Estado | Qué significa |
|---|---|
| `committed` | El snapshot existe **y** quedó registrado. Único desenlace feliz |
| `open` | ⚠️ **«NO LO SÉ».** El snapshot puede existir —o existe seguro— y el ledger no pudo apuntarlo |
| ~~`aborted`~~ | ⭐ **Esta función ya NO lo escribe nunca.** No puede: su `catch` cubre el data-plane *y* el registro, así que **jamás está en posición de DEMOSTRAR que nada aterrizó** |

> Ese tercer punto es una reparación de diseño que merece nombrarse: **el estado
> terminal dejó de inferirse del control-flow** («¿llegué al `catch`?»), porque el
> control-flow no lo sabe. Y `ControlPlaneUnrecordedError` lo dice entero: *«el
> snapshot SE COMMITEÓ pero el control-plane no pudo registrarlo… NO reintentar a
> ciegas: los datos ya están escritos.»*

**Fail-loud, sin respaldo en Postgres** — deliberadamente, para no crear un
*split-brain*.

### ⛔⛔ Y el cierre del recorrido: el reconciliador existe y NO SE EJECUTA

`lib/compute/ratify.ts` tiene los verbos (`ratifyTransaction`, `ratifyOpenTransactions`),
con su barrido, su antigüedad mínima, su tope de abortos por ciclo y su `dryRun`. Está
**probado** (`ratify-sweep.test.ts`).

```bash
grep -rn "ratifyOpenTransactions" app/ lib/ scripts/ services/ | grep -v ratify
# → SÓLO su propio test. Ni cron, ni worker, ni endpoint.
```

**Y la ventana ya mordió** (medido 2026-08-12):

```
dataset_transactions   committed 961 · aborted 22 · ⚠️ open 5   (del 11 y 12 de agosto)
iceberg_sync_log       succeeded 223 · failed 13 · pending 1
⚠️ txn 'open' con más de 1 hora, candidatas a reconciliación: 5
```

⇒ **Cinco escrituras en estado «no lo sé», de ayer y de hoy, con su reparador escrito,
probado y sin llamar.** No es una debilidad de diseño: el diseño está resuelto. Es un
**barrido sin disparador** — la mitad más barata y la que falta.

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
| ⛔⛔ | **Darle un disparador al barrido de ratificación** — hoy `ratifyOpenTransactions` sólo lo llama su test, y hay **5 txn `open`** esperando | Un cron/worker que lo corra · y la cola de `open` con más de 1 h a **0** |
| ⛔ | **`created_by` → `user_id`** en el respaldo de `ensureWorkspaceId` | Un test que resuelva el workspace **sin credencial** |
| 🟡 | **Registrar si el destino se ELIGIÓ o se asumió** | Hoy 17 de 26 fuentes están en `main.default` sin que nadie lo decidiera, y no hay forma de distinguirlo |
| ⛔ | **Trinquete del espejo TS↔Python** de `JSON_ENCODED_BASE_TYPES` | Un `check:` que falle si divergen. Hoy sólo lo sostiene un comentario |
| ⛔ | **Registrar la pérdida de tipo** — desconocido→`string`, `decimal(38,9)` | Un aviso en el nacimiento del dataset cuando la traducción no es fiel |
| 🟡 | **Contrato en la ingesta** (ODCS) — que el dataset nazca con su semántica y sus etiquetas | Un dataset ingerido llega con clasificación, no sólo con columnas. ⭐ **La información ya se resuelve** (tipos, nulabilidad, FKs): falta el objeto donde ponerla |
| 🟡 | ¿Debe la ingesta pasar a Spark? | **Decisión abierta**: hoy PyIceberg funciona y hace streaming. Migrar sin motivo medido sería mover por uniformidad |

---

## Historial

| Versión | Fecha | |
|---|---|---|
| **v1.0** | 2026-08-12 | **Recorrido cerrado**: fuente → credencial y destino → esquema y tipos → transporte → commit y reconciliación. Siete hallazgos, y un patrón: **casi todo lo roto es «declarado y no aplicado» o «traducido y no registrado»** — no falta mecánica, falta que las decisiones dejen rastro |
| v0.1 | 2026-08-12 | Primera imagen. Destapa que **la ingesta no pasa por la cara** y que el sink `pg` es código muerto |
