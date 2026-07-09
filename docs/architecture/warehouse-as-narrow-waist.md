# El Warehouse como cintura estrecha — la naturaleza del plano de datos y el rol de Karma

> ⚠️ **PARCIALMENTE OBSOLETO (predata 2026-07-09).** Estado real y vigente: [`docs/INFRA.md`](../INFRA.md). Correcciones: **catálogo activo = Lakekeeper (`type=rest`); SqlCatalog RETIRADO** como modo de runtime (P2.5); el vending **`vended` está ROTO sobre R2 → ruta = remote-signing**. Queda como registro de diseño.

> **La pregunta:** hoy cada módulo habla con el Warehouse de forma fragmentada. La solución
> es unificar en un punto único. ¿Ese punto único es **un motor de cómputo** por el que
> pasen todas las lecturas/escrituras de todos los módulos — o eso es sobre-centralizar?
> ¿Es Karma la solución plena?
>
> **El veredicto (verificado en 5 arquitecturas de referencia + los patrones fundacionales):**
> el punto único **NO es un motor**. Es la **cintura estrecha `formato de tabla abierto +
> catálogo/log`** — el *control plane*. El cómputo (lectura **y** escritura) es
> deliberadamente **plural**. Forzar un motor único recrea el monolito vertical que el
> lakehouse desmanteló. **Karma no es la solución plena: es *un* motor enchufado detrás de
> la cintura.** La solución plena es formalizar el Warehouse como esa cintura y hacer que
> cada building block sea su cliente.

---

## 1 · Por qué la respuesta es "el catálogo, no el motor"

Tres razones, cada una demostrable:

1. **La gobernanza se aplica en el plano de datos, con independencia del motor.** Es la
   prueba definitiva: si la seguridad fila/columna vive fuera del motor y se cumple *"lo
   consultes por SQL, por Spark o por Power BI"* (Microsoft) / *"enforced regardless of the
   query engine"* (Google), entonces el punto de control **no puede ser** el motor.[^onelake-sec][^biglake-sec]
2. **La escritura se serializa en el catálogo/log, no en un motor** (§3). El único punto de
   linearización es un *compare-and-swap atómico* del puntero de metadata (Iceberg) o un
   *put condicional* del log (Delta). Cualquier motor que hable el protocolo escribe seguro.[^iceberg-write][^delta-log]
3. **Los workloads son irreconciliables en un motor** (§4). OLAP-scan, point-lookup, ML/feature,
   streaming, grafo y search tienen estructuras de datos y modelos de ejecución distintos.
   "One size does not fit all" (Stonebraker); la industria hace **polyglot compute sobre un
   almacenamiento único**, no un motor único.[^manifesto][^onehouse-perspective]

---

## 2 · El consenso de la industria (5 de 5)

Mismo topología, vocabulario distinto. En **todos**, el eje es una capa de
catálogo/control/semántica; el motor es fungible.

| | Punto ÚNICO (control plane / cintura) | Cómputo (plural) | Almacenamiento |
|---|---|---|---|
| **Databricks** | **Unity Catalog** — namespace 3 niveles, ACL, linaje, **credential vending**, Iceberg REST; *"opera por debajo de cada interacción de datos"* | Spark, Photon, Trino, DuckDB, Daft, StarRocks, Dremio… | Delta/Iceberg en object store |
| **Snowflake** | **Cloud Services layer** (metadata, txn, optimizer, security) + **Horizon/Polaris** (catálogo Iceberg REST OSS) | N *virtual warehouses* aislados + motores Iceberg externos | Micro-particiones en S3 + Iceberg |
| **Palantir Foundry** | **Ontología** (OMS/OSS/Funnel) + capa de **datasets/transacciones** ("Git for data": SNAPSHOT/APPEND/UPDATE/DELETE) | PySpark, Python transforms, SQL | Datasets versionados inmutables + linaje |
| **Microsoft Fabric** | **OneLake** = lake único + **Delta como formato universal** + **API ADLS Gen2** + OneLake catalog/security; *"one copy of data, many engines"* | T-SQL, Spark, KQL, VertiPaq (Direct Lake) + Databricks/Synapse/Snowflake externos | Delta/Iceberg en ADLS Gen2 |
| **Google BigQuery** | **BigLake Metastore** (*"single source of truth… engine interoperability"*, Iceberg REST) + **Storage Read/Write API** + **Dataplex** | Dremel, Spark, Trino, Flink | Colossus/GCS, Iceberg/Parquet |

**El patrón, punto por punto:** (a) el eje nunca es el motor, es metadata+gobernanza+
transacciones; (b) autorización centralizada server-side + acceso *just-in-time y scoped* al
motor (credential vending); (c) "enchufar un módulo/engine nuevo" = **hablar con el catálogo**
(Iceberg REST / ADLS Gen2 / Storage API), no integrar un motor; (d) almacenamiento abierto,
una sola copia, N motores.

---

## 3 · La naturaleza del Warehouse: control plane vs data plane

El Warehouse **no es un motor ni un almacén de bytes** — es el **control plane**: metadata,
punteros, transacciones y gobernanza. Los bytes y el cómputo son el **data plane**, plural
por diseño.[^controlplane]

| **Singular / centralizado** (control plane = el Warehouse) | **Plural / distribuido** (data plane) |
|---|---|
| Catálogo + metadata (punteros a los ficheros) | Los motores de cómputo (lectura) |
| **Serialización de escrituras** (el commit atómico) | El IO de bytes desde/hacia object store |
| Gobernanza: tenancy, tier, ACLs, linaje | El cómputo de escritura (quién *produce* las filas) |
| El **formato** (contrato de "qué es una tabla") | — |

### Las escrituras se serializan en el catálogo, no en un motor
El núcleo técnico que responde *"¿un motor único para lecturas Y escrituras?"*. En Iceberg el
commit es: (1) el engine escribe Parquet (invisibles aún) → (2)(3)(4) manifest entries →
manifest files → manifest list (el snapshot) → (5) `metadata.json` → (6) **el catálogo hace
un compare-and-swap del puntero** del `metadata.json` viejo al nuevo.[^iceberg-write] *"El swap
atómico del puntero de metadata es el único punto de serialización."* Dos escritores de
**motores distintos** compiten por ese CAS vía *optimistic concurrency control*: uno gana, el
otro re-lee, rebasea y reintenta. En Delta es equivalente vía *put-if-absent* del `_delta_log`
(solo una transacción gana una versión dada).[^delta-log]

**Conclusión:** la escritura es consistente **porque la interfaz (CAS/OCC) la serializa**, no
porque un motor la centralice. Por eso NO hace falta un motor único para tener escrituras
seguras — y por eso poner el punto único en el cómputo confunde control plane con data plane.

---

## 4 · Cómo enchufan los grandes los building blocks

La pregunta *"¿cómo actuarían ingenieros de Google/Microsoft para enchufar los building
blocks?"* tiene una respuesta operativa uniforme: **cada building block es un CLIENTE del
contrato de acceso (storage-API + catálogo), no una integración contra un motor.**

- **Microsoft:** un módulo nuevo habla **ADLS Gen2** (workspace = container, item = folder)
  contra ficheros **Delta**; los **shortcuts** virtualizan datos externos como punteros sin
  copia. Enchufar = hablar el formato + la API de storage.[^onelake]
- **Google:** un motor externo lee/escribe por la **BigQuery Storage API** (Arrow, streams
  paralelos, projection + predicate pushdown server-side) o por el **Iceberg REST catalog**
  de BigLake Metastore; la seguridad se aplica en el plano de datos.[^bqstorage][^biglake]

El "narrow waist" (modelo reloj de arena): una interfaz fina y estable en el medio a la que M
apps arriba y N storages abajo se conforman, convirtiendo O(M×N) integraciones en O(M+N).[^narrowwaist]
En datos, esa cintura es **`formato de tabla (Iceberg/Delta) + catálogo REST + Parquet sobre
object store`** — el estándar de facto por el que Trino/Spark/Flink/Snowflake hablan con las
mismas tablas.[^polaris] La cintura **migra hacia arriba** con el tiempo (IP → HTTP; y en
datos: fichero → formato de tabla → catálogo REST), igual que HTTP se volvió la nueva cintura
de Internet.

---

## 5 · Mapeo a Carbon — la cintura ya existe; la fragmentación es convergencia incompleta

Carbon **ya empezó a construir exactamente esta cintura**. No hay que inventar nada nuevo —
hay que **completar la convergencia** y formalizarla.

| Concepto de la industria | Su encarnación en Carbon (hoy) | Estado |
|---|---|---|
| Control plane / catálogo único | **`loadItemForConsumption`** = "LA PUERTA" ([item-consumption.ts](../../lib/lakehouse/item-consumption.ts)): composer puro sobre read-router + write-router + freshness + catálogo | Puerto-a-puerto, canary. Ya cableados: `datasets.browse`, `graph.explorer`, `export.stream`, `dataspace.preview`, `sdk.rows` |
| Formato + almacenamiento abierto | **El tridente**: R2 (Parquet Iceberg) + punteros de catálogo + metadata/gobernanza en PG | Poblado (~82 tablas `datasets.ds_<uuid>`) |
| Serialización de escritura (CAS) | **SqlCatalog (PyIceberg/PG)** hace el swap atómico del puntero; `withNativeControlPlane` + re-apply idempotente | Write-path 2d.1 (canary) |
| Namespace 3 niveles (UC-style) | Jerarquía `catalogs › schemas › datasets` (mig. `20261231`) + FQN `catalog.schema.table` | Hecho |
| Gobernanza engine-agnostic | tenancy/`created_by`, `tier` (medallion), linaje con epicentro Warehouse | En curso |
| Cómputo plural detrás de la puerta | `read-client` (page/stream/aggregate), `ml-runner`, `iceberg-native-write`, **Karma** (SQL analítico) | Karma pendiente de re-acoplar bien |

**La fragmentación que se observa** = la convergencia a la puerta está *incompleta*: (a)
puertos aún no migrados; (b) las superficies **LIVE-SQL** (SQL Editor, Dashboards QUERY) que
ejecutan *SQL arbitrario* y no se expresan como `handle.read()`, así que caen a shims propios
(3 traductores JSONB→SQL paralelos); (c) los writers aún en PG-sink (la "frontera del Paso 6").

**Dónde encaja Karma:** no es la cintura — es **un motor de cómputo enchufado detrás de la
puerta** para el intent "query analítica / SQL arbitrario", exactamente el rol de Photon/DuckDB/
Trino frente a Unity Catalog, o de un virtual warehouse frente a Cloud Services. Karma
reemplaza **solo el ejecutor**; es sustituible por detrás del seam del catálogo, no el seam
mismo. Su acople correcto es el de [compute-integration.md](compute-integration.md), subordinado
a esta cintura.

---

## 6 · Qué hacer (los principios de diseño que se derivan)

1. **Formalizar el Warehouse como la unidad compacta con UN contrato de acceso.** El tridente
   (R2 + catálogo + gobernanza PG) es *un* control plane; hacerlo explícito como la única
   puerta. Todo building block —lectura y escritura— es su cliente.
2. **La cintura a defender es la SPEC abierta (Iceberg + REST catalog), no un binario ni un
   catálogo propietario.** El peligro de sobre-centralización se traslada del motor al
   catálogo: si el catálogo es un producto cerrado, reintroduces el lock-in. Mantén el punto
   único como *interfaz* (Iceberg REST / Polaris / Lakekeeper), no como producto.[^onehouse-perspective]
3. **Completar la migración puerto-a-puerto a `loadItemForConsumption`** — es literalmente el
   trabajo de convergencia. Cada puerto migrado elimina una forma fragmentada de hablar con
   el Warehouse.
4. **Extender la puerta a LIVE-SQL con un motor plural detrás.** Las superficies de SQL
   arbitrario necesitan un ejecutor (Karma) *detrás* de la puerta, no un cuarto shim. Aquí
   entra la spec de [compute-integration.md](compute-integration.md).
5. **Cómputo plural, no un motor para todo.** Karma para SQL analítico; `ml-runner` para ML/
   feature; el read-client para lecturas estructuradas; futuros motores (streaming, grafo) sobre
   el mismo Warehouse. La gobernanza los unifica; la ejecución no.
6. **Autorización server-side + credential vending.** El motor recibe acceso *just-in-time y
   scoped* del catálogo, nunca la llave maestra — el patrón UC/BigLake.[^uc-vending]

---

## 7 · Respuesta directa a las preguntas

- **"¿Es Karma la solución plena?"** — No. Karma es *un* motor en el data plane. La solución
  plena es el **Warehouse como control plane único (catálogo + formato + puerta de acceso)**
  con cómputo plural encima.
- **"¿Un motor por el que pasen todas las lecturas y escrituras de todos los módulos?"** — No;
  eso es **sobre-centralizar** (recrea el monolito, reintroduce lock-in, e ignora que los
  workloads son irreconciliables en un motor). El punto único correcto centraliza el
  **control y la serialización de escrituras** (CAS/OCC en el catálogo), y deja el **cómputo
  plural**.
- **"¿Hay que unificar más el concepto del Warehouse (tridente) y hacerlo una unidad
  compacta?"** — **Sí**, exactamente eso: unifícalo como el control plane con un contrato de
  acceso abierto. Pero **la unidad compacta es el catálogo+formato+puerta, no un motor por
  encima.**
- **"¿Cómo lo plantean Databricks/Foundry/Snowflake/Google/Microsoft?"** — Los cinco: catálogo/
  control-plane único + cómputo plural; gobernanza engine-agnostic en el plano de datos;
  building blocks = clientes del contrato de catálogo.
- **"¿Qué arquitectura famosa usa este concepto?"** — El **modelo reloj de arena / narrow
  waist** (IP→HTTP), formalizado para datos por el **Composable Data Management System
  Manifesto** (VLDB 2023) y encarnado en la **Iceberg REST Catalog spec** como cintura de
  persistencia, y en **Arrow/Substrait/ADBC** como cintura de cómputo.

---

[^onelake-sec]: OneLake security — reglas fila/columna aplicadas en el plano de datos, *"whether they query via SQL, run a Spark notebook, or view a Power BI report"*. https://learn.microsoft.com/en-us/fabric/onelake/security/get-started-onelake-security
[^biglake-sec]: BigLake — row/column-level security *"enforced regardless of the query engine"*; OSS engines acceden por la BigQuery Storage API. https://cloud.google.com/blog/products/data-analytics/announcing-apache-iceberg-support-for-biglake
[^iceberg-write]: Iceberg write/commit — el catálogo hace compare-and-swap del puntero de `metadata.json`; *"el swap atómico del puntero de metadata es el único punto de serialización"*. https://www.dremio.com/blog/the-life-of-a-write-query-for-apache-iceberg-tables/ · OCC: https://iceberg.apache.org/docs/1.6.0/reliability/
[^delta-log]: Delta `_delta_log` — put-if-absent condicional; *"solo una transacción puede tener éxito en una versión dada"*. https://www.databricks.com/blog/2019/08/21/diving-into-delta-lake-unpacking-the-transaction-log.html · https://github.com/delta-io/delta/blob/master/PROTOCOL.md
[^manifesto]: Pedreira et al., *The Composable Data Management System Manifesto*, PVLDB 16(10), VLDB 2023 — deep modules, narrow interfaces; IR (Substrait) como cintura lenguaje↔ejecución; "one size does not fit all". https://www.vldb.org/pvldb/vol16/p2679-pedreira.pdf
[^onehouse-perspective]: Onehouse — polyglot compute sobre un almacenamiento único; el catálogo propietario como nueva forma de lock-in. https://www.onehouse.ai/blog/open-table-formats-and-the-open-data-lakehouse-in-perspective
[^controlplane]: Control plane vs data plane — el catálogo/metadata/transacciones se centraliza (única fuente de verdad); el movimiento/procesamiento de datos se distribuye. https://estuary.dev/blog/control-plane-vs-data-plane/ · lakehouse: https://atlan.com/know/data-catalog/unified-control-plane-for-data/
[^onelake]: OneLake — "OneDrive for data", una copia, muchos engines; API ADLS Gen2 (workspace=container, item=folder); shortcuts (punteros sin copia). https://learn.microsoft.com/en-us/fabric/onelake/onelake-overview · https://learn.microsoft.com/en-us/fabric/fundamentals/delta-lake-overview
[^bqstorage]: BigQuery Storage Read API — RPC, streams paralelos, column projection, predicate pushdown, Arrow/Avro. https://docs.cloud.google.com/bigquery/docs/reference/storage
[^biglake]: BigLake Metastore — *"single source of truth… engine interoperability"*, expone Iceberg REST. https://cloud.google.com/blog/products/data-analytics/enhancing-biglake-for-iceberg-lakehouses · paper: https://research.google/pubs/biglake-bigquerys-evolution-toward-a-multi-cloud-lakehouse/
[^narrowwaist]: Narrow waist / hourglass model — interfaz fina y estable que convierte O(M×N) en O(M+N); la cintura migra hacia arriba (IP→HTTP). https://book.systemsapproach.org/e2e/trend.html · https://en.wikipedia.org/wiki/Hourglass_model · "S3 is the new narrow waist": https://www.platinasystems.com/post/s3-is-the-new-narrow-waist
[^polaris]: Iceberg REST Catalog como estándar de facto de acceso a metadata (Trino/Spark/Flink/StarRocks). https://www.dremio.com/blog/apache-polaris-the-catalog-standard-for-lakehouses-and-ai/ · spec: https://iceberg.apache.org/rest-catalog-spec/
[^uc-vending]: Unity Catalog credential vending — el catálogo tiene acceso permanente; el motor recibe acceso just-in-time y scoped. https://www.databricks.com/blog/secure-external-access-unity-catalog-assets-open-apis
