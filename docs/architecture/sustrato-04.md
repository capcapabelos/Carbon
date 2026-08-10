# Sustrato · 04 — la arquitectura entera, de una pieza

> **Fecha de la medición: 2026-08-10 (noche).** Sucede a
> [`sustrato-03.md`](sustrato-03.md) (08-10, mañana), [`sustrato-02.md`](sustrato-02.md)
> (08-09) y [`sustrato-01.md`](sustrato-01.md) (08-08), que **se conservan sin editar**:
> la gracia de numerarlos es poder ver qué era verdad en qué momento.
>
> **Regla, la de siempre: cada hecho lleva el comando que lo demuestra.** Lo que no lo
> lleva va marcado como pendiente (§10) u opinión (§11).
>
> **Manda sobre cualquier approach o runbook donde discrepen.**
>
> ---
>
> **⭐ Lo que cambió desde el 03, en cuatro líneas:**
> 1. 🏁 **El camino de escritura del SQL Editor está COMPLETO** — lee, escribe firmado
>    y **reconciliable**, crea tablas y CTAS, y un reintento no escribe dos veces.
> 2. 🏁 **La cola del ledger está a CERO** (eran 21), y lo incerrable se cerró con
>    **evidencia forense**, no con un supuesto.
> 3. ⭐⭐⭐ **Cambio de paradigma identificado**: contra Furnace y Rubix, el hueco no es
>    de funcionalidad — es que **tratamos el SQL como texto**. Ver
>    [`mapa-computo.md`](mapa-computo.md), que es donde vive esta parte.
> 4. ⭐ **Las prioridades están ordenadas por DAÑO**, no por vistosidad (§11).

---

## 1 · Qué estamos construyendo, en un párrafo

> **El cliente compra CONTEXTO, no velocidad.** Para velocidad están Databricks y
> Snowflake. Nuestro producto es **conocimiento consumible por agentes**, y el
> lakehouse es el sustrato que lo hace posible, no el producto.

De ahí salen las tres decisiones que ordenan todo lo demás:

1. **La cintura estrecha es el CATÁLOGO, no un motor.** El estándar no es «rápido», es
   «gobernado y PROYECTABLE».
2. **El cómputo es PLURAL y desechable.** Los motores entran y salen por un registro;
   ninguno es la arquitectura. ⭐ **Confirmado por la referencia**: es exactamente lo
   que hace Foundry (Polars por defecto, Spark *«sólo cuando el dato excede un nodo»*).
3. **La gobernanza emana del catálogo** y el grafo la heredará por relación.

---

## 2 · El mapa, de arriba abajo

```
   ┌──────────────────────── SUPERFICIES ────────────────────────┐
   │  SQL Editor · dashboards · pipelines · notebooks · ontología │
   └───────────────────────────┬─────────────────────────────────┘
                               │
                    ⭐ JUNCTION — LA PUERTA (lib/compute)
                  loadItemForConsumption  ·  runQuery
                    (nuestro Furnace — ver §7·bis)
                               │
              ┌────────────────┴────────────────┐
              │                                 │
     REGISTRY DE MOTORES              LA CARA  /api/iceberg
     spark · duckdb · karma           (Iceberg REST gobernado)
     mlrunner · pg                              │
              │                                 │
              └────────────────┬────────────────┘
                               │
        ┌──────────────────────┴───────────────────────┐
        │  CINTURA ESTRECHA:  Iceberg + Lakekeeper     │
        └──────────────────────┬───────────────────────┘
                               │
                     Cloudflare R2 (Parquet)
```

Y en paralelo, **el plano de control**: PostgreSQL (**Index**) + OpenFGA + Keycloak.

⇒ El recorrido completo, salto a salto, está en
[`mapa-computo.md` §1](mapa-computo.md).

---

## 3 · La cintura estrecha — Iceberg + Lakekeeper

**Un único punto por el que pasa todo lo que es dato.** No es un motor: es un
**formato** (Apache Iceberg) y un **catálogo** (Lakekeeper, Iceberg REST).

| | |
|---|---|
| Catálogo | **Lakekeeper**, `type=rest`, en Railway |
| Formato | Apache Iceberg (metadata.json + manifiestos + Parquet) |
| Almacenamiento | **Cloudflare R2**, bucket `lakehouse`, WEUR |
| Warehouses | **9** (1 compartido + 8 por inquilino, éstos **vacíos**) |

**Por qué esto y no un motor:** un motor que aplica política sólo la aplica **a sí
mismo**. Con la política en el catálogo vale para Spark, DuckDB, PyIceberg y lo que
venga — lo que la industria llama *catalog-centric*.

⚠️ **Y lo que Iceberg NO da:** seguridad de fila y columna. Lakekeeper+OpenFGA llega
**hasta tabla**.

---

## 4 · Las dos puertas

### 4·1 · Junction — la puerta del PRODUCTO

`lib/compute/junction.ts`. **Una puerta, dos entradas** (`loadItemForConsumption` para
identidad lógica, `runQuery` para SQL de usuario). Resuelve catálogo lógico → binding
físico → **valida la tenencia TABLA POR TABLA** → construye el `GovernanceContext` →
**elige motor** → despacha.

⭐ La elección de motor es **política de la puerta**, en una función con nombre:
`elegirMotorDeLectura(esWrite)` → hoy **spark siempre, o lanza**.

⛔ **Sin `try { spark } catch { duckdb }`**, y sin degradación declarada. La lección de
§12·9: *un fallback silencioso no causa el fallo, impide leerlo*.

⭐ **W4 le añadió un tercer camino**: `CREATE TABLE` sale **sin `writeTarget`** (su
destino no existe todavía) y **sin plan de tablas** (no tiene `FROM`).

### 4·2 · La cara — la puerta de los MOTORES

`app/api/iceberg/v1/[...path]`. Un **Iceberg REST catalog gobernado**. Hace **siete**
cosas que un catálogo normal no (las dos últimas son de hoy):

1. **Autoriza por inquilino** y niega si la tabla contradice el prefijo declarado.
2. **Acuña la credencial** acotada a esa tabla.
3. **Filtra** los listados a lo que es del inquilino.
4. **Resuelve nombres lógicos** — `diets` ↔ `ds_<uuid>`, en las dos direcciones.
5. **Firma el commit** — `carbon.operation-id` + `carbon.principal` en el summary.
6. ⭐ **Firma con el ID DEL LEDGER** — busca la operación en vuelo y usa **su** id, que
   es lo que hace la escritura *reconciliable* (W3·c).
7. ⭐ **MATERIALIZA las tablas nuevas** — al recibir `createTable` da de alta el dataset
   en Index **con el esquema del body** y reenvía como `ds_<uuid>` (W4·2).

⭐ **Las cuatro últimas comparten un porqué:** son cosas que **el motor no puede hacer**
y que, hechas aquí, **valen para todos los motores a la vez**. Cada vez que aparece algo
así, la respuesta ha sido la misma: baja al catálogo.

⚠️ Y una que aprendió hoy: **«no está» ≠ «no puedes»**. `unknown-table` devuelve **404
`NoSuchTableException`**, no 403 — sin eso, un `CREATE TABLE` moría invisible en el
`loadTable` previo.

---

## 5 · Gobernanza — quién puede qué

| | Qué gobierna | Dónde |
|---|---|---|
| ⭐ **Index** (PostgreSQL) | privilegios · procedencia · `access_events` · **el ledger** | Railway |
| **OpenFGA** | autorización de Lakekeeper (ReBAC) | Railway · ⚠️ **inerte** (`allowall`) |
| **Keycloak** | identidad de los servicios | Railway |

### ⚠️ DOS caminos, DOS aplicadores

| Camino | Quién aplica |
|---|---|
| **por la cara** (Spark) | **Index** |
| **directo a Lakekeeper** (`warehouse-writer`, duck-server) | OpenFGA |

### Los principals

| Principal | Puede |
|---|---|
| `lakekeeper-spark` | leer. ⛔ **NO escribe, y es un GATE** (S2/S4 lo usan de control negativo) |
| ⭐ `lakekeeper-spark-editor` | leer · escribir datos · **CREAR tablas** (desde W4). ⛔ **NO `TABLE_DROP`** |
| `lakekeeper-spark-etl` | `CATALOG_MANAGE_CONTENT` |
| `lakekeeper-spark-maintenance` | compactar. ⛔ no suelta |
| `lakekeeper-warehouse-writer` | la ingesta |
| `lakekeeper-operator` | administrar y repartir permisos |

⭐ **`TABLE_CREATE` entró en el editor con W4, y el porqué es el mismo que lo negaba:**
D2 lo prohibía porque *«abriría un segundo camino de creación que se saltaría el
registro»*. Con la cara materializando, **no hay segundo camino: hay uno que empieza en
Index**. El privilegio dejó de ser la política y pasó a ser el **conducto**.

⛔ **`TABLE_DROP` sigue fuera, y no es simetría:** crear de más deja una tabla que sobra
—contable y borrable—; soltar de menos no deja nada.

### ⚠️ El límite de la gobernanza de USUARIO, medido hoy

```
grants por principal_kind:   360 × service      usuarios con grants: 0
```

**`principal_grants` sólo está poblado para servicios.** ⇒ La autorización efectiva de
un usuario es **la pertenencia al workspace**, que es lo que la puerta aplica para leer,
escribir y crear. El modelo soporta `kind:'user'`; la capa no existe. **Es el Horizonte
2, no una fase de W.** Se dice en vez de fingir una granularidad que no hay.

### Censo del plano de control

```
datasets 109 · schemas 14 · catalogs 9 · workspaces 8 · principal_grants 360
dataset_transactions where status='open'  →  0
```

---

## 6 · Almacenamiento y credenciales

**Cloudflare R2**, bucket `lakehouse`. El perímetro es explícito — quién toca R2:
`warehouse-writer` RW · `duck-server` RO · **Lakekeeper** (el 4º sitio que se olvida y
rompe toda escritura) · `ml-runner` ninguno.

⭐ **Vending, no llaves estáticas**: STS 900 s, acotado, con control negativo (leer su
prefijo PERMITE · leer otro inquilino DENIEGA · escribir otro DENIEGA).

---

## 7 · Cómputo — plural, y detrás de la cintura

| Motor | Papel | Estado |
|---|---|---|
| ⭐ **spark** | ingesta, ETL, ML, notebooks **y el SQL Editor entero** | 🏁 sirve lectura, DML, DDL y CTAS |
| **duckdb** | ~~el DML del editor~~ | vivo como servicio; **Junction ya no lo elige para nada** |
| **karma** | motor propio (Rust), sólo lectura | desplegado, inerte |
| **mlrunner** · **pg** | no hablan SQL de usuario / legacy | vivos |
| ~~trino~~ | **demolido 2026-08-09** | fuera |

⭐ `available` es un eje **separado** de `sql`/`read`: un motor no desplegado **no puede
mentir sobre sí mismo**.

### Spark, y por qué hace falta un puente

Spark Connect **no tiene cliente Node**. La pieza que lo une es el puente: HTTP entra,
gRPC sale. Y el número que manda sobre su diseño:

```
primera query 5.832 ms  ·  p50 en caliente 125 ms  ·  47×
```

Por eso es un servicio **con estado** cuyo trabajo real es *sostener sesiones calientes*
(una por inquilino, LRU 8, inactividad 30 min). ⚠️ Y de ahí el límite: **no escala en
horizontal sin afinidad de sesión**. Hoy, 1 réplica.

---

## 7·bis · ⭐⭐⭐ EL CAMBIO DE PARADIGMA — dónde estamos frente a Furnace y Rubix

> **Esta sección es un índice.** El análisis completo, con las citas y la comparación,
> está en **[`mapa-computo.md`](mapa-computo.md)** — y es el documento que hay que leer
> antes de decidir nada de cómputo.

**Junction es el Furnace de Carbon**, y la equivalencia es **correcta en la intención y
falsa en el mecanismo**:

| | Furnace | Junction |
|---|---|---|
| Una puerta, motores plurales, formato común | ✅ | ✅ (y el gobierno es **más fuerte**) |
| **Parseo y planificación** | ⭐ unificados y **agnósticos de motor** (Calcite → AST) | ⛔ **no hay**: se manipula TEXTO con regex |
| **Dialecto** | uno solo; el motor recibe un plan | ⛔ el del motor ⇒ *common syntax* no existe |

⭐⭐ **Y eso explica de golpe los seis fallos de dialecto de esta semana** —`WITH …
CREATE TABLE`, el destino cualificado dos veces, el CTE capturando un `DELETE`, el `^`
que no veía el prólogo, las 2 divergencias silenciosas, `INSERT … SELECT` fuera—: **no
eran independientes, eran el mismo, seis veces.**

⇒ **No falta un parser: hay uno malo, en diez sitios.** Y el repo **ya sabe la
respuesta** — `catalog-sql/grammar.ts` (M3) llevó la gramática de *catálogo* a datos
*«sustituyendo la cadena de 10 regex»*. El camino de **datos** sigue en regex. La
dirección no hay que inventarla: **hay que terminarla.**

**Y el sustrato frente a Rubix** (*«K8s endurecido, HA, nodos que no viven más de 48 h,
cada carga aislada, cada interacción autenticada y registrada»*):

```
los CUATRO pods —driver, 2 executors y el puente— EN EL MISMO NODO
   4 vCPU · 16 GB · europe-west1-b · sin política de ciclo
```

⇒ **No tenemos una malla: tenemos un nodo con cuatro pods.** Sirve el editor entero, y
está bien para donde estamos — pero conviene no confundirse al planificar.

---

## 8 · Dónde corre cada cosa

| Plano | Dónde | Qué |
|---|---|---|
| **Aplicación** | **Vercel** | Next.js · `app.paladio.io` · la cara `/api/iceberg` |
| **Cómputo** | **GKE** `trino-compute-clone` (europe-west1) | Spark 4.1.2 + `SparkConnectServer` + el puente |
| **Servicios** | **Railway** | Lakekeeper · Keycloak · OpenFGA · Postgres · duck-server · ml-runner · warehouse-writer · karma · Jupyter |
| **Datos** | **Cloudflare R2** | Parquet + metadata Iceberg |

⛔ **El techo real es la cuota: `CPUS_ALL_REGIONS = 12`**, y la subida fue **denegada**
(cuenta de trial), igual que Spot (`PREEMPTIBLE_CPUS = 0`).

### ⭐ Apagar y encender el cómputo es MODO DE OPERACIÓN NORMAL

**«Spark no sirve» es casi siempre «Spark está apagado»**. Se comprueba PRIMERO:

```bash
kubectl -n spark get pods                 # vacío = apagado, no averiado
kubectl -n spark patch sparkconnectserver carbon-connect --type=merge \
  -p '{"spec":{"clusterOperation":{"stopped":false}}}'
kubectl -n spark scale deploy/spark-bridge --replicas=1
```

Medido: Spark + 2 executors listos en ~30 s; el puente en ~2 min.

---

## 9 · Lo que está PROBADO — con su gate

Los del 03 siguen vigentes (Spark arranca · lee por la cara · la autorización vive en el
catálogo · vending acotado · latencia del puente · 8/8 de aislamiento · catálogo por
sesión · dialecto derivado 16/25 · B8 la sesión sobrevive a su token · W0 · W1 · W2).
**Lo añadido hoy:**

| | Qué se probó | Evidencia |
|---|---|---|
| 🏁 | ⭐ **W3·a·0 · la escritura, arreglada** | `UPDATE` pasa de `ParseException` a publicar snapshot · el destino se cualifica al dialecto **del motor**, no al de DuckDB |
| 🏁 | ⭐ **W3·a · el ledger dice la verdad** | `engine` derivado · `snapshot_attribution: 'none'` para el no-op · el diagnóstico de `unverifiable` distingue sus tres causas |
| 🏁 | ⭐⭐⭐ **W3·b · el camino del PRODUCTO escribe** | `w3-b-gate-puerta-escribe.ts` salida **0** — y es **el primer gate que ejerce `runQuery`**: el de W2 medía puente→Spark→cara y se saltaba la puerta |
| 🏁 | ⭐⭐⭐ **W3·c · la escritura es RECONCILIABLE** | `w3-c-gate-atribucion.ts` salida **0**: `landed=true` · un uuid inventado **no** aterriza · **`ratify` → `committed`** |
| 🏁 | ⭐⭐ **W3·d · un reintento no escribe dos veces** | `w3-d-gate-idempotencia.ts` salida **0** con **cuatro** negativos |
| 🏁 | ⭐⭐ **W5 · la cola del ledger a CERO** | 21 → **0**. Las 12 incerrables por `ratify` se cerraron con **evidencia forense** —cero snapshots en la ventana— **y la prueba escrita en el asiento** |
| 🏁 | ⭐⭐⭐ **W4 · el editor CREA TABLAS, CTAS incluido** | `w4-gate-create-table.ts` salida **0**, 7 comprobaciones · dataset en Index **con `project_id=NULL`** + tabla física + el nombre lógico resuelve · dos negativos |

### ⚠️ Y lo que estos gates siguen sin cubrir

- **Ninguna suite ejecuta `runQuery` en modo LECTURA de extremo a extremo.** Sigue
  abierto desde el 03.
- **El corpus de ESCRITURA nunca se midió.** Es el hueco más caro (§10).
- **La ruta HTTP del editor** (`/api/sql-editor/execute`) no se puede medir desde un
  script: va detrás de Clerk, que responde **404** —no 401— a quien no tiene sesión.

---

## 10 · Lo que está abierto

### Bloqueantes de producto

| | |
|---|---|
| ⚠️⚠️ **El dialecto de ESCRITURA** | **nunca medido.** El DML pasó de DuckDB SQL a Spark SQL sin ejercer un corpus. ⭐ Es el único punto donde un fallo **corrompe el dato y nadie mira** |
| ⚠️ **ANSI de Spark 4** | activo (`spark.sql.ansi.enabled=true`); el corpus **no lo cubre** |
| **`rowsAffected` siempre 0** | Spark no reporta filas afectadas en un DML por SQL. El arreglo honesto es **`null` → «—»**, no inventar el número |
| **B7 · mantenimiento Iceberg** | ⚠️ **144 tablas sin compaction ni expiración.** No llega con la escala: **llega con el tiempo** |
| **B3 · resultados grandes** | todo va INLINE. Falta `EXTERNAL_LINKS` |
| **Time travel en SQL** | los snapshots **ya están**; falta exponerlos. Lo más barato de la lista |
| **Vistas materializadas** | no existen |
| **`INSERT … SELECT`** | fuera de los verbos. ⭐ Ya **no es imposibilidad**: W4·4 demostró que la puerta sabe resolver una fuente |

### Deuda de sustrato

| | |
|---|---|
| ⚠️ **Deriva Index ↔ físico** | **144 físicas · 109 datasets · 89 casan · 67 HUÉRFANAS · 20 FANTASMAS.** De las huérfanas, 24 están en namespaces LEGACY (`datasets`, `bench`, `test.*`). ⚠️ **Y los gates de W4 son una fuente activa**: cada corrida deja una (el editor no puede `DROP`, a propósito). Qué hacer con ellas —adoptar o borrar— **es decisión del owner** |
| ⚠️ **Secretos por rotar** | `BRIDGE_JWT_SECRET` es **simétrico**, y desde W4 ese conducto **también crea tablas** |
| ⚠️ **El puente no escala en horizontal** | sesiones en proceso, 1 réplica |
| ⚠️ **OpenFGA inerte** | `AUTHZ_BACKEND` sigue en `allowall` |
| ⚠️ **Sin gobernanza por USUARIO** | 360 grants, **todos de servicio** |
| ⚠️ **Clientes de Keycloak a mano** | no están como código |
| ⚠️ **Nombres de un motor demolido** | el cluster se llama `trino-compute-clone` |
| ⚠️ **La VM de OpenMetadata** | sigue en pie, y **perfila vía Trino**, que ya no existe |

---

## 11 · ⭐ Las prioridades — por DAÑO, no por vistosidad

> El desarrollo completo, con su porqué, está en
> [`mapa-computo.md` §7](mapa-computo.md).

```
P0 · lo que YA cobra intereses
     1. corpus de ESCRITURA + ANSI   ← corrompe el dato sin que nadie mire.
                                       Y BLOQUEA la pluralidad de motores
     2. rowsAffected honesto         ← horas de trabajo, se ve cada día
     3. mantenimiento Iceberg (B7)   ← llega con el TIEMPO, no con la escala

P1 · el cambio de punto de vista
     4. consolidar el parseo del camino de DATOS  (terminar lo que M3 empezó)
     5. elegir motor por TAMAÑO      ← depende de P0·1

P2 · producto que aún no existe
     6. EXTERNAL_LINKS · time travel en SQL · vistas materializadas · Iceberg v3

P3 · sustrato  ⛔ TODO bajo el techo de CPUS_ALL_REGIONS = 12 (subida DENEGADA)
     7. malla real · un solo sitio de ejecución · rotar el secreto simétrico
```

⚠️ **Y lo que NO está en ninguna prioridad, a propósito:** «expandir Spark a toda la
plataforma». La investigación dice lo contrario — Foundry pone Polars/DuckDB por defecto
y Spark *«sólo cuando el dato excede un nodo»*. Lo que se expande es **la malla** (P3) y
**la puerta** (P1): que es lo que Rubix y Furnace son, cada uno en su capa.

### Los horizontes, más allá

- **Horizonte 2 · la gobernanza efectiva** — encender OpenFGA y decidir fila/columna.
  Y la capa de usuario, que hoy **no existe**.
- **Horizonte 3 · la proyección ontológica** — CQRS a nivel de datos: el catálogo es el
  SoT de escritura, el grafo un **read-model proyectado**. La cuña frente a Stardog es
  que **nuestro catálogo es NATIVO**: ellos importan metadata, nosotros heredamos.
- **Horizonte 4 · los agentes** — **el agente NUNCA ve las tablas.** Consume el grafo
  proyectado. Ése es el producto: *Agentic Data Cloud*.

---

## 12 · Las reglas que la práctica dejó

Las 17 del 03 siguen vigentes. **Lo que añadió esta jornada:**

18. ⭐⭐⭐ **Cada cambio de motor deja atrás piezas que asumían el anterior — y no las
    caza ni el compilador ni los tests.** Se repitió **tres veces** el mismo día: el
    literal `engine:'duckdb'` del ledger, el alias `'lake'` de la cualificación, y el
    ancla `^` que no veía el prólogo. ⇒ Al cambiar de motor, **buscar los literales del
    viejo** (`grep 'duckdb'`, `grep "'lake'"`) es parte del cambio, no una limpieza.
19. ⭐⭐⭐ **Un gate que mide con «lo que le venía bien» no mide el sistema.** Todos los
    gates de escritura pasaban el nombre **pelado** (`ds.name`); un usuario escribe
    `UPDATE main.default.diets`. La regresión llegó a producción por esa diferencia. Es
    §12·2 llevada al extremo: **la sonda tiene que usar el vocabulario del usuario, no
    el que le resulta cómodo.**
20. ⭐⭐ **Un censo que ve una parte no cuenta de menos: cuenta MAL.** Dos veces:
    `listNamespaces` sin `?parent=` devuelve **sólo el primer nivel** (23 de 144 tablas,
    y declaró fantasma una tabla viva), y medir *por la cara* subcuenta **porque filtra
    al inquilino a propósito**. Para censar: al catálogo directo y **recorrer el árbol**.
21. ⭐⭐ **Antes de construir un mecanismo, buscar si el repo ya lo tiene.** La
    idempotencia del DML no se construyó: **ya existía** (`lib/sdk/idempotency.ts`, el
    contrato de Stripe completo). Montar el segundo habría sido *dos sitios donde decidir
    lo mismo*.
22. ⭐⭐ **Un `aborted` sin su prueba al lado es lo que la regla prohíbe; con la prueba,
    es reconciliación.** Las 12 transacciones que `ratify` no podía cerrar se cerraron
    demostrando algo **más fuerte** que lo que se buscaba: *«la tabla no publicó un solo
    snapshot en toda la ventana»*. ⇒ Cuando la pregunta no tiene respuesta, **buscar otra
    pregunta que sí la tenga** — y escribir la evidencia en el propio asiento.
23. ⭐ **La idempotencia sólo funciona si la clave la pone quien sabe que dos peticiones
    son la misma operación**, y ése es el cliente. Una clave nueva por ejecución
    —el primer intento— **no deduplica nada**. Y **sólo se cachea el éxito**: cachear un
    fallo vuelve permanente un error transitorio.
24. ⭐ **Una migración se auto-verifica, y con su negativo.** `DROP CONSTRAINT IF EXISTS`
    sobre un nombre que no casa no falla y no hace nada. Se comprueba el **estado**: que
    lo nuevo pasa **y que lo inválido sigue rechazado**.
25. ⭐⭐⭐ **El fallo estructural de esta semana fue tratar el SQL como TEXTO.** Seis
    bugs distintos, una sola causa. ⇒ Cuando varios fallos comparten forma, **no son
    varios fallos**.

---

## 13 · Los documentos que importan

| Doc | Para qué |
|---|---|
| ⭐ **este** | la foto completa. Manda sobre todo lo demás |
| ⭐⭐ [`mapa-computo.md`](mapa-computo.md) | **el cambio de paradigma**: el pipeline entero, Furnace, Rubix, la paridad y las prioridades. **Leer antes de decidir nada de cómputo** |
| [`w-write-path-approach.md`](w-write-path-approach.md) | el camino de escritura W0-W5 |
| [`w3-ledger-idempotencia.md`](w3-ledger-idempotencia.md) | W3 y W5 · el censo del ledger y la reconciliación forense |
| [`w4-create-table.md`](w4-create-table.md) | W4 · el `CREATE TABLE` y la materialización por la cara |
| [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md) | el puente · ⚠️ §B4 **sustituido** |
| [`sustrato-03.md`](sustrato-03.md) · [`02`](sustrato-02.md) · [`01`](sustrato-01.md) | congelados |
| [`platform-thesis.md`](platform-thesis.md) | el norte: el cliente compra contexto |
| ⚠️ [`federated-catalog-wedge.md`](federated-catalog-wedge.md) | **se queda sin caso**: la federación salió con Trino |

### Los gates que se corren, y contra qué

```bash
npx dotenv -e .env.local -- npx tsx scripts/governance/w3-b-gate-puerta-escribe.ts   # ¿escribe el camino del producto?
npx dotenv -e .env.local -- npx tsx scripts/governance/w3-c-gate-atribucion.ts       # ¿es reconciliable?
npx dotenv -e .env.local -- npx tsx scripts/governance/w3-d-gate-idempotencia.ts     # ¿deduplica un reintento?
npx dotenv -e .env.local -- npx tsx scripts/governance/w4-gate-create-table.ts       # ¿se puede crear una tabla?
npx dotenv -e .env.local -- npx tsx scripts/governance/w4-0-gate-no-esta.ts          # 200 / 404 / 403
npx dotenv -e .env.local -- npx tsx scripts/governance/w5-0-reconocimiento.ts        # la cola del ledger
npx dotenv -e .env.local -- npx tsx scripts/governance/w5-c-censo-deriva.ts          # Index ↔ físico
npx dotenv -e .env.local -- npx tsx scripts/governance/s5-0-principals-gate.ts       # la forma de cada principal
npx tsx scripts/bridge/b6-gate-motor.ts <origen>                                     # ¿qué motor sirve?
```
