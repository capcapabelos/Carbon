# Runbook · Absorción de Trino como motor distribuido de la plataforma

> # 🗄️ IMAGEN LEGACY — REGISTRO DE LO QUE PASÓ, NO PLAN VIGENTE
>
> **Congelado el 2026-08-11.** Trino se **demolió el 2026-08-09**. Este runbook levantó
> el cluster que hoy corre **Spark** (y por eso sigue llamándose
> `trino-compute-clone`), así que su valor no es cero: **describe cómo se construyó el
> sustrato que seguimos usando** — operador, TLS, OIDC, FTE, Gateway.
>
> ⛔ **Pero NO se ejecuta.** Los pasos que instalan o configuran Trino apuntan a un motor
> que ya no existe. Lo vigente manda desde [`sustrato-04.md`](../architecture/sustrato-04.md)
> §8, que es donde está el encendido/apagado real del cómputo.

> **Runbook de ejecución, no approach.** El *por qué* y la topología de referencia están
> en [trino-substrate-approach.md](../architecture/trino-substrate-approach.md). Aquí
> está el **cómo**, paso a paso, con sus gates y su rollback.
>
> **Alcance:** levantar Trino como motor distribuido de Carbon **por la vía de la
> industria** — Kubernetes, operador, TLS, OIDC, OPA, FTE, Gateway — y **retirar** el
> `docker-compose` de la VM de OpenMetadata, que es legacy.
>
> ⚠️ **Convención heredada del resto de runbooks:** lo marcado **`[confirmar]`** cambia
> entre versiones y se verifica **en el momento de ejecutar**, no se copia a ciegas.
> Lo demás es alcance y decisión.
>
> ---
>
> # ⭐ ESTE RUNBOOK EJECUTA UN VIRAJE — **[trino-first-viraje.md](../architecture/trino-first-viraje.md)**
>
> **Cambio de rumbo oficial del 2026-08-06, tomado con F1 ya cerrada.** En una frase:
>
> > *Casi todo el sustrato se construyó sin saber que íbamos a adoptar un motor
> > distribuido gobernado. Se adopta Trino como dicta el estándar de la industria, y lo
> > que exista para suplir su ausencia se retira — no al revés.*
>
> Ese documento **manda sobre éste** donde discrepen. Lo que cambia aquí, en concreto:
> **F2** apunta al warehouse **del inquilino** (ya hay 8 activos y vacíos), **F4 sube de
> importancia** (es donde Index cobra su brazo ejecutor), **F6** incorpora *cluster por
> inquilino*, y **F7** arrastra la retirada del comparador cross-engine.
>
> ---
>
> ## 🏁 ESTADO AL 2026-08-08 — LEER PRIMERO
>
> | Fase | Estado |
> |---|---|
> | **F0-F4** | 🏁 cluster · Trino con TLS · catálogo por la cara · JWT · OPA/OpenFGA |
> | **F5·0 / F5·a / F5·b** | 🏁 sitio · **FTE con control negativo** · suspensión (`trino-suspend.sh`) |
> | **F5·c · Spot** | ⛔ `PREEMPTIBLE_CPUS = 0` — es **facturación**, no ingeniería |
> | **Operador** | 🏁 Stackable **26.7**, Trino **481** — cerró `GHSA-x27p-5f68-m644` (§8·bis) |
> | **F6 · exposición** | 🏁 **`https://trino.paladio.io`** con certificado de **Google Trust Services**, Gateway L7 global (§8·ter) |
> | **F7·a · 3er brazo** | 🏁 DuckDB 25/25 · Trino 17/25 · las 8 divergencias DECIDIDAS en `lib/compute/dialect-divergence.ts` |
> | **F7·b · el SQL Editor por Trino** | ⬜ **SIGUIENTE** — approach en [f7b-trino-sql-editor-approach.md](../architecture/f7b-trino-sql-editor-approach.md) |
> | F8 · retirar la VM | ⬜ |
>
> ### ⭐ Lo que hay que saber para retomar
>
> - **El motor está listo y NADIE lo llama.** `lib/compute/junction.ts:1534` tiene
>   `getSqlEngine('duckdb')` **cableado a fuego**: el SQL Editor entra por la puerta
>   (`runQuery`) pero siempre acaba en DuckDB, en lectura y en DML.
> - **Decisión del owner: Carbon SQL ES Trino SQL, DuckDB sale.** Primero LECTURA;
>   la escritura va después (ver `platform-thesis.md` §D-bis).
> - **La cuña del producto** está en
>   [federated-catalog-wedge.md](../architecture/federated-catalog-wedge.md), y el
>   norte en [platform-thesis.md](../architecture/platform-thesis.md) — ojo: **«Pod»
>   está SUPRIMIDO**; la unidad de valor es el **grafo**.
> - **Cabo suelto de F5:** los workers reiniciaron 7 veces sin causa determinada. Al
>   despertar, capturar `lastState` y `logs --previous` en cuanto suba el contador.
> - El cluster **se suspende** con `bash infra/gke/trino-suspend.sh off` (~137 €/mes
>   de ahorro mientras está abajo).
>
> ---
>
> <details><summary>Estado histórico al 2026-08-06 (se conserva como registro)</summary>
>
> ## ESTADO AL 2026-08-06
>
> | Fase | Estado |
> |---|---|
> | **F0** · cluster + operador | 🏁 **COMPLETADO Y VERIFICADO** |
> | **F1** · primer `TrinoCluster` con TLS | 🏁 **COMPLETADO 2026-08-06 — los CUATRO gates verdes.** Trino **470** sirviendo por HTTPS, 1 worker registrado, **HTTP plano cerrado** y `SELECT count(*) FROM tpch.tiny.nation` → **25**. Manifiesto: [`infra/gke/f1-trino.yaml`](../../infra/gke/f1-trino.yaml). ⚠️ El gate ③ **falló a la primera** y su causa cambia el runbook — ver §3 |
> | **F2** · catálogo contra `/api/iceberg` | 🏁 **COMPLETADA 2026-08-06 — los ONCE gates verdes.** Trino lee datos reales **por la cara**: `SELECT * → [[1,"norte",10.5],…]`, agregación distribuida, y los negativos deniegan (schema sin grant · `CREATE TABLE` · `INSERT`). **Sin migrar una sola tabla**: se creó un dataset canario que nace en el warehouse de su inquilino por construcción. Manifiesto [`infra/gke/f2-catalog.yaml`](../../infra/gke/f2-catalog.yaml) · canario `scripts/dataspaces/f2-canary.ts` · detalle: [f2-catalog-substrate-approach.md](../architecture/f2-catalog-substrate-approach.md) |
> | **F3** · OIDC + JWT | 🟡 **F3·a (JWT) COMPLETADA 2026-08-06** — el motor **ya no ejecuta sin identidad**: `X-Trino-User` → **401**, token de `trino-junction` → query verde, y `SELECT current_user` → **`trino-junction`** (el mismo `principal_id` que los grants de Index). ⬜ **F3·b (OIDC de personas) va con F6**: su `redirectUri` es `https://trino.paladio.io/oauth2/callback` y exige **exponer Trino + certificado público**. Approach: [f3-identidad-approach.md](../architecture/f3-identidad-approach.md) |
> | **F4** · OPA | 🏁 **COMPLETADA 2026-08-07 — LA AUTORIZACIÓN VIVE EN EL MOTOR.** OpenFGA desplegado · Lakekeeper autorizando (modelo v4.0, 398 tuplas, 9 warehouses al mínimo privilegio, `facade-smoke` VERDE) · **bridge OPA cableado a Trino**. ⭐ **El gate que lo prueba: revocar el grant ⇒ `Access Denied: Cannot access catalog carbon` — mensaje de TRINO, no de la cara ⇒ la query se corta EN EL MOTOR**; devolver el grant ⇒ `[[3]]`. Runbooks: [openfga-standup.md](openfga-standup.md) · [f4-1-poblar-openfga.md](f4-1-poblar-openfga.md) · [f4-3-bridge-opa.md](f4-3-bridge-opa.md) |
> | **F5·0** · sitio (P5) | 🏁 **COMPLETADA 2026-08-07.** `main-pool-3` con discos de **50 GB** ⇒ cuota SSD **202/250 → 102/250**, y el techo pasa de **2 nodos a 5**. No era una propina de 9 €/mes: **era el bloqueante**, y el autoescalador lo decía con `GCE quota exceeded` |
> | **F5·a** · FTE | 🏁 **COMPLETADA 2026-08-07 — con control negativo.** `retry-policy=TASK` + exchange en `gs://carbon-trino-exchange`. ⭐ El gate que lo prueba: matar un worker en seco con FTE ⇒ **9.999.832 en 242 s**; **el mismo golpe con `retry-policy=NONE` ⇒ `REMOTE_TASK_ERROR` en 55 s**. Approach y los 9 hallazgos: [f5-fte-autoescalado-approach.md](../architecture/f5-fte-autoescalado-approach.md) |
> | **F5·b** · elasticidad | 🏁 **COMPLETADA 2026-08-07, y NO como estaba escrita.** ⛔ El *autoescalado por cola* **no es posible** con Stackable 25.3: `TrinoCluster` no tiene subrecurso `/scale` (KEDA no puede apuntarle) y **escalar el StatefulSet lo revierte el operador en 25 s**; la única vía sería `reconciliationPaused`, que apaga la reconciliación entera. ✅ En su lugar, **suspensión nativa** (`clusterOperation.stopped`) con [`infra/gke/trino-suspend.sh`](../../infra/gke/trino-suspend.sh): **4 nodos → 1 en ~14 min**, y despertar en **330 s**. ⭐ Y la razón de fondo: **no se puede autoescalar por cola un sistema cuya cola sólo existe mientras está encendido** — el disparador del scale-to-zero tiene que venir de fuera (hoy humano/cron; con F6, la primera petición) |
> | **F5·c** · Spot (P1) | ⛔ **BLOQUEADA, y NO es técnica: `PREEMPTIBLE_CPUS = 0`.** La cuenta está en trial y Google no concede cuota de Spot a cuentas de prueba ⇒ **el 80 % del ahorro no lo desbloquea F5: lo desbloquea convertir la cuenta en de pago** |
> | F6 · Gateway · F7 · adaptador · F8 · retirar la VM | ⬜ |
>
> > ### ⛔ CORREGIDO 2026-08-07 · «F5 desbloquea el 80 % del ahorro» era MEDIA VERDAD
> >
> > La dependencia lógica es correcta (Spot exige FTE, scale-to-zero exige el
> > autoescalado). Lo que faltaba es que **la primera mitad de la llave no está pedida**:
> > `PREEMPTIBLE_CPUS` está a **0/0**, medido. F5 se puede terminar entera y perfecta y
> > Spot seguirá siendo imposible. **FTE vale por sí misma** —resiliencia real, medida
> > arriba— pero justificarla por el ahorro era construir la segunda mitad de una llave
> > cuya primera mitad es una decisión de facturación, no de ingeniería.
>
> ### F0 · el inventario exacto de lo que quedó montado
>
> | Pieza | Identidad | Verificado con |
> |---|---|---|
> | **Proyecto** | `trino-k8s` · nº `883735825877` — **dedicado** | — |
> | **Cluster** | `trino-compute-clone` · **regional** `europe-west1` · nodos sólo en `-b` · K8s `1.35.6-gke.1250000` · canal *Regular* | `Status: Running` |
> | **Node pool** | `main-pool-2` · `n2-standard-2` · **pd-balanced** 100 GB · autoescalado **1→3** · secure boot + integrity monitoring · `workload-metadata=GKE_METADATA` | `node-pools describe` |
> | **SA de los nodos** | `gke-node-carbon@trino-k8s.iam.gserviceaccount.com` — **mínima**: `logging.logWriter` · `monitoring.metricWriter` · `monitoring.viewer` · `stackdriver.resourceMetadata.writer` | `describe … config.serviceAccount` |
> | **Cifrado de Secrets** | Cloud KMS `carbon-gke/gke-secrets` · SOFTWARE · `europe-west1` · binding al agente `service-883735825877@container-engine-robot` | `kms keys get-iam-policy` |
> | **Salida a internet** | Cloud NAT `carbon-nat` sobre `carbon-nat-router` · IPs **auto** · `ALL_SUBNETWORKS_ALL_IP_RANGES` | `routers nats describe` |
> | **Plano de control** | endpoint **DNS** (IAM) + endpoint IPv4 `34.14.96.93` con red autorizada `87.219.91.53/32` | `kubectl` vía `--dns-endpoint` |
> | **Red** | nodos **privados** · Dataplane V2 · Gateway API · NodeLocal DNSCache · pods `/17`, 110/nodo | — |
> | **Operadores** | Stackable **25.3.0** (`commons`·`secret`·`listener`·`trino`) en ns `stackable-operators` — **la última estable**, confirmado con `helm search --versions` | `helm list -A` |
> | **CRDs** | `trinoclusters.trino.stackable.tech` · `trinocatalogs.trino.stackable.tech` | `kubectl get crd` |
> | **Keycloak** (realm `lakehouse`) | `trino-users` (*standard flow*) · `trino-junction` (*service account*) | — |
> | **DNS** | `trino.paladio.io` → **`34.78.181.113`** (IP reservada, zona GoDaddy) | **resuelto desde `8.8.8.8` y `1.1.1.1`** ✅ |
>
> **Gate de F0 — los tres, cumplidos:** los dos CRDs existen · los cuatro operadores en
> `Running` · ningún pod en `Pending` (`No resources found`).
>
> **⚠️ CABOS SUELTOS, por orden de importancia:**
>
> 1. ✅ **RESUELTO** — el pool corre con la SA mínima `gke-node-carbon@`. *(Lección: la
>    SA de un node pool **sólo se fija al crearlo**; `--service-account`/`--scopes` van
>    DENTRO del `node-pools create`, no sueltas. Arreglarlo es recrear el pool: 3 min
>    sin estado hoy, tirar el cluster abajo cuando Trino esté encima.)*
> 2. ✅ **RESUELTO** — `trino.paladio.io` → `34.78.181.113`, resolviendo ya en los
>    resolvers públicos. Queda **el certificado**, que se emite en F1/F6 cuando exista
>    el balanceador. *(Se reservó la IP **antes** del balanceador a propósito: si no,
>    hay huevo-y-gallina — el registro DNS necesita una IP y la IP la crea el LB, y
>    ACME exige que el DNS ya resuelva cuando pide el certificado.)*
>    ✅ `[confirmar]` **CERRADO (2026-08-06)**: `gcloud compute addresses list` la lista
>    como `trino-lb` · **`RESERVED`**, no efímera. Y `trino.paladio.io` resuelve a esa
>    IP desde `8.8.8.8` **y** `1.1.1.1`.
> 3. **El NAT usa IPs auto-asignadas.** El día que Lakekeeper/Index/Keycloak deban
>    aceptar sólo tráfico del cluster, harán falta **IPs de NAT estáticas**.
> 4. **Cuenta GCP en trial** (87 días desde el 2026-08-05). 💰 La factura medida y las
>    palancas para bajarla —hasta un **80 %**, y de dónde sale— están en
>    [trino-gke-coste.md](trino-gke-coste.md). Dos que afectan a decisiones **ya
>    tomadas**: el free tier de GKE **no cubre clusters regionales** (63 €/mes que un
>    cluster zonal no paga) y **en Spot, N2 sale más barata que N2D** — al revés que en
>    on-demand, que es la tabla que todo el mundo mira.
> 5. **Secretos que pasaron por el chat** — los dos de Keycloak y el `client_secret` de
>    `lakekeeper-duck-server`. Rotar antes de tener clientes reales.
>
> > ### 📊 Y un dato de dimensionamiento, medido al terminar F0
>
> El autoescalador subió **solo de 1 a 2 nodos**. Consecuencias con número:
>
> - **coste real ~$201/mes** ($73 + 2 × $64), **todavía sin Trino**;
> - con `max 3`, a Trino le queda **un nodo**.
>
> Y una ineficiencia de fondo: **dos nodos pequeños pagan el impuesto de sistema dos
> veces** (~500m de CPU y ~1,8 GB reservados por nodo). Es justo lo que avisa el Helm
> oficial — *«Trino works best with fewer pods each having more resources available»*.
>
> ⇒ Los límites del autoescalador **se actualizan en caliente** (no hace falta recrear):
> `gcloud container node-pools update … --max-nodes 4`. Y **los workers de Trino van en
> su propio pool**, con máquinas mayores y **Spot** — donde el ahorro es real y la
> preemption la absorbe FTE. `main-pool-2` se queda como sistema + coordinador.
>
> > #### 🔴 CORREGIDO (2026-08-06): la culpa NO era de los addons de GKE
> >
> > Arriba se atribuyó el 2º nodo a *«los addons de GKE, con todo el stack de Managed
> > Prometheus dentro»*. **Se midió, y es falso.** Managed Prometheus (`gmp-system`)
> > pide **11m de CPU en total**. Quien no cabía eran **los propios operadores de
> > Stackable**:
> >
> > | | CPU solicitada | CPU usada de verdad |
> > |---|---|---|
> > | `gmp-system` | 11m | ~1m |
> > | **los 4 operadores Stackable** | **1500m** — el **39 %** del cluster entero | **7m** (1m por pod) |
> >
> > `secret-operator` pedía 300m **por nodo** y usaba 1m; `commons-operator` pedía
> > **1024Mi** de memoria y usaba **5Mi**. Los nodos marcaban **7-8 % de CPU real** con
> > los `requests` al 86 % y 81 % — y **el scheduler mira `requests`, no uso**.
> >
> > ⇒ *Se observó un síntoma (dos nodos) y se nombró un culpable plausible sin medirlo.*
> > Es el mismo error que §3.1 de [trino-openmetadata-warehouse.md](../architecture/trino-openmetadata-warehouse.md)
> > ya tiene escrito —*«se midió una implementación y se concluyó sobre una capacidad»*—
> > sólo que aquí ni siquiera se midió.
> >
> > ✅ **RESUELTO** — los cuatro operadores están dimensionados en
> > [`infra/gke/stackable-operators.sh`](../../infra/gke/stackable-operators.sh)
> > (`requests` bajos, `limits` holgados: es un controlador, no un motor). Liberados
> > **1010m**, y con eso **el coordinador y el worker de F1 caben en los dos nodos ya
> > pagados** — el 3er nodo no se enciende (**−68 €/mes**).
> >
> > 💰 **El resto de palancas de coste, medidas contra el catálogo de facturación real,
> > están en [trino-gke-coste.md](trino-gke-coste.md)** — incluido que el free tier de
> > GKE **no cubre clusters regionales** (63 €/mes) y que **en Spot, N2 es más barata
> > que N2D**, al revés que en on-demand.

> ### ✅ RESUELTO · la versión de Trino es **470**, y no es una preferencia
>
> El `[confirmar]` estaba justificado: **el operador 25.3 NO soporta Trino 483.** Sus
> tres versiones son **470**, 455 *(deprecated)* y 451 *(LTS)*.
>
> Y un segundo filtro decide sola la elección: nuestros namespaces son de **dos
> niveles** (`main.default`), y **Trino sólo soporta namespaces anidados en el catálogo
> REST desde la 463**. Con **451**, `iceberg.rest-catalog.nested-namespace-enabled` ni
> siquiera existe ⇒ **el catálogo aparecería VACÍO, sin error** — exactamente el fallo
> que [trino-openmetadata-warehouse.md §3.3](../architecture/trino-openmetadata-warehouse.md)
> ya calificó de *«el más caro de la lista, porque parece un problema de permisos y no
> lo es»*.
>
> ⇒ **470 es la única de las tres que puede ver nuestras tablas.**
>
> *(El Trino de la VM de OpenMetadata corre la 483. La diferencia es irrelevante: son
> dos despliegues independientes, y F8 retira el de la VM.)*

---

</details>

## 0 · Antes de tocar nada: lo que este runbook CAMBIA en la arquitectura

**Adoptar Trino de verdad no es añadir un motor. Es mover el punto de control.** Cuatro
cosas que hoy dice el diseño de Junction dejan de ser ciertas, y conviene decirlas antes
de ejecutar y no después:

| # | Lo que dice hoy | Por qué deja de sostenerse con Trino |
|---|---|---|
| **1** | *«Junction es la puerta única»* ([junction.md](../architecture/junction.md)) | Los clientes externos —BI, notebooks, Stardog, cualquier JDBC— **entran por Trino, no por Junction**. Si el control vive en la capa de aplicación, esos clientes lo esquivan por definición. **El punto de aplicación baja a la cara Iceberg + OPA.** Junction pasa a ser *un cliente privilegiado*, no la puerta |
| **2** | *«el motor es un ejecutor CIEGO»*, con el `QueryRequest` cerrado y la rebanada pre-autorizada | Es una abstracción **con forma de DuckDB**: sirve cuando el motor no tiene capa de autorización. Trino sí la tiene, y mejor que la nuestra — **row filters y column masks NO se pueden precalcular en Node**, porque dependen de la fila. Forzar Trino por el contrato de motor ciego tira justo la capacidad por la que lo adoptamos |
| **3** | *«la capa-3 seleccionará el motor»* | **Trino Gateway ya es ese router**, con reglas, salud y blue/green, y lleva años en producción en Lyft y Expedia. Reimplementarlo en TypeScript sería competir con un proyecto del ecosistema |
| **4** | `features: []` poblado por el diferencial | Correcto como **gate de migración**, equivocado como contrato permanente: la industria estandariza un dialecto y mide **conformidad**, no mantiene una lista blanca cruzada entre motores para siempre. El tercer brazo es un instrumento de transición, no una capa |


> **El resumen, y es la decisión de fondo de este runbook:** con Trino dentro, la
> gobernanza deja de estar en la aplicación y pasa al **catálogo + OPA**, que es donde
> la ponen Unity Catalog y Polaris. Junction sigue siendo valiosísimo —resuelve
> identidad, binding, frescura, linaje y escritura— pero **deja de ser el único sitio
> donde se dice que no**.
>
> Esto **no invalida** los principios 11 y 12 de `junction.md` (*inert-first*,
> *no nombrar capas huecas*): los refuerza. Lo que invalida es el §159 de la tabla de
> superficies, donde el SQL Editor aparece como el chokepoint natural. Con Trino, el
> chokepoint es la cara.

---

## 1 · Las tres decisiones que NO son técnicas

Sin estas tres, el runbook no arranca. No las toma este documento:

| | Decisión | Por qué bloquea |
|---|---|---|
| **A** | **Proyecto y cluster GCP** (`[confirmar]` nombre y región) | La región fija la latencia contra R2 y el coste de egress |
| **B** | **Dominio del Gateway** — p. ej. `trino.<dominio>` | Caddy/cert-manager pide el certificado al arrancar y **necesita el DNS ya propagado**; en ese orden |
| **C** | **Realm y clientes de Keycloak** | Hacen falta **dos**: uno para usuarios (OIDC, *authorization code*) y otro para Junction (*client credentials*). Reutilizar uno para ambos mezcla dos ciclos de vida de secreto |

---

## 2 · F0 · El cluster y el operador

### 2.1 · GKE

**El cluster está EN CÓDIGO**, no en el formulario de la consola:

```bash
bash infra/gke/carbon-compute.sh
```

> ### Por qué es un script y no una pantalla
>
> El primer intento se hizo por la consola: una hora de decisiones y, al pulsar Create,
> `«Google Compute Engine does not have enough resources available to fulfill request:
> europe-west1»` — un **stockout**, falta de inventario en la zona. La respuesta
> correcta es cambiar de zona y reintentar; por formulario eso es rehacerlo todo.
>
> ```bash
> ZONA=europe-west1-c bash infra/gke/carbon-compute.sh    # el reintento entero
> ```
>
> Y el motivo de fondo: **este cluster no tiene estado**. Su forma barata de existir es
> **borrarlo cuando no se usa** — ~$137/mes encendido contra $0 borrado — y eso sólo es
> viable si crearlo es un comando.
>
> El script incluye lo que la consola deja fuera o esconde: la **cuenta de servicio
> mínima** de los nodos (la que propone la UI trae rol *Editor* sobre todo el
> proyecto), el **disco `pd-balanced`** (el default de la consola es `pd-standard`, o
> sea HDD), la **clave KMS** con su binding, y el **Cloud NAT** — sin el cual los nodos
> privados no descargan ni su primera imagen.

> ⚠️ **Autopilot vs Standard no es indiferente.** El Helm oficial avisa: *«Trino works
> best with fewer pods each having more resources available»* y **nunca dos pods de
> Trino en el mismo host físico**. En Autopilot no controlas la colocación; si vas a
> exigir anti-afinidad de verdad, Standard con node pools dedicados.

### 2.2 · El operador Stackable

```bash
stackablectl operator install trino commons secret listener   # [confirmar] la lista
kubectl get crd | grep -E 'trinoclusters|trinocatalogs'
```

**Por qué el operador y no el Helm suelto:** los CRDs son `TrinoCluster` **y
`TrinoCatalog`**. Ese segundo es la pieza que nos importa — con él, *«un catálogo por
warehouse de inquilino»* (la decisión de P2) deja de ser un fichero de propiedades y
pasa a ser **un recurso declarativo que se crea con el alta de la organización**.

> El Helm oficial del proyecto es perfectamente válido para **un** cluster, y es lo que
> el propio Trino recomienda para empezar. Sus huecos están documentados y hay que
> cubrirlos aparte: **no cubre autoscaling, ni secretos/TLS, ni exchange manager, ni
> HA**. Para una plataforma, esos cuatro no son opcionales.

Instalación real (Helm, que ya viene en Cloud Shell). **Los cuatro en el MISMO
namespace** — `commons`, `secret` y `listener` son dependencias del de Trino:

```bash
helm repo add stackable-stable https://repo.stackable.tech/repository/helm-stable/ && helm repo update
helm install --wait commons-operator  stackable-stable/commons-operator  -n stackable-operators --create-namespace
helm install --wait secret-operator   stackable-stable/secret-operator   -n stackable-operators
helm install --wait listener-operator stackable-stable/listener-operator -n stackable-operators
helm install --wait trino-operator    stackable-stable/trino-operator    -n stackable-operators
```

> **`-n stackable-operators` desde el primer comando.** Sin él van a `default`, y
> repartirlos entre dos namespaces es peor que tenerlos todos en el equivocado.
> *(Rehacerlo es `helm uninstall` + `helm install`: Helm **no borra los CRDs** al
> desinstalar, así que no se pierde nada mientras no haya un `TrinoCluster` encima.)*

**Gate F0:** los dos CRDs existen y los operadores están `Running`. Nada más — todavía
no hay Trino.

```bash
kubectl get crd | grep stackable        # → trinoclusters… y trinocatalogs…
kubectl get pods -n stackable-operators
helm list -A
```

---

### 🔴 Las tres trampas de F0, que costaron una noche

Ninguna se parece a su causa. Las tres son de nodos privados + configuración nueva.

#### ① El taint de gVisor — «pods `Pending` para siempre», sin mencionar gVisor

**Síntoma:** 13 pods de sistema en `Pending` durante 10 h, nodo `Ready`, recursos al
26 % de CPU. El autoscaler repitiendo `no.scale.up.mig.failing.predicate` 3.541 veces.

**Causa:** el node pool tenía **GKE Sandbox (gVisor)** activado, lo que le pone al nodo:

```
Taints: sandbox.gke.io/runtime=gvisor:NoSchedule
```

Sólo se programan pods que pidan explícitamente el runtime gVisor. Ningún componente de
sistema lo tolera. **Y el mensaje del autoscaler no dice «gVisor» en ninguna parte.**

**Diagnóstico** (el que da la respuesta, no otra hipótesis):

```bash
kubectl describe pod <uno-pendiente> -n kube-system | tail -20   # Events → la frase exacta
kubectl describe node <nodo> | grep -A3 "Taints:"
```

**Arreglo:** GKE Sandbox **no se puede desactivar en un pool existente**. Crear un pool
nuevo sin él, esperar a que su nodo esté `Ready`, y borrar el viejo. Sin estado, 3 min.

⇒ **Y no lo enciendas nunca para Trino**: gVisor intercepta llamadas al sistema, así que
además de esto le mete un impuesto de rendimiento a una JVM con mucha E/S.

#### ② Cloud NAT — antes de nada, o nada descarga su imagen

Nodos privados = sin IP pública = **sin salida a internet**. Sin NAT, los pods no bajan
imágenes y el error (`ImagePullBackOff`, o pods que nunca arrancan) no menciona el NAT.

```bash
gcloud compute routers create carbon-nat-router --network default --region europe-west1
gcloud compute routers nats create carbon-nat --router carbon-nat-router --region europe-west1 --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges
```

**`--nat-all-subnet-ip-ranges` no es opcional:** las IPs de los pods salen del rango
**secundario** de la subred, no del primario.

#### ③ `kubectl` desde Cloud Shell — `i/o timeout`, no «denegado»

Con **authorized networks** puesto a tu IP de casa, Cloud Shell sale por otra IP y el
paquete se descarta en el borde: **timeout**, que parece un cluster caído y no lo es.

```bash
gcloud container clusters get-credentials <cluster> --region europe-west1 --dns-endpoint
```

El endpoint DNS va por **IAM**, no por lista de IPs. `get-credentials` **sin la bandera
configura el endpoint IPv4** — hay que pedirlo explícitamente. Es también tu vía de
entrada el día que tu IP doméstica cambie.

#### ④ Bonus: *stockout* de capacidad

`Google Compute Engine does not have enough resources available to fulfill request` es
**inventario, no configuración**. Se resuelve cambiando de **zona** o de **serie de
máquina** (`n2d` es AMD y su inventario suele ser más fino que el de `n2`), no
reintentando igual.

---

## 3 · F1 · El primer cluster, con TLS desde el minuto uno

> ### 🎯 El approach de F1 — qué prueba y qué NO toca
>
> **F1 responde a una sola pregunta: ¿funciona el MOTOR, cifrado, en nuestro cluster?**
> Nada más. Y lo que deja fuera es tan importante como lo que mete:
>
> | F1 **NO** hace | Por qué | Dónde va |
> |---|---|---|
> | No expone Trino a internet — `listenerClass: cluster-internal` | La IP reservada y `trino.paladio.io` **esperan**. El gate de F1 es interno (`kubectl exec … curl`), así que exponer sólo añadiría superficie sin añadir prueba | F3 / F6 |
> | No conecta con nuestro catálogo — usa **`tpch`** | `tpch` va **dentro** de Trino: cero dependencias externas. Si F1 falla, es del motor; no puede ser de Lakekeeper, ni de la cara, ni de R2 | F2 |
> | No autentica usuarios | Sumar OIDC aquí mezclaría dos fallos distintos | F3 |
>
> ⭐ **La regla es una variable por fase.** Si F1 montara TLS + nuestro catálogo +
> exposición + identidad a la vez, un fallo podría ser cualquiera de las cuatro — y
> esta noche ya hemos visto lo que cuesta diagnosticar con varias causas candidatas
> abiertas a la vez.
>
> #### ✅ El riesgo nº 1 de F1 — **medido y RESUELTO** (2026-08-06)
>
> Era éste: el cluster tiene nodos `n2-standard-2` (~1,9 vCPU y ~6 GB **asignables**) y
> el sistema ya ocupa **dos**. Si los defaults de Stackable pedían más de lo que queda,
> los pods se quedaban en `Pending` — **el mismo síntoma del taint de gVisor, con otra
> causa**, y sin saberlo de antemano se diagnostica dos veces.
>
> **No era hipotético.** Medido antes de aplicar nada:
>
> | | CPU libre ANTES |
> |---|---|
> | nodo A (`…-pzqm`) | **256m** ⇒ el coordinador (300m) **no cabía** |
> | nodo B (`…-z7s4`) | **354m** ⇒ cabía uno, el worker **no** |
>
> La causa no era Trino: eran los **operadores**, reservando 1500m para usar 7m (ver el
> bloque corregido de F0). Dimensionados con
> [`infra/gke/stackable-operators.sh`](../../infra/gke/stackable-operators.sh) se
> liberaron **1010m**.
>
> > #### ⚠️ Y el efecto de SEGUNDO orden, que no estaba previsto: el cluster bajó a UN nodo
> >
> > Liberar 1010m dejó el nodo A al **26 % de utilización**, y el autoescalador hizo
> > justo lo que debe: **retirarlo**.
> >
> > ```
> > ScaleDown: removing node …-pzqm, utilization: {cpu 0.2615},
> >            pods to reschedule: commons-operator, kube-dns, konnectivity-agent
> > ```
> >
> > El nodo B **absorbió** esos pods y volvió a **1576m (81 %) — 354m libres**, que es
> > donde estaba antes. *La CPU liberada no se quedó libre: se convirtió en un nodo
> > menos.*
> >
> > **El ahorro es el mismo, y llega por otro camino:**
> >
> > | | nodos en reposo | nodos con F1 encima |
> > |---|---|---|
> > | antes | 2 | **3** (el worker no cabía en ninguno) |
> > | ahora | **1** | **2** |
> >
> > ⇒ **−68 €/mes con Trino encima, y otros −68 €/mes mientras no lo esté.**
> >
> > 🔴 **La consecuencia operativa que hay que saber ANTES de aplicar F1:** con un solo
> > nodo y 354m libres, el coordinador entra y **el worker se queda `Pending` hasta que
> > el autoescalador levante el segundo nodo** (~1-3 min). **Eso es lo esperado, no un
> > fallo** — y es el tercer `Pending` de este runbook con una causa distinta (gVisor ·
> > recursos · espera del autoescalador). Antes de diagnosticar, mirar:
> >
> > ```bash
> > kubectl get events -n trino --sort-by='.lastTimestamp' | grep -i scale
> > kubectl describe pod <el-pending> -n trino | tail -20
> > ```
> >
> > Si dice `TriggeredScaleUp`, sólo hay que esperar. Si dice
> > `no.scale.up.mig.failing.predicate`, es otra cosa.
>
> ⇒ **F1 ya no dispara un 3er nodo.** El techo del autoescalador está en `max 4` y el
> namespace `trino` creado, así que de los cuatro pasos del plan quedan **dos**.
>
> #### El plan, lo que queda
>
> 1. ~~`kubectl create namespace trino`~~ ✅ hecho
> 2. ~~subir el techo del autoescalador~~ ✅ hecho (`max 4`, verificado)
> 3. aplicar `TrinoCatalog` (tpch) + `TrinoCluster` (470, 1 coordinador + 1 worker)
> 4. los cuatro gates
>
> #### ✅ Los `[confirmar]` de esta fase — verificados contra el CRD instalado
>
> Contrastado con `kubectl explain trinoclusters.spec --recursive` —la fuente que no
> puede mentir, porque es el CRD que hay puesto— el **2026-08-06**. **El CR de abajo es
> correcto campo a campo:**
>
> | `[confirmar]` | Resultado |
> |---|---|
> | dónde vive `listenerClass` | en **`clusterConfig`**, como está escrito. Es un `enum`: `cluster-internal` · `external-unstable` · `external-stable` |
> | la forma del conector `tpch` | **`tpch: {}`**, sin campos — correcto |
> | ¿exige el operador un catálogo? | **SÍ.** `catalogLabelSelector` es `-required-` ⇒ el `TrinoCatalog` no es opcional en F1 |
> | `tls.serverSecretClass` / `internalSecretClass` | los dos existen, con esos nombres exactos |
> | `resources.cpu.{min,max}` + `memory.limit` | existen tal cual |
> | ¿existe la imagen 470? | **`470-stackable25.3.0` (amd64) confirmada en el registry.** Las únicas tres son 451/455/470 — **483 no existe** para el operador 25.3 |
> | `secretclass/tls` y `listenerclass/cluster-internal` | los dos presentes en el cluster |

**El orden importa: TLS primero.** OAuth 2.0 **exige** TLS en el coordinador; montar
primero sin TLS y añadirlo después significa que existe una ventana en la que el motor
sirve sin cifrar, y esa ventana siempre dura más de lo previsto.

```yaml
# f1-trino.yaml   ⚠️ [confirmar] cada campo contra `kubectl explain trinoclusters.spec
#                    --recursive` ANTES de aplicar: la forma cambia entre versiones
---
apiVersion: trino.stackable.tech/v1alpha1
kind: TrinoCatalog
metadata:
  name: tpch
  namespace: trino
  labels: { trino: carbon }        # ← lo que casa con catalogLabelSelector
spec:
  connector:
    tpch: {}                       # va DENTRO de Trino: cero dependencias externas
---
apiVersion: trino.stackable.tech/v1alpha1
kind: TrinoCluster
metadata:
  name: carbon
  namespace: trino
spec:
  image: { productVersion: "470" }        # ⚠️ NO 483 — el operador 25.3 no la tiene
  clusterConfig:
    catalogLabelSelector:
      matchLabels: { trino: carbon }
    listenerClass: cluster-internal       # F1 NO expone; la IP y el DNS esperan a F3/F6
    tls:
      serverSecretClass: tls               # TLS del coordinador
      internalSecretClass: tls             # ⭐ y el de coordinador↔workers
  # ⭐ los DOS overrides que F1 demostró imprescindibles — ver los dos bloques rojos
  coordinators:                            # (y lo mismo, literal, en workers:)
    configOverrides:
      config.properties:
        http-server.http.enabled: "false"        # sin esto el gate ③ NO pasa
        internal-communication.https.required: "true"
        query.max-memory: "4GB"                  # que muera la QUERY, no el proceso
    config:
      resources:                           # explícitos: los nodos son de 2 vCPU / 8 GB
        cpu:    { min: "300m", max: "1" }
        memory: { limit: "4Gi" }           # ⚠️ 4Gi, NO 2Gi — ver «la trampa de los 2Gi»
    roleGroups: { default: { replicas: 1 } }
  workers:
    config:
      resources:
        cpu:    { min: "300m", max: "1" }
        memory: { limit: "4Gi" }
    roleGroups: { default: { replicas: 1 } }   # UNO en F1; la flota es F6
```

> El manifiesto real, con los comentarios y ya aplicado, es
> [`infra/gke/f1-trino.yaml`](../../infra/gke/f1-trino.yaml).

> ⚠️ **`internalSecretClass` no es decorativo.** Es el
> `internal-communication.shared-secret` de Trino: sin él, **cualquier pod que alcance
> la red del cluster puede presentarse como worker** y recibir fragmentos de datos. Es
> el equivalente de la llave compartida, y se olvida siempre porque nada falla sin ella.

**Gate F1 — los CUATRO, y los dos últimos son los que valen:**

```bash
# ① el coordinador responde por HTTPS
kubectl exec -n trino <pod> -- curl -sk https://localhost:8443/v1/info | head -c 120

# ② los workers están registrados
kubectl exec -n trino <pod> -- curl -sk https://localhost:8443/v1/node | jq length

# ③ ⭐ CONTROL NEGATIVO: en claro NO se sirve
kubectl exec -n trino <pod> -- curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/v1/info
#   esperado: fallo de conexión o redirección. Un 200 aquí significa que el HTTP
#   plano sigue abierto y todo lo que venga después se apoya en arena.

# ④ ⭐⭐ Y UNA QUERY DE VERDAD, que es lo único que prueba que el motor EJECUTA
kubectl exec -n trino <pod> -- trino --server https://localhost:8443 --insecure \
  --execute 'SELECT count(*) FROM tpch.tiny.nation'
#   esperado: 25
```

> **④ no es adorno.** ①-③ pueden dar verde con un motor que no ejecuta nada: `/v1/info`
> dice que el proceso vive y `/v1/node` que los workers se registraron. Es exactamente
> la lección que este repo ya tiene escrita —*«un health-check dice que el proceso vive;
> sólo un e2e que lea dice que el camino existe»*— y la misma trampa del `SELECT *` vs
> `count(*)` de P1. `tpch.tiny.nation` tiene **25 filas** siempre: si salen 25, el
> planificador, los workers y el intercambio funcionan.

### 🏁 F1 CERRADA — 2026-08-06 · `trino-compute-clone`

| Gate | Resultado |
|---|---|
| ① HTTPS | `{"nodeVersion":{"version":"470"},"environment":"carbon","coordinator":true,"starting":false}` |
| ② workers | **1**, `recentFailures: 0.0`, URI **`https://…:8443/v1/status`** |
| ③ **control negativo** | `http 8080 → SIN CONEXIÓN` en coordinador **y** worker · `https 8443 → 200` |
| ④ **la query** | `SELECT count(*) FROM tpch.tiny.nation` → **25** |
| ⑤ ⭐ **la query que mueve datos** | JOIN distribuido sobre `tpch.sf1` (1,5 M ⋈ 150 K) → **303.959** — scan, join y agregación reales, no metadata. **Y es el gate que caza el OOM que ④ no ve** |

**Dos gates fallaron a la primera, y ninguno se parecía a su causa:** el ③ (HTTP en claro
abierto de par en par) y el ⑤ (`OOMKilled` con los 2Gi del propio runbook). Los dos están
diseccionados abajo, y los dos corrigen el CR de arriba.

> ### 🔴 El gate ③ FALLÓ a la primera, y su causa corrige este runbook
>
> Con el CR tal y como está escrito arriba —TLS y nada más— el control negativo dio
> **200**. No era un artefacto de medirlo desde dentro del pod: **desde otro pod
> cualquiera del cluster se ejecutó una query entera en claro**, identificándose como
> `intruso`:
>
> ```
> POST http://10.110.1.8:8080/v1/statement   X-Trino-User: intruso
>   → SELECT count(*) FROM tpch.tiny.nation  →  25
> ```
>
> Con `tpch` da igual. **En F2, con el catálogo real detrás, eso es todo el Warehouse
> legible en claro por cualquier pod del cluster.**
>
> **Causa raíz:** `http-server.http.enabled` viene a **`true`** por defecto en Trino, y
> **habilitar HTTPS no lo apaga**. Y la doc de Stackable 25.3 lo dice sin rodeos:
>
> > *«Since Trino has internal and external communications running over a single port,
> > this enables the HTTPS port but not expose it. **Cluster access is only possible via
> > HTTP**»*
>
> ⇒ **Stackable sólo cierra el puerto en claro cuando se añade AUTENTICACIÓN** — que
> este runbook manda a F3. **Es decir: el gate ③ de F1, tal y como estaba escrito, no
> podía pasar con el alcance que F1 se da a sí misma.** Una contradicción interna que
> sólo aparece ejecutando.
>
> **La salida, sin romper *una variable por fase*:** cerrarlo a mano con
> `configOverrides`, que no es autenticación ni adelanta F3 — es una línea de
> `config.properties`:
>
> ```yaml
> coordinators:            # y lo mismo en workers:
>   configOverrides:
>     config.properties:
>       http-server.http.enabled: "false"
>       internal-communication.https.required: "true"
> ```
>
> ⚠️ **Y va en los DOS roles, no sólo en el coordinador.** El gate ② lo delató antes de
> arreglarlo: el health check del worker se anunciaba como
> `http://carbon-worker-…:8080/v1/status`. El puerto en claro estaba abierto en ambos, y
> el propio Stackable lo estaba **usando** — de ahí que arreglarlo sólo en el coordinador
> habría dejado la mitad del agujero y encima roto el registro de workers. Tras el
> cambio, esa misma URI pasa a `https://…:8443/v1/status` sola.
>
> **La lección, y es la de siempre en este repo:** ①, ② y ④ daban **verde** con el motor
> completamente abierto en claro. Un gate de seguridad no se deduce de que lo demás
> funcione — **y el control negativo hay que hacerlo desde donde estaría el atacante, no
> desde dentro del propio pod**, porque `curl localhost` habría dado 200 en los dos
> mundos y no distingue nada.

> ### 🔴 La trampa de los `2Gi` — el CR original estaba condenado a OOM, y la cuenta lo dice
>
> Este runbook pedía `memory: { limit: "2Gi" }`. **Con esa cifra el coordinador entra en
> `CrashLoopBackOff` con `OOMKilled` / `exit 137`** en cuanto una query deja de ser
> trivial. No es «justo»: es imposible, y se ve sumando lo que Stackable genera:
>
> ```
> -Xmx1638m                        heap  = 80 % del límite (MaxRAMPercentage=80)
> -XX:ReservedCodeCacheSize=512M   ← FUERA del heap
> + metaspace + thread stacks + direct buffers + el javaagent JMX
> ─────────────────────────────────────────────────────────────────
> ≈ 2,3-2,5 GB   >   2Gi
> ```
>
> El 20 % que `MaxRAMPercentage=80` deja para todo lo no-heap son **410 MB** con 2Gi, y
> **sólo el code cache ya pide 512 MB**. La suma se pasa del límite **antes de ejecutar
> nada**. ⇒ **4Gi es el primer tamaño donde la cuenta cierra** (819 MB de resto cubren
> los 512 + el metaspace). Verificado: con 4Gi el heap sube a `-Xmx3276m` y el mismo JOIN
> que lo mataba devuelve **303.959** sin despeinarse.
>
> **Y el número que lo cierra sin discusión** — `kubectl top pods` con el cluster
> **en reposo**, sin ninguna query corriendo:
>
> | | uso real | límite viejo | límite nuevo |
> |---|---|---|---|
> | coordinador | **2.902 Mi** | 2.048 Mi ❌ | 4.096 Mi ✅ |
> | worker | **2.728 Mi** | 2.048 Mi ❌ | 4.096 Mi ✅ |
>
> Trino **quieto** consume ya **1,4 ×** el límite que pedía este runbook. No hacía falta
> ninguna query para matarlo: sólo tiempo.
>
> #### Y el segundo error, que es el que convierte un problema en una caída
>
> Stackable deja **`query.max-memory=50GB`** por defecto — un número sin ninguna relación
> con un contenedor de 2 o 4 GB. Con él, **Trino nunca considera que se ha pasado**:
> sigue reservando hasta que el *kernel* mata el pod y se lleva por delante **todas** las
> queries en vuelo, no sólo la culpable. Con un techo realista (`query.max-memory: "4GB"`)
> la query ofensiva falla sola con `EXCEEDED_GLOBAL_MEMORY_LIMIT` y el motor sigue en pie.
>
> **⇒ La regla: el límite de memoria del motor tiene que estar por DEBAJO del límite del
> contenedor.** Si el primero es mayor, el que decide es el OOM killer — y ése no falla
> queries, mata procesos.
>
> #### Cómo se descubrió, que también importa
>
> El gate ④ del runbook (`tpch.tiny.nation`, **25 filas**) **pasó con 2Gi**. El OOM sólo
> apareció al lanzar, por curiosidad, un JOIN sobre `tpch.sf1` (1,5 M ⋈ 150 K). ⇒ **el
> gate ④, tal y como está escrito, no distingue un motor sano de uno condenado**: 25
> filas no mueven memoria. Se deja `tpch.tiny.nation` como gate de corrección —es
> determinista, y para eso vale— pero **la estabilidad exige una query que mueva datos**,
> y por eso se añade ⑤ a la lista de arriba.
>
> #### Lo que esto dice del dimensionamiento, y no es menor
>
> Con 4Gi por pod, los dos nodos quedan al **90 % y 99 % de memoria reservada** — un pod
> de Trino por nodo y **no cabe nada más**. `n2-standard-2` está en su límite absoluto.
> No es un problema de F1, pero confirma con número lo que el §F0 ya anticipaba: **los
> workers necesitan su propio pool con máquinas mayores**, y el aviso del Helm oficial
> —*«Trino works best with fewer pods each having more resources available»*— no era
> retórico.

> ### 🔴 Y EL OOM VOLVIÓ el 2026-08-07 — porque **el arreglo era un flag muerto**
>
> Tras los `4Gi`, el coordinador siguió muriendo con `OOMKilled` (exit 137) en
> `CrashLoopBackOff`. El arreglo que se había aplicado —añadir
> `-XX:MaxRAMPercentage=65` por `jvmArgumentOverrides.add`— **no había cambiado nada**, y
> se dio por bueno sin mirar el resultado. Leído del `jvm.config` que **genera Stackable**:
>
> ```
> -Xms3276m                      ← Stackable lo pone EXPLÍCITO
> -Xmx3276m
> -XX:MaxRAMPercentage=80
> …
> -XX:MaxRAMPercentage=65        ← nuestro `add`, al final
> ```
>
> ⭐ **HotSpot sólo consulta `MaxRAMPercentage` cuando `-Xmx` NO está.** Con `-Xmx`
> explícito el porcentaje se acepta, se imprime y **no hace nada**. Medido reproduciendo
> el orden exacto de flags del pod vivo:
>
> ```
> java <los flags del pod> -XX:+PrintFlagsFinal -version
>   → MaxHeapSize      = 3435134976   (= 3276 MiB)   {command line}
>   → MaxRAMPercentage = 65.000000                   {command line}
> ```
>
> El heap **nunca bajó**, y la cuenta seguía siendo la imposible: 3276 + 512 = **3788 de
> 4096 MiB**.
>
> **El arreglo real es QUITAR el `-Xmx`, no taparlo** — y ahí hay una segunda trampa:
>
> ```yaml
> removeRegex:
>   - "^-Xm[sx]"      # ❌ NO quita NADA, y `kubectl apply` da verde igual
>   - "-Xm[sx].*"     # ✅ el regex casa el ARGUMENTO ENTERO, no un prefijo
> ```
>
> Con ellos fuera manda el porcentaje ⇒ heap ≈ 2662 MiB y ~1434 MiB de margen. Medido
> después: coordinador **2318 MiB de 4096** (antes 3279 y muriendo), y los gates ④ (**25**)
> y ⑤ (**303.959**) verdes.
>
> ⚠️ **Y el bloque estaba SÓLO en `coordinators:`.** El worker corría con el `-Xmx3276m`
> de fábrica, ya llevaba 3 reinicios y estaba a 3279 MiB de 4096 — con el mismo defecto y
> sin ni siquiera el arreglo inerte. Es el mismo error de forma que el
> `http-server.http.enabled` de F1: se arregla el coordinador, se comprueba el
> coordinador, y **la mitad del problema sigue viva en el otro rol**.
>
> **La lección, y es la que este runbook lleva repitiendo:** *no basta con que el comando
> no falle, hay que mirar el RESULTADO.* `kubectl apply` dio verde las dos veces. Lo que
> distingue el arreglo real del inerte es leer el `jvm.config` **generado**, no el YAML
> que se envió.

**Rollback de F1:** `kubectl delete -f infra/gke/f1-trino.yaml`. No hay estado que
compensar — es la propiedad que hace barato equivocarse aquí.

---

## 4 · El catalogo — contra NUESTRA cara, nunca contra Lakekeeper

> # ⛔ ALTO — este §4 tiene DOS errores medidos. Lee el approach antes de ejecutarlo.
>
> **[f2-catalog-substrate-approach.md](../architecture/f2-catalog-substrate-approach.md)**
> — escrito el 2026-08-06 contra el código y el control-plane vivos.
>
> | | Lo que dice este §4 | Lo medido |
> |---|---|---|
> | **1** | `iceberg.rest-catalog.warehouse: "lakehouse"` | 🔴 **La cara exige `w_<workspace sin guiones>`.** Con `lakehouse`, `workspaceFromPrefix()` → `null` y la respuesta es **403 en TODA operación**: *«no se pudo determinar el inquilino»*. El runbook y la cara se escribieron con dos ideas distintas de qué es un *warehouse*, y nadie las cruzó hasta hoy |
> | **2** | *«un `TrinoCatalog` por warehouse de inquilino, creado en el alta»* | 🔴 **No escala, y lo dice la doc de Trino.** Catálogos **dinámicos**: *«…connectors known not to release all resources when dropping a catalog… includes the **Iceberg connector**»* ⇒ fuga por alta/baja. Catálogos **estáticos** (el CRD): se leen **al arrancar** ⇒ **cada alta de organización reinicia el coordinador**. La industria (Starburst Galaxy) usa **catálogo compartido + políticas en tiempo de query**, o **cluster por inquilino** — no catálogo por inquilino |
>
> **Y tres cosas más que el approach mide y aquí no constaban:** la cara está **inerte**
> (`ENABLE_INDEX_REST_CATALOG` ausente ⇒ **404**, no 403) · `listTables` **no filtra por
> inquilino**, y el propio código lo admite por escrito · el filtro de `listNamespaces`
> juzga por el **primer nivel**, así que un cliente de **producción ve `main.test`**.
>
> ⇒ El YAML de abajo sigue siendo correcto **en su forma** (`generic`, `valueFromSecret`,
> el orden cara→Lakekeeper). Lo que cambia es **el valor de `warehouse`** y **cuántos
> catálogos hay**.

> ### 🔴 NO uses `spec.connector.iceberg` — es sólo Hive Metastore
>
> Medido contra el CRD instalado (2026-08-06):
>
> ```
> spec.connector.iceberg:
>   hdfs       <Object>
>   metastore  <Object> -required-      ← configMap de un HIVE METASTORE
>   s3         <Object>
> ```
>
> **No hay opción `rest`.** El conector tipado del operador 25.3 está construido
> alrededor de HMS, y `metastore` es obligatorio. Es una trampa de manual: lo natural
> es escribir `connector.iceberg` para un catálogo Iceberg, y te estrellas contra un
> campo que no puedes satisfacer porque **nosotros no tenemos HMS** — tenemos un
> catálogo **Iceberg REST** (nuestra cara → Lakekeeper).
>
> ⇒ **La vía es `spec.connector.generic`**, que sí existe para esto:
>
> ```
> connectorName  <string> -required-
> properties     <map[string]Object>
>   value | valueFromConfigMap | valueFromSecret
> ```
>
> ⭐ Y `valueFromSecret` es justo lo que hace falta para
> `iceberg.rest-catalog.oauth2.credential`: **la credencial sale de un Secret de
> Kubernetes**, no del YAML. Ni en el CR, ni en git.

```yaml
apiVersion: trino.stackable.tech/v1alpha1
kind: TrinoCatalog
metadata:
  name: carbon-shared
  labels: { trino: carbon }
spec:
  connector:
    generic:
      connectorName: iceberg
      properties:
        iceberg.catalog.type: { value: rest }
        # ⭐ la CARA de Carbon, no Lakekeeper
        iceberg.rest-catalog.uri: { value: "https://<carbon>/api/iceberg" }
        iceberg.rest-catalog.warehouse: { value: "lakehouse" }
        # sin esto el catálogo aparece VACÍO y sin error (namespaces de 2 niveles)
        iceberg.rest-catalog.nested-namespace-enabled: { value: "true" }
        # la llave la acuña la puerta, por tabla y con caducidad
        iceberg.rest-catalog.vended-credentials-enabled: { value: "true" }
        iceberg.rest-catalog.security: { value: "OAUTH2" }
```

> ### ⛔ El error de orden que deja una puerta trasera para siempre
>
> | | Camino | Qué pasa |
> |---|---|---|
> | ❌ | Trino → **Lakekeeper** | Entra por fuera de Index Catalog: sin grants, sin registro, sin políticas |
> | ✅ | Trino → **`/api/iceberg`** → Lakekeeper | Hereda la gobernanza sin configurar nada |
>
> Funciona igual de bien el primer día por los dos caminos. Por eso se equivoca tanto.

**Y el catálogo por inquilino** es este mismo objeto con otro `warehouse` — un
`TrinoCatalog` por warehouse, creado en el alta:

```yaml
metadata: { name: t-w-cbe70f74, labels: { trino: carbon } }
spec: { connector: { generic: { properties:
  { iceberg.rest-catalog.warehouse: { value: "carbon-prod-w-cbe70f74…" } } } } }
```

⚠️ **`catalog.management=dynamic` + `CREATE CATALOG` NO se usa para esto.** Existe, pero
es **experimental** y **loguea la sentencia completa —credenciales incluidas— en la Web
UI**. El CRD es declarativo, versionado y no filtra nada.

> ### 🔴 Los namespaces: **dos choques silenciosos**, y el segundo es de nuestro stack exacto
>
> Investigado el 2026-08-06, antes de F2, a partir de una intuición que resultó correcta:
> *«los namespaces nativos de Trino chocan silenciosamente con nuestros `main.default`»*.
> Hay **dos** choques distintos, y sólo uno estaba anotado en este repo.
>
> #### ① La ambigüedad del punto — estructural, y no tiene arreglo
>
> Trino aplana un namespace Iceberg anidado a **un nombre de schema con punto**:
> `main` › `default` se escribe `carbon_shared."main.default"`. Pero el separador real de
> la Iceberg REST API **no es el punto**: es `%1F` (*unit separator*) — precisamente el
> bug que se arregló en [trino#22916](https://github.com/trinodb/trino/issues/22916) para
> la 463, porque Trino pedía `/namespaces/a.b` en vez de `/namespaces/a%1Fb`.
>
> ⇒ **Un namespace anidado `main`›`default` y un namespace LITERAL de un nivel llamado
> `main.default` son indistinguibles desde SQL.** No hay sintaxis que los separe.
>
> **Hoy no nos afecta**, y está comprobado contra el catálogo, no supuesto: la raíz
> devuelve `[datasets] [bench] [main] [test]` y los hijos de `main` son las **tuplas**
> `["main","default"]` y `["main","test"]` — no un nombre con punto
> ([trino-openmetadata-warehouse.md §3.3](../architecture/trino-openmetadata-warehouse.md)).
> ⚠️ **Se convierte en un problema el día que algo cree un namespace con un punto en el
> nombre.** Es una invariante que hay que defender en la cara (`/api/iceberg`), no en
> Trino — porque en Trino ya no se puede distinguir.
>
> #### ② `system` — [trino#25829](https://github.com/trinodb/trino/issues/25829), **ABIERTO, y reportado contra Lakekeeper**
>
> Éste es el que importa, y no estaba escrito en ninguna parte:
>
> ```sql
> SELECT * FROM <cat>.information_schema.tables                          -- ✅ funciona
> SELECT * FROM <cat>.information_schema.tables WHERE table_catalog LIKE '<cat>'  -- ❌ FALLA
> ```
>
> Al filtrar, Trino empuja el predicado y acaba pidiendo al catálogo REST un namespace
> **`system`** que no existe:
>
> ```
> GET /catalog/v1/<warehouse>/namespaces/system/tables
> GET /catalog/v1/<warehouse>/namespaces/system/views
> ```
>
> **Por qué nos importa más que el ①, con tres razones:**
>
> 1. El issue está reportado **contra Lakekeeper** — es nuestro catálogo, no un parecido.
> 2. `information_schema` **con `WHERE`** es lo que hace **cualquier cliente JDBC/BI al
>    conectar** para poblar su árbol de tablas — o sea, justo el tráfico que F6 y §0 de
>    este runbook dicen que entrará por Trino sin pasar por Junction. Y también lo que
>    hace nuestro propio SQL Editor.
> 3. **Sigue ABIERTO.**
>
> ⚠️ `[confirmar]` **en F2, y es un gate propio:** el issue se reporta sobre la **475** y
> nosotros vamos con la **470**. Hay que medir si la 470 está afectada — y **no se puede
> subir de versión para esquivarlo**, porque el operador 25.3 sólo tiene 451/455/470.
> Si la 470 lo tiene, la salida es la cara (`/api/iceberg`): que responda un `system`
> vacío en vez de un error. Se mide con:
>
> ```sql
> SELECT * FROM carbon_shared.information_schema.tables WHERE table_catalog LIKE 'carbon_shared';
> ```
>
> ⇒ **Este es exactamente el tipo de fallo del que avisa §3.3**: *«parece un problema de
> permisos y no lo es»*. Un `SHOW TABLES` a secas funcionará; el cliente BI de al lado
> fallará, y nadie relacionará las dos cosas.

### 🏁 F2 CERRADA — 2026-08-06 · Trino lee el Warehouse POR LA CARA

**El camino completo, en vivo:** `Trino (GKE) → /api/iceberg (Vercel) → Lakekeeper (Railway) → R2`,
con la credencial **acuñada por tabla**.

| Gate | Resultado |
|---|---|
| ⓪ `SHOW CATALOGS` | `carbon` · `system` · `tpch` |
| ① `SHOW SCHEMAS FROM carbon` | `information_schema` · `main` · **`main.default`** · **`main.my_first_project`** ⇒ los **anidados** salen |
| ② `SHOW TABLES` | la tabla del canario |
| ③ `SELECT count(*)` | **3** |
| ④ ⭐⭐ `SELECT *` | **`[[1,"norte",10.5],[2,"sur",20.5],[3,"norte",30.5]]`** — **los BYTES desde R2** |
| ⑤ agregación distribuida | `[["norte",2,41.0],["sur",1,20.5]]` |
| ⑥ ⭐ schema **sin grant** | 🛑 `Forbidden: lakekeeper-trino no puede loadView — falta VIEW_READ_PROPERTIES` |
| ⑦ ⭐ `CREATE TABLE` | 🛑 denegado — y `SHOW TABLES` confirma que **NO se creó** |
| ⑧ ⭐ `information_schema … WHERE` | **`[[10]]`** ⇒ **la 470 NO sufre [trino#25829](https://github.com/trinodb/trino/issues/25829)** |
| ⑨ ⭐ `INSERT` | 🛑 **`Access Denied (Service: S3, 403)`** — la **segunda capa**: la credencial acuñada es de sólo lectura |
| ⑩ la lectura sigue viva tras los intentos | **3** |

> **⑨ merece leerse dos veces.** La denegación no vino de la cara sino de **R2**: aunque
> el motor intentara escribir, la credencial que se le acuñó **no puede**. Es el modelo de
> tres capas de §6 de [trino-openmetadata-warehouse.md](../architecture/trino-openmetadata-warehouse.md)
> funcionando de verdad, no en el papel.

> ### 🔴 Los tres fallos de F2, y ninguno se parecía a su causa
>
> **① `fs.native-s3.enabled` viene DESACTIVADO** — y sin él `SHOW TABLES` funciona y
> `SELECT` **no**:
> ```
> No factory for location: s3://lakehouse/test/w_7b50…/…snap-….avro
> ```
> Es *«listar es catálogo, leer es storage»* otra vez, con causa nueva: los gates ① y ②
> dieron **verde con el acceso al dato completamente roto**.
>
> **② Con el filesystem encendido, Trino NO ARRANCA sin región y endpoint:**
> ```
> Unable to create injector … SdkClientException: Unable to load region
> from any of the providers in the chain … at S3FileSystemFactory
> ```
> Y la razón es de **orden**: el `S3FileSystemFactory` se construye **al arrancar el
> catálogo**, cuando no hay ninguna tabla ni por tanto ninguna credencial acuñada.
> ⇒ **el vending resuelve QUIÉN puede leer qué; no resuelve DÓNDE está el almacén.**
>
> **③ C5, demostrado sin querer:** cambiar el `TrinoCatalog` actualizó el ConfigMap pero
> **no el proceso** — hubo que `rollout restart`. *Los catálogos se leen al arrancar*, que
> es exactamente el límite documentado por el que «un catálogo por inquilino» no escala
> y por el que el Gateway (F6) deja de ser opcional.
>
> **Y una cuarta, de sintaxis:** `carbon.main.default.tabla` → **`Too many dots in table
> name`**. El namespace de dos niveles **obliga** a `carbon."main.default".tabla`. Es C7
> en vivo, y desaparece cuando H1 aplane el namespace.

**Gate F2 — cuatro, en orden, y el 3 puede pasar con el 4 roto:**

```sql
SHOW SCHEMAS FROM carbon_shared;                       -- ① salen los ANIDADOS
SHOW TABLES FROM carbon_shared."main.default";         -- ② hay tablas
SELECT count(*) FROM carbon_shared."main.default".<t>; -- ③ metadata del snapshot
SELECT * FROM carbon_shared."main.default".<t> LIMIT 3;-- ④ ⭐ los BYTES
```

> **④ es el único que prueba que la credencial llega a R2.** ① y ② son catálogo; ③ lo
> contesta la metadata del snapshot. Los tres dan verde con el acceso a los datos roto
> — es la trampa que ya nos costó una sesión: *listar es catálogo, leer es storage*.

Y la invariante, que no es de humo:

```sql
CREATE TABLE carbon_shared."main.test".canario (x int);  -- debe FALLAR
```

Si eso crea una tabla, hay una **segunda ruta de escritura** sobre el Warehouse y la
atomicidad del CAS del catálogo deja de estar garantizada. Se para todo hasta arreglarlo.

---

## 5 · F3 · Identidad — OIDC para personas, JWT para Junction

> ### 🔑 ¿Cuántas identidades necesita Trino? — el estándar, y cómo estamos
>
> Escrito el 2026-08-06 tras coger la equivocada en F2·a. **La cuenta correcta no es por
> servicio: es por (DIRECCIÓN × PROPÓSITO).** Y con eso, los puestos son **cinco**, no
> tres — uno de ellos vacío a propósito:
>
> | # | Dirección | Puesto | Mecanismo | Nuestro estado |
> |---|---|---|---|---|
> | **1** | **→ Trino** | **Personas** | OIDC *authorization code* | ✅ `trino-users` |
> | **2** | **→ Trino** | **Cada aplicación** *(Junction, BI, Stardog, OpenMetadata…)* | *client credentials* / JWT — ⚠️ **UNA POR CLIENTE** | ⚠️ `trino-junction` es **la primera de N**, no la única |
> | **3** | **Trino →** | **El catálogo** (Iceberg REST) | *client credentials* | ✅ `lakekeeper-trino` — **la que F2 necesita**, con sus 7 grants |
> | **4** | **Trino →** | **El storage** (R2) | ⭐ **NINGUNA** — la puerta acuña por tabla y con caducidad | ✅ **hecho, y es un logro**: aquí la ausencia de identidad es el objetivo |
> | **5** | **Trino →** | **El exchange de FTE** (GCS, F5) | ⭐ **Workload Identity de GKE** — sin secreto durable | ⬜ llega con F5 (por eso F0 activó `GKE_METADATA`) |
>
> **Las tres reglas que ordenan la tabla:**
>
> 1. **Una cuenta por CLIENTE, nunca una compartida.** Es la regla que este repo ya tiene
>    escrita en [trino-acceso-externo.md](trino-acceso-externo.md): *«una cuenta por
>    cliente —`stardog`, `bi`, …— porque revocar una sin tocar a las demás es la única
>    forma de que la revocación llegue a hacerse»*. ⇒ el puesto 2 **crece con los
>    clientes**; no es un número fijo.
> 2. **Nunca la misma identidad para entrar y para salir.** Es el error que casi cometemos
>    en F2·a: `trino-junction` (Junction **→** Trino) no es `lakekeeper-trino` (Trino **→**
>    catálogo). Se parecen en el nombre y son ciclos de vida opuestos.
> 3. **Cero secretos durables donde haya federación.** Es lo que hace que 4 y 5 no tengan
>    credencial: vending por tabla y Workload Identity.
>
> #### ⚠️ Y el límite real, medido: el puesto 3 **NO puede usar Workload Identity hoy**
>
> Trino **exige credencial estática** para el catálogo REST —
> `iceberg.rest-catalog.oauth2.credential` o `.token`— y no sabe leer un token proyectado
> de Kubernetes. Es el único secreto durable que queda en pie, y hay tres issues **abiertos**
> empujando justo ahí:
> [trino#27197](https://github.com/trinodb/trino/issues/27197) (traer credenciales
> acotadas en tiempo de query) · [trino#26320](https://github.com/trinodb/trino/issues/26320)
> (incluir el usuario OAuth en la petición al catálogo) ·
> [iceberg#12735](https://github.com/apache/iceberg/issues/12735) (AuthSession con JWT por
> cabecera).
>
> ⇒ **Mientras sigan abiertos, el puesto 3 es un secreto rotable, no una federación** —
> y es la misma raíz que [trino#27917](https://github.com/trinodb/trino/issues/27917):
> Trino habla con el catálogo **como Trino**, no como el usuario final. *(Para GCS sí hay
> federación: el cliente usa ADC, que soporta Workload Identity — de ahí el puesto 5.)*



```properties
# config.properties  [confirmar] contra la versión
http-server.authentication.type=OAUTH2,JWT
http-server.authentication.oauth2.issuer=https://<keycloak>/realms/<realm>
http-server.authentication.oauth2.client-id=trino-users
http-server.authentication.oauth2.client-secret=${ENV:TRINO_OIDC_SECRET}
http-server.authentication.jwt.key-file=https://<keycloak>/realms/<realm>/protocol/openid-connect/certs
```

Trino lee el *discovery document* del proveedor, así que no hay que transcribir
endpoints a mano. **Dos mecanismos a la vez y es deliberado:** las personas entran por
el flujo de navegador (OAuth2) y Junction por JWT de cliente. Con OAuth2 configurado,
los JWT los maneja él.

**Gate F3 — el negativo primero:**

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://trino.<dominio>/v1/info   # → 401
curl -s -H "Authorization: Bearer <jwt>" https://trino.<dominio>/v1/info   # → 200
```

⚠️ **Y el que se olvida:** añadir autenticación afecta a **todos** los clientes,
incluido el que ya funcionaba. Comprueba que la ingesta de OpenMetadata sigue viva
antes de dar F3 por bueno — y si se rompe, la salida **no** es quitar la autenticación:
es darle su propia identidad.

---

## 6 · F4 · Autorización — OPA, y es la fase que justifica todo lo demás

```properties
access-control.name=opa
opa.policy.uri=http://opa:8181/v1/data/trino/allow
opa.policy.row-filters-uri=http://opa:8181/v1/data/trino/rowFilters
opa.policy.column-masking-uri=http://opa:8181/v1/data/trino/columnMask
```

**Lakekeeper publica un bridge OPA oficial** que traduce sus permisos OpenFGA al formato
que Trino espera. No hay que escribir políticas desde cero.

> ⚠️ **Y hay que decir qué modelo de confianza se está comprando**, porque no es el que
> parece. El bridge funciona con Trino autenticándose ante el catálogo con **un usuario
> técnico todopoderoso**, y es el **motor** quien consulta y aplica los permisos —
> *compute enforces permissions*. Trino **no** propaga la identidad del usuario final al
> catálogo ([trino#27917](https://github.com/trinodb/trino/issues/27917), abierto).
>
> Eso es una frontera de **confianza**, no criptográfica: la misma de una capa que ya
> aceptamos por escrito para `duck-server`. Es mejor que lo de hoy —hay *row filters* y
> *column masks*, que antes no existían— pero **no es aislamiento de dos capas**, y
> venderlo como tal sería exactamente lo que este repo lleva corrigiendo desde el
> principio.

**Gate F4 — el control negativo de P1-P3, otra vez:** con el motor sirviendo a la
organización A, un intento **explícito** contra una tabla de B debe fallar **en el
motor**. Si falla sólo porque nadie construye esa referencia, se anota como el límite
de una capa que ya conocemos — no se vende como más.

---

## 7 · F5 · Resiliencia y elasticidad

> # 🏁 F5·0 y F5·a EJECUTADAS — lee el approach antes que este §7
>
> **[f5-fte-autoescalado-approach.md](../architecture/f5-fte-autoescalado-approach.md)**
> — escrito contra el cluster vivo y el código fuente de Trino 470. **Nueve hallazgos**,
> y tres corrigen lo que dice esta sección:
>
> | | Lo que dice este §7 | Lo medido |
> |---|---|---|
> | **1** | *«esto es lo que hace NECESARIA la Workload Identity»* | 🔴 **Media verdad, y la mitad falsa es la que importa.** El filesystem GCS **nativo** sí cae a ADC (verificado en `GcsStorageFactory` de la 470 — la doc no lo dice). Pero el **exchange de FTE no lo usa**: para `gs://` va por el **cliente S3 en modo compatibilidad GCP** (`scheme.equals("gs") ? GCP : AWS`), y ése exige **claves HMAC estáticas**. Igual en la 483 ⇒ subir de versión no lo arregla. **F5 introduce una credencial durable, sí o sí** |
> | **2** | los `.properties` de abajo, sin más | 🔴 **`exchange-manager.properties` NO se puede poner por `configOverrides`.** Stackable 25.3 genera un juego FIJO de ficheros y **descarta el resto en silencio** — `apply` da verde y la clave no aparece. Y el CRD no tiene **nada** de `exchange`/`retry`. La vía es un **initContainer** sobre el `emptyDir` de `rwconfig` |
> | **3** | *«Gate F5: matar un worker … y que la query termine»* | 🔴 **Ese gate, tal cual, dio un FALSO VERDE** — y su control negativo también. El 2º worker estaba `Ready` en `kubectl` pero **sin anunciarse al motor**, así que la query corría con uno solo y el golpe no le quitaba nada. ⇒ **hay que verificar `system.runtime.nodes` y `system.runtime.tasks`, no `kubectl get pods`** |
>
> ⭐ **Y un cuarto que no estaba en ninguna parte y pesa más que los tres:** matar un
> worker en seco lo deja en **`CrashLoopBackOff` permanente** (`already running as 12`),
> porque `/stackable/data` es un **PVC que sobrevive al pod** y el `launcher.pid` rancio
> se queda dentro. **FTE salva la query; el worker vuelve roto.** Con Spot eso no es un
> incidente: es **cada desalojo**. Arreglado con un `rm` en el mismo initContainer.

```properties
retry-policy=TASK
fault-tolerant-execution-task-memory=1GB    # ⚠️ el default son 5GB — ver abajo
exchange.base-directories=gs://carbon-trino-exchange   # GCS en europe-west1, NO R2
```

> ⚠️ **`fault-tolerant-execution-task-memory` no es opcional a nuestra escala.** Viene a
> **5GB**: es la estimación con la que el asignador hace *bin-packing* para decidir dónde
> cabe cada tarea. Nuestro contenedor entero son 4Gi ⇒ con el default **ningún nodo cabe
> nunca**, y el fallo no menciona la palabra memoria.

> ### ⭐ El exchange va a GCS **en la misma región**, no a R2
>
> Corregido tras fijar la región (2026-08-05). Son **datos intermedios efímeros** de
> cada *shuffle*, y ahí lo que manda es la latencia. R2 vive en **WEUR** y el cluster en
> **`europe-west1`**: mandar los intercambios a R2 sería cruzar a otra red en cada
> etapa de cada query, para escribir algo que se borra al terminar.
>
> Un bucket GCS en `europe-west1` está **dentro de la misma región** que los workers.
>
> ⇒ **Y esto es lo que hace NECESARIA la Workload Identity** (F0): sin ella, autenticar
> contra GCS obliga a montar un fichero de clave de service account en los pods — justo
> el tipo de credencial durable que este proyecto lleva meses quitando de todas partes.

⚠️ **Y el exchange NO va dentro del prefijo de un inquilino, ni del warehouse.** Son
datos de todas las queries de todos: bajo `warehouse/` quedarían al alcance de una
credencial acuñada para una tabla. Bucket propio, ciclo de vida corto (borrado
automático a los pocos días) y nadie más escribiendo ahí.

**Autoescalado por COLA, no por CPU** (KEDA sobre queries encoladas + presión de
memoria). Escalar por CPU en un motor que se pasa la vida esperando a la red del storage
mide lo que no es: verías CPU baja con la cola llena.

**Gate F5:** matar un worker a mitad de una query larga y que **la query termine**.

---

## 8 · F6 · La flota — Trino Gateway

Tres clusters por perfil (*interactivo* · *ETL* · *BI*), una sola URL delante. Reglas de
enrutado: tabla grande → cluster pesado; `show catalogs` / `select version()` → cluster
de un nodo; cabecera `X-Trino-Source` → cluster de BI.

**Gate F6:** una regla de enrutado en producción **y** un upgrade blue/green sin
downtime — que es la razón principal por la que el Gateway existe.

---

## 8·bis · 🏁 ACTUALIZACIÓN DEL OPERADOR 25.3 → 26.7 · Trino 470 → **481** (2026-08-08)

> **No fue una mejora opcional: fue cerrar un CVE.**
> [GHSA-x27p-5f68-m644](https://github.com/trinodb/trino/security/advisories/GHSA-x27p-5f68-m644)
> expone las credenciales de storage (**vended incluidas**) en el JSON de la query, y el
> privilegio que hace falta para explotarlo es **escritura a nivel SQL** — justo lo que
> F7·b quiere habilitar. Afecta **439→479**; corregido en **480**. Corríamos **470**.
>
> El operador 25.3 sólo tenía 451/455/470 ⇒ **cerrar el CVE obligaba a subir el
> operador**. Se hizo con el motor aún en sólo lectura, que es la ventana barata.

**Gates tras el salto, todos verdes:** `version()` → `481-stackable26.7.0` · `current_user`
→ **`trino-junction`** · tpch → **25** · JOIN sf1 → **303.959** · schemas anidados del
Warehouse · los **BYTES desde R2** · 2 workers activos · y el control negativo
(`CREATE TABLE` → **denegado**).

### 🔴 LAS CINCO TRAMPAS DEL SALTO, y ninguna se parece a su causa

Es un salto de **cuatro releases** (25.3 → 25.7 → 25.11 → 26.3 → 26.7) y **Stackable
sólo documenta 26.3 → 26.7**. Todo esto apareció ejecutando:

#### ① `CSIDriver`: campo inmutable ⇒ el `helm upgrade` no puede

```
cannot patch "secrets.stackable.tech" with kind CSIDriver:
spec.volumeLifecycleModes: Invalid value: ["Persistent"]: field is immutable
```

26.7 estrecha los modos y Kubernetes no deja mutarlos. Hay que **borrar el CSIDriver** y
dejar que el upgrade lo recree. Sólo es seguro con **Trino suspendido** — si hay pods
montando secretos, se quedan sin driver.

#### ② ⭐ El `secret-operator` se BLOQUEA A SÍ MISMO al arrancar

```
failed to get SecretClass tls: conversion webhook … no endpoints available
for service "secret-operator"
```

26.7 mueve los CRDs a *«el operador mantiene los suyos»* con **conversion webhook**. Y
en el primer arranque: registra un webhook **que apunta a su propio Service** → intenta
leer la `SecretClass` → el API server llama al webhook → **su Service no tiene endpoints
porque este mismo pod aún no está Ready** → 500 → el operador sale con error → **nunca
hay endpoints**. Deadlock perfecto.

**Se rompe quitándole la conversión al CRD** (`strategy: None`, `webhook: null`),
reiniciando el operador — y él **vuelve a registrarla solo** cuando ya está sano.

#### ③ El CSI no se re-registra ⇒ `no available topology found`

Consecuencia de ①: al recrear el `CSIDriver`, el nodo **no vuelve a registrarse** y los
PVC se quedan `Pending` con un mensaje que habla de topología. Se arregla reiniciando el
**daemonset** `secret-operator-csi-node-driver`; se verifica en `kubectl get csinode`,
donde `secrets.stackable.tech` tiene que volver a aparecer.

#### ④ ⚠️ El upgrade fallido BORRÓ la `SecretClass tls` y no la repuso

Y la copia de seguridad que se hizo **no la incluía** (sólo `trinoclusters` y
`trinocatalogs`). La recrea el propio `secret-operator` al reiniciarlo. **La CA
(`secret-provisioner-tls-ca`) sobrevivió**, así que los certificados siguen encadenando
contra la misma raíz.
⇒ **Lección: la copia previa a un salto de operador tiene que incluir TODOS los CR de
todos los operadores, no sólo los del producto.**

#### ⑤ Dos campos del CR se movieron o murieron

| | 25.3 | 26.7 |
|---|---|---|
| `listenerClass` | `clusterConfig.listenerClass` | ⭐ **`coordinators.roleConfig.listenerClass`** — por ROL (y `workers.roleConfig` ni lo tiene: el que se expone es el coordinador) |
| volumen `data` | `volumeClaimTemplate` (**un PVC que sobrevivía al pod**) | **ya no se genera** ⇒ el StatefulSet ni se creaba: `initContainers[1].volumeMounts[2].name: Not found: "data"` |

⭐ **Y lo segundo tiene un efecto colateral bueno:** el hallazgo de F5 —*un `launcher.pid`
en un PVC deja el worker muerto para siempre tras cada desalojo*— **puede quedar resuelto
por la versión**, porque ese PVC ya no existe. `[confirmar]` matando un worker.

> ⚠️ **Y una sexta, de Kubernetes y no de Stackable:** los StatefulSets viejos tenían
> campos **inmutables** cambiados (`volumeClaimTemplates`), así que el operador no podía
> parchearlos —*«updates to statefulset spec for fields other than replicas… are
> forbidden»*— y se quedaban a 0/0 en silencio. Hay que **borrarlos**
> (`--cascade=orphan`, con 0 réplicas) para que el operador los recree.

### 🔴 Y la que rompía TODAS las queries: el contrato de OPA cambió

Con 481 arriba y sano, **cada query fallaba**:

```
Failed to deserialize OPA policy response
OPA response for .../v1/data/trino/batchColumnMasks status 200 could not be deserialized
Unable to create [OpaBatchColumnMaskQueryResult] from JSON response: [{}]
```

**La cadena:** el operador 26.7 genera en `access-control.properties` **cuatro** URIs
derivadas de `package: trino` — entre ellas `batch-column-masking-uri` y
`row-filters-uri`. **El bridge de Lakekeeper implementa `allow` y `batch`, pero ninguna
de esas dos.** OPA contesta **200** con un cuerpo que Trino no sabe convertir, y Trino
**no degrada: falla la query entera**.

⇒ El peor de los mundos: un **200** que rompe todo, y un mensaje sobre *enmascarado de
columnas* cuando lo que falla es un `SELECT count(*)`.

**Y no se puede arreglar por configuración** — F4·3 ya midió que `access-control` **no
admite `configOverrides`**. Lo único bajo nuestro control es que el bridge sepa
responder: [`infra/gke/opa-bridge/trino_masking_stubs.rego`](../../infra/gke/opa-bridge/trino_masking_stubs.rego)
declara `rowFilters := []` y `batchColumnMasks := []`.

⚠️ **Eso NO añade ni quita permisos**: dice en el formato correcto lo que ya era cierto
(el bridge nunca enmascaró nada). **Y no es row-level security** — el día que se quiera,
hay que implementar esas reglas contra OpenFGA, no cambiar el `default`.

---

## 8·ter · 🏁 F6 · TRINO EXPUESTO EN `trino.paladio.io` CON CERTIFICADO REAL (2026-08-08)

**Cierra el bloqueante nº1 de F7·b:** el SQL Editor corre en Vercel y con
`cluster-internal` no podía alcanzar el motor.

| Gate, desde INTERNET | |
|---|---|
| `GET /v1/info` **sin `-k`** | **200** |
| Certificado | `CN=trino.paladio.io` · **Google Trust Services** · vence 2026-11-06 |
| ⭐ sin token / `X-Trino-User` / token basura | **401 · 401 · 401** |
| `:80` y `:8080` desde fuera | **sin conexión** |
| Queries reales, **con validación TLS activada en el cliente** | `version()` **481** · `current_user` **trino-junction** · tpch **25** · **los BYTES del Warehouse** · 2 workers |

### 🔴 SEIS MUROS, y ninguno estaba en el plan

1. **La IP de F0 es REGIONAL** ⇒ Gateway regional… y **los certificados gestionados de
   Google no son compatibles con Gateways regionales** ⇒ Certificate Manager.
2. Y Certificate Manager, **para certificados regionales, NO admite autorización por
   balanceador**: exige **DNS**. Se puso el CNAME, **el certificado llegó a ACTIVE**…
3. …y **el controlador de GKE lo rechazó**: *«CertificateMap must not be configured in a
   region other than global»*. **Exige un certmap GLOBAL aunque el Gateway sea
   regional**, y un mapa global lleva certificados globales, que no sirven en un
   balanceador regional. **Es una contradicción del producto**, no un error de
   configuración.
   ⇒ **La salida fue irse a global del todo** — IP global + certmap global. Y tiene
   premio: así **la autorización por balanceador SÍ vale**, y no hace falta ningún
   registro DNS de validación.
4. **Choque doc ↔ CRD:** Google documenta el listener con `tls: {mode: Terminate}` a
   secas; el CRD instalado exige `certificateRefs` u `options`… y GKE **rechaza** la
   única `options` sensata (`invalid TLS option key "networking.gke.io/certmap"`).
   ⇒ un `certificateRefs` **de relleno** para que el CRD valide, mientras el certificado
   real lo decide la anotación.
5. **503 con todo verde:** GKE prueba la salud en `/`, y ahí Trino —con JWT— responde
   **401** ⇒ sin backends sanos. Se arregla con un `HealthCheckPolicy` a **`/v1/info`**,
   el único endpoint que Trino sirve sin autenticar.
6. **502 con el endpoint HEALTHY:** el backend service de GCP se quedaba en
   `protocol: HTTP` contra el 8443. `cloud.google.com/app-protocols` **es el mecanismo
   de Ingress, no de Gateway API**; y `BackendTLSPolicy`, aunque el controlador lo
   acepta (`Accepted=True`), **no cambió el protocolo**.

### ⚠️ La decisión que hubo que tomar, y qué cambia de verdad

Ante el ⑥ se optó por **reabrir el HTTP en claro SÓLO en el coordinador**, que es lo
que el Gateway sabe consumir. Eso **revierte el gate ③ de F1**, y hay que ser preciso:

> **El argumento con el que se cerró ya no es el mismo.** En F1 ese puerto abierto
> significaba *«el Warehouse legible por cualquier pod del cluster»* — porque **no
> había autenticación**. Con JWT obligatorio desde F3·a, una petición por 8080 **sigue
> exigiendo token**. El riesgo pasa de *lectura libre* a **transporte sin cifrar dentro
> de la VPC**, entre el balanceador de Google y el pod. Menor, real, y el patrón
> estándar de GKE.

Acotado: va **sólo en el coordinador** (los workers siguen cerrados),
`internal-communication.https.required` mantiene cifrado el tráfico
coordinador↔worker —que es por donde viajan los fragmentos de datos— y **ni el 80 ni el
8080 son alcanzables desde internet**.

### Y la última pieza: `http-server.process-forwarded`

Con todo lo anterior en su sitio, Trino devolvía **406** a todo:

```
"Server configuration does not allow processing of the X-Forwarded-Proto header"
```

Trino **se niega por defecto a creerse un `X-Forwarded-*`**, y hace bien: fiarse de esa
cabecera es cómo se falsifica un origen. Sólo se activa declarando que hay un proxy de
confianza delante. Sin ella, además, el `nextUri` del protocolo de cliente saldría con
esquema `http` y el cliente seguiría la cadena por un canal que el balanceador no sirve.

### 🧹 Queda huérfano, y cuesta dinero

La **IP regional `trino-lb` (34.78.181.113)** ya no la usa nadie: sigue `RESERVED` y se
factura. Con ella, el **certificado regional**, su **mapa** y su **autorización DNS** —
los tres inservibles por el muro ③.

---

## 9 · F7 · El adaptador deja de ser inerte

> ### 🏁 F7·a CERRADA 2026-08-07 — el tercer brazo existe, y **encontró divergencia a la primera**
>
> `scripts/duckdb/f3-equivalence-harness.ts` corre ahora el corpus de 25 sondas contra
> **tres** motores y publica la divergencia como entregable:
>
> | | |
> |---|---|
> | **DuckDB** | **25 / 25** |
> | **Trino** | **17 / 25** |
> | sólo DuckDB | `qualify` · `distinct-on` · `regex` · `json-access` · `array-functions` · `struct-access` · `timestamp-arithmetic` · `limit-offset` |
> | sólo Trino | **ninguna** |
>
> ⭐ **Siete de las ocho fallan ruidosas** (sintaxis o función no registrada) — baratas.
> **La octava justifica el gate entero:**
>
> ```
> timestamp-arithmetic →  Trino: "1 00:00:00.000"   ·   esperado: 1
> ```
>
> **Sintaxis correcta, resultado DISTINTO.** Trino devuelve un `interval day to second`
> donde DuckDB devuelve un entero de días: no lanza, no avisa, y la misma query da otro
> valor con sólo cambiar el motor que elige Junction — decisión que el usuario ni ve.
> Una lista blanca escrita a mano habría dicho *«Trino soporta aritmética de
> timestamps»*, **porque es verdad y da exactamente igual**.
>
> *(`limit-offset` parece un fallo de Trino y no lo es: Trino exige `OFFSET n LIMIT m`,
> no el `LIMIT … OFFSET …` de DuckDB/PG. Es divergencia de **dialecto**, y cuenta igual —
> el SQL que escribe la superficie es el que es.)*
>
> **Piezas nuevas:** [`lib/warehouse/query/trino-client.ts`](../../lib/warehouse/query/trino-client.ts)
> (protocolo REST completo — `nextUri`, `columns` que sólo llegan con la primera página
> de datos, y errores que vienen con **HTTP 200**) · el tercer brazo en el harness · las
> 17 features **medidas** en `lib/compute/engines/trino.ts` · y un test que impide que la
> lista vuelva a ser fe (falla si alguien añade a mano cualquiera de las 8).
>
> #### ⚠️ Y qué NO significa encender `TRINO_URL`
>
> **No significa Trino en producción.** El `TrinoCluster` es `listenerClass:
> cluster-internal` y **Vercel no lo alcanza**; ponerle `TRINO_URL` allí dejaría el
> adaptador anunciando `available: true` sobre un motor inalcanzable — mentir, que es
> justo lo que el eje `available` existe para impedir. Hoy se enciende donde la URL
> resuelve de verdad:
>
> ```bash
> kubectl port-forward -n trino svc/carbon-coordinator 18443:8443
> ```
>
> **El endpoint público es F6/F3·b:** balanceador + la IP ya reservada
> (`34.78.181.113`) + `trino.paladio.io` + certificado.

Poner `TRINO_URL` ⇒ `lib/compute/engines/trino.ts` pasa a `available: true`.

~~**Gate BLOQUEANTE:** el **tercer brazo de `equivalence.ts`**~~ ✅ **hecho.** `features`
se puebla **midiendo**, nunca declarando (`junction.md` §9, principios 11 y 12).

**Lo que queda de F7:** que una superficie real del producto enrute por Trino. Hoy el
adaptador está listo y **nadie lo llama** — cinco fases de sustrato con cero tráfico.

> Y aquí es donde el §0.4 de este runbook se hace operativo: el tercer brazo es un
> instrumento de **transición**. Cuando la conformidad de Carbon SQL se mida por motor
> —como se mide hoy contra DuckDB— la lista blanca cruzada deja de tener sentido y se
> retira. Un instrumento que sobrevive a su propósito se convierte en deuda.

---

## 10 · F8 · Retirar el Trino de la VM de OpenMetadata

Repuntar el `databaseService` de OM al cluster nuevo y apagar el `docker-compose`.

**Gate F8:** el perfilado sigue dando números **y** `docker compose ps` no lista Trino.

⚠️ **El FQN de OM es `<servicio>.<catálogo>.<namespace>.<tabla>` y los Pods anclan por
FQN.** Si el catálogo del cluster nuevo no se llama **igual** que el de la VM
(`lakehouse`), cada atributo de cada Pod queda apuntando a la nada — **y no avisa**.
Ese nombre se congela aquí.

---

## 11 · Rollback, por fase

Cada fase se deshace sola y en orden inverso. Lo importante es lo que **no** se
deshace solo:

| Fase | Rollback | Lo que hay que hacer a mano |
|---|---|---|
| F7 | quitar `TRINO_URL` | ninguno — el adaptador vuelve a inerte |
| F6 | apuntar los clientes al cluster directo | — |
| F4 | `access-control.name=read-only` | ⚠️ vuelves a **cero** row-filters |
| F3 | quitar `authentication.type` | **revocar los clientes de Keycloak** |
| F2 | borrar el `TrinoCatalog` | — |
| F1 | borrar el `TrinoCluster` | — |
| F0 | borrar el cluster GKE | **revocar las credenciales** que se hayan emitido |

**Un rollback que deja las llaves vivas no es un rollback.**

---

## 12 · Lo que este runbook NO hace

- **No decide GKE vs EKS vs gestionado.** Es coste y quién opera, no arquitectura.
- **No dimensiona la flota.** El número de clusters y su tamaño salen de una prueba de
  carga real, no de una tabla.
- **No resuelve el aislamiento por credencial por usuario final.** Está bloqueado aguas
  arriba (trino#27917) y §6 lo deja escrito como lo que es: una capa, no dos.
- **No decide si Trino sustituye a DuckDB.** Hoy conviven, y DuckDB es imbatible en el
  tramo interactivo pequeño. Eso se decide con el tercer brazo delante, no antes.

---

# 13 · 📚 EL CORPUS DE ESTA ABSORCIÓN — todo lo que se desprende de aquí

> Este runbook es **el cómo**. Lo que sigue es el **por qué** y el **cuánto**, escrito
> durante la ejecución de F0→F4 y **medido**, no previsto. Si sólo se lee una cosa, que
> sea el viraje: cambia el criterio con el que se lee todo lo demás.

### 🧭 La dirección — léelos en este orden

| | Doc | Qué fija |
|---|---|---|
| **1** | ⭐ **[trino-first-viraje.md](../architecture/trino-first-viraje.md)** | **El cambio de rumbo oficial.** El punto de aplicación baja al catálogo; Index pasa de *aplicar* a ser **fuente de política**. Qué **sale**, qué se **refuerza**, qué se **rehace** — y los 2 riesgos del propio viraje |
| **2** | ⭐ **[ontology-projection.md](../architecture/ontology-projection.md)** | **El modelo de producto: CQRS a nivel de datos.** El catálogo es *Source of Truth* (write) y el grafo un *Context Read-Model* que se **proyecta**, no se importa. **Retira el primitivo «Pod».** Y el punto difícil: hay que gobernar el **traversing**, no sólo el `resolve` |
| **3** | ⭐ **[catalogo-como-origen-del-grafo.md](../architecture/catalogo-como-origen-del-grafo.md)** | **Por qué OpenFGA es la pieza y no un rodeo:** ReBAC = topología = la misma estructura que el grafo. La cuña frente a Stardog, medida. Corrige un descarte mal fundado de OpenFGA |
| **4** | [trino-aislamiento-escalera.md](../architecture/trino-aislamiento-escalera.md) | **Aislamiento y precio son la misma escalera** (E1→E4). *«Cluster por inquilino» ≠ «coste por inquilino»*: N `TrinoCluster` caben en un cluster K8s y un cluster suspendido cuesta ~0 € |

### 🔎 Los approaches por fase — el terreno medido antes de ejecutar

| Fase | Doc | El hallazgo que lo justifica |
|---|---|---|
| **F2** | [f2-catalog-substrate-approach.md](../architecture/f2-catalog-substrate-approach.md) | **6 inconsistencias del sustrato, medidas.** El §4 de este runbook pedía `warehouse: "lakehouse"` ⇒ **403 en todo** |
| — | [p5-mudanza-warehouse-inquilino.md](../architecture/p5-mudanza-warehouse-inquilino.md) | **Por qué P5 NO se hace** (y ya estaba retirada). Mover entre warehouses exige reescribir metadata: `rewrite_table_path` no existe en Trino |
| **F3** | [f3-identidad-approach.md](../architecture/f3-identidad-approach.md) | Stackable **no tiene provider `jwt`** · OIDC exige exponer Trino ⇒ va con F6 · de dónde sale **`azp`** |
| **F4** | [f4-opa-reconocimiento.md](../architecture/f4-opa-reconocimiento.md) | **La premisa del §6 era falsa**: `allowall`, OpenFGA sin desplegar, **Cedar imposible** (no está en el build OSS) |
| **F5** | ⭐ [f5-fte-autoescalado-approach.md](../architecture/f5-fte-autoescalado-approach.md) | **9 hallazgos.** El 80 % del ahorro lo bloquea `PREEMPTIBLE_CPUS = 0`, no F5 · Workload Identity **no** cubre el exchange · Stackable descarta `exchange-manager.properties` **en silencio** · y matar un worker lo deja **roto para siempre** por un `launcher.pid` en un PVC |

### 🛠️ Los runbooks de ejecución

| Doc | Estado |
|---|---|
| 💰 [trino-gke-coste.md](trino-gke-coste.md) | Precios **medidos del catálogo de facturación**. El free tier **no cubre regionales**; en **Spot, N2 < N2D** (al revés que on-demand) |
| [openfga-standup.md](openfga-standup.md) | F4·0 — OpenFGA desplegado. Las 3 trampas del despliegue |
| [f4-1-poblar-openfga.md](f4-1-poblar-openfga.md) | F4·1/2 — el flip. **`modify` no otorga `can_create_table`** · el OOM de los `4GB` |
| [f4-3-bridge-opa.md](f4-3-bridge-opa.md) | F4·3 — el bridge. **4 trampas**, incluida que `access-control` **no va en `configOverrides`** |
| [trino-acceso-externo.md](trino-acceso-externo.md) | *(legacy)* abrir el Trino de la **VM** — lo retira F8 |

### 📦 Artefactos ejecutables

```
infra/gke/carbon-compute.sh          el cluster GKE, como código
infra/gke/stackable-operators.sh     los 4 operadores DIMENSIONADOS (−68 €/mes)
infra/gke/f1-trino.yaml              el TrinoCluster · TLS · JWT · OPA · memoria
infra/gke/f2-catalog.yaml            el catálogo contra la cara
infra/gke/f4-opa-bridge.yaml         OPA + sus políticas + el ConfigMap de descubrimiento
infra/gke/opa-bridge/*.rego          las 13 políticas del bridge (Apache-2.0)
infra/gke/f5-exchange.sh             el bucket del exchange, su SA y sus HMAC — acotadas
scripts/dataspaces/f2-canary.ts      el canario que nace en el warehouse de su inquilino
```

### 🔗 Y el contexto que ya existía

[trino-substrate-approach.md](../architecture/trino-substrate-approach.md) (la topología) ·
[warehouse-index.md](../architecture/warehouse-index.md) (qué es Index) ·
[index-frontier.md](../architecture/index-frontier.md) (control / datos / hechos) ·
[junction.md](../architecture/junction.md) ·
[`infra/lakekeeper/policies/README.md`](../../infra/lakekeeper/policies/README.md) (Cedar, y por qué no)
