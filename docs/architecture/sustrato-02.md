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
| **S5·1** | la escritura que firma | ⛔ **BLOQUEADA en `can_commit`** — ver §5·ter | 🔴 |
| **S5·2-5** | mantenimiento | approach: [`s5-write-maintenance-approach.md`](s5-write-maintenance-approach.md) | ⬜ |
| **S6·0** | `SparkConnectServer` arriba | pod `1/1` + 2 executors | 🏁 |
| **S6·1** | conectividad gRPC | ✅ dentro del cluster · ⬜ por el Gateway | 🟡 |
| **S6·2-5** | latencia y concurrencia | ⛔ **RETIRADAS** — ver §5·quater | ❌ |
| **R0-R5** | **absorción de StarRocks** | handoff: [`handoff-2026-08-09.md`](handoff-2026-08-09.md) | ⬜ **SIGUIENTE** |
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

## 10 · Fuentes de la investigación

- [Lakekeeper · Storage](https://docs.lakekeeper.io/docs/nightly/storage/) · [repo](https://github.com/lakekeeper/lakekeeper)
- [REST Catalog Credential Vending](https://iceberglakehouse.com/iceberg/rest-catalog-credential-vending/)
- [Iceberg Access Control Patterns](https://iceberglakehouse.com/iceberg/iceberg-access-control/) · [Row/Column-Level Access Control](https://iceberglakehouse.com/posts/iceberg-row-column-access-control/)
- [Comet vs Gluten](https://datafusion.apache.org/comet/about/gluten_comparison.html) · [State of Native Execution for Spark](https://sparkingscala.com/latest/2026/06/12/native-execution-landscape-2026/)
- [Stackable · Spark Connect](https://docs.stackable.tech/home/stable/spark-k8s/usage-guide/spark-connect/) · [CHANGELOG](https://github.com/stackabletech/spark-k8s-operator/blob/main/CHANGELOG.md)
