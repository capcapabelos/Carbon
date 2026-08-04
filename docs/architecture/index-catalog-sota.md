# Index Catalog — el estado del arte

> **Entregable canónico (2026-08-03).** Dónde somos **fuertes**, dónde somos **débiles**, dónde **Apache Polaris es maduro**, y los **cinco conceptos que calcamos** de su modelo.
>
> Todo lo de §2 está **medido contra la BD de producción y contra la infraestructura desplegada**, no contra documentos. Cuando un documento nuestro dice otra cosa, gana la medición y se anota la corrección (§2.4).
>
> **Fija el nombre: el pilar 3 pasa a llamarse `Index Catalog`.** El sufijo no es cosmético — §8.
>
> Sustituye e integra a `index-catalog-vs-polaris.md` (borrado, no archivado: [[suppress-legacy-not-layer]]). Ancla: [warehouse-index.md](warehouse-index.md) (el QUÉ) · [index-handoff.md](index-handoff.md) (el DÓNDE ESTAMOS) · [index-frontier.md](index-frontier.md) (el CÓMO se levanta).

---

## 1 · La pregunta del owner: *«¿podríamos hablar Iceberg REST nativo y conectar Spark, Trino, Flink? ¿esto ya lo tenemos?»*

### Sí. Ya lo tenemos, funciona, y está medido — **pero lo tiene Lakekeeper, no Index Catalog.**

No es una capacidad teórica ni un plan: **hay un motor externo conectado y consumiendo el Warehouse desde el 2026-08-02.**

| Hecho | Evidencia |
|---|---|
| **Trino 483** habla Iceberg REST contra Lakekeeper | `infra/openmetadata/trino/catalog/lakehouse.properties:26` → `iceberg.rest-catalog.uri=…/catalog` |
| Autenticado por **OAuth2 contra Keycloak** | `:36-39` |
| **120 tablas ingeridas con FQN estable** | [trino-openmetadata-warehouse.md](trino-openmetadata-warehouse.md), estado F0·F1·F2 ✅ en dev |
| Namespaces anidados resueltos | `iceberg.rest-catalog.nested-namespace-enabled=true` — `SHOW SCHEMAS` lista `main.default` y `main.test` |
| **Karma** ya trae su resolvedor REST | `crates/karma-parquet/src/rest.rs`, feature `rest-catalog` |

**Spark, Flink o StarRocks se conectarían hoy cambiando una URI.** La cintura estrecha funciona exactamente como se diseñó: *cómputo plural, catálogo único*.

### Y por eso mismo, ésa era nuestra debilidad número uno — 🏁 **CERRADA EL 2026-08-04**

<details><summary>Lo que decía este documento el 3 de agosto, y por qué se conserva</summary>

**Trino ve las 120 tablas del Warehouse sin pasar por una sola regla de Index Catalog.** No es una hipótesis de seguridad: es la configuración que corre. El motor externo obtiene el catálogo de Lakekeeper y **lee los bytes directamente de R2**, y en ese camino no hay tier, ni política, ni grant, ni una línea de auditoría nuestra.

> **La conclusión que ordena todo el documento:** *ya somos un lakehouse abierto y conectable. Lo que no somos todavía es un lakehouse **gobernado**. La apertura llegó primero, y la gobernanza se quedó al lado del camino en vez de dentro.*

</details>

**Al día siguiente dejó de ser cierto, y está medido.** Trino ya no habla con Lakekeeper: habla con la cara Iceberg REST de Index Catalog, que decide con los grants de C3 y deja fila en `access_events` por cada resolución. Y no lo hace por convención — **el camino viejo está cerrado**: sin la audiencia `lakekeeper` en su token, el catálogo le contesta `401`.

| | Antes (2026-08-03) | Ahora (2026-08-04) |
|---|---|---|
| `SHOW SCHEMAS` desde Trino | `bench` · `datasets` · `main` · `main.default` · `main.test` · `test` · `test.w_7b50…` | **`main` · `main.default` · `main.test`** — sólo lo del inquilino |
| `DESCRIBE` en `main.test` (sin grant) | devolvía el esquema | **falla** |
| Trino → Lakekeeper directo | 200 | **401** |
| huella en la auditoría | ninguna | `17 ok · 1 denied`, con actor, acción y razón |

> **La conclusión que ahora ordena el documento:** *la puerta gobierna el catálogo **y ya acuña la llave** — pero todos los inquilinos siguen viviendo en el mismo bucket.* El vending por tabla (§4·D10) le quitó la llave estática a Trino; las que quedan —`warehouse-writer`, `duck-server`, Lakekeeper— **abren el bucket entero**, y ahí dentro está el dato de todos. Mientras eso siga así, el aislamiento entre organizaciones es lógico, no físico. La siguiente frontera es ésa: [storage-tenancy-approach.md](storage-tenancy-approach.md).

### ⭐ El hallazgo que corrige el plan: **N·3 tiene dos mitades, y sólo una está disponible**

[index-frontier.md §N·3](index-frontier.md) promete que Index implemente la spec y proxee a Lakekeeper, y que *«el vending de credenciales acotadas pasa a ser el punto de aplicación»*. **Esa segunda mitad se dio por bloqueada por un tercero, con dos mediciones — y la conclusión era falsa: ✅ HECHA el 2026-08-04.** Lo que estaba roto era el vending de *Lakekeeper* contra R2; la Temp-Credentials API de R2, llamada por nosotros, acota por prefijo y aísla. Lo de abajo se conserva porque explica bien **cómo suena un error de este tipo**:

1. **El vending contra R2 no funciona.** Se probó `LAKEHOUSE_REST_VENDING=1` el 2026-07-09 contra este mismo R2 y **rompió lecturas y escrituras** (`HeadObject` 400, `CreateMultipartUpload` 400): la Temp-Credentials API de R2 no soporta `actions` todavía ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)).
2. **La ruta alternativa —remote signing— Trino no la soporta** ([trino#21189](https://github.com/trinodb/trino/issues/21189)): usa su filesystem S3 nativo, no el `FileIO` de Iceberg con `s3.signer`.

⇒ Trino corre con **llave estática de R2, de sólo lectura** (`vended-credentials-enabled=false`), y es el **5º sitio que toca R2** — el perímetro que [[warehouse-storage-perimeter]] avisa que se olvida.

**Lo que esto obliga a hacer, y es una partición limpia:**

| | Qué es | ¿Se puede hoy? |
|---|---|---|
| **N·3a · La cara REST autorizada** | Index sirve la spec: `listNamespaces`, `listTables`, `loadTable` — y **decide qué ve cada principal**, filtra el listado, deniega la carga, y **audita cada resolución** | ✅ **SÍ, y no depende de nadie.** Es todo el valor de observabilidad y la mitad del de control |
| **N·3b · El vending como punto de aplicación** | *«sin política no hay llave»*: credencial acotada por tabla y efímera | ✅ **HECHO (2026-08-04)** — y la premisa de esta fila era falsa: lo bloqueado era **el vending de Lakekeeper contra R2**, no la Temp-Credentials API de R2. **La puerta acuña la llave** en `loadTable` con delegación, detrás de `TABLE_READ_DATA`. Trino lee sin ninguna llave permanente |

**Esto no invalida N·3 — lo abarata.** La fase cara e incierta era el vending; la fase valiosa e inmediata es la autorización sobre la spec. Se pueden separar, y hasta hoy iban juntas en el plan.

⚠️ **Y una limitación de la spec que conviene saber antes de diseñar, no después:** en cuanto un motor recibe una credencial de almacenamiento —vendida o estática— tiene acceso a los bytes de esa tabla. **Por debajo de la granularidad de tabla, el catálogo no puede aplicar nada.** El control fila/columna no se hace en Iceberg REST; se hace en el motor o con vistas. Por eso ni Polaris ni nadie lo ha entregado (§4).

---

## 2 · Dónde estamos — el censo en vivo (2026-08-03)

Sólo lectura sobre el Postgres de producción.

### 2.1 · El modelo de objetos — existe y está poblado

| Tabla | Filas | Lectura |
|---|---:|---|
| `catalogs` · `schemas` | **5** · **10** | la jerarquía de 3 niveles existe… pero **sólo 2 `schema_id` están en uso** por los 112 datasets |
| `datasets` | **112** | el átomo Table ∪ View. **44 columnas** |
| `workspaces` · `workspace_members` | **4** · **12** | la tenencia, que sí se aplica (RLS) |
| `project_files` | **596** | árbol de autoría + carrier histórico de procedencia |
| `volumes` | **0** | el átomo no-tabular: creado, inerte |

### 2.2 · La gobernanza — **declarada y vacía**

| Pieza | Filas | |
|---|---:|---|
| `dataset_transactions` | **907** | ✅ la pieza más viva del pilar: el ledger de intención |
| `object_type_properties` · `object_types` · `link_types` | **247** · **17** · **4** | ✅ la ontología, viva |
| `iceberg_sync_log` | **149** | ⚠️ andamio — y aun así, nuestro registro de hechos más poblado |
| `dataset_schema_versions` · `schema_dependencies` | **72** · **63** | ✅ la narrativa de la evolución de esquema |
| `dataset_file_manifest` · `object_tags` · `transform_paths` · `dataset_view_versions` | **11** · **10** · **5** · **3** | vivos, pequeños |
| `file_access_grants` | **2** | 🔴 su propia cabecera dice que **no aplica nada** |
| `workspace_group_permissions` · `dataspace_transfers` | **1** · **1** | ⚠️ una fila cada una, en todo el sistema |
| `dataspace_assets` · `egress_policies` · `credential_egress_policies` · `retention_policies` · `lifecycle_audit` · `data_lineage` · `lakehouse_sync_partitions` | **0** | 🔴 **siete tablas de gobernanza, todas vacías** |

```
Sobre los 112 datasets:
  tier ............... 12   (10,7 %)
  metadata poblada .... 2   ( 1,8 %)
  description ......... 0   ( 0,0 %)   ← ni una sola
  file_id nulo ........ 5   (los que hoy pierden el carrier satélite)
```

> **Index Catalog hoy = un modelo de objetos con identidad impecable + una capa de gobernanza sin poblar.** Cero descripciones sobre 112 objetos no es un detalle de UX: es la métrica de si alguien lo usa como catálogo.

### 2.3 · Y en el otro plato de la balanza

**907 transacciones, 149 sincronizaciones, 72 versiones de esquema, 247 propiedades de ontología.** Lo que está vivo, está *muy* vivo. La debilidad no es que Index Catalog no se use — es que **lo que se usa es el registro, y lo que está vacío es el control.**

### 2.4 · ⚠️ Cuatro correcciones a documentos nuestros

1. **`ml_model_training_data` NO EXISTE en la BD.** `warehouse-index.md §5.4` la llama *«el único linaje normalizado del sistema»*. El linaje normalizado que creíamos tener no existe.
2. **Existe un SEXTO almacén de linaje que ningún doc listaba:** `data_lineage`, 0 filas, y su forma (`user_id, source_type, source_id, target_table, operation`) es **auditoría de acciones, no linaje de datos**.
3. **`lakehouse_read_flags`, `lakehouse_write_flags` y `read_parity` YA NO EXISTEN** — se fueron con la demolición del plano PG. ⇒ **El gate de W·2 (`c4a21cb`) está obsoleto**: la premisa falsa nº1 del handoff ya no se puede comprobar porque su tabla no está. `lakehouse_sync_partitions` sobrevive con 0 filas. **W·2 puede estar hecho por consecuencia — re-medir antes de planificar.**
4. **`iceberg_freshness()` sigue viva** como función: andamio que sobrevivió a la demolición.
5. **🔴 «Lakekeeper autoriza con OpenFGA» es FALSO hoy, y es una premisa PORTANTE.** Cuatro sitios justifican la forma del namespace `{env}.w_{workspace}` con *«el bonus: OpenFGA hereda jerárquicamente sobre namespaces, así que la tenencia se vuelve aplicable en el catálogo, gratis»* — [index-frontier.md:148](index-frontier.md), [index-handoff.md:91](index-handoff.md), [index-n0-n2-approach.md:135](index-n0-n2-approach.md) y [`lib/lakehouse/opaque-namespace.ts:25`](../../lib/lakehouse/opaque-namespace.ts). Pero **el backend medido es `allow-all`**, y **la decisión P2 fue Cedar, no OpenFGA** — que es políticas en ficheros, no un grafo con herencia estructural. **La forma del namespace sigue siendo la correcta** (el tenant es inmutable y el nombre nunca miente: ese argumento se sostiene solo), **pero el bonus hay que reescribirlo** — con Cedar la herencia por namespace se expresa en la política, no la regala el motor.
6. **🔴 Una inferencia infundada en [f4-governed-dml-approach.md:116](f4-governed-dml-approach.md):** *«✅ CONFIRMADO (infra) — el principal keycloak tiene `commit/createTable` (OpenFGA). (CTAS+DROP habrían fallado si no.)»* **Con `allow-all` no habrían fallado igual**: no se comprueba nada, así que el éxito del CTAS no prueba ningún grant. Es el mismo género de error que el token que decía `read-only` y escribía. **Degradar a «no verificado».**

---

## 3 · ⭐ Dónde somos FUERTES

No es cortesía: son cosas que Polaris **no tiene**, y varias que Unity Catalog tampoco resuelve bien.

| # | Fortaleza | La evidencia | Por qué Polaris no lo tiene |
|---|---|---|---|
| **F1** | **La narrativa de la evolución de esquema** | `dataset_schema_versions`(72) + `schema_dependencies`(63) con `follow_mode` **por clase de consumidor** | Iceberg da la evolución; **nadie da el «quién se pinneó a qué versión y qué hace cuando cambie»**. Es una carencia de la industria, no nuestra |
| **F2** | **La capa semántica / ontología** | 17 tipos, 247 propiedades, 4 tipos de enlace, **vivos**. `object_type_datasets` es literalmente una arista dato→concepto | Fuera del alcance de un catálogo de formato. Y **es el norte del producto**: sin esto no hay Pods |
| **F3** | **El tier medallón como juicio de primera clase** | `datasets.tier`, tipo global, SSOT | Ningún catálogo de formato puede tener una opinión sobre la calidad del dato |
| **F4** | **La identidad y la unicidad, selladas** | `datasets_coordinate_unique` global + `schema_id NOT NULL` + namespace opaco `{env}.w_{workspace}` con gate 6/6 verde en vivo | Empate real con Polaris. Nos costó dos migraciones y una fase entera; está al nivel |
| **F5** | **El ledger de intención** | `dataset_transactions`(907): el «voy a» durable **antes** de tocar el dato, con `operation_id` viajando dentro del commit Iceberg | Polaris registra eventos **después**. Escribir contra servicios remotos sin un «voy a» local es lo que hace irrecuperable un crash |
| **F6** | **Vending para R2** | Lakekeeper lo hace; Polaris es AWS-céntrico (STS AssumeRole) | ✅ **Somos mejores para NUESTRO almacenamiento**, y es la razón por la que no adoptamos Polaris |
| **F7** | **La procedencia como TIPO, con frontera de dataspace** | `ProvenanceBlock`: `origin`, `sourceDatasetIds`, `counterparty`, `edcTransferId`, `agreementId` | Nadie modela la frontera EDC/Gaia-X en el catálogo. ⚠️ Con la salvedad de §4·D5: el tipo es correcto y **el dato es 0/101** |
| **F8** | **Una puerta de lectura única y real** | `loadItemForConsumption` hidrata descriptor + tier + procedencia + frescura + credencial, y **valida tenencia por tabla** (rechaza cross-workspace) | Polaris no tiene el concepto: su unidad es el grant, no el descriptor consumible |

---

## 4 · 🔴 Dónde somos DÉBILES

> ⏱️ **Estado al cerrar la sesión del 2026-08-03.** Cinco de las diez están cerradas en código; las cinco que quedan son las que **no se arreglan escribiendo**. La tabla conserva el diagnóstico original porque es lo que hace legible el progreso.
>
> | | Al empezar | Ahora |
> |---|---|---|
> | **D1** gobernanza fuera del camino | 🔴 | ✅ **CERRADA (2026-08-04)** — la cara encendida (③), Trino entrando por ella (④), y **el camino viejo cerrado** por audiencia OIDC (⑤). *La puerta ya no es una convención* |
> | **D2** se declara y no se aplica | 🔴 | 🟡 el modelo aplica; **falta poblarlo** |
> | **D3** modelo de autorización pobre | 🔴 | ✅ **C3** — 41 privilegios, herencia, implicaciones |
> | **D4** cero telemetría de uso | 🔴 | ✅ **C2** — hecho + proyección + 3 preguntas |
> | **D6** las políticas no existen | 🔴 | ✅ **C1** — entidad tipada, adjuntable, heredable |
> | **D7** superficie de control propietaria | 🔴 | ✅ **C4** — dos APIs, OpenAPI generada |
> | **D10** perímetro con llaves estáticas | 🔴 | ✅ **la puerta acuña la llave** (2026-08-04): acotada por tabla, caduca, detrás de `TABLE_READ_DATA`. Trino ya no lleva ninguna. Quedan `warehouse-writer`, `duck-server` y Lakekeeper |
> | **D5** linaje en seis almacenes | 🔴 | 🔴 **sin tocar** |
> | **D8** cero descripciones (0/112) | 🔴 | 🔴 **sin tocar** — sigue siendo el arreglo más barato con más señal |
> | **D9** ninguna puerta de escritura (I·2) | 🔴 | 🟡 el plano de control **es** una puerta; los 14 nacimientos siguen entrando por su cuenta |

Ordenadas por lo que cuestan, no por lo que duelen.

| # | Debilidad | Medida | Consecuencia |
|---|---|---|---|
| **D1** | **⭐ La gobernanza no está en el camino** | Trino ve 120 tablas sin pasar por Index Catalog (§1) | **La madre de todas.** Cualquier motor que hable REST se salta todo. Las demás debilidades son casi todas síntomas de ésta |
| **D2** | **Se declara y no se aplica** | 7 tablas de gobernanza a **0 filas**; `file_access_grants`(2) declara que no aplica; 3 pestañas *Permissions* son stubs | *«Index sabe quién debería poder ver qué, y no lo impide»* |
| **D3** | **El modelo de autorización es pobre** | **3 acciones × 6 roles**, frente a los 38 privilegios × 5 securables de Polaris. No distingue leer datos de leer propiedades, ni crear de listar | Aunque D1 se arregle, no hay vocabulario para expresar la regla |
| **D4** | **Cero telemetría de uso** | `lifecycle_audit`(0). **No sabemos qué tablas se leen, ni quién, ni cuáles no toca nadie** | Sin esto no hay popularity, ni tablas muertas, ni coste por consumidor — y **un agente no puede saber qué Pod es el bueno** |
| **D5** | **El linaje son SEIS almacenes, casi todos vacíos** | `relationIndex` (sin tabla), `transform_paths`(5), `dataspace_transfers`(1), el `ProvenanceBlock` (**0/101**), `data_lineage`(0), y `ml_model_training_data` **que no existe** | La pieza menos consolidada del pilar, y la que la comparación con UC usaba a nuestro favor |
| **D6** | **Las políticas no existen como concepto** | 5 tablas *policy-ish*, 4 vacías, ninguna adjuntable, ninguna heredable, ninguna aplicada. `tier-policy.ts` sólo lo lee un componente de UI | No podemos ni **expresar** «este schema se compacta cada N snapshots» o «este dato no sale de la UE» |
| **D7** | **La superficie de control es propietaria** | El plano de control de Index es Next | **Viola nuestro propio invariante nº5** (*«la superficie de Index es una SPEC ABIERTA, nunca una API propietaria»*) |
| **D8** | **Documentación del dato: cero** | **0 descripciones / 112**; `GovernanceBlock.tags` y `.classification` con **cero productores** | El arreglo más barato con más señal, y alimenta directo a OpenMetadata |
| **D9** | **Ninguna puerta de ESCRITURA** | 21 nacimientos de dataset, 7 por el chokepoint; **los 5 cuerpos duplicados ya driftaron** (3 no propagan `tier`) | Es I·2, y sigue pendiente |
| **D10** | ~~El perímetro se aplica con llaves estáticas~~ **→ el vending es real** | La puerta acuña credenciales acotadas por tabla y caducas; **Trino corre sin ninguna llave de R2** (verificado con el motor). Quedan con llave permanente `warehouse-writer`, `duck-server` y Lakekeeper | De defensa en profundidad pasa a **aplicación**: sin `TABLE_READ_DATA` no hay llave |

---

## 5 · Dónde Apache Polaris ES maduro

Proyecto **top-level de la ASF desde febrero de 2026** (18 meses de incubación), versión **1.6**, persistiendo en **PostgreSQL o CockroachDB**. Implementa Iceberg REST y **le añade lo que la spec no define**.

> 📌 **Un dato que cierra una decisión abierta nuestra: Polaris también es Postgres por debajo.** La pregunta de `warehouse-index.md §8·1` —*«¿se acepta que Index se queda en Postgres, y para siempre?»*— queda contestada por evidencia externa: **sí**. El pilar 3 es una base de datos relacional en Databricks, en Snowflake y en la ASF.

| Área | Su madurez |
|---|---|
| **RBAC de dos niveles** | 5 securables (catalog, namespace, table, view, **policy**) × **~38 privilegios nombrados** (`TABLE_READ_DATA`, `TABLE_READ_PROPERTIES`, `NAMESPACE_CREATE`, `POLICY_ATTACH`…). Cadena `principal → principal role → catalog role → grant`, ambas relaciones **N:M** |
| **⭐ Enforcement en el camino** | El que gobierna **es** el que sirve el catálogo ⇒ **todos los motores obtienen la misma respuesta**. Es su ventaja real, y de ella salen casi todas las demás |
| **⭐ Policy store** | Entidad de **primera clase**: políticas *tipadas* (compactación, expiración de snapshots, limpieza de huérfanos) + personalizadas, **adjuntables** a catálogo/namespace/tabla **con herencia**, con **8 privilegios propios** y API REST |
| **Credential vending** | STS AssumeRole por ruta de tabla + **session tags para correlacionar auditoría** (esa idea es buena y es barata) |
| **Federación de catálogos** | Registrar Hive, Glue, BigQuery Metastore u otros REST y **proyectarlos bajo su gobernanza sin migrar el dato** |
| **Generic tables** | GA desde 1.3: Delta y Hudi catalogados junto a Iceberg en el mismo namespace |
| **Eventos y métricas** | Framework de listeners **con persistencia de eventos** + el reporte de métricas nativo de Iceberg (filas escaneadas, bytes leídos, actividad de commit) |
| **OPA** | Desde 1.3, autorización externalizable a Open Policy Agent |
| **Dos APIs separadas** | Iceberg REST (datos) + **Management API** (control), ambas OpenAPI |

### Lo que Polaris **NO** tiene — y nos da aire

- **Linaje: no.** OpenLineage es una propuesta **en desarrollo**.
- **Control fila/columna: no.** Sigue siendo aspiracional. *(Y §1 explica por qué: el catálogo no puede aplicarlo por debajo de la tabla.)*
- **Semántica, ontología, tiers, calidad: no.** No es su capa.
- **R2: no vende credenciales.** Su vending es AWS-céntrico. Existe un flag `stsUnavailable` y un hilo `[DISCUSS] S3 credential vending without STS` abierto, con un **defecto vivo** ([#3742](https://github.com/apache/polaris/issues/3742)).
  > ⚠️ **Matiz sobre lo dicho en julio.** *«Polaris no soporta R2»* era el estado de entonces; hoy lo preciso es **«no vende credenciales para R2, y el camino sin-STS está en discusión con un defecto abierto»**. Cambia el pronóstico, no la decisión.

### ⭐ La comparación — **RE-MEDIDA AL CERRAR LA SESIÓN (2026-08-03)**

Las dos columnas de la izquierda son el estado del **desayuno** y el de **la noche del mismo día**. Lo que cambió no fue el diagnóstico: fue lo construido.

| Dimensión | Index Catalog (mañana) | **Index Catalog (ahora)** | Polaris 1.6 | |
|---|---|---|---|---|
| Autorización — **modelo** | 3 acciones × 6 roles | ✅ **41 privilegios**, implicaciones, herencia, cadena de roles N:M (**C3**) | 38 × 5 securables | 🟰 |
| Autorización — **dónde aplica** | en la superficie Next | ✅ **en la cara Iceberg REST, en producción** (**C5**): un motor externo entra por ella y el camino directo está cerrado | en el catálogo | 🟢 *y además la puerta acuña la llave del almacenamiento, que Polaris no hace para R2* |
| Policy store | 5 tablas, 4 vacías, no aplican | ✅ **una entidad tipada, adjuntable, heredable** con enmascarado (**C1**) | entidad tipada con herencia | 🟰 |
| Eventos / telemetría | cero | ✅ **hecho + proyección + 3 preguntas**, particionado mensual (**C2**) | listeners persistidos + métricas Iceberg | 🟰 |
| Auditoría | `lifecycle_audit`(0) | ✅ **cada decisión de autorización deja fila, incluidas las DENEGADAS**, con `policy_id` | eventos persistidos | 🟢 *nosotros registramos la DECISIÓN* |
| Superficie de API | propietaria | ✅ **dos APIs separadas, la de control con OpenAPI GENERADA** (**C4**) | 2 APIs OpenAPI | 🟰 |
| Identidades separadas | 1 service account compartido | ✅ **4 identidades con dueño** (Fase A 🏁) | n/a | 🟢 |
| Jerarquía de objetos | 3 niveles fijos | *(sin cambio — es decisión de producto)* | namespaces anidados N niveles | 🔴 |
| Federación | no (copiamos el dato) | *(sin cambio — ver la tesis)* | sí | 🔴 |
| Vending para R2 | ✅ Lakekeeper | ✅ **y además sabemos separar metadata de dato**, que Cedar no puede | ❌ | 🟢🟢 |
| Versionado de esquema con narrativa | ✅ | ✅ | ❌ | 🟢 |
| Ontología · tiers · ledger de intención | ✅ | ✅ | ❌ | 🟢 |
| Linaje | 6 almacenes, vacíos | *(sin cambio)* | propuesta sin entregar | 🟰 en el suelo |
| Control fila/columna | ❌ | ❌ | ❌ | 🟰 en el suelo |
| Sustrato | Postgres | Postgres | Postgres/CockroachDB | 🟰 |

**El resumen de la mañana era:** *«su capa aplica y la nuestra registra»*.

**El de ahora:** **la nuestra ya sabe aplicar — falta darle la palabra.** Los cinco conceptos están construidos, probados y **medidos contra la BD viva**; lo que separa esto de gobernanza real no es código, son tres pasos de infraestructura (§9).

> 🟢 **Y hay una casilla donde ya NO estamos empatados, sino por delante, y no por mérito propio sino por medición:** Cedar —en Lakekeeper— **no puede separar «ver la metadata» de «recibir la llave del almacenamiento»**, porque el vending no es una acción propia en su schema. Index Catalog sí (`loadTable` con y sin delegación). **La cara REST no duplica a la capa de abajo: expresa una regla que la de abajo no puede.** Ése dejó de ser un argumento de diseño el día que se midió.

---

## 6 · ⭐ Los cinco conceptos que calcamos

Cada uno con su forma, su coste y su dependencia. **Están ordenados por valor entregado, no por dificultad.**

### C1 · La entidad **Policy** — tipada, adjuntable, heredable

Colapsa nuestras cinco tablas *policy-ish* (cuatro vacías) en una sola primitiva:

```
policy(id, type, version, content jsonb, description, workspace_id)
policy_attachment(policy_id, securable_kind, securable_id)   ← catalog | schema | dataset
                  └── la resolución HEREDA hacia abajo: catalog → schema → dataset
```

Lo que compra, y no es teórico:
- `retention_policies`(0) y `egress_policies`(0) dejan de ser tablas muertas: pasan a ser dos **tipos** de la misma entidad.
- `tier-policy.ts` deja de ser un fichero que sólo lee la UI: pasa a ser una política adjunta al schema.
- La retención de 7 días del soft-delete deja de estar hardcodeada.
- Y aparece lo que hoy **no podemos ni expresar**: *«las tablas de este schema se compactan cada N snapshots»*, *«este dato no sale de la UE»*.

**Coste:** una migración + un resolvedor con herencia. **Dependencia: ninguna.** No requiere N·3.

---

#### ✅ C1 · HECHA — 2026-08-03

| Pieza | |
|---|---|
| **Migración** | [`20261266_policy_entity.sql`](../../supabase/migrations/20261266_policy_entity.sql) — **aplicada y auto-verificada en el control-plane** |
| **El tipo + el resolvedor (PURO)** | [`lib/governance/policy.ts`](../../lib/governance/policy.ts) — 7 tipos con estrategia declarada, esquemas zod, herencia |
| **Tests** | [`lib/governance/policy.test.ts`](../../lib/governance/policy.test.ts) — **26 verdes** |
| **La lectura** | [`lib/governance/policy-queries.ts`](../../lib/governance/policy-queries.ts) — lo único que habla con Postgres |
| **Gate en vivo** | [`scripts/governance/policy-gate.ts`](../../scripts/governance/policy-gate.ts) — **13 verdes / 0 rojos** contra la BD de producción |

**Las tres decisiones de diseño que conviene no re-litigar:**

1. **⭐ «Un tipo, un securable, UNA política»** — sellado con el índice `policy_attachments_one_per_type`. Es lo que hace la herencia *definible*: para un tipo hay a lo sumo un candidato por nivel, así que resolver es elegir **entre niveles**, no dentro de uno. Sin ese UNIQUE la resolución dependería del orden de llegada de las filas — y un resolvedor no determinista es peor que uno equivocado, porque no se puede probar.
2. **Dos estrategias, declaradas por tipo.** `override` (gana el más específico: retención, compactación, expiración, tier) · `union` (se acumulan los niveles: egress, custom). **La unión es siempre ENTRE niveles, nunca dentro de uno.**
3. **⭐ `enabled:false` no es papelera: en `override` ENMASCARA la herencia.** Es la vía de escape que ninguna de las cinco superficies tenía — poder decir *«este dataset NO hereda la retención de su catálogo»* sin borrar la del catálogo. En `union` simplemente se omite. Las dos ramas están probadas.

**Lo que el gate demostró contra la BD viva** —todo dentro de una transacción que termina en `ROLLBACK`, así que las guardas se ejercitaron con escrituras reales y no quedó ni una fila:

- el trigger **estampa** `policy_type` y `workspace_id` (el harness manda basura a propósito y queda corregida);
- el UNIQUE **rechaza** una segunda política del mismo tipo en el mismo securable;
- **rechaza un adjunto cross-workspace** ← la brecha de tenencia que un FK no puede cerrar, porque `policy_attachments` es polimórfica;
- **rechaza** un securable inexistente;
- el **tipo está congelado** mientras la política tenga adjuntos (si no, el `policy_type` estampado quedaría rancio y el UNIQUE dejaría de significar lo que dice);
- y la herencia resuelve sobre una cadena **real** del warehouse: la retención del dataset (7d) gana a la del catálogo (90d), el egress del workspace se hereda, y el enmascarado funciona.

⚠️ **Nace VACÍA y sin consumidores, a propósito.** La migración **no retira nada**: las cinco superficies siguen en pie. Migrarlas es una decisión posterior, por tipo y con su canario — crear la primitiva y retirar lo viejo en el mismo paso es cómo se rompe producción. **Rollback:** `DROP TABLE policy_attachments, policies CASCADE;` (está en la cabecera del `.sql`).

**Lo siguiente de C1, cuando toque:** el primer tipo migrado. El candidato **barato** es `tier_expectation` —la forma del contenido es *deliberadamente* la de `tier-policy.ts`, así que mover esa constante a datos es un movimiento de filas, no un rediseño—; el **valioso** es `retention`, porque hoy la ventana de 7 días del soft-delete está hardcodeada.

### C2 · **Eventos y métricas de uso** — el registro que no tenemos

Polaris persiste eventos y recoge el *metrics reporting* nativo de Iceberg. Nosotros tenemos `lifecycle_audit` a **0**.

**El atajo que lo hace barato: el `MetricsReporter` es de la spec de Iceberg, no del catálogo.** Lo emite el motor — así que no depende de Lakekeeper, ni de Polaris, ni de N·3. Con `dataset_transactions`(907) ya tenemos el lado de la escritura; falta el de la **lectura**.

Robar además la idea fina: **session tags en la credencial** para correlacionar el acceso al almacenamiento con el principal que lo pidió. Es lo que convierte un log de bytes en una auditoría.

**Coste:** medio. **Dependencia: ninguna.** Alimenta OpenMetadata directamente y desbloquea D4.

### ✅ C3 · El **vocabulario de privilegios** — HECHO (2026-08-03)

| Pieza | |
|---|---|
| **Vocabulario + decisión (PURO)** | [`lib/governance/privilege.ts`](../../lib/governance/privilege.ts) — **41 privilegios**, implicaciones transitivas, herencia por la jerarquía |
| **La cadena** | [`20261269_privilege_chain.sql`](../../supabase/migrations/20261269_privilege_chain.sql) — **aplicada**: `principal_roles` · `principal_role_members` · `catalog_roles` · `catalog_role_bindings` · `privilege_grants` + vista `principal_grants` |
| **La lectura** | [`privilege-queries.ts`](../../lib/governance/privilege-queries.ts) |
| **Tests · Gate** | **19 verdes** · **17 verdes / 0 rojos** en vivo |

**Las cinco decisiones:**

1. **⭐ `*_FULL_METADATA` NO concede acceso al DATO.** Leer la metadata de una tabla y leer sus filas son permisos distintos; fundirlos es cómo se filtran datos por accidente. Fijado en el vocabulario, probado en unitario **y** verificado contra la BD con una cadena real.
2. **Tres desviaciones de Polaris, por el modelo:** añadimos **`WORKSPACE_*`** (tenemos un nivel por encima del catálogo, y sin él no hay dónde colgar «admin del workspace»); **`SCHEMA_*`** en vez de `NAMESPACE_*` (el namespace físico es otra cosa y ya nos costó una fase separarlos); y **`TABLE_*` y `VIEW_*` conviven sobre el securable `dataset`**, porque `datasets` es la unión Table ∪ View.
3. **Aditivo, sin `deny`** — igual que Polaris. Un `forbid` explícito es de Cedar, que sabe expresarlo; meterlo aquí sería tener dos motores de política otra vez.
4. **No hay tabla `principals`.** Un principal es `(kind, id)` — el mismo vocabulario que `actor_kind`/`actor_id` de C2. Crear un registro propio obligaría a sincronizarlo con Clerk, las cuentas de servicio y los agentes. **La identidad es de otro sistema; aquí sólo se referencia.**
5. **El `CHECK` de SQL es un PATRÓN, no la lista de 41.** Nombres, `grantableOn` e implicaciones viven en TypeScript; repetirlos en SQL sería el mismo conocimiento en dos lenguajes — la clase de bug que ya costó una fase. **El gate cierra el hueco insertando los 41 uno a uno**: los dos lenguajes siguen de acuerdo, medido. Y `assertGrantable` ataja lo que el patrón no puede — sin ella, `TABLE_CREATE` sobre un dataset entraría en la tabla y **no concedería nada**: un permiso inerte con aspecto de concedido.

**El mismo eje de securables que C1 y C2** — es lo que permite cruzar *qué se usó* × *bajo qué política* × *con qué permiso* con un `JOIN` en vez de con una tabla de traducción.

⚠️ **Y el aviso de abajo sigue en pie: esto RESUELVE, no aplica.** La cadena está viva y vacía; nadie la consulta todavía. Quien niegue algo será C5.

<details><summary>El planteamiento original</summary>

Adoptar su taxonomía (`TABLE_READ_DATA` ≠ `TABLE_READ_PROPERTIES`, `*_CREATE` ≠ `*_LIST`, `POLICY_ATTACH`…) y su cadena de dos niveles `principal role ↔ catalog role`, que resuelve el problema real de nuestra matriz 3×6: **no poder expresar «este equipo lee el schema entero salvo dos tablas»**.

⚠️ **Con el aviso que evita una iteración perdida:** *ampliar el modelo sin mover el punto de aplicación no compra nada.* Pasar de 3 privilegios a 38 en una capa que no impide nada sólo produce 38 declaraciones que no impiden nada. **C3 sin C5 es decoración.**
</details>

### ✅ C4 · La **separación de las dos APIs** — HECHO (2026-08-03)

| Pieza | |
|---|---|
| **El registro** | [`lib/governance/management-api.ts`](../../lib/governance/management-api.ts) — 8 recursos, y de él salen **tres cosas**: el enrutado, la autorización y **el documento OpenAPI** |
| **La puerta** | [`app/api/management/v1/[...path]`](../../app/api/management/v1) — un despachador, inerte tras `ENABLE_INDEX_MANAGEMENT_API` |
| **Tests · Gate** | **16 verdes** · **13 verdes / 0 rojos**, con **token real de Keycloak** |

**La separación, como invariante:** *la API de datos nunca muta gobernanza; la API de control nunca sirve datos.* No es estética — son dos superficies con perfiles de riesgo, latencia y auditoría distintos, y mezclarlas es cómo un `GET` acaba concediendo un permiso.

**⭐ La spec se GENERA desde el mismo registro que enruta y autoriza.** Un OpenAPI mantenido a mano diverge en la primera prisa, y a partir de ahí la documentación miente con aspecto de verdad. Generándola, **no puede describir un verbo que el registro no soporta** — y hay un test que lo fija.

**Cuatro decisiones:**

1. **⭐ Leer el grafo de permisos exige lo mismo que administrarlo** (`WORKSPACE_MANAGE_ACCESS`, no `READ_PROPERTIES`). Lo destapó el gate al fallar: **el grafo de permisos es tan sensible como el dato que protege** — enumerar quién puede leer qué es un mapa de por dónde atacar. Quien lee una tabla no tiene por qué poder listar a los demás lectores.
2. **Listas blancas, no negras**, para lo que se lee y lo que se escribe. Con una negra, cada columna nueva de la tabla nace escribible desde fuera y nadie se entera. `workspace_id` **se descarta aunque venga en el cuerpo** — verificado en vivo.
3. **El workspace es EXPLÍCITO** (`?workspace=`). Un plano de control que adivina el inquilino es uno que un día administra el que no era.
4. **`usage` es de sólo lectura** (405 al escribir): un hecho se proyecta, no se autora.

🎯 **Y resuelve algo concreto:** hasta ahora, poblar los grants de C3 exigía SQL a mano. **Sin esta superficie, C5 no era operable.**

<details><summary>El planteamiento original</summary>

Polaris tiene la API de datos (Iceberg REST) y la de control (Management API) **separadas y ambas OpenAPI**. Nuestro invariante nº5 dice exactamente eso y hoy no se cumple (D7).

**Robo concreto y barato: adoptar la FORMA de su Management API** para nuestro plano de control. Es diseño de API gratis, con clientes y CLI ya existentes, sin adoptar Polaris ni una línea de su código.
</details>

### C5 · ⭐ **El enforcement en el camino** — `N·3a`

El que sostiene a los otros cuatro. **Se partió en dos (§1) y las DOS mitades están hechas** (2026-08-04): la autorización en la cara REST, y el vending —que se creía bloqueado— acuñando la llave por tabla desde la propia puerta.

**N·3a — Index Catalog sirve la spec Iceberg REST y decide:**
- `listNamespaces` / `listTables` → **devuelven lo que ese principal puede ver**, no todo;
- `loadTable` → autoriza contra la política resuelta (C1) + el tier + la tenencia, y **audita cada resolución** (C2);
- `updateTable` → se **delega íntegro a Lakekeeper**, que sigue siendo el dueño del CAS ⇒ el invariante nº4 se respeta: *Index nunca serializa escrituras*;
- y **N·3b entró por ese mismo hueco sin rediseño** (2026-08-04): la delegación que la cara
  ya autorizaba aparte es hoy la que reparte credenciales acotadas por tabla.

Su condición de perímetro, que hay que decir en voz alta: **si los motores pueden seguir apuntando a Lakekeeper directamente, N·3a no aplica nada.** La cara REST de Index sólo gobierna si Lakekeeper deja de ser alcanzable por los motores. Eso es red, no código — y **es la parte más barata y más olvidable del trabajo.**

---

### ✅ Las dos decisiones del owner — **RATIFICADAS (2026-08-03)**

> **① La cara Iceberg REST vive en la capa de Index Catalog.** *«Es vital para la gobernanza, el linaje y la trazabilidad.»* ⇒ **N·3a entra en el plan**, y con él la condición de perímetro: los motores dejan de alcanzar Lakekeeper directamente.
>
> **② La política vive en Index Catalog; la aplicación ocurre en dos puntos.** Una fuente, dos puntos de aplicación — nunca dos fuentes de la misma regla.

### ⚠️ Y al ratificarla se midió lo que la pregunta daba por supuesto: **OpenFGA no está en el stack**

La decisión estaba redactada como *«¿Index u OpenFGA?»*, es decir, como una elección entre **dos autoridades existentes**. **No hay dos. Hay una, y la otra plaza está vacía.** Sonda en vivo del 2026-08-03 (`scripts/dataspaces/warehouse-infra-probe.ts`):

```
lakekeeper-version   0.13.0
bootstrapped         true
authz-backend        allow-all      ← ningún autorizador conectado
```

**OpenFGA es una capacidad *enchufable* de Lakekeeper, no un componente desplegado.** No hay contenedor, ni store, ni grafo de relaciones. Y hay más: **ya decidimos que no sea OpenFGA — es Cedar** ([warehouse-authorization.md](warehouse-authorization.md), P2, 2026-07-31), con las políticas **escritas y versionadas** en [`infra/lakekeeper/policies/`](../../infra/lakekeeper/policies/) y **sin activar**.

**Dónde queda cada capa, entonces:**

| Capa | Frontera que gobierna | Estado real |
|---|---|---|
| Clerk + RLS de Postgres | usuario ↔ workspace | ✅ **aplicando** |
| **Index Catalog** | principal ↔ objeto gobernado (tier, política, tenencia) | 🔜 **N·3a — la plaza que ocupa la decisión ①** |
| **Catálogo (Lakekeeper)** | principal ↔ tabla/namespace | ⛔ **VACÍA** — `allow-all`. Cedar escrito, no activo |
| Perímetro de almacenamiento (R2) | quién tiene llave | ⚠️ geográfico: 5 servicios, llaves estáticas |
| EDC / ODRL + DID·VC | organización ↔ organización | 📝 diseño |

### ⭐ Y la buena noticia: **Cedar compone con la decisión ② mejor que OpenFGA**

Precisamente porque la plaza está vacía, no hay migración, ni reconciliación, ni dos fuentes que unificar. Y la elección ya tomada encaja con lo ratificado **como implementación, no como principio**:

- **Cedar es una librería embebible, no un servicio.** Hay binding oficial a Node/TypeScript ([`@cedar-policy/cedar-wasm`](https://www.npmjs.com/package/@cedar-policy/cedar-wasm), [`@cedar-policy/cedar-authorization`](https://www.npmjs.com/package/@cedar-policy/cedar-authorization)) — y Index Catalog es TypeScript.
- ⇒ **las MISMAS políticas del repo se evalúan en los dos puntos de aplicación**: en Index Catalog (la cara REST, **en proceso**, sin salto de red en el camino de control) y en Lakekeeper (la frontera de almacenamiento, defensa en profundidad).
- Con OpenFGA serían **dos modelos distintos** —un grafo de relaciones en un store *y* la lógica de Index— y **un cuarto servicio en el camino caliente de cada resolución**.

> **Sobre «OpenFGA es open source»: lo es** (Apache-2.0, CNCF, la implementación de Zanzibar de Auth0/Okta). **Pero Cedar también** (Apache-2.0, AWS). El eje de la decisión P2 nunca fue abierto-vs-cerrado: fue **no añadir un cuarto servicio** y **políticas como ficheros revisables en un diff**. La apertura no la desempata porque las dos la cumplen.

**Lo que esto desbloquea, y es barato:** la **Fase A** de `warehouse-authorization.md` —separar identidades en Keycloak— deja de esperar a nadie. Hoy `ml-runner`, `duck-server` y `warehouse-writer` **comparten un solo service account** (`lakekeeper-ml-runner`, con el nombre ya rancio). Sin identidades propias no hay nada que autorizar de forma distinta, ni en Index Catalog ni en el catálogo. Y se hace **con `allow-all` puesto**, sin cambiar comportamiento.

---

## 7 · El orden

| | Qué | Depende de | Por qué ahí |
|---|---|---|---|
| **1** | ✅ **C1 · la entidad Policy — HECHA (2026-08-03)** | nada | Máximo valor sin dependencias. Convierte 5 tablas muertas en una primitiva viva |
| **2** | **C2 · eventos + métricas de uso** | nada | Tapa D4, alimenta OpenMetadata, y **es el prerrequisito de saber si algo de esto se usa** |
| **2-bis** | **D8 · poner descripciones** | nada | 0/112. Es una tarde y es la señal más visible |
| **3** | **Fase A · separar identidades en Keycloak** | nada *(la decisión ya está ratificada)* | Hoy 3 servicios comparten un service account. **Sin identidades propias no hay nada que autorizar**, ni en Index Catalog ni en el catálogo. Se hace con `allow-all` puesto, sin cambiar comportamiento |
| **4** | **C5 · N·3a**, con el cierre de red de Lakekeeper | (3) | El que convierte el registro en gobernanza. **Cedar embebido (`cedar-wasm`) evalúa aquí las mismas políticas del repo** |
| **5** | **C3 · el modelo de privilegios** | (4) | Antes de (4) es decoración |
| **6** | **C4 · las dos APIs** | (4) | Se hace natural cuando la cara REST existe |
| **—** | **C-fed · federación** | — | La más lejana y la que más cambia la propuesta de valor (Pods sobre el Glue del cliente, sin ingesta) |

**Además, del censo, y no cuestan una fase:**
1. **Re-medir W·2** — sus tres tablas ya no existen (§2.4·3); puede estar cerrado por consecuencia.
2. **Corregir `warehouse-index.md §5.4`** — `ml_model_training_data` no existe; el linaje son seis almacenes, no cinco.
3. ~~**Meter Trino en `check:storage-perimeter`**~~ — **ya no hace falta: Trino salió del perímetro** (2026-08-04, no lleva llave de R2). Lo que el trinquete debe vigilar ahora es lo contrario: que **no reaparezca** una llave estática en un motor, y que el token padre del vending sólo viva en la puerta.

---

## 8 · El nombre: `Index Catalog`

1. **Desactiva la colisión** que obligó a la regla de nombrado de `warehouse-index.md §6`: «Index Catalog» no se confunde con `__row_index`, ni con un índice de Postgres, ni con el índice de Karma. En prosa ya se puede decir «el Index Catalog» sin cualificar.
2. **Nombra la ambición correcta.** Un *catalog* aplica; un *index* registra. El nombre dice lo que §4 demuestra que aún no somos — y eso es útil: hace visible la distancia.
3. ⚠️ **Se mantiene la regla dura:** `Index` **nunca** es nombre de fichero ni de directorio (621 `index.ts`). El sufijo no la deroga.

**Pendiente:** el barrido del corpus (`warehouse-index.md`, `index-handoff.md`, `index-frontier.md`, `index-n0-n2-approach.md`, `index-i2-i3-approach.md`, `INFRA.md`, memoria). Es prosa, no código.

---

## 9 · Lo que este documento NO propone

- **Adoptar Polaris.** Implicaría sustituir Lakekeeper —vivo, poblado con ~82-84 tablas, sirviendo a Trino hoy, con vending R2— por un catálogo que no vende credenciales para nuestro almacenamiento. Esto es un robo **de ideas**, no una sustitución.
- **Copiar su linaje.** No lo tiene. Nuestro camino es OpenMetadata como SoT, y ya está decidido.
- **Copiar sus *generic tables*.** Resuelven catalogar Delta/Hudi; nosotros escribimos Iceberg con los dos motores.
- **Tocar el invariante.** Sale **reforzado**: *Index Catalog guarda lo que el catálogo no puede saber* — Polaris guarda exactamente eso, en Postgres, y le llama gobernanza.

---

## 10 · 🏁 Estado al cerrar la sesión, y por dónde sigue la próxima

### Lo construido, y cómo está verificado

| | Qué | Migración | Verificación |
|---|---|---|---|
| **C1** | La entidad **Policy** — tipada, adjuntable, heredable | `20261266` | 26 tests · **13 en vivo** |
| **C2·0** | El **hecho de uso** — `access_events` particionado | `20261267` | 18 tests · **16 en vivo** |
| **C2·1** | La **puerta instrumentada** — las 2 entradas de Junction | — | **11 en vivo** · 18,6 µs apagada |
| **C2·2** | La **proyección** + las 3 preguntas | `20261268` | **17 en vivo** |
| **C3** | **41 privilegios** + cadena de roles N:M | `20261269` | 19 tests · **17 en vivo** |
| **C4** | El **plano de control** + OpenAPI generada | — | 16 tests · **13 en vivo** (token real) |
| **C5** | La **cara Iceberg REST** que autoriza y audita | — | 19 tests · **10 en vivo** |
| **Fase A** | 4 identidades con dueño; la compartida retirada | — | `facade-smoke` ✅ |

**Total: 6 migraciones aplicadas y auto-verificadas · 358 tests · 86 comprobaciones contra la BD de producción · 0 rojos. Y todo INERTE tras sus env-vars.**

### Lo que hace que un motor externo pase por aquí — y no es código

```bash
ENABLE_ACCESS_EVENTS=true         # la puerta empieza a emitir
ENABLE_USAGE_ROLLUP=true          # el barrido empieza a proyectar
ENABLE_INDEX_MANAGEMENT_API=true  # el plano de control
ENABLE_INDEX_REST_CATALOG=true    # la cara de datos
```

### ⭐ Los tres pasos de la próxima sesión

Están en [`docs/runbooks/index-catalog-rest-face.md`](../runbooks/index-catalog-rest-face.md), y el orden **no es negociable**:

1. **Poblar los grants** de las cuatro identidades — ahora por la API de control, ya no con SQL a mano. **La puerta es fail-closed: sin grants niega todo**, así que esto va antes que encender nada.
2. **Encender y repuntar el canario**: Trino a `/api/iceberg`. Ya habla Iceberg REST con OAuth2 contra Keycloak, y sirve a OpenMetadata — si se rompe, no cae producto. **El gate que importa es negativo: una tabla sin grant debe dar 403.**
3. **⭐ Cerrar la red a Lakekeeper.** Hasta aquí, esto es una puerta con la pared al lado. Los cuatro que se olvidan: **la VM de OpenMetadata** (está fuera de Railway), `duck-server`, `warehouse-writer` (toda escritura muere, y el síntoma parece del writer) y los scripts de operación.

### Lo que hay que resolver antes del paso 3

- ⚠️ **El SSH a la VM de OpenMetadata está muerto**: se reconstruyó, cambió la clave de host y nuestra pública ya no está en `authorized_keys`. Hay que re-añadirla desde la consola de GCP — y hace falta **antes** de cerrar la red, porque Trino es el único consumidor que vive fuera de ella.
- 🔑 **Rotar cinco secretos** (los cuatro clientes nuevos y el de `ml-runner`): pasaron por un chat.
- ⚠️ **Validar las acciones Cedar contra la instalación viva.** Los nombres están contrastados con la documentación, pero con `allow-all` no hay authorizer cargado y el servidor no publica OpenAPI. Al activar Cedar, **el primer gate es negativo: que `duck-server` NO pueda commitear.**

---

*Fuentes externas (2026-08-03): [Polaris — Access Control](https://polaris.apache.org/in-dev/unreleased/managing-security/access-control/) · [Polaris 1.6 (Snowflake)](https://www.snowflake.com/en/blog/engineering/apache-polaris-1-6-release/) · [The State of Apache Polaris, julio 2026](https://amdatalakehouse.substack.com/p/the-state-of-apache-polaris-in-july) · [Polaris 1.3 — federación y datasets no-Iceberg (Dremio)](https://www.dremio.com/blog/the-release-of-apache-polaris-1-3-0-incubating-improvements-to-catalog-federation-handling-non-apache-iceberg-datasets-and-more/) · [#3742 — vending con `stsUnavailable=true`](https://github.com/apache/polaris/issues/3742) · [\[DISCUSS\] S3 vending sin STS](https://www.mail-archive.com/dev@polaris.apache.org/msg02021.html) · [lakekeeper#1630 — R2 sin `actions`](https://github.com/lakekeeper/lakekeeper/issues/1630) · [trino#21189 — sin remote signing](https://github.com/trinodb/trino/issues/21189).*

*Cruza con: [warehouse-index.md](warehouse-index.md) · [index-handoff.md](index-handoff.md) · [index-frontier.md](index-frontier.md) · [trino-openmetadata-warehouse.md](trino-openmetadata-warehouse.md) · [storage-perimeter.md](storage-perimeter.md) · [agentic-data-cloud.md](agentic-data-cloud.md) · [INFRA.md](../INFRA.md).*
