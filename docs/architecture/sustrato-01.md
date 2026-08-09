# Sustrato · 01 — la foto MEDIDA de la infraestructura

> **Fecha de la medición: 2026-08-08.** Todo lo de este documento se midió ese día
> contra la infraestructura viva. Nada está copiado de otro doc.
>
> ## Para qué existe
>
> Este repo acumula approaches y runbooks escritos **antes de que existiera el
> cluster de Trino**. Varios de sus claims eran ciertos cuando se escribieron y
> hoy son falsos, y no hay forma de distinguirlos leyendo: los dos tipos de frase
> están redactados con la misma seguridad. Este documento es el **contrapeso**: la
> foto de lo que hay, con el comando que lo demuestra al lado.
>
> ## Cómo se usa
>
> - **Manda sobre cualquier otro doc donde discrepen**, hasta la siguiente foto.
> - Cada hecho lleva **cómo se midió**. Si no lleva comando, no es un hecho: es una
>   opinión y está marcada como tal.
> - Cuando algo cambie, se hace `sustrato-02.md` y **no se edita éste** — la gracia
>   es poder ver qué era verdad en qué momento.
> - §7 es la lista de **claims retiradas**. Empieza por ahí si vienes de otro doc.

---

## 1 · El motor — Trino en GKE

**Cluster:** `trino-compute-clone` · regional `europe-west1` · nodos sólo en `-b` ·
K8s `1.35.6-gke.1250000` · proyecto `trino-k8s`.

**Node pool `main-pool-4`** — ⚠️ *no* `main-pool-3` ni `main-pool-2`, como dicen los
runbooks: el pool se ha recreado más veces de las que se registraron.

Dos nodos `n2-standard-4`, y **no hacen lo mismo**:

| Nodo | IP | Qué corre |
|---|---|---|
| `…-h4mc` | `10.132.0.37` | **cerebro** — `carbon-coordinator-default-0`, `opa-bridge`, los 4 operadores Stackable, y todo el plano de sistema de GKE (kube-dns, metrics-server, konnectivity, fluentbit, gmp, kube-state-metrics, l7-default-backend) |
| `…-lxgc` | `10.132.0.39` | **músculo** — `carbon-worker-default-0` y `-1`, y nada más que DaemonSets |

```bash
kubectl get pods -A -o wide
```

**Versión:** `oci.stackable.tech/sdp/trino:481-stackable26.7.0` · environment `carbon`.

**Configuración del coordinador** (`kubectl get cm carbon-coordinator-default -n trino -o jsonpath='{.data.config\.properties}'`):

- `http-server.authentication.type=JWT` · `principal-field=azp` · claves desde Keycloak
- `retry-policy=TASK` (FTE activa) · `fault-tolerant-execution-task-memory=1GB`
- `query.max-memory=2GB` · `query.max-memory-per-node=1GB` · `query.max-execution-time=3600s`
- `node-scheduler.include-coordinator=false`
- ⭐ **NO existe `catalog.management`** ⇒ los catálogos son **estáticos**, montados
  desde el ConfigMap `carbon-coordinator-default-catalog`.

**Catálogos montados:** `carbon`, `system`, `tpch`.

---

## 2 · La exposición

| | Valor medido |
|---|---|
| Gateway | `trino-gateway`, class `gke-l7-global-external-managed`, `PROGRAMMED=True` |
| Dirección | **`136.69.107.171`** |
| HTTPRoute | `trino-route` → `trino.paladio.io` |
| DNS (vía `8.8.8.8`) | `trino.paladio.io` → `136.69.107.171` |

⚠️ **La IP `34.78.181.113` que citan F0/F6 y `lib/compute/engines/trino.ts` ya no es
la de la cara.** Es una reserva anterior al Gateway; el balanceador global acabó
trayendo la suya.

**Los gates de identidad, medidos desde internet:**

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST -d "SELECT 1" https://trino.paladio.io/v1/statement   # 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "X-Trino-User: hacker" -d "SELECT 1" …/v1/statement # 401
curl -s https://trino.paladio.io/v1/info                                                                # 200
```

⚠️ **`/v1/info` contesta 200 sin token, y es correcto** — Trino lo deja abierto por
diseño. El gate de identidad vive en `/v1/statement`. Un doc que presente «401 sin
token» como propiedad del endpoint entero está midiendo la ruta equivocada.

### Latencia — medida por el camino público

Desde la máquina del owner (que hace de proxy de Vercel: fuera de la VPC, igual que
la función serverless):

| Query | Tiempo |
|---|---|
| `SELECT current_user` | 1.224 ms |
| `SELECT version()` | 623 ms |
| `SHOW CATALOGS` | 1.786 ms |
| `SHOW TABLES FROM …` | 3.295 – 3.807 ms |
| `SHOW SCHEMAS FROM carbon` | 8.081 ms |
| agregado sobre `information_schema.tables` | 9.916 – 11.306 ms |

⭐ **Lo caro es exactamente lo que hace un editor SQL al abrirse**: poblar el árbol de
tablas. Lo barato es lo que no se nota.

---

## 3 · El sustrato físico — Lakekeeper

**Endpoint:** `https://heroic-victory-production-41dd.up.railway.app/catalog`
**Bucket:** R2 `lakehouse` · `c1da8061087ac0b495d524707109f78a.r2.cloudflarestorage.com`

**Nueve warehouses. Seis completamente vacíos.**

```
lakehouse  [key-prefix=warehouse]                       → 143 tablas
    main.default                                             78
    main.test                                                40
    datasets                                                 12
    bench                                                    11
    test.w_7b500f4dcd7b44be8850f44eaae192d7                   1   ← namespace N·1
    test.p3_gate                                              1

carbon-test-w-cccc70a5…  [test/w_cccc70a5…]             →  11 tablas
carbon-test-w-7b500f4d…  [test/w_7b500f4d…]             →   3 tablas
carbon-prod-w-17c5cc10…  ·  carbon-prod-w-1548b5ae…     →   0
carbon-prod-w-5b3dba28…  ·  carbon-prod-w-cbe70f74…     →   0
carbon-test-w-ec14e3cc…  ·  carbon-test-w-0936227f…     →   0
```

⚠️ **Contar warehouses con un `GET /namespaces` plano da un número falso.** Lakekeeper
devuelve **sólo el nivel pedido**; los anidados salen con `?parent=`. Medido sin
recursión, `lakehouse` «tenía» 23 tablas en vez de 143. Cualquier cifra de tablas que
no diga si recursó no vale.

---

## 4 · El plano de control — Index (Postgres)

```
datasets totales           : 109
workspaces totales         :   8
workspaces CON datos       :   1   ← 7b500f4d-cd7b-44be-8850-f44eaae192d7 («Node development»)
tenant_warehouses          :   8   (todos `active`)
```

Namespaces según Index: `main.default` 79 · `(null)` 20 · `main.test` 9 ·
`main.my_first_project` 1.

### ⚠️ Deriva entre Index y el catálogo físico

| Medida | Index (PG) | Lakekeeper |
|---|---|---|
| tablas / datasets totales | 109 | **157** |
| `main.test` | 9 | **40** |
| workspace de `carbon-test-w-cccc70a5…` | **0 datasets** | **11 tablas** |

**No está explicada.** Index es el pilar que debe saber lo que el catálogo no puede
saber; hoy tampoco sabe lo que el catálogo sí sabe. Merece su propio trabajo.

---

## 5 · El direccionamiento — cómo un motor dice de quién habla

```
motor configura  warehouse=w_<workspace sin guiones>
      ↓
/api/iceberg/v1/config  →  prefix = w_<workspace>
      ↓
todas las rutas llevan el inquilino, incluida listNamespaces
      ↓
app/api/iceberg/v1/[...path]/route.ts:215
      prefijoDestino = propio ?? compartido
      ↓
Lakekeeper (warehouse del inquilino, o el compartido si no tiene)
```

⭐ **Esa línea 215 es la pieza más importante del sustrato y casi nadie la cita.**
Nuestra cara **desacopla el endpoint del catálogo de la frontera de almacenamiento**
— los dos ejes que Unity Catalog separa y que un `warehouse` de Lakekeeper funde en
un solo objeto. Index ya es, estructuralmente, un metastore al estilo UC. Lo único
que le falta es aceptar una entrada que no sea de un solo inquilino.

### N·1 (namespaces opacos) — escrito, probado, **apagado**

`LAKEHOUSE_OPAQUE_NS_WORKSPACES` está **vacío**. Por eso los namespaces siguen
espejando la taxonomía (`main.default`, `main.test`) y por eso hubo que inventar el
mecanismo del `prefix`.

Pero **`test.w_7b500f4dcd7b44be8850f44eaae192d7` existe en el warehouse compartido
con 1 tabla** ⇒ se ejercitó al menos una vez y funciona.

Y su propio módulo dice por qué importa aquí:

> «Lakekeeper autoriza con OpenFGA, que hace **herencia jerárquica sobre
> namespaces** — un namespace por workspace convierte la tenencia en algo
> **aplicable en el catálogo**»

⇒ **N·1 es la pieza que permitiría un solo catálogo de Trino para todos los
inquilinos.** Está apagada.

---

## 6 · Quién gobierna qué — las cinco piezas, sin confundirlas

| Pieza | Es | **No** es |
|---|---|---|
| **Lakekeeper** | catálogo Iceberg REST físico: ubicación, CAS del commit, vending STS, soft-delete 7d | no sabe de proyectos ni de taxonomía |
| **Index** (`/api/iceberg`) | la cara: autentica, traduce a operación gobernada, autoriza, registra `access_events`, reenvía | **no serializa escrituras** — el CAS sigue siendo de Lakekeeper |
| **OpenFGA** | el grafo ReBAC, con herencia jerárquica sobre namespaces | el motor no lo consulta directamente |
| **OPA** | el bridge **oficial de Lakekeeper**, `openpolicyagent/opa:1.4.2`, 14 ficheros rego | no es una copia de la política: resuelve contra Lakekeeper→OpenFGA |
| **Junction** | la puerta de la app: identidad, binding, frescura, control-plane del DML | **no es un motor** |

**Dato del bridge que importa para la tenencia:** mapea
`input.context.identity.user → oidc~<user>` y **ya contempla `CreateCatalog`/`DropCatalog`**
(`trino_allow_catalog.rego`). La autorización por query no hay que construirla: está.

---

## 7 · ⛔ CLAIMS RETIRADAS

| Claim | Dónde | Por qué es falsa hoy |
|---|---|---|
| «El catálogo de Trino no es el catálogo de Carbon» | *esta sesión, mío* | **Falso.** Trino apunta a `w_7b500f4d…`, el **único** workspace con datos. Ve 3 tablas porque son las 3 creadas ≥ 2026-08-06, cuando entró P2 |
| «`trino.paladio.io` → `34.78.181.113`» | F0, F6, `trino.ts` | el Gateway global trajo **`136.69.107.171`** |
| «El endpoint público es F6/F3·b, pendiente» | `trino.ts` cabecera | F6 cerrada: el endpoint está **vivo, con certificado real** |
| «`TRINO_URL` en producción sería mentir sobre un motor inalcanzable» | `trino.ts` cabecera | ya es alcanzable. Medido con `current_user`, `version()` y 2 workers |
| «El pool es `main-pool-2` / `main-pool-3`» | F0, F5·0 | es **`main-pool-4`**, `n2-standard-4` |
| «Trino ve 91 de 112 tablas» | F2 | hoy ve **3**. No es un grant: es que P2 le cambió el warehouse debajo |
| «El warehouse mide 75,5 MB / la escala no justifica Trino» | `trino.ts` | cierto y **fuera de lugar**: Trino no entra por escala, entra por **federación y gobernanza** — ver `platform-thesis.md`, `federated-catalog-wedge.md` |
| «~~P5~~ retirada: las tablas se quedan donde están» | `storage-tenancy-approach.md`, 2026-08-04 | **incompatible con P2** (2026-08-06), que enruta al inquilino lejos de ellas. Las dos decisiones se tomaron con dos días de diferencia y nadie cruzó la una con la otra |

### El patrón que las une

Casi todas son ciertas **en su fecha**. El fallo no fue escribirlas: fue no ponerles
fecha y no cruzarlas al tomar la siguiente decisión. **P5-retirada vs P2 es el caso
puro**: dos decisiones sensatas, 48 horas de diferencia, y el resultado es que el
único inquilino con datos dejó de ver el 98 % de sus tablas.

---

## 8 · Veredictos medidos en esta sesión

### ⭐ P5 · ¿re-registrar o copiar? → **COPIAR**

```
npx dotenv -e .env.local -- npx tsx scripts/storage/p5-register-table-probe.ts
```

```
① ubicación AJENA  → 400  "Provided location s3://lakehouse/warehouse/main.default/…
                            is not a valid sublocation of the storage profile
                            s3://lakehouse/test/w_7b500f4d…"          [ubicación]
② ubicación PROPIA → 400  "IO error … NotFound"                       [lectura]
```

**La asimetría es el resultado.** ① muere validando el prefijo; ② llega a leer y no
encuentra el fichero (que no existe: la sonda apunta a ubicaciones falsas a
propósito). ⇒ **Lakekeeper valida el `key-prefix` ANTES de leer la metadata.**

**Consecuencia dura:** `register_table` **no puede adoptar** una tabla que viva fuera
del prefijo de su warehouse. Mover una tabla entre warehouses **es copiar bytes**, no
reescribir un puntero.

⇒ **P5 en su forma original (143 tablas) es una copia completa del warehouse.** No
compensa, y no hay que hacerla.

### La consecuencia que la invierte

Si mover 143 tablas al warehouse del inquilino es una copia, **la dirección barata es
la contraria**: que la cara deje de preferir el warehouse propio. Cero bytes movidos,
y Trino pasa de 3 tablas a 143.

Lo único que entonces sí hay que mover son las **3 tablas** que nacieron en el
warehouse del inquilino — y de esas, **dos son `__f2_canary_*` desechables**.

> ⭐ **P5 encoge de 143 tablas a UNA: `detalles_pedido`** (2026-08-07, `main.test`).

### Junction · el adaptador de Trino miente

`lib/compute/engines/trino.ts` declara `sql: Boolean(TRINO_URL)` pero **no implementa
`runQuery`**. Con `TRINO_URL` puesta, `getSqlEngine('trino')` no encuentra el método y
lanza `EngineCapabilityError: el motor "trino" no soporta SQL de usuario` — un
problema de **despliegue** reportado como **incapacidad**. Y `availableSqlEngines()`
lo excluye en silencio.

⇒ Poner `TRINO_URL` hoy **no cablearía nada**: seguiría resolviendo a DuckDB, sólo que
dando más rodeos.

### Vercel no tiene ninguna variable de Trino

```bash
vercel env ls production | grep -iE "TRINO|DUCK|KARMA"
```

Hay `DUCK_SERVER_URL`, `DUCK_JWT_SECRET`, `SQL_EDITOR_DUCK_READ`,
`SQL_EDITOR_DUCK_SHADOW`, `KARMA_SQL_URL`. **De Trino, nada.**

### 🔴 EL WAREHOUSE COMPARTIDO NO ACEPTA ESCRITURAS

Descubierto al intentar ejecutar la mudanza. El writer apuntó bien y R2 lo rechazó:

```
POST warehouse-writer-production…/lakehouse/ingest → 500
  AWS Error ACCESS_DENIED during CreateMultipartUpload
  key 'warehouse/019fe334-…/data/….parquet'
```

**Las tres llaves de `.env.local`, probadas contra los dos prefijos:**

| Llave | `warehouse/` | `test/w_7b50…/` |
|---|---|---|
| `LAKEHOUSE_S3_*` | **401** · **401** | **401** · **401** — muerta |
| `LAKEHOUSE_S3_RO_*` | lee ✅ · **escribe DENY** | lee ✅ · **escribe DENY** |
| `R2_PARENT_*` | ✅ · ✅ | ✅ · ✅ |

Los 9 warehouses tienen `sts-enabled=false` y `remote-signing-enabled=false` ⇒
Lakekeeper entrega su **credencial estática incrustada**. Y el error es
`ACCESS_DENIED`, no `401`: la llave **autentica y carece de permiso** — la firma
exacta de la de sólo lectura.

**El inventario de tokens en R2** (leído de la consola de Cloudflare):

| Token | Ámbito | Permiso | Emitido |
|---|---|---|---|
| R2 Account Token read only | `lakehouse` | Object **Read only** | **Aug 5** |
| carbon-r2-vending-spike | **All buckets** | **Admin Read & Write** | Aug 4 |
| R2 Account Token Trino | `lakehouse` | Object Read only | Aug 2 |
| **R2 Account Token writer** | `lakehouse` | **Object Read & Write** | Jul 31 |
| R2 Account Token | `lakehouse` | Object Read only | Jul 31 |

⚠️ **Los tokens de cuenta de R2 se acotan a BUCKET, no a prefijo.** «Un token
acotado a `lakehouse/warehouse/`» no existe; la granularidad disponible es la que
ya tiene `R2 Account Token writer`.

**Hipótesis (fuerte, no probada — la credencial incrustada no se puede leer por
API):** el warehouse compartido tiene incrustada una llave de sólo lectura. La
cronología encaja:

```
Jul 31  se acuña el token WRITER (RW)
Aug 2   token Trino (RO)
Aug 4 19:48  ← ÚLTIMA escritura que funcionó al compartido
Aug 5   se acuña «R2 Account Token read only»
Aug 6 13:49  ← primera escritura al warehouse del inquilino
```

⭐ **Dos averías tapándose la una a la otra.** Desde el 6 de agosto toda escritura
iba al warehouse del inquilino, así que nadie podía notar que el compartido había
dejado de aceptarlas. El enrutado que rompía la LECTURA estaba escondiendo que la
ESCRITURA al otro lado estaba muerta. **Cualquier plan que mueva el tráfico al
compartido tiene que arreglar esto primero.**

⚠️ Y de paso: `carbon-r2-vending-spike` tiene **Admin Read & Write sobre TODOS los
buckets** y sigue activo. Es un token de spike con más privilegio que ningún otro.

### ⭐ LA CAUSA REAL ERA LA REGIÓN, NO LA CREDENCIAL

Reponer la credencial **no arregló nada**. El diff de perfiles lo enseñó:

```
region:   COMPARTIDO = "us-east-1"        INQUILINO = "auto"
```

**La firma SigV4 incluye la región.** R2 la quiere en `auto`; con `us-east-1`
devuelve `S3 write failed: Authorization` — que se lee como un problema de
PERMISOS y es de FIRMA. La llave nueva escribía perfectamente desde un cliente con
`region=auto` y fallaba desde Lakekeeper con `us-east-1`.

Reparado con perfil + credencial en la misma operación (`200`, y Lakekeeper valida
ESCRIBIENDO): `scripts/storage/reparar-credencial-compartido.ts`.

⚠️ **De dónde salía:** `storageProfileFor()` tenía
`env.LAKEHOUSE_S3_REGION ?? 'us-east-1'`. Sobre R2 ese respaldo no es un valor por
defecto: **es una firma inválida esperando a que alguien no ponga la variable.**
Corregido a `auto`.

### ⚠️ LA TRAMPA DEL CHECKSUM — invalida sondas de escritura

Una sonda de multipart con `pyarrow` «demostró» que **ni el token admin podía
escribir**. Era falso, y el error completo lo dijo:

```
BadDigest (HTTP 400): The CRC64NVME checksum you specified did not match
```

Los SDK de AWS modernos calculan **CRC64NVME** por defecto en multipart y R2 lo
rechaza. No es un permiso — es un **400**, no un 403. Por eso el
`warehouse-writer` lleva `AWS_REQUEST_CHECKSUM_CALCULATION` y
`AWS_RESPONSE_CHECKSUM_VALIDATION` en su entorno de Railway.

⇒ **Toda sonda de escritura contra R2 tiene que poner esas dos variables**, o mide
su propia configuración en vez del permiso. Con ellas puestas: 6 MiB multipart en
`warehouse/` → **subido y borrado, ok**.

⇒ Y por tanto el `ACCESS_DENIED` del writer (**403**, no 400) es un permiso de
verdad, de **su propia** credencial (`sha256[:12] = 6a4b837f0130`), que no es
ninguna de las que hay en `.env.local`.

### La partición real de hoy

```
DuckDB  → Lakekeeper DIRECTO      → 143 tablas   ·  SIN gobernar
Trino   → nuestra cara (Index)    →   3 tablas   ·  gobernado
```

**No es «qué motor». Es «por la puerta o por fuera».** Y el que va por fuera es DuckDB.

---

## 9 · Lo que sigue abierto

1. **`catalog.management=dynamic`** — no está en la config, así que por defecto es
   `static`. La sonda `CREATE CATALOG … USING __no_such_connector__` devolvió
   `Invalid connector name` en vez de «catalog management is disabled`, lo que
   **sugiere** que la gestión dinámica pasa — pero **no es concluyente**: Trino valida
   el nombre del conector en el analizador y puede hacerlo antes de mirar el modo.
   Se cierra con un `configOverrides` y un `CREATE CATALOG` real.
2. **La deriva Index ↔ físico** de §4. 157 contra 109, y un warehouse con 11 tablas
   cuyo workspace no tiene ninguna.
3. **Los 7 reinicios de los workers** (cabo suelto de F5). El contador se reseteó al
   recrearlos, así que la causa sigue sin determinarse.
4. **`trino#27917`** — Trino habla con el catálogo **como Trino**, no como el usuario.
   OPA aplica la política del usuario en el motor; el catálogo ve un único principal
   técnico. Es una capa, no dos.
5. **La concurrencia.** Un coordinador, un editor multiusuario. No está dimensionado.

---

## 10 · Opinión (marcada como tal, no medida)

Lo anterior es medición. Esto no:

- **El warehouse por organización debería ser excepción, no alta automática.** Es
  correcto como frontera de *almacenamiento* y equivocado como unidad de
  *direccionamiento*, y hoy pagamos el segundo sin cobrar el primero: 6 de 9 vacíos, y
  su único efecto medible ha sido romper la lectura. El patrón *silo* (bucket propio,
  residencia europea) ya vive aparte en `tenant-bucket.ts`.
- **Un catálogo sirviendo a todos + tenencia en el namespace + autorización por query**
  es la forma madura, y tenemos las dos piezas caras (OpenFGA poblado, OPA aplicando en
  el motor). Falta encender N·1 y dejar de fundir los dos ejes.
- **Ponerle a Trino el corsé de «una conexión = un inquilino» es importar la limitación
  de DuckDB** (`ATTACH` es de la instancia) a un motor que no la tiene.
