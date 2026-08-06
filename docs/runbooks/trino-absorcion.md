# Runbook · Absorción de Trino como motor distribuido de la plataforma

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
> ## 🏁 ESTADO AL 2026-08-06 — LEER PRIMERO
>
> | Fase | Estado |
> |---|---|
> | **F0** · cluster + operador | 🏁 **COMPLETADO Y VERIFICADO** |
> | F1 · primer `TrinoCluster` con TLS | 🔜 **siguiente** — sin bloqueantes conocidos |
> | F2 · catálogo contra `/api/iceberg` | ⬜ |
> | F3 · OIDC + JWT | ⬜ *(los dos clientes de Keycloak YA existen)* |
> | F4 · OPA · F5 · FTE · F6 · Gateway · F7 · adaptador · F8 · retirar la VM | ⬜ |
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
>    ⚠️ `[confirmar]` que `34.78.181.113` es una **dirección reservada** y no efímera:
>    `gcloud compute addresses list --region europe-west1`. Si fuera efímera, cambiaría
>    y el registro quedaría apuntando a la nada.
> 3. **El NAT usa IPs auto-asignadas.** El día que Lakekeeper/Index/Keycloak deban
>    aceptar sólo tráfico del cluster, harán falta **IPs de NAT estáticas**.
> 4. **Cuenta GCP en trial** (87 días desde el 2026-08-05, ~$137-200/mes).
> 5. **Secretos que pasaron por el chat** — los dos de Keycloak y el `client_secret` de
>    `lakekeeper-duck-server`. Rotar antes de tener clientes reales.
>
> > ### 📊 Y un dato de dimensionamiento, medido al terminar F0
>
> El autoescalador subió **solo de 1 a 2 nodos**: los addons de GKE que activamos
> —13 pods, con todo el stack de Managed Prometheus dentro— **no caben en un solo
> `n2-standard-2`**. Consecuencias con número:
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
> #### ⚠️ El riesgo nº 1 de F1, identificado antes de empezar: **los recursos**
>
> El cluster tiene nodos `n2-standard-2` (~1,9 vCPU y ~6 GB **asignables**) y el sistema
> ya ocupa **dos**. Si los defaults de Stackable para Trino piden más de lo que queda,
> los pods se quedan en `Pending` — **el mismo síntoma del taint de gVisor, con otra
> causa**, y sin saberlo de antemano se diagnostica dos veces.
>
> **Mitigación, antes de aplicar nada:**
>
> ```bash
> gcloud container node-pools update main-pool-2 --cluster trino-compute-clone --region europe-west1 --enable-autoscaling --min-nodes 1 --max-nodes 4
> ```
>
> y **declarar recursos explícitos y pequeños** en el CR (abajo), en vez de heredarlos.
>
> #### El plan, en cuatro pasos
>
> 1. `kubectl create namespace trino`
> 2. subir el techo del autoescalador (arriba)
> 3. aplicar `TrinoCatalog` (tpch) + `TrinoCluster` (470, 1 coordinador + 1 worker)
> 4. los cuatro gates
>
> #### Los `[confirmar]` de esta fase
>
> La forma exacta del CR **cambia entre versiones del operador**, y el nuestro es el
> **25.3**. Antes de aplicar, contrastar con `https://docs.stackable.tech/home/25.3/trino/`:
> dónde vive `listenerClass`, la forma del conector `tpch`, y si el operador **exige**
> al menos un catálogo para arrancar. `kubectl explain trinoclusters.spec --recursive`
> es la fuente que no puede mentir, porque es el CRD instalado.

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
  coordinators:
    config:
      resources:                           # explícitos: los nodos son de 2 vCPU / 8 GB
        cpu:    { min: "300m", max: "1" }
        memory: { limit: "2Gi" }
    roleGroups: { default: { replicas: 1 } }
  workers:
    config:
      resources:
        cpu:    { min: "300m", max: "1" }
        memory: { limit: "2Gi" }
    roleGroups: { default: { replicas: 1 } }   # UNO en F1; la flota es F6
```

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

**Rollback de F1:** `kubectl delete trinocluster carbon -n trino`. No hay estado que
compensar — es la propiedad que hace barato equivocarse aquí.

---

## 4 · F2 · El catálogo — contra NUESTRA cara, nunca contra Lakekeeper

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

```properties
retry-policy=TASK
exchange.base-directories=gs://carbon-trino-exchange   # GCS en europe-west1, NO R2
```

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

## 9 · F7 · El adaptador deja de ser inerte

Poner `TRINO_URL` ⇒ `lib/compute/engines/trino.ts` pasa a `available: true`.

**Gate BLOQUEANTE, y no se negocia:** el **tercer brazo de `equivalence.ts`**. Hoy son
25 sondas y **dos** brazos; con tres motores divergen en silencio. `features` se puebla
**midiendo**, nunca declarando (`junction.md` §9, principios 11 y 12).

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
