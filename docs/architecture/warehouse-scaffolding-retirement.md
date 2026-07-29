# Retirar el andamio: qué se deriva, qué se retira y qué se queda

> **Entregable (2026-07-29).** Carbon fue un producto Postgres antes de ser un lakehouse. Iceberg llegó **como espejo**, y el control-plane de Postgres nunca dejó de ser la fuente de verdad. Hoy el dato ya vive y es consistente en Iceberg + R2 + Lakekeeper, pero seguimos arrastrando los términos de la pasarela.
>
> **La tesis:** el andamio no es «Postgres». Es, muy concretamente, **los hechos que copiamos del catálogo a Postgres en vez de derivarlos de él**. Lo demás que hay en Postgres —el modelo de objetos y la gobernanza— no es deuda: es el tercer pilar del Warehouse, y toda plataforma de lakehouse tiene uno.
>
> Sustituye el encuadre de [duckdb-conformance.md](duckdb-conformance.md), que atacaba el mismo problema por el lado equivocado: cómo hacer que un motor encaje en un contrato invisible, en vez de reducir el contrato.

---

## 1 · Por qué existe el andamio

Míralo en las columnas de la tabla que estamos retirando. `dataset_rows` es `(dataset_id, transaction_id, row_index, data)`, con clave de conflicto `(dataset_id, row_index)`.

| Columna de `dataset_rows` | Su descendiente en Iceberg |
|---|---|
| `row_index` | `__row_index` |
| `id` | `__row_id` |
| `transaction_id` | el ledger `dataset_transactions` |

**Las tres columnas de identidad son la clave primaria, el cursor y el enlace de procedencia de la tabla Postgres original, llevados a Iceberg.** No son diseño de lakehouse: son herencia. Existen para que una tabla Iceberg se comporte como la tabla Postgres a la que sustituye — que era exactamente lo que hacía falta **durante** la pasarela.

De ahí sale todo lo demás. El oráculo de frescura existe para decidir si un lector va a PG o a Iceberg **mientras ambos tienen dato**. El `row_count` en `datasets` existe porque la UI lo leía de Postgres. El ledger es verdad sobre snapshots porque cuando se escribió no había catálogo al que preguntar.

---

## 2 · La distinción que decide la migración

En Postgres conviven dos cosas que no se parecen en nada, y confundirlas rompería el producto.

**El andamio** son hechos que **el catálogo ya sabe** y nosotros copiamos: cuántas filas tiene una tabla, cuál es su snapshot actual, si «está al día». Cada copia obliga a que **cada escritor se acuerde de reportar**, y es exactamente lo que hace que cada motor nuevo cueste una migración.

**El tercer pilar** es lo que el catálogo **no puede saber**: que un dataset pertenece al proyecto X, que se derivó de la contraparte Y bajo el acuerdo Z, que es tier gold, quién puede verlo. Verificado en `lib/compute/contract.ts:140-151` — el `ProvenanceBlock` que viaja en `project_files.metadata` lleva `origin`, `sourceDatasetIds` (el linaje de derivación) y la frontera del dataspace: `counterparty`, `edcTransferId`, `agreementId`. Más `tags`, `classification` y `schemaVersionId` (`hydrateGovernance`, `junction.ts`).

Lakekeeper es un catálogo Iceberg: namespaces, tablas, propiedades clave-valor. **No tiene dónde poner eso**, ni permite consultarlo relacionalmente, ni recorrer el grafo de linaje, ni cruzarlo con usuarios y proyectos.

> Y no es una carencia nuestra: **Databricks tampoco lo mete en el formato — lo mete en Unity Catalog, que es una base de datos.** Tener un catálogo de producto en Postgres es la arquitectura correcta.

**La diferencia real con Databricks no es cuántas capas hay, sino dónde están.** Las suyas están **en el camino**: no puedes escribir una tabla de Unity sin pasar por Unity, y el row tracking es parte del protocolo Delta —cualquier escritor conforme lo mantiene porque si no, no está implementando Delta—. Las nuestras están **al lado**: el motor commitea en Iceberg y *después* alguien tiene que acordarse de actualizar Postgres.

Eso explica una pieza entera de nuestro sistema: **`ratify` existe porque el control-plane está al lado. Es un detector de «¿quién se olvidó?».** En un diseño donde la capa está en el camino, esa pregunta no se puede formular.

---

## 3 · El inventario

### 3.1 · DERIVAR — el catálogo ya lo sabe

**`datasets.row_count`.** Hoy lo estampa cada escritor. El catálogo lo tiene en el `total-records` del summary del snapshot, y **ya lo leemos**: `_snapshot_total_records` en `services/ml-runner/app/lakehouse/writer.py`, que el propio código describe como el espejo de lo que usa el verificador. Derivarlo elimina un reporte obligatorio por escritor.

*Matiz que hay que resolver antes:* un DML no sabe el total (por eso F4b lo re-pregunta con un `count(*)`). Si `row_count` se deriva, ese `count(*)` extra desaparece — el lector lo obtiene del snapshot.

**El ledger como verdad sobre snapshots.** `dataset_transactions` tiene **dos trabajos conflados**, y sólo uno es andamio:

- *«Qué le pasó a la tabla»* → lo sabe el catálogo mejor que él. Es lo que `ratify` va a preguntar de todas formas. **Andamio.**
- *«Qué íbamos a hacer, apuntado antes de tocar el dato»* → **se queda, y es imprescindible.** Escribimos contra un servicio remoto (ml-runner, duck-server); sin un «voy a» durable y local, tras un crash no hay forma de preguntar qué pasó. Es el invariante 2 de JOP, y es también de donde sale el `operation_id` que viaja dentro del commit.

Separar esos dos trabajos es probablemente el cambio que más simplifica: **la mitad que se deriva es justo la que obliga a cada motor a reportar.**

### 3.2 · RETIRAR — es de la pasarela y ya no aplica

**El oráculo de frescura, para datasets nativos.** Verificado en `supabase/migrations/20261225_lakehouse_read_router.sql:185-192`: `caught_up` es un `EXISTS` que comprueba que haya una fila de `iceberg_sync_log` con `status='succeeded'` cuyo `pg_transaction_id` sea la última txn commiteada.

Es decir: compara **dos tablas de Postgres** para decidir si un lector STRICT va a Iceberg o cae a PG. Eso tiene sentido **mientras ambos tienen dato**. Para un dataset nativo, `dataset_rows` está **vacío** — el oráculo está preguntando si Iceberg va al día respecto de la nada, y la caída a PG que protege es la que rompe.

Es andamio que se volvió portante: hoy `iceberg_sync_log` es una fila que cada escritor tiene que insertar **para que el sistema no se rompa solo**.

**`dataset_rows`.** Ya en retirada, con el ratchet `scripts/check-dataset-rows-seam.ts` vigilándolo (21 bypasses catalogados, verde). No hay nada nuevo que decidir aquí.

### 3.3 · MOVER AL FORMATO — deja de ser contrato nuestro

**`__row_id` → row lineage de Iceberg v3.** Tiene consumidor real y verificado: es la referencia estable de un objeto de la ontología a su fila de origen (`app/api/model/objects/route.ts:283` y `app/api/model/objects/sync.ts:116` lo leen con `includeIdentity` y lo mapean a `dataset_row_id`). No se puede quitar sin más.

Pero **no tiene por qué ser una columna nuestra**. Iceberg v3 tiene row lineage en el protocolo (`first_row_id` / `next_row_id`), que es literalmente `__row_id` hecho formato: lo mantiene el motor que escriba, no el escritor que se acuerde. Ver §4.

**`__row_index` — la pregunta incómoda.** Es el cursor de keyset, y tiene consumidores reales: el browse paginado, el batching de `objects.sync` (`afterRowIndex`) y el planificador de particiones del fan-out. `services/ml-runner/app/lakehouse/read_service.py:131-138` lanza si se pide lectura ordenada sobre una tabla sin él.

**No tiene equivalente en el formato**, y por un motivo: no es identidad, es **paginación Postgres emulada sobre un object store**. La pregunta correcta no es «cómo lo mantenemos en todos los motores» sino **«por qué paginamos por índice»**. No está resuelta y no se resuelve en este documento; queda como la decisión abierta más grande (§6).

### 3.4 · QUEDARSE — es el tercer pilar

`datasets` (nombre, tier medallón, `schema_id`, coordenada de workspace), `project_files.metadata` (el carrier de gobernanza de §2), el linaje, la ontología y los permisos.

Y la mitad del ledger que registra **intención** antes del data-plane.

Nada de esto es deuda. Es lo que hace que Carbon sea un producto y no un montón de tablas Parquet.

---

## 4 · GATE D·0 — la promoción a Iceberg v3

Es el primer paso medible, y **el bloqueo no está donde parecía**.

### Lo verificado

**Nuestras tablas son format-version 2.** `_create_native_table` (`writer.py`) llama a `catalog.create_table` sin fijar versión, y el default de pyiceberg es 2 (`TableProperties.DEFAULT_FORMAT_VERSION`, `pyiceberg/table/__init__.py:227`).

**El mecanismo para pedir v3 existe:** `format-version` es una propiedad de tabla que `new_table_metadata` lee (`pyiceberg/table/metadata.py:595`).

**⛔ Pero pyiceberg 0.11.1 topa en 2.** `SUPPORTED_TABLE_FORMAT_VERSION = 2` (`pyiceberg/table/metadata.py:69`), impuesto en `pyiceberg/table/update/__init__.py:315`, que rechaza cualquier `UpgradeFormatVersionUpdate` por encima de ese tope.

> **El bloqueante de v3 es nuestro escritor, no DuckDB.** Es lo contrario de lo que sugería el análisis anterior, y cambia a quién hay que mirar.

**pyiceberg ya modela las piezas de v3** —`next_row_id` en el metadata (`metadata.py:574`) y la asignación de `first_row_id` cuando `format_version >= 3` en el productor de snapshots— así que el soporte está a medio camino, no ausente. `requirements.txt` pinea `pyiceberg[s3fs,sql-postgres]>=0.8,<1.0`: una versión más nueva dentro del rango podría subir el tope.

### Lo NO verificado, y que el gate debe medir

1. **¿Alguna versión de pyiceberg dentro de `<1.0` levanta el tope a 3?** Es una consulta al changelog + una instalación de prueba.
2. **¿Sabe la extensión Iceberg de DuckDB leer y escribir v3?** Sin esto, promover a v3 rompería el motor de lectura que hoy sirve tráfico.
3. **¿Acepta Lakekeeper metadata v3?** Es un catálogo REST; la spec lo contempla, pero no lo hemos medido.
4. **¿Es la promoción in-place?** `UpgradeFormatVersionUpdate` sugiere que sí (una actualización de metadata, no una reescritura), pero hay que confirmarlo sobre una tabla de `main.test`.

**Regla del gate: las cuatro han de ser verdad antes de tocar `_create_native_table`.** Si (2) falla, v3 se pospone hasta que DuckDB lo soporte — y `__row_id` sigue siendo columna nuestra mientras tanto. **Sin este gate, la §3.3 es una intención, no un plan.**

---

## 5 · Plan

- **W·0 · GATE v3** (§4). Las cuatro preguntas, medidas. Harness sugerido: crear una tabla de prueba con `properties={'format-version':'3'}` contra Lakekeeper, leerla con DuckDB, y comprobar si el row lineage se materializa.
- **W·1 · Derivar `row_count`.** El lector lo toma del snapshot en vez del campo. Es reversible y no rompe a nadie: el campo puede seguir escribiéndose mientras se valida la paridad.
- **W·2 · Retirar el oráculo para datasets nativos.** Para un dataset cuyo `dataset_rows` está vacío, la pregunta «¿caught_up?» no tiene sentido y la caída a PG es el fallo, no la protección. **Gate:** censar cuántos datasets nativos hay hoy sirviendo lecturas STRICT.
- **W·3 · Partir el ledger.** Separar «intención» (se queda) de «verdad sobre snapshots» (se deriva). Es lo que permite que un motor escriba sin reportar.
- **W·4 · `__row_id` al formato**, si W·0 lo autoriza.
- **W·5 · La pregunta de la paginación** (§6·3). No antes: es la única que puede cambiar el contrato de lectura.

**Orden deliberado:** W·1 y W·2 no dependen del gate y reducen superficie desde el primer día. W·3 es el que de verdad disuelve el problema de conformidad de motores.

---

## 6 · Decisiones para el owner

1. **¿Se acepta que el tercer pilar se queda en Postgres, y para siempre?** Recomendación: **sí, y decirlo en voz alta**, porque hoy se está tratando como deuda pendiente de migrar. Unity Catalog es una base de datos; el nuestro también debe serlo. Lo que hay que quitar de ahí no es la gobernanza, son las **copias del catálogo**.
2. **¿Se promueve a v3 aunque signifique subir pyiceberg?** El tope está en nuestro escritor, así que la decisión es de dependencias: subir `pyiceberg` dentro del rango `<1.0` y re-validar el writer completo (es el componente que escribe todo el dato de la plataforma). Recomendación: **medir primero (W·0), decidir después**. Coste si se hace: una re-validación completa del path de escritura.
3. **¿Se sigue paginando por índice?** Es la decisión más grande y la que más conviene **no** tomar deprisa. Mientras `__row_index` exista, cada motor que escriba tiene que mantenerlo, y **hoy nada lo hace salvo pyiceberg**. Recomendación: tratarla como una línea de trabajo propia, con su propio entregable, y no colgarla de esta.

---

## 7 · Lo que este encuadre resuelve solo

Vale la pena verlo, porque es la señal de que la dirección es la correcta.

Si `row_count` y la frescura se derivan del catálogo, **una escritura de DuckDB deja de necesitar que DuckDB reporte nada**. El problema de conformidad de [duckdb-conformance.md](duckdb-conformance.md) —el que nos ha ocupado tres iteraciones— **se disuelve por sustracción**, no añadiendo guardas. Y lo mismo valdrá para Karma cuando entre, sin volver a pagar la migración.

Lo que **no** se disuelve, y sigue necesitando trabajo propio: la tenencia server-side de duck-server, el hueco de `/columns`, y la exfiltración por el read path. Esos no son conformidad de formato: son seguridad, y viven en [duckdb-conformance.md](duckdb-conformance.md) §3.

---
*Cruza con: [junction.md](junction.md) (JOP y la puerta) · [duckdb-conformance.md](duckdb-conformance.md) (el síntoma) · [junction-write-spectrum.md](junction-write-spectrum.md) · [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md).*
