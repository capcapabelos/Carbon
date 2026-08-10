# Sustrato · 02 — Trino fuera, Spark dentro

> **Fecha de la medición: 2026-08-09.** Sucede a
> [`sustrato-01.md`](sustrato-01.md) (2026-08-08), que **se conserva sin editar**:
> la gracia de numerarlos es poder ver qué era verdad en qué momento.
>
> Misma regla que el anterior: **cada hecho lleva el comando que lo demuestra**.
> Lo que no lo lleva está marcado como opinión (§9) o como pendiente (§8).
>
> **Manda sobre cualquier approach o runbook donde discrepen.**

---

## 1 · La decisión que cambia el sustrato

**2026-08-09, decisión del owner:**

> *La federación nativa de Trino no se va a usar — la arquitectura es **full copy**.
> Se prescinde de Trino por completo y se absorbe **Spark** como motor distribuido
> principal de la plataforma.*

Dos consecuencias que no son opinables:

- **El punto de aplicación de la autorización baja al catálogo** (Lakekeeper →
  OpenFGA). Deja de haber un motor que aplique política.
- **El warehouse por inquilino recupera atractivo**, porque un job de Spark es por
  inquilino y el aislamiento se puede hacer a nivel de job.

⚠️ Y una que sí conviene decir en voz alta: [`federated-catalog-wedge.md`](federated-catalog-wedge.md)
sostiene que **la cuña del producto es la federación** — *«el dolor es la
disgregación, no la lentitud»*, con `Iceberg ⋈ tpch` verificado en vivo. **Con la
federación fuera, ese documento se queda sin caso.** O se retira el claim, o se
retira la premisa; dejarlo implícito es cómo nacen los docs rancios que
`sustrato-01` §7 existe para cazar.

---

## 2 · ⭐ El hallazgo que redujo la demolición a la mitad

```rego
# infra/gke/opa-bridge/lakekeeper_check.rego
POST /management/v1/action/batch-check   →  Lakekeeper → OpenFGA
```

**El bridge de OPA no contenía política: la traducía.** Era un adaptador de las
llamadas de autorización de Trino a la API de Lakekeeper.

⇒ **Quitar Trino quitó el traductor, no la política.** OpenFGA queda íntegro —398
tuplas, 9 warehouses, modelo v4.0— y **gana importancia**, porque ahora es el
único sitio donde se aplica.

Sin esta comprobación, la lectura razonable de «las siete fases quedan
deprecadas» habría tirado F4 entera.

---

## 3 · Lo que se demolió

```bash
kubectl delete httproute trino-route -n trino
kubectl delete healthcheckpolicy trino-healthcheck -n trino
kubectl delete svc trino-gateway-backend -n trino
kubectl delete trinocatalog carbon tpch -n trino
kubectl delete trinocluster carbon -n trino
kubectl delete deploy trino-operator-deployment -n stackable-operators
kubectl delete deploy opa-bridge -n trino
kubectl delete cm,secret,pvc … -n trino
kubectl delete crd trinoclusters.trino.stackable.tech trinocatalogs.trino.stackable.tech
helm uninstall trino-operator -n stackable-operators
```

| Recurso | Cantidad |
|---|---|
| `TrinoCluster` · `TrinoCatalog` | 1 · 2 |
| StatefulSets · Services | 2 · 7 |
| `opa-bridge` (Deployment + Service) | 1 · 1 |
| ConfigMaps · Secrets · PVCs | 8 · 6 · 5 |
| `HTTPRoute` · `HealthCheckPolicy` | 1 · 1 |
| Operador `trino` + sus 2 CRDs | 1 · 2 |

**Estado final:** el namespace `trino` queda vacío. **1 nodo** en el cluster.

### ⚠️ La trampa del orden

Al borrar los CR **antes** que el operador, éste recreó el StatefulSet y los
Services **a los 0 segundos**: seguía reconciliando. Hay que **retirar el
operador primero** y limpiar los restos después. Vale igual para Spark el día que
toque.

---

## 4 · Lo que se conservó — y por qué no es «empezar de cero»

| Pieza | Por qué sobrevive |
|---|---|
| ⭐ **`Gateway` `136.69.107.171`** | es el LB **L7 global** con la **IP reservada** y el **certificado gestionado de Google Trust Services**. Borrarlo tira F6 entera y obliga a re-emitir el certificado. Spark lo reusa con otra `HTTPRoute` |
| ⭐ **`commons` · `secret` · `listener`** (26.7.0) | son **exactamente los tres que el operador de Spark exige**. Verificado como gate previo en `spark-operator.sh` |
| 8 CRDs de Stackable | `secretclasses`, `listenerclasses`, `listeners`, `podlisteners`, `s3buckets`, `s3connections`, `authenticationclasses`, `truststores` |
| 4 `SecretClass` | `cluster-internal`, `external-stable`, `external-unstable`, `carbon-behind-gateway` — de aquí sale el TLS interno de Spark |
| Cluster GKE, KMS, Cloud NAT, node pool con SA mínima, red privada | sustrato puro |
| **Keycloak realm `lakehouse`** | lo usa Lakekeeper. Mueren sólo los clientes `trino-users` / `trino-junction` |
| **OpenFGA + Lakekeeper** | §2 |
| El harness diferencial | `feature-probes.ts` · `equivalence.ts` · `f3-equivalence-harness.ts` — hay que **re-medir las 25 sondas contra Spark SQL** |

**Las siete fases no quedaron deprecadas: quedó deprecado su brazo de Trino.**

---

## 5 · El operador de Spark, medido

```bash
bash infra/gke/spark-operator.sh
```

```
spark-k8s-operator 26.7.0 · Running
CRDs:
   sparkapplications.spark.stackable.tech
   sparkapptemplates.spark.stackable.tech        ← plantilla de job reutilizable
   sparkconnectservers.spark.stackable.tech      ← sesión de larga vida
   sparkhistoryservers.spark.stackable.tech
ningún pod en Pending · 1 nodo
```

⚠️ **Cuidado al contar «pendientes» con `wc -l`**: `kubectl get … --no-headers`
imprime `No resources found` en stderr y la cuenta sale **1** cuando la respuesta
es **0**. Trivial y ya me engañó una vez en esta misma sesión.

### ⚠️ El repo de Helm NO es `stackable-stable`

```
helm search repo stackable-stable/commons-operator  →  máx 25.3.0
helm list -n stackable-operators                    →  commons 26.7.0
```

La 26.x se distribuye por **registro OCI**: `oci://oci.stackable.tech/sdp-charts/`.
Buscar en el repo equivocado hace concluir que *«el operador de Spark va por
detrás»*. No va.

### Versión de Spark, y lo que arrastra

| | |
|---|---|
| **26.7.0 trae Spark 4.1.2** | 3.5.x **retirado**; la 26.3 quitó 3.5.7 y 4.0.1 |
| **Spark Connect** | experimental en 25.7 → **soporte S3 de primera clase en 26.3** |
| ⚠️ Limitación documentada | **Spark Connect no se integra con el History Server** |
| `clusterOperation.stopped` | el CRD lo lleva ⇒ **la suspensión nativa que usábamos con Trino sirve igual** |

⭐ **`SparkConnectServer` cambia la conversación sobre el SQL Editor.** La objeción
era que Spark no sirve interactivo sin una sesión de larga vida — y resulta que
esa sesión es **un CRD de primera clase**, no una pieza que haya que inventar.

---

## 5·bis · El mapa de fases de la absorción

⚠️ **La absorción se mide por lo que el PRODUCTO usa, no por lo que el cluster
tiene.** Trino llegó a F7 —TLS, JWT, OPA, FTE, exposición— y `junction.ts:1534`
siguió cableado a DuckDB todo el tiempo. Un operador instalado no es un motor
absorbido.

| | Fase | Gate | Estado |
|---|---|---|---|
| **S0** | operador | CRDs presentes, nada en Pending | 🏁 |
| **S1** | **¿arranca Spark?** | `Pi is roughly 3.1421375710687856` · driver `Completed` | 🏁 |
| **S2** | **lee por la cara** | 5 gates, del `SHOW NAMESPACES` al `SELECT *` | 🏁 |
| **S3** | identidad propia | `lakekeeper-spark` con grants + cliente Keycloak | 🟡 mitad Index hecha |
| **S4** | **autorización** | ① `LECTURA_OK` · ② `DENEGADO` · ③ `LECTURA_OK` | 🏁 |
| **S5·0** | principals de escritura y mantenimiento | 3 principals · `maintenance` sin `TABLE_DROP` · cobertura 8/8 | 🏁 |
| **S5·1** | la escritura que firma | 🏁 **CERRADO 2026-08-09 noche** — §12. Eran DOS causas: la cara de prod sin `modify`, y `JSON.parse` destruyendo los snapshot-id de 64 bits | 🏁 |
| **S5·2-5** | mantenimiento | approach: [`s5-write-maintenance-approach.md`](s5-write-maintenance-approach.md) | ⬜ |
| **S6·0** | `SparkConnectServer` arriba | pod `1/1` + 2 executors | 🏁 |
| **S6·1** | conectividad gRPC | ✅ dentro del cluster · ⬜ por el Gateway | 🟡 |
| **S6·2-5** | latencia y concurrencia | ⛔ **RETIRADAS** — ver §5·quater | ❌ |
| **R0-R6** | **absorción de StarRocks** | approach medido: [`r-starrocks-absorcion-approach.md`](r-starrocks-absorcion-approach.md) | 🟡 **EN CURSO** — ver §10 |
| **R2·bis** | ⭐⭐ ¿puede `mysql2` autenticarse por JWT? | handshake cerrado · `current_user()` = el del token | 🏁 §10 |
| **S6** | `SparkConnectServer` | sesión de larga vida por el Gateway | ⬜ |
| **S7** | dialecto | re-medir las 25 sondas contra Spark SQL | ⬜ |
| **S8** | retirar la VM | pero **OpenMetadata perfila vía Trino** | ⬜ |

### S1 · medido

```
imagen  oci.stackable.tech/sdp/spark-k8s:4.1.2-stackable26.7.0   (1,5 GB · 41 s)
driver  Completed  ·  Pi is roughly 3.1421375710687856
```

Se hizo como fase **aparte** a propósito: separa *«Spark no arranca»* (imagen,
RBAC, recursos, scheduler) de *«Spark no lee el catálogo»* (jars, OAuth2, vending,
grants). S2 mete las dos cosas a la vez; sin S1, un fallo no dice cuál es.

### ⚠️ Dos emparejamientos que no se adivinan

1. **La imagen NO trae Iceberg.** `ls /stackable/spark/jars` → sólo
   `hadoop-aws-3.4.3` y `aws-java-sdk-bundle-2.35.4`. Entra por `deps.packages`.
2. **El runtime es el de 4.1, no el de 4.0.** Iceberg publica su integración bajo
   `/spark/v4.0`, así que lo natural es asumir el runtime de 4.0 sobre Spark
   4.1.2. Verificado contra Maven Central:
   `iceberg-spark-runtime-4.1_2.13:1.11.0` **existe** y es la única versión
   publicada para 4.1. Emparejar mal esto **no da error de resolución**: da
   `NoSuchMethodError` en ejecución.

### ⭐⭐ S2 · la cadena entera, medida

`infra/gke/s2-spark-catalogo.yaml` · 2026-08-09

```
Spark → /api/iceberg (Index) → autoriza → Lakekeeper → STS → R2
```

```
GATE 1: namespaces = ['main']
GATE 2: main.my_first_project -> 1 tablas
GATE 3: count(*) = 3          <- LEYO BYTES con credencial vendida
GATE 4: columnas = ['id', 'zona', 'medida']
        primera fila = Row(id=1, zona='norte', medida=10.5)
GATE 5: negativo OK - Py4JJavaError
GATE FINAL: VERDE
```

**Por qué cada gate está donde está:**

- **①** `SHOW NAMESPACES` es la ÚNICA operación de la spec que **no lleva
  namespace**, así que sólo pasa si el `prefix` de inquilino viajó. Prueba de
  golpe: token de Keycloak válido, principal reconocido, grants sembrados,
  prefijo traducido y filtrado por pertenencia.
- **③** El que decide. Los dos anteriores sólo tocan **metadata del catálogo**;
  éste abre Parquet en R2 con la credencial acuñada.
- **④** Porque un `count(*)` **puede resolverse desde el summary del snapshot sin
  abrir un solo fichero**. Sin el `SELECT *`, ③ podría pasar con el storage
  inalcanzable.
- **⑤** Un catálogo que contestara que sí a todo pasaría los cuatro anteriores.

⭐ `[1, "norte", 10.5]` son **exactamente las filas que leyó Trino en F2**. El
mismo dato, por la misma cara, con otro motor, sin tocar una tabla. Eso es lo que
significa que la cintura estrecha esté en el catálogo y no en el motor.

### ⚠️ Hallazgo: la cara no gobierna `/metrics`

En cada escaneo, el `RESTMetricsReporter` de Iceberg publica métricas al catálogo
y **la cara las rechaza**:

```
POST /v1/w_7b500f4d…/namespaces/main␟my_first_project/tables/…/metrics
  → 404  "operación no gobernada"
```

**No es fatal** —la query funciona— pero son dos cosas a la vez:

1. **ruido en cada escaneo**, con un stacktrace que parece un fallo y no lo es;
2. **telemetría de escaneo que se está tirando**. Es justo el dato que el pilar
   Index querría: qué tablas se leen, con qué filtros, cuántos ficheros se
   podaron. Hoy se pierde.

⇒ La cara debe **enrutarla o rechazarla explícitamente**, no devolver un 404 que
se lee como «la tabla no existe».

⚠️ Y una trampa de lectura: en los logs el namespace sale como
`mainmy_first_project`, sin separador. **Está ahí** — es el `0x1F`, que la consola
no pinta. El propio log4j lo delata: `Invalid white space character (0x1f)`.
Concluir que el cliente manda el namespace mal sería perseguir un fantasma.

### ⭐⭐ S4 · la autorización vive en el catálogo — MEDIDO

`scripts/governance/s4-authz-gate.ts` + `infra/gke/s4-authz.yaml` · 2026-08-09

```
① con grant   : LECTURA_OK filas=3
② sin grant   : DENEGADO            <- el que decide
③ restaurado  : LECTURA_OK filas=3  <- prueba que ② fue el grant, no una averia
```

⇒ **Revocar el grant en Index corta a Spark; devolverlo lo restaura.** No hay
motor que aplique política: la puerta está en el catálogo, y por eso vale igual
para Spark, DuckDB, PyIceberg y lo que venga — que es exactamente lo que la
industria llama *catalog-centric* y lo que §7 defiende.

**Es el equivalente del gate de F4, y es MÁS fuerte:** aquel probaba que Trino
cortaba la query en el motor —una propiedad de Trino—; éste prueba una propiedad
del sustrato.

**Dos decisiones de diseño del gate, y las dos costaron:**

- **No se prueba con `SHOW NAMESPACES`.** Con el grant revocado la cara devuelve
  **lista vacía** (filtra por pertenencia), no un 403. Vacío es ambiguo: puede ser
  «no tienes permiso» o «no hay nada». El gate va **directo a la tabla**.
- **La denegación se busca en la cadena de causas**, no en el tipo de la
  excepción externa: un 403 llega envuelto en Py4J, y quedarse con la capa de
  fuera confundiría «denegado» con «se cayó la red». Y se distingue `DENEGADO` de
  `DENEGADO_COMO_INEXISTENTE`, porque esconder lo no autorizado tras un 404 es
  una defensa legítima pero **no es lo mismo** que una tabla borrada.

⚠️ **El gate revoca permisos en producción.** Snapshot antes, restauración en
`finally`, y verificación por conteo de filas — «no lanzó» no es «quedó como
estaba». Restauró 1/1 en las tres corridas, incluidas las dos que fallaron.

### ⛔⛔ La lección que se repitió: **un veredicto no se calcula por ausencia**

Ha pasado **dos veces el mismo día**, y las dos con la misma forma:

| | Sonda | Qué pasó | Qué dijo |
|---|---|---|---|
| **§6** | `sts-aislamiento` | el Python reventó imprimiendo una flecha unicode en consola `cp1252` y **no emitió nada** | 🟢 *«la credencial está acotada»* — porque no aparecía `PERMITE` |
| **§5·bis** | `s4-authz-gate` | `spawnSync(cmd, {shell:true})` usa **cmd.exe** en Windows ⇒ el `until …; do …; done` de bash falló al instante; **las tres corridas dieron `ERROR_TIMEOUT`** | 🔴 *«NO HAY PUERTA: Spark siguió leyendo SIN grant»* — porque no aparecía `DENEGADO` |
| **§5·bis** | `s4-authz-gate` (2º) | el selector `-l spark-role=driver` casa con los drivers de **todos** los jobs del namespace ⇒ ① y ② agotaron el tiempo mientras `s1-hello` y `s2-catalogo` conservaban sus pods | ⛔ *«no se midió»* — **el veredicto arreglado lo cazó** |

El segundo es peor: el arnés se arregló por la mañana y **el mismo error se
volvió a escribir por la tarde**, en otro fichero, con la rama `else if
(!denegado)`.

⇒ **Regla, y aplica a todo gate de este repo:**
> *Un resultado que no es ni el éxito ni el fallo esperados **no es un dato**.
> El veredicto enumera las salidas válidas y sale con código propio cuando falta
> alguna. «No apareció la palabra mala» no es un aprobado, y «no apareció la
> buena» no es un suspenso.*

Y dos corolarios que también costaron:

- **El formato de salida es parte del gate.** Una flecha unicode puede vaciar la
  medición entera.
- **`spawnSync(..., {shell:true})` no es bash en Windows.** Las esperas se hacen
  en Node, que además permite mirar el pod concreto en vez de un selector de
  etiqueta que casa con el driver de la corrida anterior — otra lectura rancia
  esperando a ocurrir.

### ⭐⭐ S5·1 · el camino gobernado de ESCRITURA no existía

Tres bloqueantes **apilados**, y ninguno era de Spark. Los tres se presentaban
como *«el motor no puede escribir»*:

| | Capa | Síntoma | Estado |
|---|---|---|---|
| 1 | región `us-east-1` en el perfil del warehouse | `S3 write failed: Authorization` | 🏁 arreglado (§8 de sustrato-01) |
| 2 | `mode: 'read'` **cableado** en la cara | `403 Access Denied` al **cerrar** el Parquet | 🏁 `VendMode: 'auto'`, desplegado |
| 3 | la cara sin autorización en Lakekeeper | `can_commit forbidden` al **commitear** | 🔴 abierto |

⇒ **Nadie había intentado nunca escribir por la puerta.** El único escritor de la
plataforma —`warehouse-writer`— la esquivaba, así que los tres fallos eran
invisibles. Existía el permiso, existía el ledger y existía `ratify` esperando
una firma; **no había forma de que un byte llegara al catálogo por ahí**.

#### ⚠️ Corrige el §1: hay DOS capas de autorización

| Camino | Quién aplica |
|---|---|
| **por la cara** (Spark, DuckDB, motores) | **Index** — S4 lo probó con control negativo |
| **directo a Lakekeeper** (`warehouse-writer`) | **OpenFGA** |

El §1 dice *«el punto de aplicación baja al catálogo»*. Más preciso: **dos
caminos, dos aplicadores**. La cara reenvía **con su propia credencial**, así que
OpenFGA comprueba a *la cara*, no a quien preguntó.

**Decisión del owner (2026-08-09): A · la cara es un proxy de confianza.** Index
es la autoridad para lo que entra por la puerta; Lakekeeper confía en ella. Se
descartó *identity passthrough* porque obliga a **duplicar la política en dos
almacenes** sincronizados a mano.

#### 🔴 Lo que NO ha bastado, medido

```
warehouse ×9        describe · create · modify   -> can_commit DENEGADO
namespace main.test modify                       -> can_commit DENEGADO
```

Y la documentación de Lakekeeper dice que **`modify` propaga hacia abajo**: *«si
un usuario tiene `modify` en una entidad superior, puede modificar todas las
hijas»*. **Lo medido contradice al manual.**

Hipótesis vivas, sin decidir: caché de decisiones en OpenFGA/Lakekeeper, o que
`commit` exija **ownership** del tabular — el escritor commitea porque **creó**
las tablas, y *«quien crea un objeto se convierte en su dueño»*.

Acciones válidas sobre tabla (del 422 del endpoint de check): `drop`,
`write_data`, `read_data`, `get_metadata`, **`commit`**, `rename`,
`change_ownership`, `set_protection`…

⇒ **`change_ownership` es la pista que queda sin explorar**, y la que haría el
proxy de confianza expresable sin privilegio de administrador.

### ⭐⭐ S6 · el reparto de motores queda DECIDIDO

**Decisión del owner, 2026-08-09, al cierre de la sesión:**

> *Spark se usa en TODA la aplicación —ingesta, flujos de datos, ETL, notebooks,
> transformaciones, ML—. **El SQL Editor no.** Para consultas interactivas entra
> **StarRocks**, que encaja mejor.*

**No es una decisión de velocidad, y por eso las fases S6·2-5 se retiran sin
ejecutarse**: el comparativo de latencia dejó de ser lo que decide.

#### ⛔ Lo que la volcó: no hay cliente Node para Spark Connect

| Lenguaje | Cliente de Spark Connect |
|---|---|
| Python · Scala/JVM | oficiales, completos |
| Go · Rust · Swift | comunidad |
| **Node / TypeScript** | **no existe** |

El SQL Editor es **Next.js sobre Vercel**. Spark Connect habla gRPC con protocolo
propio (`spark.connect.*`), no SQL sobre un cable estándar ⇒ usarlo desde el
editor exigiría **un sidecar en Python/JVM/Go** que traduzca HTTP → gRPC:
desplegarlo, exponerlo, autenticarlo y mantenerlo.

**StarRocks habla el protocolo de cable de MySQL**, para el que Node tiene
drivers maduros. Se enchufa al editor **sin intermediario**.

⇒ **Ningún benchmark arregla eso.** El coste de Spark Connect en el editor no es
latencia: es una pieza de infraestructura que no existe. *(Kyuubi resuelve la
forma del problema exponiendo JDBC/ODBC — y tampoco tiene driver Node.)*

#### Y dos razones más, que ya estaban medidas

1. **`identity passthrough`.** Con Spark Connect, Lakekeeper seguiría viendo a
   `lakekeeper-spark`, no al usuario. **StarRocks 4.0 lo hace por JWT** — y es
   exactamente la carencia que causó el bloqueo de S5·1: la cara suplantando a
   todos.
2. **Vended credentials desde StarRocks 4.0**, que encaja con el STS que se
   encendió hoy (§6).

#### ⚠️ Lo que S6 sí dejó, y hay que conservar

- `SparkConnectServer` **funciona** y queda desplegado: sigue valiendo para
  notebooks y para lo que no sea el editor.
- ⚠️ **`memory: "2G"`, NUNCA `2Gi` ni `1500Mi`.** El operador copia la cantidad de
  Kubernetes **verbatim** a `spark.executor.memory` y Spark no entiende sufijos
  binarios: CrashLoopBackOff con `Executor memory must be a positive number`, un
  mensaje que no nombra ni el campo ni la unidad. **En `SparkApplication` el mismo
  `1500Mi` SÍ funciona** — la traducción no es igual en los dos CRDs, así que
  copiar el bloque de recursos de un job a un servidor es cómo se cae aquí.
- El cliente de la imagen: `bin/spark-shell --remote sc://…` (JVM, sin `grpcio`).
  La imagen **no trae `grpcio`**, así que el cliente Python de Connect no va.

### ⭐ S3 · la identidad no se presta

> *«el `client_id` de Keycloak **ES** el `principal_id`»* — `catalog-principal.ts`

⇒ **La credencial que se le da a un motor decide QUIÉN ES** para el catálogo.
Medido en `principal_grants` (168 filas):

| `client_id` | Rol | Si se lo prestáramos a Spark |
|---|---|---|
| `lakekeeper-operator` (lo lleva la cara) | `operator` | ⛔ `MANAGE_ACCESS` + `MANAGE_CONTENT` |
| `lakekeeper-warehouse-writer` (Railway) | `writer` | ⛔ escritura que no necesita para leer |
| `lakekeeper-duck-server` | `reader` | rol correcto, **identidad de otro** |

Prestar una credencial **no es un atajo: es falsificar la auditoría.** Por eso
`lakekeeper-spark` entra en la plantilla con rol `reader` y sembrado en los 8
inquilinos.

⚠️ **Y de paso apareció una plantilla muerta a medias:** `seedTenantGrants` sólo
se invocaba desde el ALTA, así que **cambiar la plantilla no cambiaba nada** para
los inquilinos existentes — la regla nueva sólo aplicaba a los que nacieran
después. El síntoma es el peor posible: el permiso *«está declarado»* y no existe.
Ahora hay `scripts/governance/reseed-tenant-grants.ts`, idempotente y con gate que
comprueba que el principal aterrizó de verdad.

---

## 6 · Vending — investigado, y hay una respuesta clara

Lakekeeper ofrece **dos** mecanismos y **no son intercambiables**:

| | Cómo | Para Spark |
|---|---|---|
| **Remote signing** | el cliente manda las cabeceras y **Lakekeeper firma cada petición** | ⛔ pone el catálogo en el camino de **cada** petición S3. Con N ejecutores, es el cuello de botella |
| **Vended credentials (STS)** | credenciales **temporales y acotadas** | ✅ **el patrón para cómputo distribuido** |

**Lakekeeper soporta Cloudflare R2 vía «R2 temporary-access-credentials»** — no es
teórico para nosotros, es nuestro almacenamiento exacto.

**Prácticas de los líderes, aplicables tal cual:**

1. **Acotar por tabla, operación y expiración**, no por bucket. Una credencial de
   lectura se acota a la ubicación de *esa* tabla, en sólo lectura, y caduca.
2. **TTL 15-30 min con PII, 60 min sin ella.** Coste: 1-2 peticiones extra por
   hora y tabla.
3. **Spark pide credenciales una vez por escaneo y las cachea**; si el escaneo
   excede el TTL, el conector renueva a mitad. El TTL corto **no** rompe jobs largos.
4. Polaris 1.4 añadió **session tags de STS** para correlacionar en auditoría — el
   equivalente aquí sería atar la credencial al `operation_id` del control-plane.

### 🔴 Nuestro estado

```
los 9 warehouses:  sts-enabled = false   ·   remote-signing-enabled = false
loadTable con vending → devuelve región y endpoint, SIN access-key-id
```

**No hay vending de ningún tipo.** Cada cliente trae su llave estática. Con un
Trino era tolerable —un proceso, una llave—; **con N ejecutores de Spark es
insostenible**, y repartir la llave estática a los ejecutores es exactamente lo
que el perímetro de storage existía para impedir.

⇒ **Encender STS es trabajo de sustrato de primer orden, y es bloqueante.**

### 🟢 ENCENDIDO — 2026-08-09, los 9 warehouses

```bash
npx tsx scripts/storage/sts-preflight.ts     # ¿acuña Cloudflare?
npx tsx scripts/storage/habilitar-sts.ts     # encender
npx tsx scripts/storage/sts-gate.ts          # ¿vende el catálogo?
npx tsx scripts/storage/sts-aislamiento.ts   # ⭐ ¿está ACOTADA?
```

```
9 warehouses · sts-enabled=true · sts-token-validity-seconds=900
credential-type = cloudflare-r2   (account-id + access-key + secret + token)
```

**Lo que el gate devuelve ahora** (antes: sólo región y endpoint):

```
① CON delegación → s3.access-key-id · s3.secret-access-key · s3.session-token
```

**Y el gate que de verdad decide — la credencial vendida, contra R2:**

```
(1) leer SU prefijo         ->  PERMITE
(2) leer OTRO inquilino     ->  DENIEGA     ← el control negativo
(3) escribir OTRO inquilino ->  DENIEGA
```

⇒ **La credencial acuñada está ACOTADA.** No es la parent con otro nombre: ve lo
suyo y R2 le niega el prefijo ajeno en lectura *y* escritura.

### ⭐ Efecto colateral: se arregló el writer, gratis

El `ACCESS_DENIED` del `warehouse-writer` —bloqueante desde `sustrato-01` §8— **ha
desaparecido sin tocar su entorno**:

```
ingest → {"rows":4,"snapshot_id":2624199754595337700,
          "location":"s3://lakehouse/warehouse/019fe334-…"}
verificado → records=4 files=1 bytes=2084
```

Porque ya **no usa su llave estática**: recibe la vendida del catálogo. Es
exactamente lo que el perímetro de storage perseguía, y llegó como consecuencia
de encender el vending, no como trabajo aparte.

⇒ Con esto, **`detalles_pedido` queda recreado en el warehouse compartido** — el
único resto real de P5 (`sustrato-01` §8).

### Tres trampas medidas al encenderlo

1. ⚠️ **`/user/tokens/verify` da 401 con un token válido.** Los tokens creados en
   el panel de R2 son propiedad de la **cuenta**, no del usuario. Tratar ese 401
   como fallo descarta el token bueno. El test real es
   `GET /accounts/{id}/r2/buckets` → 200.
2. ⚠️ **La credencial temporal de R2 reusa el `access-key-id` de la parent.** El
   acotado y la caducidad viajan en el **`sessionToken`**. Comparar ids y concluir
   «no es temporal» es leer el mecanismo equivocado.
3. ⛔ **Un gate que calcula el veredicto por AUSENCIA da falsos verdes.** La sonda
   de aislamiento reventó imprimiendo una flecha unicode en consola `cp1252`, no
   emitió nada, y el veredicto —*«no aparece PERMITE, luego está acotada»*— dijo
   🟢 **sin haber medido**. Corregido: ahora exige las tres pruebas explícitas y
   sale con código 2 si falta alguna. **El formato de un gate es parte del gate.**

### ⚠️ Lo que queda sucio

El control negativo de la **cabecera** no está limpio: Lakekeeper entrega
credenciales **también sin** `X-Iceberg-Access-Delegation`. La credencial sigue
siendo temporal y acotada —lo de arriba lo prueba— pero un cliente que no pidió
delegación la recibe igual. Conviene saber si es comportamiento documentado antes
de dar §6 por cerrado del todo.

---

## 7 · Granularidad — investigado, y corrige una objeción mía

Sostuve que bajar el punto de aplicación al catálogo **perdía** granularidad. La
industria dice lo contrario:

> *«Row-level security y column masking deben aplicarse en el catálogo, en el
> motor, o en ambos, siendo el enfoque del catálogo **más fiable porque aplica
> consistentemente sea cual sea el motor** que conecta. Las políticas a nivel de
> motor son específicas del motor: lo que configuras en Trino no aplica cuando la
> misma tabla se consulta desde Spark.»*

⇒ **Perder el OPA-en-Trino no es perder granularidad: es dejar de aplicarla en el
sitio menos fiable.** Con Lakekeeper+OpenFGA la política vale para Spark, DuckDB,
PyIceberg y lo que venga.

**Lo que sí es cierto y hay que asumir:** *«Iceberg no aplica seguridad de fila y
columna por sí mismo; las implementaciones open source carecen de controles finos
nativos.»* Lakekeeper+OpenFGA llega **hasta tabla**. Para fila/columna: Ranger (el
estándar del mundo Spark), vistas gobernadas, o esperar al catálogo.

---

## 8 · Lo que queda abierto

| | |
|---|---|
| ✅ ~~El writer no escribe en `warehouse/`~~ | **RESUELTO 2026-08-09** al encender STS: ya no usa llave estática, recibe la vendida. `detalles_pedido` recreado en el compartido (§6) |
| ✅ ~~STS apagado~~ | **ENCENDIDO 2026-08-09** en los 9 warehouses, con control negativo de aislamiento (§6) |
| ⚠️ **Lakekeeper vende sin pedir delegación** | el control negativo de la cabecera no está limpio (§6) |
| ⚠️ **La cara devuelve 404 en `/metrics`** | el `RESTMetricsReporter` de Iceberg publica en cada escaneo y se rechaza: ruido + telemetría de escaneo perdida (§5·bis) |
| ⚠️ **Cliente Keycloak `lakekeeper-spark`** | creado a mano el 2026-08-09; **no está como código**. El día que se recree el realm, S2 deja de pasar y nadie sabrá por qué |
| ⚠️ **El separador de namespace `%1F` no sobrevive a escribir un fichero** | y produce **404 que parecen «la tabla no existe»**. Ya mordió TRES veces. Usar `String.fromCharCode(31)`, nunca el literal |
| ⚠️ **`lakekeeper-trino` sigue en la plantilla de inquilino** | [`tenant-template.ts:129`](../../lib/governance/tenant-template.ts) — *«Perfiladores externos (Trino → OpenMetadata)»*. Está en los grants de **cada** inquilino: hay que **sustituirlo**, no borrarlo |
| ⚠️ **OpenMetadata perfila vía Trino** | y la VM legacy con su docker-compose sigue en pie. Retirarla exige decidir antes quién perfila |
| ❔ **Gluten vs Comet sobre Spark 4.1.2** | ver §9 |
| ❔ **Quién sirve el SQL Editor** | `SparkConnectServer` lo hace plausible; hoy lo sirve DuckDB, con el techo conocido (`ATTACH` es de la instancia ⇒ un duck-server no sirve a N inquilinos con warehouse propio) |
| ⚠️ **Las 25 sondas de dialecto** | medidas contra Trino. `dialect-divergence.ts` dice *«Carbon SQL es Trino SQL»*: hay que reescribirlo a Spark SQL y **volver a medir** |
| ⚠️ **El cluster se llama `trino-compute-clone`** | cosmético, pero es exactamente el tipo de nombre que confunde a los seis meses |

### Deuda de `sustrato-01` que sigue viva

Deriva Index ↔ físico (157 tablas físicas vs 109 datasets; `main.test` 40 vs 9; un
warehouse con 11 tablas cuyo workspace tiene 0) · `carbon-r2-vending-spike` con
**Admin R&W sobre todos los buckets**, activo · los 7 reinicios de los workers, sin
causa (ya irrelevante: los workers no existen).

---

## 9 · Opinión (marcada como tal, no medida)

- **Gluten/Velox probablemente NO sirve aquí, y ayer te dije lo contrario.**
  Gluten apunta a Spark 3.2–3.5 y **la 26.7 trae Spark 4.1.2**. **Comet** ha ido
  siguiendo la línea 4.x, así que sobre este operador es el candidato plausible —
  y encaja mejor con nuestro perfil, porque *«merece la pena si tus queries son
  scan-bound en vez de join-bound»*, que es lo que hace un editor SQL sobre
  Iceberg. **Por verificar antes de comprometerse.**
- **Ni Gluten ni Comet arreglan la latencia interactiva por sí solos.** Aceleran
  la ejecución (3-4× en TPC-H, picos de 23×), no el arranque de sesión ni la
  planificación por stages. Lo que la arregla es `SparkConnectServer`; el
  acelerador viene después. Y hay una trampa medida: *«el coste de CPU de cruzar
  la frontera JNI puede exceder el ahorro del motor nativo si el plan tiene
  demasiados nodos de transición»*.
- **El warehouse por inquilino no hay que reconstruirlo: hay que encender el
  interruptor.** La migración `20261274` (aplicada el 2026-08-08) lo dejó como
  `dedicated_storage` por inquilino. Lo que **no** cambia es el veredicto de la
  sonda P5: **mover una tabla entre warehouses es copiar bytes**.
- **`helm` sí está disponible** (v4.2.3). La nota de memoria que decía lo
  contrario está rancia.

---

## 10 · ⭐ Checkpoint de la tarde — StarRocks entra, y el mapa se corrige

> Medido el **2026-08-09 por la tarde**, después de cerrar §5·quater. Detalle
> completo y fases en [`r-starrocks-absorcion-approach.md`](r-starrocks-absorcion-approach.md);
> aquí queda **la foto del sustrato**, que es lo que este documento sostiene.

### El estado del cluster, hoy

```bash
kubectl get pods -n spark          # carbon-connect-server-0 1/1 + 2 executors, Running
kubectl get all -n trino           # No resources found  <- la demolición se sostiene
helm list -A                       # commons · listener · secret · spark-k8s, todos 26.7.0
```

Las cuatro CLIs vivas: `gcloud` (proyecto `trino-k8s`), `kubectl`
(`gke_trino-k8s_europe-west1_trino-compute-clone`), `railway` (`cozy-comfort`, 7
servicios Online), `vercel`. **Spark corriendo y sin tocar.**

### ⛔ Corrección al §4: el Gateway NO está «conservado»

§4 lo lista como el activo estrella que sobrevive. **La propia demolición lo rompió**:

```bash
kubectl describe gateway trino-gateway -n trino
```

```
Programmed: False   ·   Attached Routes: 0
Error GWCER102: Secret trino/trino-gw-placeholder not found.
```

El barrido `kubectl delete cm,secret,pvc … -n trino` de §3 —«6 secrets»— se llevó el
**placeholder** que el listener HTTPS referencia. La IP (`136.69.107.171`, `IN_USE`)
y el certificado (`trino-paladio-cert-global`, caduca **2026-11-06**) **sí** siguen.

⛔ **Y arreglarlo no lo hace útil para StarRocks: GKE Gateway sólo soporta
HTTPRoute.** MySQL wire es TCP/9030 ⇒ hace falta un **L4 propio**. El activo que se
guardó «para que lo reuse lo que venga» **no aplica al motor que viene**.

### ⛔ No cabe: el cluster está al 75 %

```
Allocatable  cpu 3920m       memory 13.591.684Ki
Allocated    cpu 2976m (75%) memory 10.254.158.720 (73%)      <- 1 solo nodo
N2_CPUS  límite 32 / en uso 4   ·   PREEMPTIBLE_CPUS  límite 0
```

Libre real: **~944m y ~3,3 GB**. Un FE+BE no entra. **Decisión del owner: un 2º nodo
`n2-standard-4`** — reversible con Spark encima, a diferencia de recrear el pool.
Y sin Spot: la capa de serving es **siempre encendida**, forma de coste **opuesta** a
Spark.

### ⭐⭐ El hallazgo que valía la sesión: la razón nº2 de elegir StarRocks tenía un eslabón en NUESTRO lado

El JWT identity passthrough se daba por bueno porque **StarRocks** lo soporta. Nadie
había mirado si **nuestro cliente** puede hablarlo:

```bash
ls node_modules/mysql2/lib/auth_plugins/
#  caching_sha2_password  mysql_clear_password  mysql_native_password  sha256_password
```

No está `authentication_openid_connect_client`, que es el que la doc exige. **Sonda
R2·bis** (`scripts/starrocks/r2bis-jwt-handshake.ts`), StarRocks 4.1.4 local + JWT
real de Keycloak:

```
[OK] P0 control positivo   root conecta
[OK] P1 usuario JWT        CREATE USER ... authentication_jwt aceptado
[NO] P2 clear_password     el SERVIDOR conmuta a authentication_openid_connect_client
[NO] P3 token+NUL          Invalid serialized JWS: Missing second delimiter
[NO] P3 token-crudo        Invalid serialized JWS: Missing second delimiter
[OK] P3 cap+lenenc         handshake OK
                           current_user='service-account-lakekeeper-operator'@'%'
```

🏁 **VERDE.** Tres lecturas:

1. **No hay atajo**: `mysql_clear_password` no vale porque **el servidor decide el
   plugin**, no el cliente.
2. **El formato se descubrió midiendo**: `[0x01][entero length-encoded][token]`. Los
   dos fallos previos decían `Missing second delimiter` — el servidor **parseaba
   nuestros bytes como JWT** y el marco estaba desplazado.
3. ⭐ **La identidad aterriza**: `current_user()` es el `preferred_username` del
   token. Media R3 ya de pie.

⇒ El coste del passthrough son **~10 líneas de `authPlugins`**, y **ya están medidas**.

### ⛔ Y un límite del equipo de desarrollo que reordena dónde se mide

```
CPU del host: Intel Xeon E5-2689 (Sandy Bridge, 2012) -> AVX, SIN AVX2
BE de StarRocks: FATAL "Exited too quickly", en bucle
```

**El BE exige AVX2 ⇒ en esta máquina no correrá nunca.** Medible en local (todo FE):
autenticación, identidad, `SHOW DATABASES`/`GRANTS`, y probablemente R1. Exige
cluster: **R2** (leer bytes con credencial vendida) y **R4** (la caché).

### ⚠️ La trampa del día, del mismo linaje que las de §5·bis

El bucle de espera sondeaba con `SELECT current_version()` — que StarRocks **enruta al
backend**. Con el FE perfecto y escuchando, la espera giró **25 minutos** diciendo «no
está listo», cuando el handshake llevaba listo desde el primer minuto.

> **Un gate de arranque debe comprobar la capacidad que la sonda necesita, no una
> cualquiera.** Y `docker exec … | head` devolvía `EXIT=0` con un `ERROR` impreso: el
> código de salida era el de `head`.

---

## 11 · 🏁 R0·a — el autoscaler, y lo que cuesta el sustrato

### La capacidad no había que añadirla: había que provocarla

```bash
gcloud container node-pools describe main-pool-4 --cluster trino-compute-clone --region europe-west1
#  autoscaling: enabled  ·  minNodeCount 1  ·  maxNodeCount 3
#  locations: [europe-west1-b]  ·  n2-standard-4  ·  pd-balanced 50 GB
```

⇒ **R0·a no era un `resize`.** El pool ya escala solo. Las preguntas de verdad eran
dos, y se midieron con `infra/gke/r0a-capacity-canary.yaml` (pods `pause` con las
peticiones de un FE 1 CPU/4Gi y un BE 2 CPU/8Gi):

```
AUTOSCALER OK: 3 nodos, 2 canarios Running   (~25 s desde Pending)
canary-be  ->  ...-rplr
canary-fe  ->  ...-rplr      <- LOS DOS en el MISMO nodo
```

1. ✅ **El autoscaler entrega**, en ~25 s.
2. ⭐ **D1 validado: un FE + un BE caben en UN `n2-standard-4`.** 12Gi sobre 13,59Gi
   asignables. El `n2-standard-8` no hace falta.
3. ⚠️ **Pero el autoscaler saltó a `max=3`, no a 2.** Pidió un nodo por cada pod
   `Pending` antes de que el scheduler los empaquetara, y el tercero nació sobrante.
   ⇒ **El techo de coste no es «2 nodos»: es `maxNodeCount`.**

### 🏁 R0·b — StarRocks arriba… y el canario resultó ser un FALSO POSITIVO

```bash
helm install starrocks-operator starrocks/operator --version 1.11.7 -n starrocks
kubectl apply -f infra/gke/r0b-starrocks.yaml
```

```
carbon-sr-fe-0  1/1 Running   ->  nodo qsnv
carbon-sr-be-0  1/1 Running   ->  nodo mbwz      <- NODOS DISTINTOS
GATE: current_version() = 4.1.4-4a9848e  ·  SHOW BACKENDS -> Alive: true
```

**El gate pasa.** Y aquí `SELECT current_version()` es la sonda CORRECTA —exige
backend— justo al revés que en R2·bis (§10). La misma query es buen gate o mal gate
según lo que se quiera medir.

#### ⛔⛔ Pero D1 es FALSA: StarRocks NO cabe en un `n2-standard-4`

```
nodo qsnv (FE):  memoria 5.977.231.616 (42%)   ->  libres ~7,94 GB
BE pide 8Gi = 8,59 GB                          ->  FALTAN 0,65 GB
```

⇒ Se separan **por 650 MB**. Y el canario de R0·a había dicho que **sí** cabían.

**Por qué mintió el canario, que es la lección:** sus dos pods se planificaron a la
vez sobre un nodo de **25 segundos de edad**, cuando los DaemonSets aún no habían
aterrizado. El scheduler vio hueco que en régimen permanente no existe — los
DaemonSets se comen ~1,68 GB por nodo. **Se midió un estado transitorio y se tomó por
el estable.**

> **Regla:** una medición de capacidad sobre un nodo recién nacido no vale. Hay que
> dejar que el nodo alcance su estado estable, o restar explícitamente los DaemonSets.

#### ⚠️ Y la consecuencia va directa al coste

**StarRocks ocupa 2 nodos + Spark 1 = 3 = `maxNodeCount`. El cluster está EN SU
TECHO ahora mismo** ⇒ el escenario real es el de **~$580/mes**, no el de $419.

Tres salidas, con sus números:

| | Opción | Coste | Pega |
|---|---|---|---|
| **a** | **BE a 7Gi** (7,52 GB < 7,94 libres) | igual | **frágil**: cualquier DaemonSet nuevo lo rompe, y le quita 12 % a la caché de R4 |
| **b** | ⭐ **Un pool aparte con 1× `n2-standard-8`** (`min=0/max=1`) | **el MISMO** que los 2× `n2-standard-4` que sustituye ($312/mes) | hay que crear un node pool nuevo (el tipo de máquina no se cambia en sitio) |
| **c** | Subir `maxNodeCount` a 4 | **+$161/mes** | paga el problema en vez de resolverlo |

⭐ **(b) es la buena, y por una razón que no es la memoria total:** el overhead de
sistema (~1,68 GB de DaemonSets) **se paga por NODO**. Dos nodos lo pagan dos veces.
Un solo `n2-standard-8` lo paga una vez, **elimina la fragmentación** que separa FE de
BE, y de paso deja a StarRocks en un pool que puede **suspenderse a cero
independientemente de Spark** — que es justo lo que pide el régimen de 12 h.

**Decisión del owner (2026-08-09): (b).** Pool `starrocks-pool`, `n2-standard-8`,
`min=0/max=1`, con `nodeSelector: carbon.io/pool=starrocks` en ambos componentes.

#### ⛔⛔ Y al intentarlo apareció el techo DE VERDAD: 12 vCPU globales

```
ERROR 429: resource "CPUS_ALL_REGIONS": requires '8.0', short '8.0'.
           project has a quota of '12.0' with '0.0' available.
```

**No manda `maxNodeCount`, ni la cuota regional de N2 (32): manda
`CPUS_ALL_REGIONS = 12`.** Y la subida a 24 se **denegó en el acto**, igual que Spot:

```json
"grantedValue": "12",
"stateDetail": "We cannot grant the preferred quota '24' ... '12' was granted."
```

⇒ **Tres denegaciones de cuota el mismo día** (Spot regional, Spot zonal implícito,
CPUs globales). El patrón ya no es un límite suelto: **es una cuenta de trial, y el
desbloqueo de todo esto es pasar a cuenta de pago.**

**La consecuencia sobre el reparto, que no es opinable:**

| | vCPU |
|---|---|
| StarRocks (`n2-standard-8`) | 8 |
| Spark (`n2-standard-4`) | 4 |
| **Total** | **12 = el tope exacto** |

⇒ **Spark queda capado a UN nodo, permanentemente.** Por eso `main-pool-4` pasa a
`min=1/max=1` **explícitamente**: mejor una topología declarada que un autoscaler que
falla por cuota cuando alguien lance un job grande. Y el techo de coste real no es
$580: es **12 vCPU**, o sea ~$312 de nodos + ~$79 de suelo ≈ **$391/mes** a pleno.

#### 🏁 IP `trino.paladio.io` suprimida

```bash
gcloud compute addresses delete trino-lb-global --global
```

⚠️ **Queda un registro A colgando en GoDaddy** (`trino.paladio.io → 136.69.107.171`).
La IP ha vuelto al pool de Google ⇒ **riesgo de subdomain takeover** hasta que se
borre el registro. El certificado y el cert-map quedan huérfanos (coste cero).

### 💶 Lo que cuesta, con precios de lista (USD, `europe-west1`, 730 h/mes)

| Concepto | Unidad | Mes |
|---|---|---|
| `n2-standard-4` | $0,2137/h | **$155,98** |
| disco de arranque `pd-balanced` 50 GB | $0,10/GB·mes | **$5,00** |
| **⇒ nodo completo** | | **$160,98** |
| Tarifa de cluster GKE (**regional**) | $0,10/h | **$73,00** |
| Regla de reenvío del LB global | $0,025/h | **$18,25** |
| Cloud NAT + su IP | | ~**$5** |
| KMS (1 versión de clave) | | $0,06 |
| **⇒ SUELO FIJO (no depende de nodos)** | | **~$97** |

| Escenario | Nodos | Mes |
|---|---|---|
| **Techo** (`max=3`, 24/7) | 3 | **~$580** |
| Régimen con Spark + StarRocks | 2 | **~$419** |
| **12 h/día suspendido, `min=1`** | 2↔1 | **~$338** *(sólo −19 %)* |

### ⛔ Por qué suspender ahorra tan poco — y las cuatro palancas que sí mueven

**El suelo fijo (~$97) no se suspende, y `min=1` deja un nodo encendido siempre.**

| | Palanca | Ahorro | Estado |
|---|---|---|---|
| 1 | **`minNodeCount: 0`** — que los 12 h suspendidos vayan a **cero** nodos | ~$80/mes ⇒ **~$258** | ⬜ pendiente |
| 2 | ⭐⭐ **El cluster es REGIONAL con un node pool de UNA sola zona** (`europe-west1-b`): paga tarifa regional **sin ningún beneficio multi-zona**, y el free tier de GKE ($74,40/mes) sólo cubre clusters **zonales** | **$73/mes, el 100 % de esa línea** | ⬜ exige **recrear** el cluster |
| 3 | ⭐ **Spot**: $0,0492/h vs $0,2137 = **−77 %** en nodos | el mayor sobre el variable | 🔴 **DENEGADA** — ver abajo |
| 4 | **Retirar el Gateway roto** — facturaba por un balanceador que **no servía nada** | $18,25/mes (neto ~$14,6) | 🏁 **HECHO** |

### 🔴 Spot: pedido y denegado EN EL ACTO

```bash
gcloud quotas preferences create --quota-id=PREEMPTIBLE-CPUS-per-project-region \
  --preferred-value=32 --dimensions=region=europe-west1 --project=trino-k8s
```

```json
"grantedValue": "0",
"stateDetail": "We cannot grant the preferred quota '32' ... at this moment. '0' was granted."
```

⇒ **No es cuestión de pedirlo mejor: la cuenta no puede.** Confirma el trial. El
desbloqueo es **pasar a cuenta de pago**, no una petición. La preferencia queda
registrada (`quotaPreferences/1538345b-…`) por si se revisa.

### 🏁 Gateway retirado — y por qué NO se borró el forwarding rule

Borrar la regla de reenvío a pelo la habría **recreado el controlador de GKE en
segundos**: es exactamente la trampa del orden del §3 (el operador de Trino
reconciliando lo que acabábamos de borrar). Se borra **el Gateway**, y el
controlador desmonta lo suyo:

```bash
kubectl delete gateway trino-gateway -n trino
#  -> forwarding rules: ninguna · backend services: ninguno · target proxies: fuera
```

Recuperable: el recurso vive en [`../../infra/gke/f6-gateway.yaml`](../../infra/gke/f6-gateway.yaml).

⚠️ **La IP pasó de `IN_USE` a `RESERVED`**, y una IP estática **reservada y ociosa
cuesta MÁS por hora que en uso** ⇒ el ahorro neto es **~$14,6/mes**, no $18,25.
Se conserva junto al certificado (`trino.paladio.io`, caduca 2026-11-06). **Decisión
abierta:** liberarla se lleva ese resto pero pierde IP y certificado.

### 🏁 Y el scale-down SÍ ocurre — medido

```
SCALE-DOWN OK: 1 nodo tras 800s     (13 min 20 s desde que la carga desaparece)
```

Era el supuesto que sostenía todo el ahorro de las 12 h, y **no estaba medido**. Lo
está: el autoscaler retira los nodos sobrantes. El retardo de ~13 min por ciclo es
despreciable frente a 12 h.

**1 + 2 + 4 ⇒ ~$167/mes.** Con Spot **no se puede contar** (palanca 3 denegada).

⚠️ **Tres avisos sobre estas cifras:**

1. **La cuenta factura en EUR** (`currencyCode: EUR`) y Google publica listas en EUR
   propias — no es una conversión del USD. Esto son **precios de lista en USD**.
2. **Puede haber crédito de trial activo** (`PREEMPTIBLE_CPUS=0` lo sugiere): la
   factura real puede ser €0 mientras dure. **No se pudo confirmar por CLI** — el
   número de verdad está en la consola de facturación.
3. **No incluye** salida de red, datos procesados por NAT/LB, ni Railway/Vercel/R2.
   **No hay VMs fuera del cluster** en `trino-k8s` ni en `primeval-rain-504307-a4`;
   `compact-idiom-qszp9` tiene la API de Compute deshabilitada, así que **la VM de
   OpenMetadata no está en estos proyectos**.

---

## 12 · ⭐⭐ Checkpoint de la noche — StarRocks FUERA, un solo motor

> **Decisión del owner, 2026-08-09 al cierre.** Revierte la de la tarde (§5·quater).
> Approach vigente: [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md).

> **UN motor: Spark.** Sirve también el SQL Editor, por un **puente HTTP → Spark
> Connect** que construimos y mantenemos nosotros.

### Lo que se suprimió, y el cluster queda limpio

```bash
kubectl delete -f infra/gke/r0b-starrocks.yaml      # el CR
helm uninstall starrocks-operator -n starrocks
kubectl delete crd starrocksclusters.starrocks.com
kubectl delete namespace starrocks
docker rm -f sr-r2bis && docker rmi starrocks/allin1-ubuntu:4.1.4   # 5,22 GB
gcloud compute addresses delete trino-lb-global --global
gcloud container node-pools update main-pool-4 --min-nodes 1 --max-nodes 3
```

```
nodos: 1   ·   spark: 3 pods Running   ·   namespace starrocks: fuera
```

### ⛔ El error que lo causó — vale más que la decisión

La absorción se planificó y se **empezó a ejecutar** sin volver a probar su premisa:

> *«No hay cliente Node para Spark Connect ⇒ hace falta otro motor.»*

Es un **non sequitur**. No hay cliente Node ⇒ hace falta **un traductor**. Y la
comparación que nunca se hizo:

| | Puente | StarRocks |
|---|---|---|
| Cómputo | ~0,5 vCPU | **8 vCPU = 67 % de una plataforma topada en 12** |
| Dialectos | 1 | 3 |
| Identidad | 0 nuevas | 1 — y **contradice** S5·1 |
| Exposición | HTTP/L7 | TCP/L4 público |

⭐⭐ **Y hay precedente exacto:** `lib/compute/engines/trino.ts` declara que su gate
era *«una consulta MEDIDA que DuckDB no aguante»*. **Nunca se cumplió**, Trino llegó
a F7 y `junction.ts:1534` siguió en DuckDB. Se demolió ayer. **Íbamos a repetirlo
idéntico.** El §5·bis ya lo tenía escrito —*«un operador instalado no es un motor
absorbido»*— y aun así se instaló el operador primero.

⇒ **Regla nueva: el gate de entrada de un motor se escribe ANTES de tocar el
cluster.** El de StarRocks queda escrito en el §6 de su approach.

### ⭐⭐ `can_commit` — CAUSA RAÍZ ENCONTRADA, y no era un grant que faltaba

**El §5·ter queda corregido en sus dos hipótesis, y la causa real es otra.**

#### La causa, medida

```
org.apache.iceberg.exceptions.ForbiddenException: Forbidden: Table action
`can_commit` forbidden on table 'main.test.ds_bc8cb76a57af453ea0123ef236d39ce6'
in warehouse `4fb824d4-7474-11f1-a803-a76bc6277e3c`
```

Y `scripts/governance/probe-quien-commitea.ts` sobre **esa misma tabla**, preguntando
por **los 8 principales** que Lakekeeper conoce:

```
PERMITE   service-account-lakekeeper-warehouse-writer
PERMITE   service-account-lakekeeper-operator          <- la cara
DENIEGA   Victor Obregon · ml-runner · trino · duck-server · index-catalog
DENIEGA   tenant-provisioner
```

⇒ **La cara SÍ puede commitear en la tabla exacta que falla.** Y sin embargo la
escritura recibe `forbidden`. Las dos cosas sólo son compatibles si:

> ⛔ **quien llega a Lakekeeper en el commit NO es la cara.**

Y el remate: **`lakekeeper-spark` y `lakekeeper-spark-etl` no aparecen en la lista.**
**No existen como usuarios en Lakekeeper.** Están sembrados en `principal_grants`
—que es **nuestro Index**— y eso es **otro almacén**. Existir en Index no es existir
en Lakekeeper.

⇒ **El *proxy de confianza* que S5·1 decidió NO está implementado en el camino de
escritura.** La lectura sí reenvía con la credencial de la cara —por eso S2 y S4
pasan— pero el **commit** llega con la identidad de Spark, a un principal que
Lakekeeper no conoce. No falta un grant: **falta que el commit entre por la puerta**.

#### Las dos hipótesis del §5·ter, retiradas

| Hipótesis | Veredicto |
|---|---|
| Caché de decisiones de OpenFGA | ⛔ **descartada** — el check responde PERMITE en el acto |
| `change_ownership` («la pista sin explorar») | ⛔ **no existe**. El 422 enumera las acciones válidas sobre tabla —`drop, write_data, read_data, get_metadata, commit, rename, include_in_list, undrop, get_tasks, control_tasks, set_protection`— y **no está** |

#### ⛔⛔ Y CUATRO trampas de medición en una sola sesión, todas de la misma familia

| | Qué pasó | Qué enseñó |
|---|---|---|
| 1 | El gate **perdió la salida del driver** antes de que el pod se limpiara → `SIN VEREDICTO` | ✅ **el arnés hizo lo correcto**: no lo contó como suspenso |
| 2 | ⭐ `str(e)[:400]` sobre un `Py4JJavaError` **se queda con «An error occurred while calling o99.append» y tira el `Caused by:`** | **en Py4J la causa va al FINAL.** El dato existía y **el formato lo destruyó** |
| 3 | ⭐ La primera sonda cogió `warehouses[0]` y midió **un warehouse distinto** del que falla → falso PERMITE | **un permiso medido en el sitio equivocado es un falso verde** |
| 4 | Se comprobó la cara y el escritor, **pero no a quien de verdad pregunta** | **medir la identidad equivocada responde otra pregunta** |

> **Regla, y generaliza las cuatro:** *no basta con que la sonda mida bien; tiene que
> medir **el mismo objeto, la misma identidad y el mismo momento** que el sistema
> real. Un verde sobre otra coordenada es peor que no medir.*

### 🏁 El reenvío del commit — ARREGLADO en DOS capas

#### Capa 1 · la cara de producción no era la que creíamos

**`whoami` responde por QUIEN EJECUTA el script, no por el runtime desplegado.**
`lakekeeper-face-assignment.ts` lo usaba para descubrir «la cara», así que corrido
desde un portátil con `.env.local` concedió los grants a **`lakekeeper-operator`** —
que no es la cara de producción.

Deducido sin poder leer el secreto de Vercel (los valores salen vacíos en
`vercel env pull`, son *Encrypted*):

```
las lecturas en prod FUNCIONAN          => la cara tiene `select`
el commit FALLA                         => la cara NO tiene `modify`
`lakekeeper-operator` SÍ tiene `modify` => la cara NO es `operator`
```

⇒ Es **`service-account-lakekeeper-index-catalog`** (`oidc~bc8c8a9e…`), que tenía
sólo `select`. Concedido `describe·create·modify` en **9/9** warehouses. El script
ahora exige `--principal=oidc~…` y avisa de que `whoami` no sirve en remoto.

**Y el error cambió al instante, que es la prueba:**

```
ANTES:  ForbiddenException: can_commit forbidden
AHORA:  CommitFailedException: CatalogCommitConflicts
```

#### ⭐⭐ Capa 2 · la cara DESTRUÍA los snapshot-id de 64 bits

Los dos números del conflicto comparten 17 dígitos. No era concurrencia:

```
Lakekeeper manda : current-snapshot-id = 2624199754595337768
Node JSON.parse  : current-snapshot-id = 2624199754595337700   <- destruido
```

Los `snapshot-id` de Iceberg son **enteros de 64 bits** (~2,6·10¹⁸) y en JavaScript
**todo número es un double**: el último entero exacto es 2⁵³−1 = 9.007.199.254.740.991.
`route.ts:271` hacía `JSON.parse(text)` y devolvía `NextResponse.json(...)`.

⇒ El motor leía el id mutilado y al commitear afirmaba *«el snapshot actual debe ser
…700»* contra un catálogo que tenía **…768** ⇒ **conflicto de concurrencia optimista
PERMANENTE, sin que existiera concurrencia alguna.**

⚠️ **Y sólo mordía en la rama de credencial vendida.** El camino por defecto devuelve
`new NextResponse(text)` —crudo, intacto—, así que **las lecturas pasaban desde
siempre y sólo moría la escritura**. Sumado a que *el único escritor esquivaba la
puerta*, nadie podía encontrarlo.

⇒ **No era deuda de Spark: le habría pasado igual a StarRocks, a DuckDB y a
PyIceberg.**

**Arreglo:** [`lib/governance/lossless-json.ts`](../../lib/governance/lossless-json.ts)
— round-trip sin pérdida con `JSON.rawJSON` (Node 22), sin dependencias, con
`soportaLossless()` que lo verifica **de extremo a extremo** porque una API ausente
degradaría en silencio al fallo que el módulo existe para impedir. **6/6 tests.**

#### 🏁🏁 S5·1 CERRADO — la escritura gobernada existe, por primera vez

Desplegada la cara (`dpl_BP7t14yeGDV8e47XmbredMN8WW58`) y re-corrido el gate:

```
S51RESULT: escritura_firmada=ok op=4d986ab2-9f2c-4cf6-b958-ee4f53eb16ee
S51RESULT: escritura_sin_firma=ok
S51RESULT: filas_despues=6                (eran 4)
```

Y verificado **contra el catálogo**, no contra la salida del job:

```
2624199754595337768  append  recs=4  firma=no                     <- el original
6913339168210360037  append  recs=5  firma=4d986ab2-9f2c-4cf6…    <- LA FIRMADA
4051703105752557017  append  recs=6  firma=no                     <- control negativo
```

⇒ **Los dos gates pasan.** La firma viaja **dentro del mismo commit** que los datos
—dato y procedencia no se pueden desincronizar— y la escritura sin firma **no** la
lleva, que es lo que impide que un verde signifique sólo «apareció un snapshot».

⇒ Retira el veredicto `unverifiable` de `ratify.ts` y el `attributable: false` de
`withDmlControlPlane`: **el motor SÍ puede marcar el snapshot.**

⚠️ **Lo que queda, y es nuevo y estrecho:** leer las **tablas de metadata** de
Iceberg por la puerta falla —

```
ForbiddenException: lakekeeper-spark-etl no puede loadTable (unknown-table)
```

— porque el vending de la cara resuelve un `datasetId` desde el nombre de la tabla y
`{fqn}.snapshots` **no es un dataset**. No bloquea la escritura; bloquea la
introspección (`.snapshots`, `.history`, `.files`), que es justo lo que necesita el
**mantenimiento Iceberg** (S5·2-5 / B7).

### 🏁 B0 · la latencia del puente — MEDIDA

```
sesion_abierta_ms=599
FRIA select-1    p50=124,6ms  p95=215,1ms   1a=5.832ms
FRIA aritmetica  p50= 98,3ms  p95=239,8ms
FRIA range-agg   p50=225,0ms  p95=461,5ms
SUELO_DEL_PUENTE_p50=145,2ms
```

⭐⭐ **Una sesión FRÍA cuesta 47× una caliente** (5.832 ms vs 125 ms) ⇒ valida el
`SparkConnectServer` de larga vida + puente **con estado**, y **mata** la variante de
abrir sesión por petición desde Vercel.

⭐ El suelo es **23× menor** que los 3,4 s/query de Trino ⇒ **aquello era topología,
no motor**, como se sospechaba.

⬜ Falta: la familia REAL (coste de topología), el salto WAN desde Vercel, y
concurrencia.

### ⛔ Efecto colateral: el deploy llevaba 800 MB de transcripciones a producción

Desplegar el arreglo de arriba falló dos veces seguidas:

```
Error: Upload aborted        (×4 reintentos)     ...y `vercel` sale con CÓDIGO 0
```

Medido:

| Directorio | Tamaño | ¿En `.vercelignore`? |
|---|---|---|
| **`.claude`** | **800,8 MB** | ⛔ **NO** |
| `services` | 634,8 MB | ✅ |
| `public` | 359,6 MB | ✅ (necesario) |

**`.claude` son los datos de sesión de Claude Code**, y estaban viajando en **cada
deploy**. Los de 3-5 h antes funcionaron porque el directorio **cruzó el umbral hoy**,
durante esta misma sesión.

⚠️ **Y el tamaño es la razón menor: las transcripciones pueden contener secretos
pegados en el chat.** Un bundle de producción no es sitio para eso. Añadido
`/.claude/` a [`.vercelignore`](../../.vercelignore).

⚠️ Y otra vez el patrón del día: **`vercel` falló y devolvió exit code 0.** Mirar sólo
el código de salida habría dado el deploy por bueno.

### 🏁 El hueco de las tablas de metadata — cerrado

El cliente Iceberg **no** pide `tables/ds_x$snapshots`: mete la tabla base en el
**namespace** y pide la metadata como si fuera una tabla:

```
GET /v1/{prefix}/namespaces/main␟test␟ds_bc8c…/tables/snapshots
```

⇒ `table = "snapshots"` ⇒ `datasetIdFromTableName` → `null` ⇒ `unknown-table`.
**Correcto según su propia regla y aun así equivocado:** sí sabíamos de qué tabla
hablaban, estaba en el namespace.

`resolveDatasetTarget` (`lib/governance/catalog-authz.ts`) lo traduce al dataset
base, cableado en los **tres** sitios: autorización, **comprobación de pertenencia al
inquilino** y vending. El segundo importa — sin él, `…/tables/snapshots` se saltaría
el control de inquilino **justo en la superficie que expone rutas de fichero e
historial**. No relaja nada: se autoriza con el privilegio de siempre.
**155/155 en la suite de gobernanza.**

### 🏁 B1 · el puente HTTP → Spark Connect, en pie

```
[OK] P0 readyz EJECUTA · P1 SELECT 104ms · P2 asincrona+sondeo · P3 negativo
[OK] P4 cancelar (terminal no reescribible) · P5 404       ->  VERDE 6/6
```

`services/spark-bridge/` · `ClusterIP`.

### 🏁 B2 · identidad y multi-tenencia — 7/7

```
[OK] G0/G1/G1b  401 sin token · firma invalida · caducado
[OK] G2  A lee SU tabla        count=6  (las 6 filas que dejo S5·1)
[OK] G3  NEGATIVO B->tabla A   DENEGADO
         «la tabla no es del inquilino declarado (w_cccc70a5…)»
[OK] G4  sentencia ajena       propio=200 · ajeno=404
[OK] G5  pool                  vivas=2, prefijos distintos
```

⭐⭐ **Quien deniega en G3 no es el puente: es la CARA.** La comprobación cruzada de
Index —*«la tabla contradice al prefijo declarado»*— sujeta el aislamiento aunque al
puente lo engañaran. **Dos líneas, y la de dentro es la que aguanta.**

⭐ **B2·0 y B2·1 fueron los prerrequisitos que no estaban escritos:** el
`SparkConnectServer` estaba **desnudo** (sin Iceberg, sin extensiones, sin catálogo —
por eso B0 midió `SELECT 1`), y hubo que verificar que **el catálogo se puede definir
POR SESIÓN**. Los dos, verdes. Un servidor sirve N inquilinos.

⚠️ Dos APIs que **no existen en Spark Connect** y que uno usaría por costumbre del
Spark clásico: `spec.deps`/`spec.sparkConf` en el CRD (van en `spec.args`) y
`newSession()` (va `.create()` — y `.getOrCreate()` habría dado **la misma sesión a
dos inquilinos**, que es una fuga, no un error visible).

### ⛔ Balance de la sesión: SIETE trampas de medición

| | Qué |
|---|---|
| 1 | El gate perdió la salida del driver → `SIN VEREDICTO` (✅ el arnés acertó) |
| 2 | `str(e)[:400]` sobre `Py4JJavaError` **tira el `Caused by:`** — la causa va al final |
| 3 | La sonda cogió `warehouses[0]` → midió **otro warehouse** |
| 4 | Se midió la cara y el escritor, **no a quien de verdad pregunta** |
| 5 | La sonda de snapshots usó `fetch().json()` → **imprimió el id ya corrompido** |
| 6 | El vigilante comparó `Completed` (columna `STATUS`) contra `Succeeded` (fase) |
| 7 | ⭐ **El arreglo de la nº2, aplicado al revés.** Tras aprender que en `Py4JJavaError` la causa va al FINAL, el puente cortaba los errores por la cola — y en Spark Connect el mensaje va al **PRINCIPIO**. P3 pasó el gate mostrando sólo marcos de pila, porque el gate comprobaba `longitud > 20`. **Un umbral de longitud no mide utilidad.** ⇒ al truncar no se elige extremo: **se conservan los dos** |

> **La regla que las cubre todas:** *no basta con que la sonda mida bien. Tiene que
> medir **el mismo objeto, la misma identidad, el mismo momento y con el mismo
> vocabulario** que el sistema real. Un verde sobre otra coordenada es peor que no
> medir.*

---

## 13 · Fuentes de la investigación

- [Lakekeeper · Storage](https://docs.lakekeeper.io/docs/nightly/storage/) · [repo](https://github.com/lakekeeper/lakekeeper)
- [REST Catalog Credential Vending](https://iceberglakehouse.com/iceberg/rest-catalog-credential-vending/)
- [Iceberg Access Control Patterns](https://iceberglakehouse.com/iceberg/iceberg-access-control/) · [Row/Column-Level Access Control](https://iceberglakehouse.com/posts/iceberg-row-column-access-control/)
- [Comet vs Gluten](https://datafusion.apache.org/comet/about/gluten_comparison.html) · [State of Native Execution for Spark](https://sparkingscala.com/latest/2026/06/12/native-execution-landscape-2026/)
- [Stackable · Spark Connect](https://docs.stackable.tech/home/stable/spark-k8s/usage-guide/spark-connect/) · [CHANGELOG](https://github.com/stackabletech/spark-k8s-operator/blob/main/CHANGELOG.md)
