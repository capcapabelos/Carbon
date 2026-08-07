# Approach · F2 — el catálogo, y la crítica al sustrato que lo sostiene

> **Escrito el 2026-08-06, con F1 cerrada y un cluster Trino sirviendo.** No es el
> «cómo» de conectar un catálogo: eso son treinta líneas de YAML y están en el
> [runbook §4](../runbooks/trino-absorcion.md). Es la respuesta a una pregunta anterior
> y más incómoda:
>
> > **¿A qué modelo de namespaces vamos a atar el motor distribuido de la plataforma —
> > y aguanta ese modelo la comparación con Polaris, Unity Catalog o Starburst Galaxy?**
>
> La respuesta corta es **no, todavía no**. Este documento mide por qué, y propone el
> sustrato que sí.
>
> ⚠️ **Todo lo que sigue está MEDIDO** contra el código y el control-plane vivos
> (2026-08-06), no inferido de la documentación. Cuando algo no se ha podido medir, se
> marca `[confirmar]`.

---

## 0 · Por qué esto se escribe AHORA y no después de F2

Tres hechos, y juntos definen una ventana que se cierra:

| | Medido |
|---|---|
| **1** | **El modelo de tenencia correcto ya existe, está activo — y está VACÍO.** 8 workspaces · **8 `tenant_warehouses` en `active`** (4 `carbon-prod-w-…`, 4 `carbon-test-w-…`, cada uno con su `key-prefix`) · y **los 92 datasets nativos viven todos en el warehouse COMPARTIDO** (`main.default` 78 · `main.test` 14), de **un solo** workspace |
| **2** | El namespace físico **se PINEA** en `datasets.iceberg_namespace` al commitear. Es permanente por tabla |
| **3** | Desde F1 hay un motor distribuido que va a exponer todo esto a clientes JDBC/BI que **no pasan por Junction** |

⇒ **Migrar el modelo de namespaces cuesta hoy 92 tablas y un inquilino.** Con veinte
organizaciones dentro cuesta una migración coordinada con ventana de parada, y con
doscientas no se hace nunca. El pin de (2) convierte cada tabla que nace bajo el modelo
viejo en deuda permanente.

Y (3) es el que cambia las reglas: mientras el único consumidor era Junction —TypeScript
nuestro, que ve lo que le damos— un modelo de namespaces imperfecto era un detalle
interno. **Un motor SQL abierto convierte el modelo de namespaces en API pública.**

> **La tesis de este documento:** F2 no debe conectar Trino al modelo actual. Debe
> conectar Trino al modelo **al que queremos llegar**, porque hoy eso cuesta 92 tablas y
> dentro de seis meses no cuesta nada — cuesta imposible.
>
> ⭐ **Y el hallazgo de (1) hace la tesis casi trivial de aceptar: el destino ya está
> construido.** No hay que diseñar el modelo de tenencia — existe, es SOTA, está
> provisionado en 8 organizaciones y no tiene ni una tabla dentro. F2 no es *«inventar a
> dónde ir»*: es **mudarse**.
>
> 📌 Este documento ejecuta el viraje ratificado en
> **[trino-first-viraje.md](trino-first-viraje.md)** — léelo primero si no lo has hecho.

---

## 1 · La crítica — seis inconsistencias, medidas

### 🔴 C1 · El namespace hace tres trabajos a la vez, y no hace el que importa

`main.default` codifica **entorno** (`main`) + **taxonomía** (`default`). Y `datasets`
—el legacy— no codifica nada. Lo que **ninguno** codifica es el **inquilino**.

Pero la spec Iceberg REST y todos los motores tratan el namespace como **la unidad de
agrupación y de listado**. Es lo que devuelve `listNamespaces`, lo que acota
`listTables`, y lo que Trino enseña como `SHOW SCHEMAS`. ⇒ **Estamos usando la unidad de
agrupación del ecosistema para expresar dos ejes que no son el suyo, y dejando fuera el
único que la gobernanza necesita.**

El propio repo ya lo diagnosticó en [index-n0-n2-approach.md §3](index-n0-n2-approach.md):

> *«El namespace físico debe espejar lo INMUTABLE (el tenant), no lo EDITABLE (la
> taxonomía).»*

La forma se diseñó (`{env}.w_{workspace}`), se implementó y **sigue inerte**: hacen falta
`LAKEHOUSE_ENV` y `LAKEHOUSE_OPAQUE_NS_WORKSPACES`, y ninguna está puesta. **N·1 está
hecho y apagado.**

### 🔴 C2 · El filtro de `listNamespaces` juzga por el primer nivel ⇒ **producción ve desarrollo**

Esto no es teoría, se lee en el código. `governedNamespaces()`
([catalog-tenant.ts:85](../../lib/governance/catalog-tenant.ts)) reduce al primer nivel:

```ts
out.add(ns.split('.')[0]!);      // de `main.default` y `main.test` sale  {main}
```

y `filterNamespacesResponse()` juzga cada namespace **por `ns[0]`**:

```ts
namespaces: b.namespaces.filter((ns) => … permitidos.has(ns[0]))
```

⇒ Un cliente cuyos datasets viven **sólo** en `main.default` obtiene el permitido `main`.
Cuando pide los hijos de `main`, la respuesta `[["main","default"], ["main","test"]]`
pasa el filtro **entera**, porque los dos tienen `ns[0] === "main"`.

> **Un cliente de PRODUCCIÓN ve el namespace de DESARROLLO en su `SHOW SCHEMAS`.** No es
> un fallo del filtro: es la consecuencia inevitable de separar entornos por un eje que
> el filtro tiene que colapsar para poder responder a la spec.

### 🔴 C3 · `listTables` **no se filtra por inquilino**, y el código lo admite

De [route.ts:244](../../app/api/iceberg/v1/[...path]/route.ts), literal:

> *«(El filtrado tabla a tabla de `listTables` sigue pendiente — cuesta una consulta por
> lote y entra cuando el namespace deje de ser mono-inquilino.)»*

El comentario supone que el namespace es hoy mono-inquilino. **Lo es por accidente
—hay un solo workspace—, no por diseño**: `main.default` es el destino de *todos* los
datasets de *todos* los workspaces. El día que entre el segundo inquilino,
`SHOW TABLES FROM carbon."main.default"` le devuelve el catálogo del primero.

⚠️ **Y con Trino esto deja de ser una llamada que hay que buscar: es lo que hace
*cualquier* cliente JDBC al conectar** para poblar su árbol de tablas. Es el mismo patrón
que la exposición del mirror que este repo ya cazó armada en producción — **bomba puesta,
sin detonar, porque todavía no hay un segundo inquilino**.

### 🔴 C4 · El runbook de F2 **no puede funcionar como está escrito**

El [runbook §4](../runbooks/trino-absorcion.md) manda:

```yaml
iceberg.rest-catalog.warehouse: { value: "lakehouse" }
```

Y la cara exige lo contrario ([catalog-tenant.ts:20](../../lib/governance/catalog-tenant.ts)):

```
warehouse (lo que el motor configura) = `w_<workspace sin guiones>`
```

Con `warehouse=lakehouse`, `workspaceFromPrefix()` devuelve `null`, no hay namespace
opaco del que derivar el inquilino (C1: N·1 está apagado), y la cara responde:

```
403 · «no se pudo determinar el inquilino: pide /v1/config?warehouse=w_<workspace…>»
```

⇒ **F2 tal cual daría 403 en todo.** El runbook y la cara se escribieron con dos modelos
distintos de en qué consiste un warehouse, y nadie los cruzó hasta hoy.

### 🔴 C5 · «Un `TrinoCatalog` por inquilino» **no escala, y está documentado que no**

Es la propuesta del runbook y de [trino-substrate-approach.md §2.6](trino-substrate-approach.md).
Suena elegante —un CRD por alta— y choca con dos límites del propio Trino:

| | Lo que dice la doc de Trino |
|---|---|
| catálogos **dinámicos** | *«Some connectors are known not to release all resources when dropping a catalog… includes all connectors that can read data from HDFS, S3, GCS, or Azure, which are Hive connector, **Iceberg connector**, Delta Lake…»* ⇒ **fuga de recursos por cada alta/baja** |
| catálogos **estáticos** (el CRD) | los ficheros se leen **al arrancar** ⇒ **cada alta de organización reinicia el coordinador** |

Y el runbook ya descartó el dinámico por otra razón (loguea credenciales en la Web UI).
Quedan los estáticos, o sea: **reiniciar el motor distribuido de la plataforma cada vez
que entra un cliente.** Eso no es una arquitectura SaaS.

### 🟠 C6 · Tres regímenes de namespace, pineados para siempre

`datasets` (legacy) · `main.default`/`main.test` (por env) · `{env}.w_{workspace}` (N·1,
inerte pero **ya acuñado al menos una vez**: el `SHOW SCHEMAS` del 2026-08-02 lista
`test.w_7b50…`). Como el namespace se pinea, **los tres conviven de forma permanente**, y
cualquier consumidor —Trino incluido— tiene que entender los tres.

> **Súmese C7, ya documentado en el runbook:** la ambigüedad del punto (un namespace
> anidado `main`›`default` y uno literal llamado `main.default` son indistinguibles desde
> SQL) y el bug **abierto** [trino#25829](https://github.com/trinodb/trino/issues/25829)
> del namespace `system`, reportado **contra Lakekeeper**.

---

## 2 · Lo que hace la industria — y en qué nos separamos

| | Modelo | Unidad de aislamiento |
|---|---|---|
| **Apache Polaris** | un despliegue aloja **múltiples catálogos independientes**, cada uno con sus namespaces, ACLs **y su configuración de almacenamiento**; además *realms* para separar metadata/config/policy | **el CATÁLOGO** |
| **Unity Catalog** | `catalog.schema.table`, tres niveles fijos | **el CATÁLOGO** |
| **Snowflake** | `database.schema.table` | **la DATABASE** |
| **Starburst Galaxy** (Trino multi-tenant comercial) | plano de control central: identidad SSO, RBAC/ABAC, orgs/proyectos, catálogos; políticas definidas **una vez** y aplicadas **en tiempo de query** a catalog/schema/table/column/**row** | **la política, no el catálogo** — y **cluster por inquilino** cuando hace falta aislamiento duro |
| **Carbon — lo CONSTRUIDO** | `carbon-<env>-w-<workspace>` con `key-prefix` propio · **8 activos** | **el WAREHOUSE** ✅ — el mismo patrón que Polaris/Unity/AWS |
| **Carbon — lo que USAN los datos** | warehouse **compartido** › `main.default` / `main.test` › tabla | **ninguna** — grants tabla a tabla en la cara, y `listTables` sin filtrar |

**Las dos lecciones, y son distintas:**

1. **Todos convergen en tres niveles y en que el nivel superior es la frontera.** Nadie
   usa un namespace anidado de profundidad libre como eje de gobierno. Trino, además, ni
   siquiera puede: su modelo es `catalog.schema.table` y todo lo que sobre lo aplana a un
   nombre con punto — de donde salen C2 y C7.
   ⭐ **Y nosotros ya tenemos el nivel superior correcto** (fila «lo CONSTRUIDO»). La
   distancia con la industria **no está en el diseño: está en que los datos no se han
   mudado**.
2. **Databricks y AWS hacen catálogo-por-inquilino… y NO usan Trino como motor
   principal.** Su motor resuelve el catálogo **por sesión**; Trino lo declara **al
   arrancar**. ⇒ el modelo de tenencia es correcto y **el problema es el mapeo al
   motor** — que es exactamente C5, y se resuelve con el **Gateway** (blue/green) y con
   **cluster por inquilino** para el aislamiento duro, como hace Starburst Galaxy. No con
   una configuración más lista.

---

## 3 · La decisión de fondo: qué significa cada nivel

> ### 🔴 Corrección (2026-08-06): la primera versión de esta sección estaba MAL
>
> Proponía *«warehouse = entorno, namespace de 1º nivel = inquilino»*. **Es incorrecto y
> además redundante**, porque no miró lo que ya está construido: `tenant-warehouse.ts`
> acuña **`carbon-<env>-w-<workspace>`** con `key-prefix` `<env>/w_<hex>` ⇒ **el
> warehouse YA codifica inquilino Y entorno**, y hay **8 activos**. Meter el inquilino
> otra vez en el namespace lo pondría **dos veces** y reintroduciría el anidamiento.
> El modelo bueno no había que diseñarlo: estaba hecho.

El modelo, con lo ya construido en su sitio. **Tres niveles, ni un punto — isomorfo a
`catalog.schema.table` de Unity Catalog:**

```
    warehouse (Lakekeeper)  =  INQUILINO + ENTORNO  →  carbon-<env>-w-<workspace>   ✅ YA EXISTE
              ↓                                          patrón *pool* de AWS · 8 activos
    namespace (UN nivel)    =  SCHEMA de Index       →  s_<schema_id>                ⬅ lo único a cambiar
              ↓                                          opaco: el nombre legible vive en Index
    tabla                   =  ds_<uuid>             →  ya es opaco y estable        ✅ YA
```

**Cada nivel mata una inconsistencia, y dos de los tres ya están hechos:**

| | Qué resuelve |
|---|---|
| **inquilino+entorno = warehouse** *(ya existe)* | **C2 muere de raíz**: dev y prod dejan de compartir espacio de nombres — están en warehouses distintos, no en `main.test` vs `main.default`. **C3 se vuelve trivial**: `listTables` está acotado **por construcción**, sin la consulta por lote pendiente. Y es el patrón de Databricks (*external locations*) y AWS (*pool*: un bucket, un prefijo por inquilino) |
| **namespace = schema de Index, PLANO y opaco** ⬅ | **C7 muere**: sin anidamiento no hay puntos, no hay ambigüedad y `nested-namespace-enabled` deja de hacer falta. **C1 muere**: el namespace deja de espejar slugs editables. Y **C6** se cierra: es el último régimen, no un cuarto |
| **la taxonomía legible vive SÓLO en Index** | Renombrar deja de mover bytes — el principio ya escrito de N·1 e `index-frontier` §3 |

> ### ⚠️ H1 · Esto REDISEÑA la forma de N·1, y hay que decirlo
>
> N·1 implementó `{env}.w_{workspace}` y lo dejó inerte. **Encenderlo tal cual sería un
> error hoy**: el `{env}.` y el `w_<workspace>` fueron necesarios cuando entorno e
> inquilino no tenían dónde vivir; P1 les dio un sitio mejor. ⇒ **la forma pasa a ser
> `s_<schema_id>`, plana.** Es un cambio de una función (`opaqueNamespaceFor`).

> ### ⚠️ Y el precio, que NO se paga en el namespace sino en el motor
>
> Con inquilino = warehouse, **un `TrinoCatalog` apunta a un inquilino** ⇒ vuelve **C5**.
> No es un fallo del modelo —es correcto y es el de Databricks/AWS— sino del **mapeo a
> Trino**, y la razón es concreta: **Databricks y AWS no usan Trino como motor
> principal**. Su motor resuelve el catálogo **por sesión**; Trino lo declara **al
> arrancar**.
>
> Las tres salidas reales, y ninguna es «configurarlo mejor»:
>
> | | Salida | Veredicto |
> |---|---|---|
> | **a** | **Un `TrinoCatalog` por inquilino, generado por el operador** | ✅ **viable, y es el camino** — el CRD lo hace declarativo, y **el Gateway (F6) convierte el reinicio en un blue/green sin downtime**. Escala a decenas, no a miles |
> | **b** | Un catálogo compartido y que la cara derive el inquilino del **token** | ⛔ **bloqueado aguas arriba**: [trino#27917](https://github.com/trinodb/trino/issues/27917) — Trino no propaga la identidad del usuario final al catálogo. Anotarlo como lo que se desbloquearía si se arregla |
> | **c** | **Cluster por inquilino** | ✅ para aislamiento **duro**. Es la respuesta de Starburst Galaxy y no hay que inventarla; se presupuesta en F6 |
>
> ⇒ **(a) por defecto, (c) para quien pague aislamiento físico.** Y el Gateway deja de
> ser «la fase de la flota» para ser **lo que hace operable el alta de un cliente**.

---

## 4 · El approach de F2, en cuatro tramos

**El principio de orden es el que ya funcionó en F1: una variable por fase, y el gate
negativo antes que el positivo.**

> # 🏁 F2·a EJECUTADA — 2026-08-06 · la cara funciona, y el bloqueante es OTRO
>
> **Corrido en local contra Lakekeeper y el control-plane de producción.** Resultado en
> dos mitades: la cara pasa todo lo suyo, y aparece un bloqueante que **reordena el plan**.
>
> ### ✅ Lo que pasó — la cara es correcta y fail-closed
>
> | Gate | Resultado |
> |---|---|
> | `/v1/config?warehouse=w_7b500f4d…` | **200**, devuelve `prefix: w_7b500f4d…` |
> | ⓪ **`/v1/config?warehouse=lakehouse`** | **sin `prefix`** + *«declara el inquilino con `warehouse=w_<workspace sin guiones>`»* ⇒ **C4 CONFIRMADO EN VIVO** |
> | sin token | **401** |
> | con token, sin grant *(`trino-junction`)* | **403 — *«no puede listNamespaces — falta SCHEMA_LIST»***  ⇒ fail-closed real |
> | ⓪ sin prefijo de inquilino en la ruta | **403 — *«no se pudo determinar el inquilino»*** |
> | con la identidad correcta *(`lakekeeper-trino`, 7 grants ya sembrados)* | **200** |
>
> ### 🔴 Y el bloqueante, medido con dos consultas al catálogo real
>
> ```
> listNamespaces  → {"namespaces":[]}                                        200
> listTables      → «Namespace 'main.default' does not exist in warehouse
>                    bbf1a17c-909c-11f1-bb36-0f11f25ffcc4»                    404
> ```
>
> `bbf1a17c-…` es **`carbon-test-w-7b500f4d…`: el warehouse DEL INQUILINO.** La cara
> enruta **bien**. Lo que pasa es lo que este documento predijo en §0, ahora medido
> contra Lakekeeper:
>
> | Warehouse | Contenido real |
> |---|---|
> | compartido `lakehouse` (`4fb824d4-…`) | `[datasets, bench, main, test]` · **78 tablas** en `main.default` |
> | del inquilino (`bbf1a17c-…`) | **`{"namespaces":[]}`** — vacío |
>
> ### ⇒ La conclusión, y reordena el runbook
>
> > **F2 no puede ir antes que P5.** No es un problema de configuración de Trino ni de la
> > cara: **los datos no están donde la gobernanza mira.** Conectar Trino hoy daría
> > exactamente este 404, y se leería como *«la tabla no existe»* cuando lo que pasa es
> > que **está en el warehouse de al lado**.
>
> Y es el mejor resultado posible para un gate: **F2·a ha medido justo lo que tenía que
> medir.** La cara —la pieza nueva y la que podía estar mal— está bien. El bloqueante es
> la mudanza que el viraje ya había identificado, y ahora tiene un 404 que lo demuestra.
>
> **Dos cabos que salieron de paso:**
>
> 1. **Hay TRES identidades de Trino y es fácil coger la equivocada.** `trino-users`
>    (personas→Trino) · `trino-junction` (Junction→Trino) · **`lakekeeper-trino`
>    (Trino→catálogo, ⬅ la de F2)**. Las dos primeras las creó F0 del runbook; la tercera
>    es de Fase A y **ya tenía sus 7 grants sembrados**, control negativo incluido
>    (`main.test` sin `TABLE_READ_DATA` a propósito).
> 2. **`governedNamespaces()` lee `datasets.iceberg_namespace` (dice `main`) mientras la
>    cara pregunta al warehouse del inquilino (no tiene `main`).** Index y el destino
>    físico discrepan — otra cara del mismo desajuste, y se cierra con P5.
>
> ### ⇒ Y la salida NO es P5 — la reacción natural era la equivocada
>
> Ante el 404, lo natural es *«hay que mudar los datos»*. **Se investigó y se refutó**
> ([p5-mudanza-warehouse-inquilino.md](p5-mudanza-warehouse-inquilino.md)):
>
> - **P5 ya estaba RETIRADA** por decisión del owner del 2026-08-04, y la razón sigue
>   intacta: *«las 112 tablas del inquilino histórico no se migran: son **sustrato de
>   desarrollo, no dato de cliente** … con eso desaparece **la única fase con riesgo de
>   pérdida** del plan»*.
> - Y hacerla sería caro por dos razones más, medidas: Lakekeeper **valida el prefijo**
>   (no se puede re-registrar in-place) y las rutas van **dentro de los manifests**, así
>   que copiar tampoco basta — la vía oficial, `rewrite_table_path`, **no existe en Trino**
>   ([trino#25499](https://github.com/trinodb/trino/issues/25499)) y exigiría **montar
>   Spark para mover 54 MB**.
>
> ⭐ **Si las tablas viejas son sustrato de desarrollo, F2 no necesita leerlas.** F2 tiene
> que probar *el camino*, y para eso sirve mejor **un dataset NUEVO**: por P3
> (`tenantWarehouseNameForDataset`, ya cableado en producción) **nace en el warehouse del
> inquilino y queda registrado en Index** — las dos mitades emparejadas por construcción.
>
> ⇒ **Siguiente: crear el dataset canario.** Cero migración, cero riesgo de pérdida, y
> ejercita **más** camino que P5 (nacimiento completo, no sólo lectura).

### F2·a — Conectar contra la cara, con UN inquilino y el modelo de HOY

**Objetivo: probar el camino, no el modelo.** Nada de migraciones todavía.

1. Encender la cara: `ENABLE_INDEX_REST_CATALOG=true` *(hoy devuelve 404 — está inerte)*.
2. `TrinoCatalog` con **`warehouse: w_<el workspace real>`**, **no `lakehouse`** — la
   corrección de **C4**, que es lo único que hace que F2 pueda dar 200.
3. `nested-namespace-enabled=true` **sigue haciendo falta** mientras los namespaces sean
   `main.default`.

> ⚠️ **Ojo con el vocabulario, que aquí hay dos `warehouse` distintos y confundirlos
> cuesta una tarde:** el que Trino configura es el **prefijo de inquilino de la cara**
> (`w_<workspace>`), no el nombre del warehouse de Lakekeeper (`carbon-prod-w-<ws>`). La
> cara traduce del uno al otro — `tenantUpstreamPrefix()` — y lo que viaja en la URL de
> destino es el **id** del warehouse, no su nombre.

**Gates — los cuatro del runbook, y el negativo primero:**

```sql
-- ⓪ NEGATIVO: sin el prefijo correcto, NADA. (el que valida C4)
--    un catálogo con warehouse=lakehouse debe dar 403, no listar vacío.
SHOW SCHEMAS FROM carbon_shared;                        -- ① salen los anidados
SHOW TABLES FROM carbon_shared."main.default";          -- ② hay tablas
SELECT count(*) FROM carbon_shared."main.default".<t>;  -- ③ metadata del snapshot
SELECT * FROM carbon_shared."main.default".<t> LIMIT 3; -- ④ ⭐ los BYTES (vending)
```

⚠️ **Y dos gates nuevos que F1 enseñó a pedir:**

```sql
-- ⑤ el bug ABIERTO del namespace `system` (trino#25829) — ¿afecta a la 470?
SELECT * FROM carbon_shared.information_schema.tables WHERE table_catalog LIKE 'carbon_shared';
-- ⑥ la invariante: escribir debe FALLAR
CREATE TABLE carbon_shared."main.test".canario (x int);
```

> **⑤ no es opcional.** Es lo que hace *cualquier* cliente JDBC/BI al conectar. Si la 470
> está afectada, **no se puede esquivar subiendo de versión** (el operador 25.3 sólo
> tiene 451/455/470) y la salida es que la cara responda un `system` vacío en vez de
> propagar el error. **Medirlo es F2·a; arreglarlo, si hace falta, es F2·b.**

### F2·b — Cerrar la fuga de listado *(antes de que exista el 2º inquilino)*

Las dos mitades de **C3** y **C2**, que hoy no se ven porque hay un solo workspace:

1. **`listTables` filtrado por pertenencia**, no por namespace. Es la consulta por lote
   que el código deja escrita como pendiente. Con 92 datasets es una consulta trivial.
2. **Un gate de multi-tenencia con DOS workspaces de prueba**: crear un segundo
   workspace, un dataset en cada uno, y comprobar que **A no ve la tabla de B** ni en
   `SHOW TABLES` ni en `information_schema`. **Sin este gate, C3 se declara cerrado sin
   prueba** — y es literalmente el control negativo que este repo lleva exigiendo desde
   P1.

> **Por qué va aquí y no «cuando haga falta»:** hoy este gate se monta en una tarde
> porque el segundo workspace es de mentira. En cuanto el segundo workspace sea un
> cliente, la misma comprobación se convierte en una auditoría con datos reales.

### F2·c — El modelo nuevo, por canary *(la migración de C1/C2/C6/C7)*

La forma decidida en §3, encendida **por workspace** y sin migrar nada retroactivamente
— con el mecanismo de canary que N·1 ya construyó y dejó inerte. **Y el destino ya
existe**: los 8 `tenant_warehouses` están en `active` y vacíos.

1. ~~Crear los warehouses de entorno~~ ✅ **YA HECHO** — `carbon-<env>-w-<ws>`, 8 activos.
   Lo que falta es **usarlos**: es **P5** del plan de storage-tenancy, y entra aquí.
2. **Encender N·1 con la forma REDISEÑADA `s_<schema_id>`** (H1), no `{env}.w_{workspace}`:
   el entorno y el inquilino ya viven en el warehouse, y repetirlos anidaría el namespace
   otra vez. Cambio de una función.
3. **Apuntar el nacimiento de la tabla al warehouse del inquilino** —
   `tenantWarehouseNameForDataset()` ya existe y ya devuelve el nombre correcto.
4. **Las tablas nuevas nacen en el modelo nuevo. Las 92 viejas se quedan donde están** y
   se resuelven por su pin, que es justo para lo que `resolveWriteNamespace` existe.
5. **Backfill de las tablas existentes** cuando el modelo nuevo lleve N días sirviendo.

> ### ✅ `[confirmar]` **CERRADO (2026-08-06): son BYTES, no metadata**
>
> Era la incógnita que decidía si P5 son minutos u horas. **Medido contra Lakekeeper con
> un experimento que no tocó ninguna tabla real** — un `register` con una
> `metadata-location` *falsa pero bien formada*, para que el **tipo de error** fuera la
> respuesta:
>
> | Experimento | Respuesta de Lakekeeper |
> |---|---|
> | register **cross-warehouse** (location del compartido → warehouse del inquilino) | **`InvalidLocation` 400** — *«Provided location `s3://lakehouse/warehouse/019f21ae-…` is not a valid sublocation of the storage profile `s3://lakehouse/test/w_7b500f4d…`»* |
> | ⭐ **control positivo:** la MISMA location falsa en su **propio** warehouse | **`NotFound`** — *«IO error … head operation: NotFound»* |
>
> **Los dos errores son distintos, y eso es lo que hace concluyente la medida:** en el
> primero Lakekeeper rechaza **por prefijo, antes de leer nada**; en el segundo sí va a
> por el fichero. ⇒ **Lakekeeper valida que toda `location` sea sublocación del
> `storage-profile` del warehouse.**
>
> #### Lo que implica para P5
>
> - ❌ **No se puede re-registrar in-place.** Mover una tabla entre warehouses **exige
>   copiar los ficheros** al nuevo `key-prefix` y registrar allí.
> - ✅ **Y es una buena noticia de seguridad, no sólo una restricción:** es exactamente
>   lo que impide que una tabla del inquilino A apunte a bytes del prefijo de B. El
>   aislamiento del *pool* **se aplica en el catálogo**, no sólo por convención de
>   nombres. Si esto se pudiera saltar, el modelo de tenencia sería decorativo.
> - 📦 **El coste, medido: 86 tablas · 15.241 filas · ~54 MB.** Copiar eso es trivial —
>   la restricción encarece P5 de *«un `UPDATE`»* a *«un `cp` y un register»*, no a una
>   ventana de parada.
>
> #### Y una consecuencia de diseño que conviene ver
>
> La ubicación física **ya es opaca por tabla**:
> `s3://lakehouse/warehouse/019f21ae-2289-72d0-85f8-618bafd61207/` — un UUID, **no** un
> path derivado del namespace. ⇒ **el namespace y la ubicación ya están desacoplados en
> el eje que importa**; lo único que ata la tabla a un warehouse es su **prefijo raíz**.
> Es lo que hace que P5 sea una copia mecánica y no una reescritura de rutas.

> **Aquí es donde se cobra la ventana de §0.** Con un inquilino con datos, el canary es
> el 100 % de la plataforma y el backfill son 92 tablas. Es el momento más barato que va
> a existir — y el destino lleva meses esperando vacío.

### F2·d — Retirar `nested-namespace-enabled`

Cuando no quede ningún namespace con punto, el flag se quita y **C7 deja de poder
morder**. Es el indicador de que la migración terminó: mientras el flag haga falta, no ha
terminado.

---

## 5 · Lo que este approach NO hace

- **No mueve el CAS.** Sigue siendo de Lakekeeper, siempre. Nada de aquí lo roza.
- **No decide la autorización por fila.** Eso es F4/OPA, y su modelo de confianza ya está
  escrito y acotado en el runbook (*compute enforces permissions*, una capa y no dos).
- **No toca `ds_<uuid>`.** El nombre de tabla ya es opaco, estable y correcto.
- **No retira Junction.** Sigue resolviendo identidad, binding, frescura, linaje y
  escritura. Lo que cambia —y ya lo dice el §0 del runbook— es que deja de ser el único
  sitio donde se dice que no.
- **No promete aislamiento de dos capas.** Con la identidad del usuario final sin
  propagar al catálogo ([trino#27917](https://github.com/trinodb/trino/issues/27917),
  abierto), lo que hay es una capa buena. Decir otra cosa sería el error que este repo
  lleva corrigiendo desde el principio.

---

## 6 · Las decisiones que este documento NO puede tomar solo

1. **¿Se acepta `warehouse = entorno` y `namespace = inquilino` (§3)?** Es la decisión
   portante. Implica dos warehouses en Lakekeeper y un namespace plano.
2. **¿Un solo `TrinoCatalog` compartido, con el aislamiento en la cara + OPA?** Es
   apartarse explícitamente del *«un catálogo por inquilino»* que hoy dicen el runbook y
   el approach de sustrato — y la razón es C5, que está documentada por Trino.
3. **¿F2·c entra antes o después de F3/F4?** Argumento para antes: cuesta 92 tablas y un
   inquilino. Argumento para después: F2·a ya desbloquea el valor y F2·c es una
   migración, no una capacidad nueva.

---

*Cruza con: [index-frontier.md](index-frontier.md) (el diseño de Index) ·
[index-n0-n2-approach.md](index-n0-n2-approach.md) (N·0/N·1, de donde sale el namespace
opaco) · [trino-substrate-approach.md](trino-substrate-approach.md) (la topología) ·
[junction.md](junction.md) · [../runbooks/trino-absorcion.md](../runbooks/trino-absorcion.md) (el cómo).*
