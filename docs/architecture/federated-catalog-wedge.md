# ⭐⭐ LA CUÑA — el catálogo NATIVO sobre datos dispersos, por COPIA

> **Reorientado por el owner el 2026-08-11.** Este documento nació el 2026-08-07
> defendiendo la cuña **por federación** (conectores de Trino, zero-copy). Trino se
> demolió el 2026-08-09 y **la federación sale del norte de forma permanente**.
>
> ⭐ **Lo que NO cambia: el dolor y la cuña.** El cliente sigue teniendo los datos
> dispersos entre sistemas con permisos incompatibles, y sus agentes siguen sin
> contexto. **Lo que cambia es el mecanismo: se COPIA, no se federa** — y la tesis de
> este documento es que copiar no es la alternativa pobre a federar, sino **la respuesta
> correcta a un problema que es de GOBERNANZA y no de acceso**.
>
> ⚠️ **Documento de POSICIONAMIENTO y arquitectura, no de medición.** Lo medido lleva su
> comando o su fecha; lo demás es tesis. Manda [`sustrato-04.md`](sustrato-04.md) sobre
> cualquier hecho.

---

## 0 · El dolor, dicho como lo vive el cliente — **sin cambios**

No es *«mis queries van lentas»*. Es:

> **«Mi información está dispersa, sucia y con permisos distintos en cada sitio, y mis
> agentes no tienen contexto.»**

Un cliente empresarial típico tiene, a la vez:

| Dónde | Qué |
|---|---|
| PostgreSQL / MySQL / SQL Server | las tablas operacionales |
| S3 / Azure Blob / GCS | ficheros y un lake a medio hacer |
| Kafka | los flujos en tiempo real |
| Snowflake / BigQuery / Redshift | el almacén analítico que ya compró |
| Google Workspace / Microsoft 365 | documentos, correos, PDFs — **no estructurado** |

**Nadie tiene UN almacén. Los tiene todos.** Y el contexto que un agente necesita para
responder bien vive **repartido entre ellos, con un modelo de permisos distinto en cada
uno**.

---

## 1 · ⭐⭐⭐ El viraje: por qué COPIAR es mejor que FEDERAR **para este problema**

La federación resuelve **el acceso**: consultar donde el dato ya vive, sin moverlo. Es
elegante, y para el problema del acceso es la respuesta correcta.

**Pero nuestro problema no es el acceso. Es la GOBERNANZA.** Y ahí la federación tiene
un techo estructural que no se sube con ingeniería:

| | **Federando** (zero-copy) | ⭐ **Copiando** (full copy) |
|---|---|---|
| **La política** | vive en el sistema de origen. Nosotros la **aproximamos** o la reimplementamos | vive en **nuestro** catálogo. Es la política, no una copia de la política |
| **El linaje** | se **reconstruye** parseando SQL ajeno, y sólo desde el punto en que entramos | se **emite desde la escritura**: estamos en el camino del dato desde el primer byte |
| **La calidad** | no se puede imponer: el dato sucio se lee sucio, cada vez | se puede **medallar** (bronze/silver/gold), validar y corregir — porque hay un sitio donde escribir el resultado |
| **El versionado** | lo que dé la fuente | **snapshots Iceberg**: time-travel, auditoría y reversión sobre TODO el dato |
| **La frescura** | siempre actual… y siempre **a costa de la carga operacional del cliente** | es **nuestro problema**, y por tanto es un problema que podemos resolver |
| **El no estructurado** | ⛔ no hay conector: un PDF no es una tabla | ✅ la ingesta lo aterriza como tabla y/o embeddings. **Es el único camino que existe** |
| **Coste por consulta** | cada query cruza la red hasta la fuente | local, sobre Parquet en nuestro almacén |

> ### El argumento en una frase
>
> **Federar te deja MIRAR el dato de otro. Copiar te deja ENTRAR EN SU CADENA DE
> CUSTODIA.** Y todo lo que vendemos —gobernanza, linaje, política, proyección
> ontológica— sólo existe si estamos en esa cadena.

⭐ **Y hay una asimetría que decide:** federando, la gobernanza es lo mejor que puedas
**aproximar** desde fuera. Copiando, la gobernanza es **una propiedad del sistema**,
porque cada byte entró por una escritura que nosotros registramos.

---

## 2 · La arquitectura, de punta a punta

```
┌── FUENTES DISPERSAS ──┐   ┌── INGESTA ──┐   ┌───── EL CATÁLOGO NATIVO ─────┐
│ Postgres · MySQL      │   │             │   │                              │
│ S3 · Blob · GCS       │──▶│  full copy  │──▶│  Iceberg + Lakekeeper  (dato)│
│ Kafka                 │   │  + CDC      │   │  Index                (gobierno)
│ Snowflake · BigQuery  │   │             │   │   privilegios · linaje ·      │
│ Drive · M365 · PDFs   │   │  + parsing  │   │   procedencia · políticas     │
└───────────────────────┘   └─────────────┘   └───────────────┬──────────────┘
                                                              │
                                              ⭐ PROYECCIÓN ONTOLÓGICA
                                                 (CQRS: el catálogo es el
                                                  SoT de escritura; el grafo,
                                                  un read-model DERIVADO)
                                                              │
                                                              ▼
                                              ┌───── GRAFO SEMÁNTICO ─────┐
                                              │ entidades · relaciones     │
                                              │ ⭐ y la gobernanza HEREDADA│
                                              └───────────────┬───────────┘
                                                              ▼
                                                   AGENTES · LLMs · humanos
                                              ⛔ el agente NUNCA ve las tablas
```

---

## 3 · ⭐⭐⭐ Por qué el full copy es **la** arquitectura para la proyección ontológica

Ésta es la razón de fondo, y es la que convierte el viraje en una mejora y no en una
retirada.

**El grafo semántico no es un producto aparte: es una REPRESENTACIÓN del catálogo
nativo.** Entidades, relaciones y contexto se derivan de lo que el catálogo ya sabe. Y
con ellas se derivan —éste es el punto— **la gobernanza, los permisos, el linaje, los
punteros al dato y las políticas**.

| | Si el catálogo es NATIVO (full copy) | Si el dato está federado |
|---|---|---|
| Permisos del grafo | ⭐ **se HEREDAN por relación**: mismo securable, misma política | hay que **construir un modelo de permisos ENCIMA del grafo** y mantenerlo sincronizado con N sistemas ajenos |
| Linaje del grafo | ⭐ ya está: se emitió al escribir | se reconstruye, incompleto, desde fuera |
| Puntero al dato | ⭐ una coordenada Iceberg + un snapshot: **reproducible** | una referencia a un sistema que puede haber cambiado |
| Frescura del grafo | ⭐ se reproyecta desde el SoT; si se pierde, se regenera | no se puede garantizar |
| Si el grafo se corrompe | ⭐ **se tira y se reproyecta** — es un read-model | es un sistema de registro que hay que reparar |

> ### La consecuencia de diseño
>
> **La gobernanza del grafo no se construye: se hereda.** Un modelo de autorización
> encima del grafo sería un **segundo sitio donde decidir lo mismo** — y la regla de
> esta casa es que eso siempre acaba divergiendo.
>
> Y sólo hay una forma de heredarla: **que el catálogo del que se proyecta sea nuestro,
> con el dato dentro.** Ésa es exactamente la arquitectura full copy.

⇒ Cruza con [`ontology-projection.md`](ontology-projection.md) (el CQRS a nivel de
datos), [`catalogo-como-origen-del-grafo.md`](catalogo-como-origen-del-grafo.md) (por
qué OpenFGA/ReBAC es la pieza) y [`agentic-data-cloud.md`](agentic-data-cloud.md).

---

## 4 · ⭐⭐ La cuña frente a Stardog — y el full copy la ENSANCHA

Stardog y toda capa semántica sobre catálogo ajeno apuntan a un mercado parecido. La
diferencia no es de calidad: es de **dónde se apoyan**. Y copiar la agranda.

| | Stardog *(capa semántica sobre catálogo ajeno)* | **Carbon** |
|---|---|---|
| Sobre qué construye el grafo | el catálogo de Databricks / Snowflake / el que sea | ⭐ **el catálogo propio, con el dato dentro** |
| Cómo llega la metadata | se **IMPORTA** — ETL de metadatos con job programado | se **PROYECTA** — deriva; si se pierde, se reproyecta |
| Permisos y políticas | hay que **reimplementarlos o aproximarlos** | ⭐ **se HEREDAN por relación** |
| Linaje | se **reconstruye** parseando SQL ajeno | se **emite desde la escritura** |
| Frescura | no se puede garantizar: **no están en el camino del dato** | se garantiza: **sí estamos** |
| Calidad del dato | no la pueden tocar: leen lo que hay | ⭐ **la pueden imponer**: medallón, validación, corrección |
| No estructurado | depende de que el almacén ajeno lo haya catalogado | ⭐ **la ingesta lo aterriza** — es el único camino real |

> **Tener el catálogo enterprise de forma NATIVA —con el dato— es lo que permite
> proyectar ontología, permisos, políticas, gobernanza, linaje y dato en una sola
> cadena de custodia desde la fuente hasta el nodo del grafo.**
>
> No la escala. No la velocidad. **La PROYECTABILIDAD.**

---

## 5 · 🔴 Lo que el full copy CUESTA, y hay que decirlo

Un documento de posicionamiento que sólo lista fortalezas no sirve para decidir. Copiar
resuelve la gobernanza y **compra cuatro problemas que federar no tenía**:

### ⚠️ ① La frescura pasa a ser NUESTRA

Federando, el dato siempre estaba actual. Copiando, hay una ventana entre la fuente y
nosotros, y **el cliente la va a notar**. ⇒ Hace falta una política de frescura
**declarada por fuente** (batch nocturno / CDC / streaming) y **visible en el catálogo**,
no un número que nadie escribió. Es la clase de cosa que, sin declarar, se convierte en
*«los datos están mal»*.

### ⚠️ ② Un conector de INGESTA por fuente — y ahí no hay ecosistema que nos regale el trabajo

Era el argumento fuerte de Trino: los conectores ya existían. Copiando, cada fuente
necesita su extractor, su mapeo de tipos y su estrategia incremental. **Es trabajo real
y recurrente.** Mitigable con un ecosistema de ingesta (Airbyte/dlt/Fivetran-like) en
vez de escribirlos a mano — decisión pendiente y **no trivial**.

### ⚠️ ③ Almacenamiento, y el mantenimiento que arrastra

Copiar es pagar el dato dos veces. Barato en R2, pero **no gratis**, y sobre todo:
más tablas Iceberg ⇒ más compaction y más expiración. ⚠️ Hoy ya hay **144 tablas sin
compactar ni expirar** ([`sustrato-04.md`](sustrato-04.md) §10, B7) — el full copy
**multiplica ese problema**, no lo crea.

### ⚠️ ④ El borrado y el cumplimiento se vuelven bidireccionales

Si el cliente borra una fila en su Postgres por una petición GDPR, **esa fila sigue en
nuestra copia y en nuestros snapshots de time-travel**. Federando esto no existía.
⇒ Hace falta propagación de borrado **y** una política de retención de snapshots que
sepa distinguir *«revertir un error»* de *«esto no puede existir»*. **Es requisito legal,
no una mejora.**

### 🗄️ Y una medición que sobrevive al viraje

Del censo del 2026-08-07 sobre las 14 fuentes conectadas, el hallazgo que **no
dependía de Trino** y sigue vigente:

> Una Postgres que la UI daba por sana —`discovery_complete`, **210 tablas**— tenía la
> **credencial ilegible** (no descifra con la clave actual). **La metadata dice sano y
> el secreto dice que no**, y ningún chequeo de salud que sólo mire metadata lo ve.

Con full copy esto pasa de molestia a **bloqueante**: una credencial rota no degrada una
query, **detiene la ingesta** — y por tanto congela el dato sin avisar.

---

## 6 · Qué exige esto del roadmap

| | | Por qué |
|---|---|---|
| **1** | **La ingesta como ciudadano de primera** | es la puerta de entrada del producto entero. Hoy existe (`warehouse-writer`) pero no está pensada como *el* mecanismo de la cuña |
| **2** | **Política de frescura declarada por fuente**, visible en el catálogo | §5·① — sin ella, «copiado» se lee como «desactualizado» |
| **3** | **La vía del no estructurado** | ⭐ deja de ser un hueco sin solución: copiando **sí hay camino** (aterrizar como tabla/embeddings). Federando no lo había |
| **4** | **Borrado propagado + retención de snapshots** | §5·④, y es legal |
| **5** | **Mantenimiento Iceberg** (B7) | §5·③ — ya es P0·3 y el full copy lo agrava |
| **6** | La proyección catálogo → grafo | Horizonte 3. Es a lo que sirve todo lo anterior |

⚠️ **Decisión pendiente del owner, y bloquea la 1:** la lista de fuentes ofertadas se
acotó el 2026-08-07 a *«lo que Trino federa»*, dejando 6 deprecadas (`excel`,
`dynamodb`, `restapi`, `azure`, `hubspot`, `hbase`). **Ese criterio caducó con el
motor** — y con full copy varias de ellas son perfectamente ingeribles. Anotado en
`app/(app)/[slug]/integraciones/lib/registry.ts`.

---

## 7 · Lo que este documento reemplaza

| | |
|---|---|
| ⛔ **§1-§4 de la versión 2026-08-07** | defendían la cuña por **conectores de Trino y zero-copy**. Trino se demolió el 2026-08-09 |
| ⛔ **§5·bis·C** (`catalog.management=dynamic`) | era fontanería de Trino |
| ⛔ **La medición de 3,4 s/query por topología** | medía Trino → nuestra cara → Lakekeeper → R2. Ese camino ya no existe |
| ✅ **Lo que se conserva** | el dolor (§0), la cuña frente a Stardog (§4) —**reforzada**— y el hallazgo de la credencial ilegible (§5) |
| ⛔ ~~`value-wedge.md`~~ | seguía escrito sobre el primitivo *Pod*, suprimido |
