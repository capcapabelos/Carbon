# RECONOCIMIENTO · El SQL Editor deja Lakekeeper

> **Qué es esto.** El mapa medido de por dónde entra hoy el SQL Editor, qué cambia
> exactamente para que se ciña al paradigma nuevo, y **qué falta antes de poder tocarlo**.
> No es un plan de implementación: es lo que hay que saber para escribirlo bien.
>
> **Regla de la casa: cada hecho lleva el comando o el fichero que lo demuestra.**
> Lo que no lo lleva va marcado ⏳ u opinión.
>
> **Manda sobre esto:** [`irc-cutover-approach.md`](irc-cutover-approach.md) §6·quindecies.

---

## 1 · El camino de HOY, medido

```
SQL Editor
   → Junction (lib/compute/junction.ts)
   → Spark, vía el bridge            infra/gke/b1-spark-bridge.yaml:66
        CATALOG_URI = https://app.paladio.io/api/iceberg          ⇐ LA CARA
        CATALOG_OAUTH_URI = …/realms/lakehouse/…/token            (Keycloak)
   → la CARA   app/api/iceberg/v1/[...path]/route.ts   `ENABLE_INDEX_REST_CATALOG=true`
        ① autentica (Keycloak) ② traduce a operación gobernada
        ③ AUTORIZA + registra el acceso ④ delega
   → Lakekeeper   LAKEHOUSE_REST_URI = …up.railway.app     lib/governance/catalog-upstream.ts:46
```

⭐ **La cara ya está encendida y en el camino.** Esto no es una migración de «meter una
puerta»: la puerta existe, se atraviesa hoy, y lo que cambia es **a quién delega**.

⚠️ **El commit no se ejecuta en la cara**: `updateTable` se autoriza y se reenvía íntegro —
el CAS es del catálogo (invariante nº4). Eso **no cambia** con el cutover; sólo cambia qué
catálogo lo serializa.

---

## 2 · Lo que NO hay que tocar — medido, no supuesto

| | Por qué |
|---|---|
| ⭐ **La resolución del prefijo** | `upstreamPrefix()` lee `overrides.prefix ?? defaults.prefix` de `/v1/config`. **El IRC devuelve `defaults.prefix = <nombre del catálogo>`** ⇒ funciona sin tocarla. Medido: `warehouse=w_7b500f4d… → "prefix":"w_7b500f4d…"` |
| ⭐ **El espacio de nombres del cliente** | El prefijo REST sigue siendo `w_<hex>` en los dos catálogos ⇒ **lo que Spark manda no cambia** |
| **La autenticación del cliente** | Spark habla con **la cara** (Keycloak), no con el catálogo. `CATALOG_OAUTH_URI`/`CATALOG_CREDENTIAL` del bridge se quedan igual |
| **La gobernanza entera** | authz, eventos de acceso, cadena de políticas, traducción lógico↔físico, firma de commit, materialización: viven en la cara y son agnósticas del upstream |

⇒ ⭐⭐ **La superficie de cambio es mucho más pequeña de lo que parecía.** Y se simplifica:
donde Lakekeeper daba un **UUID opaco** de warehouse, el IRC da el **nombre del catálogo**,
que la cara ya sabe calcular.

---

## 3 · Lo que SÍ cambia — la lista corta

| | Qué | Dónde |
|---|---|---|
| ① | `LAKEHOUSE_REST_URI` → la URL del IRC | `catalog-upstream.ts:46` (`upstreamBase`) |
| ② | ⭐ **`tenantUpstreamPrefix()` devuelve hoy `wh.warehouseId`** — el **UUID de Lakekeeper** guardado en `tenant_warehouses`. Con el IRC el prefijo es el **nombre del catálogo** (`w_<hex>`) | `tenant-warehouse.ts:406` |
| ③ | `upstreamToken()` pide un token a Keycloak porque **Lakekeeper exige credencial**. El IRC **no tiene auth** ⇒ o se le pone, o el token sobra | `catalog-upstream.ts:74` |

⚠️ **② es la única traducción de datos**: la fila del inquilino guarda un identificador
**del catálogo viejo**. Hay que decidir si se deriva el nombre (fórmula) o se guarda el
nuevo — y la casa ya tiene doctrina: *«sale de la FILA, no de recalcularlo»*
(`tenantStoragePrefix`), porque si divergen la fórmula diría que todo está bien.

---

## 4 · ⛔ Los tres bloqueantes, por orden de dureza

### ⛔⛔⛔ ① Las tablas **no están en el catálogo nuevo** (C·3) — **CENSADO**

Los 9 catálogos de Gravitino están **vacíos**. Apuntar la cara al IRC hoy = el editor no
encuentra nada. ⇒ **C·3 es la ruta crítica**, y ya no lo bloquea el aislamiento (C·1·b).

**Pero el censo cambió el encargo.** Sondas: `c3-censo-lakekeeper.ts` ·
`c3b-mapa-namespaces.ts` · `c3c-dueno-en-index.ts`.

```
warehouses en Lakekeeper        11   ⇐ 8 dedicados + el compartido + otros
tablas TOTAL                   174   ⚠️ NO 82 — ese número venía de otra cuenta
  · todas en el warehouse COMPARTIDO `lakehouse`; los 8 dedicados están VACÍOS
  · con metadata-location      174   ⇒ todas re-registrables (el puntero existe)

reparto por namespace
  main.default  99 · main.test 41 · datasets 12 · bench 11
  prod.w_7b500f4d…  7 · karma.test 2 · test.w_7b500f4d… 1 · test.p3_gate 1
  ⇒ sólo 8 de 174 llevan el inquilino EN EL NOMBRE

dueño, cruzando con INDEX (`datasets`, 123 filas)
  CON dueño   104   …y las 104 son del MISMO inquilino: w_7b500f4dcd7b44be8850f44eaae192d7
  SIN dueño    70   ⚠️ están en el catálogo y NO en Index — huérfanas

dónde viven los BYTES
  s3://lakehouse/warehouse/<uuid>/…   ⇐ la forma de LAKEKEEPER (un uuid por tabla),
                                        NO el prefijo de ningún catálogo-de-inquilino
```

⇒ **Tres decisiones que C·3 necesita y no tenía:**

1. ⭐ **Son 104 tablas y de UN solo inquilino**, no 82 repartidas. El re-registro es
   dirigido por Index, no masivo.
2. ⚠️ **70 huérfanas.** Un re-registro es **la única ocasión barata de no arrastrar lo
   muerto** — y ya hay doctrina para esto (`orphaned-retirement-dedup`). Migrarlas sería
   pagar por conservarlas.
3. ⛔⛔ **El catálogo de destino `w_7b500f4d…` tenía `warehouse = s3://lakehouse/test/w_7b50…`
   — el prefijo `test/` — mientras el dato vive en `warehouse/`.** Re-registrar es un
   puntero y habría funcionado, pero dejando el catálogo con **dos layouts**: lo migrado en
   `warehouse/<uuid>/` y lo nuevo en `test/w_7b50…/`. Es la deriva que C·1 ya anotó
   (*«dos inquilinos tienen su key-prefix en test/»*).

### 🏁 C·3 · HECHO (`c3d-reregistrar.ts`)

**Orden deliberado, y el orden es lo que lo hizo barato:**

```
① corregir el prefijo del catálogo destino  →  s3://lakehouse/warehouse   (setProperty)
     ⭐ con los 9 catálogos VACÍOS: gratis. Con 104 tablas dentro, no lo habría sido.
② re-registrar                              →  104 registradas · 0 fallos · 0 duplicadas
③ NO migrar las 70 huérfanas                →  se quedan en Lakekeeper, listadas aparte
```

⭐ **`registerTable` es un puntero**: no mueve un byte, no reescribe metadata, no toca
Lakekeeper. Por eso es reversible — deshacerlo es borrar el registro.

**Verificado de punta a punta por el IRC:**

```
main.default 83 · main.test 11 · prod.w_7b500f4d… 7  (+ karma.test 2 · test.w_7b50… 1) = 104
una tabla real   → metadata-location intacta · esquema de 3 columnas
                 → credencial TEMPORAL ✅ (s3.session-token)
el catálogo VECINO → 404      ⇐ el aislamiento de C·1·b aguanta con dato dentro
```

⇒ **El bloqueante ① queda cerrado.** El editor ya tiene qué encontrar cuando se apunte.

### 🟡 ② El IRC **no es alcanzable desde la cara** — auth HECHA, exposición BLOQUEADA

**🏁 Autenticación, aplicada y medida** (`d2-irc-dinamico.yaml`). El IRC valida por **JWKS**
contra el Keycloak que **la cara ya usa** — sin claves copiadas a mano y sin emisor nuevo:

```properties
gravitino.authenticators = oauth
gravitino.authenticator.oauth.tokenValidatorClass = …JwksTokenValidator
gravitino.authenticator.oauth.jwksUri            = <realm>/protocol/openid-connect/certs
gravitino.authenticator.oauth.serviceAudience    = account
gravitino.authenticator.oauth.principalFields    = azp
```

```
sin token                      → 401
token de `carbon-catalog-face` → 200
token basura                   → 401
```

⚠️ **El `aud` de Keycloak es `account`, no un audience propio** — el defecto del flujo
`client_credentials`. Como restricción **no vale para nada** (todo cliente del realm lo
lleva). El discriminador real es **`azp`**, de ahí `principalFields = azp`. Un audience
mapper en Keycloak lo arreglaría de raíz. `[pendiente]`

### ⛔⛔ **Y aquí está el muro: el IRC SUELTO no sabe autorizar**

```
gravitino.authorization.enable = true
  ⇒ IllegalArgumentException: Iceberg REST server standalone mode
                              doesn't support authorization.        (el pod NO arranca)
```

⇒ Hoy **cualquier token válido del realm entra** — medido: un token de
`lakekeeper-operator` obtiene **200**. Autenticar no es autorizar.

⛔ **Por eso NO se expone todavía.** Exponerlo así sería literalmente la *«puerta con la
pared al lado»* que la propia cara documenta: cualquier motor con token propio hablaría al
catálogo saltándose la gobernanza.

⇒ ⭐⭐⭐ **La autorización EXIGE el modo AUXILIAR** — el IRC embebido en el servidor
Gravitino (`GRAVITINO_AUX_SERVICE_NAMES`, ya presente en la imagen). Y ese pliegue, que
antes era preferencia, ahora es **requisito**; de paso resuelve otras dos cosas:
`DynamicIcebergConfigProvider` usa el fetcher **interno** ⇒ **desaparece el 500 de caché
fría**, y quedan **una pieza en vez de dos**.

### 🏁 D·5 · EL PLIEGUE, HECHO ([`d5-gravitino-plegado.yaml`](../../infra/gke/d5-gravitino-plegado.yaml))

El IRC corre ahora **dentro** del servidor como servicio auxiliar. `gravitino-irc` (el
Deployment) **suprimido**; su Service repuntado al pod plegado ⇒ nada que diga
`gravitino-irc.catalog.svc:9001` se entera.

```
una sola pieza · 1/1 · sirve /api (8090) y /iceberg (9001)
Load Iceberg catalog provider: DynamicIcebergConfigProvider   ⇐ con fetcher INTERNO
sin token → 401 · token de la cara → 200 · las 104 tablas → 83 en main.default
```

### 🏁 D·6 · LA AUTORIZACIÓN, CERRADA — el gate de cuatro patas

```
① SIN token                         → 401
② token de `carbon-catalog-face`    → 200
③ token de OTRO cliente legítimo    → 403      ⇐ la pata que faltaba
④ las 104 tablas                    → 83 en main.default
⑤ vending temporal                  → s3.session-token ✅ · metadata original intacta
```

⇒ ⭐⭐⭐ **El catálogo ya sólo obedece a la cara.** Autenticado por JWKS contra el Keycloak
existente y autorizado al único principal dueño del metalake.

**Cómo se desatascó el bootstrap** (el metalake nacido sin dueño): se borró con authz OFF y
se **recreó con authz ON autenticado como `carbon-catalog-face`** ⇒ nace siendo su dueño
(`{"owner":{"name":"carbon-catalog-face","type":"user"}}`). Después, los scripts que ya
existían: `d1-catalogos-por-api` (9/9) → prefijo corregido → `c3d-reregistrar` (104/104).
⚠️ Los tres llevan ahora **token**, tomado de un Secret del cluster.

<details><summary>El bootstrap, para no repetirlo</summary>

### ⛔ Por qué la autorización no arrancaba: un problema de BOOTSTRAP

Con `authorization.enable = true` el principal se deriva bien (`principalFields = azp`
funciona: el log nombra `carbon-catalog-face` y `lakekeeper-operator`), pero **deniega a
todos**:

```
403 · Current user carbon-catalog-face doesn't exist in the metalake carbon,
      you should add the user to the metalake first
```

Y la pescadilla se muerde la cola, medida por los dos lados:

```
authz ON   → dar de alta el usuario da 403 (no existe en el metalake… para darse de alta)
authz OFF  → la API de usuarios NO EXISTE: 405 · «You should set
             'gravitino.authorization.enable' to true …»
```

⇒ **La causa es el orden**: el metalake `carbon` se creó **antes** de que existiera la
autorización, así que su dueño no es nadie que pueda conceder. En Gravitino el dueño es
**quien lo crea**, y sólo un *service admin* puede crear metalakes.

⏭️ **La salida, y está toda escrita**: borrar el metalake con authz OFF y **recrearlo con
authz ON autenticado como `carbon-catalog-face`** — así nace siendo su dueño. Lo demás se
re-ejecuta con los scripts que ya existen: `d1-catalogos-por-api` → `d1b-forzar-provider` →
corregir el prefijo → `c3d-reregistrar`. ⚠️ Esos Jobs **no mandan token**: hay que añadírselo.
⚠️ Los bytes no se tocan en ningún momento: las tablas son punteros.

🏁 **RESUELTO** — ver D·6 arriba.

</details>

### 🪤 Y una última trampa, que apareció al final y sólo en el camino de los bytes

**El `libs/` del servicio auxiliar NO es el del IRC suelto**, aunque lo parezca: le falta
`gravitino-aws-1.2.0.jar`. Con eso, autenticación, autorización y listar namespaces se veían
**perfectos**… y listar TABLAS reventaba:

```
Cannot initialize FileIO implementation org.apache.iceberg.aws.s3.S3FileIO:
Missing org.apache.iceberg.aws.s3…
```

⇒ Se unen los dos `libs/` (misma versión 1.2.0) con un initContainer más. **Un fallo que
sólo aparece en el camino que toca los bytes no lo detecta ningún gate que se quede en los
metadatos.**

### 🟡 D·7 · `catalog.paladio.io` — todo puesto menos el DNS

[`d7-catalog-expuesto.yaml`](../../infra/gke/d7-catalog-expuesto.yaml). Se calca el patrón de
`sql.paladio.io`: un Gateway (`carbon-bridge-gw`, `8.232.149.8`) con **certmap de
Certificate Manager** — el Secret `bridge-gw-placeholder` es literalmente un placeholder
(`CN=placeholder`), los certificados de verdad salen de `carbon-sql-certmap`.

```
🏁 cert     carbon-catalog-cert (catalog.paladio.io)  → creado · PROVISIONING
🏁 entrada  carbon-catalog-entry en carbon-sql-certmap → creada
🏁 ruta     HTTPRoute + ReferenceGrant                 → Accepted=True · ResolvedRefs=True
🏁 DNS      A `catalog` → 8.232.149.8 (TTL 600)         → resolviendo
🏁 TLS      carbon-catalog-cert                        → ACTIVE
🏁 health   HealthCheckPolicy TCP                      → ver la trampa de abajo
```

**🏁 Gate de cuatro patas, DESDE INTERNET y con TLS de Google:**

```
① SIN token                  → 401
② carbon-catalog-face        → 200
③ otro cliente legítimo      → 403
④ tablas en main.default     → 83  (de las 104)
⑤ vending temporal           → s3.session-token ✅
```

### 🪤 Y el 503 que no era un fallo de red

Con el cert `ACTIVE`, el DNS resolviendo, la ruta `Accepted=True` y el pod 1/1 sirviendo,
el balanceador devolvía **503**. Causa: **su health check es un `GET /` ANÓNIMO**, y este
catálogo contesta **401 a todo** desde D·6 ⇒ el LB marcaba el backend enfermo y respondía
sin llegar a preguntarle nunca.

⇒ Es **la misma trampa que la readinessProbe del pod, un piso más arriba**: *encender la
autenticación rompe todo chequeo anónimo*. Se arregla con un `HealthCheckPolicy` de tipo
**TCP**, que prueba lo que importa —que el puerto escucha— sin token. Tardó ~2 min en
reprogramarse (503 → 401).

**Credenciales del destino, ya en Vercel** (`node-jqzh`, Production **y** Preview) y en
`.env.local`:

```
GRAVITINO_CATALOG_URI         = https://catalog.paladio.io/iceberg
GRAVITINO_CATALOG_CREDENTIAL  = carbon-catalog-face:<secreto>
```

⚠️ **Variables NUEVAS, no sustituciones.** Pisar `LAKEHOUSE_CATALOG_CREDENTIAL` habría
roto el camino vivo a Lakekeeper **en el acto**. Conviven mientras dure la transición —que
es justo la razón de haber creado un cliente Keycloak propio— y nada las lee todavía.

⚠️ **El certificado gestionado no se emite hasta que el nombre resuelve** al balanceador:
queda en `PROVISIONING` hasta que exista el registro A.

⚠️ **El `ReferenceGrant` no es burocracia**: el Gateway vive en `spark` con
`allowedRoutes.from: Same`, así que la ruta tiene que estar allí, pero el Service está en
`catalog`. La Gateway API exige permiso **explícito del lado destino** para cruzar — sin él
la ruta queda `ResolvedRefs=False`, que se lee como un 404 y es un permiso que falta. El
grant concede **un solo Service**, no el namespace.

⭐ **Y exponer ya no abre un agujero**: con D·6, un token que no sea el de la cara recibe
**403**. La puerta sigue siendo la única entrada.

### ⛔⛔ ②·bis · lo que falta para exponer

`gravitino-irc` es **ClusterIP**. La cara corre en **Vercel**. Lakekeeper funcionaba porque
está en Railway, con URL pública.

⇒ Hay que exponerlo. Y aquí está la trampa que la propia cara tiene escrita:

> *«mientras los motores puedan seguir apuntando a Lakekeeper directamente, esto es una
> puerta con la pared al lado. **Cerrar la red es infraestructura, y es la parte que se
> olvida**»*

Exponer el IRC **sin autenticación** es construir esa pared otra vez, ahora con el catálogo
nuevo. ⇒ **Exponer e autenticar son el mismo paso, no dos.**

⏳ Hay precedente de ingress en el cluster (`sql.paladio.io`, `trino.paladio.io`, con cert de
Google Trust Services), así que el mecanismo existe. `[por medir: qué auth admite el IRC]`

### ⛔ ③ El vending se **duplicaría**

⭐⭐ **Hallazgo:** la cara **ya acuña credenciales temporales por su cuenta**
(`storage-vending.ts:116`, `mintTableCredential`) — y lo hace por la **API de Cloudflare**,
con un RTT por credencial y TTL 3600 s, acotada por `prefixes: [location.prefix]`.

⇒ Con el cutover habría **dos** vendings en la misma petición: el del IRC (`r2-token`,
JWT local, 900 s) y el de la cara (API, 3600 s). El de la cara **gana**, porque es el que
inyecta en la respuesta que ve el motor.

⇒ Dos consecuencias que hay que decidir:
- El `r2-token` del IRC sirve para **motores que hablen con el IRC directamente**; por la
  cara es redundante. **No es trabajo perdido** —es la paridad que desbloqueó el cutover—
  pero no hay que contarlo dos veces.
- ⭐ **La vía JWT local (B·0/B·1) se puede llevar a la cara**: mismo esquema, **cero red** en
  el camino de lectura y sin un token de API de Cloudflare en Vercel. Es un cambio pequeño y
  convergente. `[propuesta]`

⚠️ Y una posible ranciedad a verificar: `mintTableCredential` dice *«Hoy siempre lectura: por
la cara no pasa ningún escritor todavía»*, pero el write path W0-W5 está desplegado.
`[verificar]`

---

## 4·bis · 🏁 E·2 — **el flip es UNA bandera, y está canarizado**

Los tres cambios de §3 están hechos, **detrás de un solo interruptor**:

```
CATALOG_UPSTREAM = gravitino      ⇐ y con ella se mueven los tres a la vez
```

| | |
|---|---|
| `catalogoDestino()` | ⭐ **una bandera, no tres.** Con tres, un despliegue a medias deja la cara pidiéndole a Gravitino con la credencial de Lakekeeper —**403**— o al revés —**401**—, y ambos síntomas mandan a mirar la credencial en vez del interruptor |
| `upstreamBase()` | `GRAVITINO_CATALOG_URI` o `LAKEHOUSE_REST_URI` |
| `upstreamToken()` | credencial por destino · **cachés separados**: servir el token de un cliente al otro catálogo da 403/401 sin que nada diga que la causa es un caché compartido |
| `tenantUpstreamPrefix()` | ⭐⭐ el prefijo **cambia de significado**: Lakekeeper = el UUID del warehouse (suyo, se LEE de la fila) · Gravitino = el nombre del catálogo `w_<hex>` (nuestro, se DERIVA con `prefijoDeCara`, el derivador único — nunca reescribiendo la fórmula) |

⚠️ **Por defecto Lakekeeper**: la ausencia de configuración deja el camino de hoy intacto.

**Canary `e2-canary-cara-gravitino.ts`** — ejerce el camino **con el código de la cara**, no
con `curl`, y sin tocar producción (la bandera va en el `env` que se pasa a las funciones):

```
① bandera APAGADA → lakekeeper · base = LAKEHOUSE_REST_URI      (el camino de hoy, intacto)
② bandera ENCENDIDA → gravitino · base = catalog.paladio.io
③ prefijo de inquilino → w_7b500f4dcd7b44be8850f44eaae192d7
④ token ✅ · /v1/config 200 · la cara ve 83 tablas · upstreamPrefix() sigue resolviendo
⑤ control negativo · la credencial VIEJA contra el catálogo NUEVO → 403
```

⇒ ⭐ **El cutover se puede hacer y se puede DESHACER igual de rápido**: una variable, sin
redeploy de código. Tests: 19 en `catalog-upstream` (incluidos los del selector).

---

## 4·ter · 🏁🏁 E·3 — **HECHO: el SQL Editor lee por Gravitino**

`CATALOG_UPSTREAM=gravitino` en Production y Preview, desplegado, y **verificado por el
camino del producto** (`scripts/warehouse/e3-canary-editor-gravitino.ts`):

```
motor=spark op=read · spark.available=true
✅ SELECT * FROM bronze_clientes LIMIT 5      → 3 filas
✅ control negativo · la huérfana `ds_toydemo001` NO aparece
```

⭐ **El control negativo es lo que da valor al positivo**: `ds_toydemo001` se quedó en
Lakekeeper (es una de las 70 no migradas). Si siguiéramos leyendo del viejo, habría
respondido. Que no aparezca **prueba por dónde entra la lectura**, no sólo que entra.

⚠️ **Y el canary se hace con `runQuery`, no con `curl`** — regla 58 aplicada: un `curl` a la
cara **da 403 aunque todo esté bien**, porque no reproduce su autorización por usuario.
Medido durante esta misma verificación, con dos clientes distintos.

🪤 **El camino de lectura estaba APAGADO** y no tenía nada que ver con el catálogo:
`spark-bridge` a 0/0 y `carbon-connect` suspendido desde la sesión anterior. El editor no
habría funcionado **con ningún catálogo**. Levantados antes de poder afirmar nada.

---

## 4·quater · 🏁🏁🏁 E·4 — **el camino a Lakekeeper, SUPRIMIDO**

La bandera era el **andamio**, y el andamio se quita. Dejar la rama muerta cuesta lo de
siempre: alguien la reactiva sin querer, o la lee como si describiera el sistema.

| Suprimido | |
|---|---|
| `catalogoDestino()` y `CATALOG_UPSTREAM` | la función, la bandera, y la variable **borrada de Vercel** (Production y Preview) y de `.env.local` |
| la rama Lakekeeper de `upstreamBase` / `upstreamToken` | la cara sólo conoce `GRAVITINO_CATALOG_URI` y `GRAVITINO_CATALOG_CREDENTIAL` |
| la rama del UUID en `tenantUpstreamPrefix` | el prefijo **se deriva** (`prefijoDeCara`), ya no se lee de la fila |
| `isDedicated` en el camino de servicio | cada inquilino tiene su catálogo **por construcción** ⇒ lo que era excepción comercial es el caso único |
| el canary `e2-…` de la bandera | probaba dos rutas; sólo hay una |

⚠️ **Y queda UNA dependencia de Lakekeeper — con nombre propio, para que se vea**:
`lakekeeperManagementToken()` en `tenant-warehouse.ts`. El **alta** de un inquilino sigue
creando su warehouse por la API de gestión de Lakekeeper, y eso exige
`lakekeeper-operator` (el de la cara allí **no es nadie**).

⭐ **Antes compartía función con la cara, y compartirla era el problema**: al mover la cara
a Gravitino, el alta se habría llevado la credencial nueva a un servidor que la rechaza —
**un 403 en el onboarding, lejos del cambio que lo causó**. Separarlas convierte una
dependencia escondida en una con nombre y **un solo llamante**. Desaparece cuando el alta
pase a `POST /api/metalakes/carbon/catalogs`.

**Verificado tras suprimir y desplegar:** `e3-canary` verde (lectura real + control
negativo) · **259 tests** · `tsc` limpio.

⏭️ Queda: el **alta por API** en el provisioning, y decidir qué se hace con las 70 huérfanas.

---

## 5 · ⏭️ El orden que propongo

```
1 · C·3      re-registrar las ~82 tablas en los catálogos de Gravitino   ← la ruta crítica
               gate: el editor las VE por el IRC, con su coordenada
2 · E·1      exponer el IRC CON auth (un solo paso)                      ← infraestructura
               gate: la cara lo alcanza · y un motor sin credencial NO
3 · E·2      la lista corta de §3 (①②③) tras una bandera                 ← código
               gate: canary de lectura por la cara → IRC, en frío
4 · E·3      cutover del editor + control negativo                       ← el momento
               gate: leer y ESCRIBIR por el camino nuevo; Lakekeeper sin tráfico
5 · E·4      suprimir el camino a Lakekeeper (no dejar las dos capas)
```

⚠️ **1 y 2 son independientes** y pueden ir en paralelo. **3 no empieza sin 2**, y **4 no
empieza sin 1**.

---

## 6 · Las preguntas abiertas, para decidir antes de escribir

| | |
|---|---|
| ⭐⭐ | **¿El prefijo del inquilino se deriva o se guarda?** (§3②). La doctrina de la casa dice guardar; guardar exige una columna y un backfill |
| ⭐⭐ | **¿Qué auth le ponemos al IRC?** Gravitino admite OAuth2; reusar el Keycloak que ya valida la cara sería una pieza menos |
| ⭐ | **¿Se unifica el vending en la cara** (y el del IRC queda para motores directos), o al revés? |
| ⭐ | **¿C·3 migra las 82 o sólo las vivas?** Un re-registro es la única ocasión barata de no arrastrar lo muerto |
| ⚠️ | **¿Qué pasa con los motores que hoy apuntan a Lakekeeper y no son el editor?** (Trino, duck-server, warehouse-writer). El cutover del editor **no los mueve** |
