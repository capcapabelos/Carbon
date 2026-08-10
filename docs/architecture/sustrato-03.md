# Sustrato · 03 — la arquitectura entera, de una pieza

> **Fecha de la medición: 2026-08-10.** Sucede a [`sustrato-02.md`](sustrato-02.md)
> (2026-08-09) y a [`sustrato-01.md`](sustrato-01.md) (08-08), que **se conservan sin
> editar**: la gracia de numerarlos es poder ver qué era verdad en qué momento.
>
> A diferencia de los dos anteriores —que eran diarios de una jornada— **éste es la
> foto COMPLETA**: qué piezas hay, dónde corren, cómo encajan, qué está probado y
> qué no. Si sólo se lee un documento de arquitectura, que sea éste.
>
> **Regla, la de siempre: cada hecho lleva el comando que lo demuestra.** Lo que no
> lo lleva va marcado como pendiente (§10) u opinión (§12).
>
> **Manda sobre cualquier approach o runbook donde discrepen.**

---

## 1 · Qué estamos construyendo, en un párrafo

> **El cliente compra CONTEXTO, no velocidad.** Para velocidad están Databricks y
> Snowflake. Nuestro producto es **conocimiento consumible por agentes**, y el
> lakehouse es el sustrato que lo hace posible, no el producto.

De ahí se derivan las tres decisiones que ordenan todo lo demás:

1. **La cintura estrecha es el CATÁLOGO, no un motor.** El estándar no es «rápido»,
   es «gobernado y PROYECTABLE».
2. **El cómputo es PLURAL y desechable.** Los motores entran y salen por un
   registro; ninguno es la arquitectura.
3. **La gobernanza emana del catálogo** y el grafo la heredará por relación — no se
   re-declara en cada capa.

---

## 2 · El mapa, de arriba abajo

```
   ┌──────────────────────── SUPERFICIES ────────────────────────┐
   │  SQL Editor · dashboards · pipelines · notebooks · ontología │
   └───────────────────────────┬─────────────────────────────────┘
                               │
                    ⭐ JUNCTION — LA PUERTA (lib/compute)
                  loadItemForConsumption  ·  runQuery
                               │
              ┌────────────────┴────────────────┐
              │                                 │
     REGISTRY DE MOTORES              LA CARA  /api/iceberg
     duckdb · spark · karma           (Iceberg REST gobernado)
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

---

## 3 · La cintura estrecha — Iceberg + Lakekeeper

**Un único punto por el que pasa todo lo que es dato.** No es un motor: es un
**formato** (Apache Iceberg) y un **catálogo** (Lakekeeper, Iceberg REST).

| | |
|---|---|
| Catálogo | **Lakekeeper**, `type=rest`, en Railway |
| Formato | Apache Iceberg (metadata.json + manifiestos + Parquet) |
| Almacenamiento | **Cloudflare R2**, bucket `lakehouse`, región WEUR |
| Warehouses | **9** (1 compartido `lakehouse` + 8 por inquilino) |
| Principals conocidos por Lakekeeper | **8** |

**Por qué esto y no un motor:** porque un motor que aplica política sólo la aplica
**a sí mismo**. Lo que se configura en Trino no vale cuando la misma tabla se
consulta desde Spark. Con la política en el catálogo, vale para Spark, DuckDB,
PyIceberg y lo que venga — que es lo que la industria llama *catalog-centric*.

⚠️ **Y lo que Iceberg NO da:** seguridad de fila y columna. Lakekeeper+OpenFGA llega
**hasta tabla**. Para fila/columna hará falta otra pieza (vistas gobernadas, Ranger,
o esperar al catálogo).

---

## 4 · Las dos puertas

### 4·1 · Junction — la puerta del PRODUCTO

`lib/compute/junction.ts`. **Una puerta, dos entradas:**

| Entrada | Para qué |
|---|---|
| `loadItemForConsumption` | leer un ítem por identidad lógica (building blocks) |
| `runQuery` | SQL de usuario (SQL Editor, dashboards, jupyter) |

Lo que hace, en orden: resuelve el catálogo lógico → binding físico → **valida la
tenencia TABLA POR TABLA** → construye el `GovernanceContext` → **elige motor** →
despacha.

⭐ **La elección de motor es POLÍTICA de la puerta**, en una función con nombre:

```ts
elegirMotorDeLectura(esWrite)   //  write → duckdb  ·  read → spark, O LANZA
```

⛔ **Sin `try { spark } catch { duckdb }`.** Un fallback por excepción convierte «el
motor está caído» en «la query salió con **otro dialecto**», en silencio.

⭐⭐ **Y desde el 2026-08-10, tampoco hay degradación DECLARADA.** La regla «si Spark
no está cableado, DuckDB» se retiró: no causaba fallos, **impedía verlos**. Con el
puente vivo y 8/8 contra el dominio público, el editor llevaba días sirviendo DuckDB
y no había error que mirar, porque una lectura servida por el motor equivocado
devuelve filas correctas. Hoy, sin puente, **la lectura no se sirve** y el error
nombra la variable que falta. El precio se paga a propósito: preferimos el editor
caído y ruidoso al editor sano y mentiroso.

### 4·2 · La cara — la puerta de los MOTORES

`app/api/iceberg/v1/[...path]`. Un **Iceberg REST catalog gobernado**: los motores
creen que hablan con un catálogo estándar, y por debajo la cara autoriza, traduce el
prefijo de inquilino, acuña credenciales y anota el acceso.

```
Motor → /api/iceberg → Index autoriza → Lakekeeper → STS → R2
```

Tres cosas que hace y que un catálogo normal no:

1. **Autoriza por inquilino** y **niega si la tabla contradice el prefijo declarado**
   — la segunda línea de defensa que sujeta el aislamiento aunque el cliente mienta.
2. **Acuña la credencial** acotada a esa tabla (`vendCredential`), porque es el único
   sitio que sabe a la vez quién pregunta, qué tabla es y si tiene derecho al DATO.
3. **Filtra** los listados a lo que es del inquilino: autorizar y devolver el listado
   entero sería gobernar el acceso y regalar el mapa.

---

## 5 · Gobernanza — quién puede qué

### Los tres almacenes, y no son intercambiables

| | Qué gobierna | Dónde |
|---|---|---|
| ⭐ **Index** (PostgreSQL) | privilegios por dataset/schema/catalog/workspace · procedencia · `access_events` | Railway |
| **OpenFGA** | autorización de Lakekeeper (ReBAC) — 398 tuplas, modelo v4.0 | Railway |
| **Keycloak** | identidad de los servicios (realm `lakehouse`) | Railway |

**Index es nuestro Unity Catalog**, y su invariante es *«guarda lo que el catálogo no
puede saber»*.

### ⚠️ DOS caminos, DOS aplicadores

| Camino | Quién aplica |
|---|---|
| **por la cara** (Spark, DuckDB, cualquier motor) | **Index** |
| **directo a Lakekeeper** (`warehouse-writer`) | **OpenFGA** |

**Decisión (2026-08-09): la cara es un PROXY DE CONFIANZA.** Index es la autoridad
para lo que entra por la puerta; Lakekeeper confía en ella. Se descartó *identity
passthrough* porque obliga a duplicar la política en dos almacenes sincronizados a
mano.

⚠️ **El `client_id` de Keycloak ES el `principal_id`.** Prestar una credencial no es
un atajo: **es falsificar la auditoría.**

### Censo del plano de control

```
datasets 109 · schemas 14 · catalogs 9 · workspaces 8 · principal_grants 288
```

---

## 6 · Almacenamiento y credenciales

**Cloudflare R2**, bucket `lakehouse`. Y el perímetro es explícito — **quién toca R2**:

| Componente | Acceso |
|---|---|
| `warehouse-writer` | RW |
| `duck-server` | RO |
| **Lakekeeper** | ⚠️ el 4º sitio que se olvida y rompe toda escritura |
| `ml-runner` | ninguno |

### ⭐ Vending: credenciales temporales, no llaves estáticas

Los **9 warehouses** tienen STS encendido (`sts-token-validity-seconds=900`,
`credential-type=cloudflare-r2`). Lo que se acuña está **acotado**, y hay control
negativo:

```
(1) leer SU prefijo         ->  PERMITE
(2) leer OTRO inquilino     ->  DENIEGA
(3) escribir OTRO inquilino ->  DENIEGA
```

**Por qué vending y no remote signing:** el firmado remoto pone al catálogo en el
camino de **cada** petición S3. Con N ejecutores de Spark, es el cuello de botella.

---

## 7 · Cómputo — plural, y detrás de la cintura

### El registro de motores

`lib/compute/engines/` — un `Record<Engine, EngineAdapter>` **total**: añadir un
motor sin registrar su adaptador **rompe en `tsc`**, no en producción.

| Motor | Papel | Estado |
|---|---|---|
| ⭐ **spark** | el motor de la plataforma: ingesta, ETL, ML, notebooks **y el SQL Editor** | 🏁 **sirve la LECTURA del editor** (2026-08-10) |
| **duckdb** | **sólo el DML** del editor, hasta B4 | vivo, y **ya no puede leer** |
| **karma** | motor propio (Rust), sólo lectura | desplegado, inerte |
| **mlrunner** | no habla SQL de usuario | vivo |
| **pg** | legacy | vivo |
| ~~trino~~ | **demolido 2026-08-09** | fuera |

⭐ **`available` es un eje SEPARADO de `sql`/`read`.** Un motor no desplegado **no
puede mentir sobre sí mismo** — la lección que dejó Trino anunciándose disponible
sobre un coordinador inalcanzable.

### Spark, y por qué hace falta un puente

Spark Connect **no tiene cliente Node** (oficiales: PySpark y Scala) y el editor es
Next.js sobre Vercel. La pieza que lo une es **el puente**: HTTP entra, gRPC sale.

```
Vercel ──HTTPS+JWT──▶ sql.paladio.io ──▶ spark-bridge ──gRPC──▶ SparkConnectServer
                                              │
                                              └──▶ la cara ──▶ Lakekeeper ──▶ R2
```

⭐⭐ **El número que manda sobre el diseño del puente:**

```
primera query 5.832 ms   ·   p50 en caliente 125 ms   ·   47×
```

Por eso el puente es un servicio **CON ESTADO** cuyo trabajo real es *sostener
sesiones calientes* — no traducir, que es lo trivial. Una sesión **por inquilino**,
LRU con tope 8 e inactividad 30 min.

⚠️ Y de ahí sale un límite: **las sesiones son estado en proceso ⇒ el puente no
escala horizontalmente sin afinidad de sesión.** Hoy va con 1 réplica.

---

## 8 · Dónde corre cada cosa

| Plano | Dónde | Qué |
|---|---|---|
| **Aplicación** | **Vercel** | Next.js · `app.paladio.io` · la cara `/api/iceberg` |
| **Cómputo** | **GKE** `trino-compute-clone` (europe-west1) | Spark 4.1.2 + `SparkConnectServer` + el puente |
| **Servicios** | **Railway** | Lakekeeper · Keycloak · OpenFGA · Postgres · duck-server · ml-runner · warehouse-writer · karma · Jupyter · Carbon Jobs |
| **Datos** | **Cloudflare R2** | Parquet + metadata Iceberg |

### El cluster, medido

```
1 nodo n2-standard-4 · autoscaling 1-3 · europe-west1-b
operadores Stackable 26.7.0: commons · secret · listener · spark-k8s
namespace spark: carbon-connect-server-0 · 2 executors · spark-bridge
```

⛔ **El techo real es la cuota: `CPUS_ALL_REGIONS = 12`**, y la subida fue
**denegada** (cuenta de trial), igual que Spot (`PREEMPTIBLE_CPUS = 0`). No es
`maxNodeCount` ni la cuota regional de N2: son 12 vCPU y punto.

### Exposición

| Nombre | IP | Qué sirve |
|---|---|---|
| `app.paladio.io` | Vercel | la aplicación y la cara |
| **`sql.paladio.io`** | `8.232.149.8` | el puente (cert de Google Trust Services) |

---

## 9 · Lo que está PROBADO — con su gate

| | Qué se probó | Evidencia |
|---|---|---|
| 🏁 | **Spark arranca** | `Pi is roughly 3.1421…` |
| 🏁 | **Spark lee por la cara** | 5 gates, del `SHOW NAMESPACES` al `SELECT *` |
| 🏁 | **La autorización vive en el catálogo** | ① con grant `LECTURA_OK` ② sin grant **DENEGADO** ③ restaurado `LECTURA_OK` |
| 🏁 | **Vending acotado** | 3 sondas, dos negativas |
| 🏁 | **La escritura gobernada existe** | snapshot firmado con `carbon.operation-id` **dentro del mismo commit** + control negativo sin firma |
| 🏁 | **Latencia del puente** | suelo 145 ms p50 · 47× en frío |
| 🏁 | **El puente sirve SQL** | 6/6 |
| 🏁 | **Identidad y aislamiento** | **8/8 contra el dominio público**, y quien deniega es **la cara** |
| 🏁 | **Catálogo por sesión** | la sesión B no ve el catálogo de A ⇒ **1 servidor, N inquilinos** |
| 🏁 | **Dialecto derivado** | 16/25 · 7 ruidosas · **2 silenciosas, cortadas antes del motor** |
| 🏁 | ⭐ **El editor ELIGE Spark** (08-10) | `b6-gate-motor.ts` → `{lectura: spark, escritura: duckdb}`, salida 0 · control negativo contra producción: salida 1 |
| 🏁 | ⭐⭐ **Spark SIRVE datos reales por el puente** (08-10) | `SELECT * FROM main.default.ds_6bfc4167… LIMIT 10` → **SUCCEEDED, 5 filas tipadas**, 8.474 ms · `SELECT 1` en 493 ms |
| 🏁 | ⭐⭐⭐ **El catálogo entiende NOMBRES LÓGICOS** (08-10) | `b6-gate-nombres.ts` → `SHOW TABLES` contiene `diets` (78 tablas) · `SELECT * FROM main.default.diets` → 5 col · 5 filas · 2 negativos verdes |
| 🏁 | ⭐⭐⭐ **B8 · la sesión SOBREVIVE a su token** (08-10) | `b8-gate-sesion-larga.ts` → query · **espera 360 s** · query → 5 filas, y `recreaciones_por_auth: 0 → 0` ⇒ renovó el AuthManager, no la red |

### ⚠️ Y lo que estos gates NO cubren

**Ninguna suite ejecuta `runQuery` en modo LECTURA de extremo a extremo.**
`runquery-governance` y `runquery-write` cubren gobernanza y escritura; el camino de
lectura sólo se prueba en la ELECCIÓN (`b6-seam`), no en la ejecución. Ése es
exactamente el hueco por el que nadie vio durante días qué motor servía las lecturas
— y sigue abierto.

### ⭐ Las tres invariantes que estos gates sostienen

1. **Revocar un grant en Index corta a CUALQUIER motor** — es una propiedad del
   sustrato, no de un motor.
2. **El dato y su procedencia no se pueden desincronizar** — la firma viaja en el
   mismo commit.
3. **El aislamiento no descansa en el componente nuevo** — la cara comprueba que la
   tabla no contradiga el prefijo, aunque al puente lo engañen.

---

## 10 · Lo que está abierto

### Bloqueantes de producto

| | |
|---|---|
| **B3 · resultados grandes** | hoy todo va INLINE. Falta `EXTERNAL_LINKS` a R2 con URLs prefirmadas |
| **B4 · el brazo de escritura del puente** | el DML del editor sigue en DuckDB — y ahora es **la ÚNICA** razón por la que DuckDB sigue en la puerta |
| **B7 · mantenimiento Iceberg** | ⚠️ **144 tablas sin compaction ni expiración de snapshots.** No llega con la escala: **llega con el tiempo** |
| **ANSI de Spark 4** | `spark.sql.ansi.enabled=true` confirmado en vivo; el corpus de sondas **no lo cubre** |

### Deuda de sustrato

| | |
|---|---|
| ⚠️ **Deriva Index ↔ físico** | 157 tablas físicas vs 109 datasets. Caso concreto medido: `main.test.animals` existe en Index (`row_count=0`) y **no tiene tabla física** |
| ⚠️ **Nombres duplicados** | dos datasets `animals` en el mismo workspace ⇒ el nombre pelado resuelve **uno en silencio** |
| ⚠️ **Clientes de Keycloak a mano** | `lakekeeper-spark`, `-etl` no están como código. El día que se recree el realm, los gates dejan de pasar y nadie sabrá por qué |
| ⚠️ **Secretos por rotar** | `BRIDGE_JWT_SECRET` es **simétrico**: quien lo tenga acuña tokens para cualquier inquilino. Y `carbon-r2-vending-spike` tiene Admin R&W sobre todos los buckets |
| ⚠️ **`/metrics` sin gobernar** | el `RESTMetricsReporter` publica en cada escaneo y la cara devuelve 404: ruido + **telemetría de escaneo que se tira** |
| ⚠️ **El puente no escala en horizontal** | sesiones en proceso |
| 🏁 ~~B8 · la sesión muere a los 5 minutos~~ | **CERRADO el 08-10** con el AuthManager pluggable + auto-recuperación. Ver el bloque de abajo: la causa era un bug de Iceberg cerrado como «not planned» |
| ⚠️ **OpenFGA inerte** | desplegado, pero `AUTHZ_BACKEND` sigue en `allowall` |
| ⚠️ **La VM de OpenMetadata** | sigue en pie, y **perfila vía Trino**, que ya no existe |
| ⚠️ **Nombres de un motor demolido** | el cluster se llama `trino-compute-clone` |

### ⛔⛔⛔ B8 · LA SESIÓN DE SPARK MUERE A LOS 5 MINUTOS — el bloqueante nº1

**Síntoma:** toda operación de una sesión con unos minutos de vida devuelve
`NotAuthorizedException: token ausente o inválido` — **incluido `SHOW NAMESPACES`**,
que no toca ninguna tabla. La sesión sigue «viva» en el puente y es inservible.

**La cadena, con el comando que demuestra cada eslabón:**

```bash
# ① el token del catálogo dura CINCO MINUTOS
curl -s -X POST "$CATALOG_OAUTH_URI" -d grant_type=client_credentials \
     -d client_id=lakekeeper-spark -d client_secret=… -d scope=openid
#   → {"expires_in": 300, …}   ·   sin refresh_token (correcto en client_credentials)

# ② el cliente Iceberg refresca por TOKEN EXCHANGE, y Keycloak lo RECHAZA
curl -s -X POST "$CATALOG_OAUTH_URI" \
     -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange -d subject_token=$TOK …
#   → {"error":"invalid_request",
#      "error_description":"Standard token exchange is not enabled for the requested client"}
```

⇒ ③ el cliente se queda con el token caducado · ④ 401 en todo · ⑤ la sesión sobrevive
al token porque el LRU sólo mira INACTIVIDAD (`INACTIVIDAD_S=1800`), no validez.

⭐ **La prueba más limpia, en el MISMO segundo y el mismo puente:**

```
14:40:54  .../w_7b500f4d…/namespaces/…/tables         401   ← sesión VIEJA
14:40:55  .../w_00000000…09/…/tables/diets            403   ← sesión NUEVA: autenticó y denegó por inquilino
```

Dos sesiones, dos edades, dos resultados. No es la red, ni la cara, ni los grants.

⚠️ **Y el `.well-known` MIENTE por omisión:** anuncia `token-exchange` en
`grant_types_supported`, pero en Keycloak se habilita **por cliente**. *Declarado ≠
efectivo* (§12·8) — el mismo error que ya costó una sesión ese día.

### ⭐ Y no es un fallo nuestro: es un bug de Iceberg **cerrado como «not planned»**

[`apache/iceberg#12363`](https://github.com/apache/iceberg/issues/12363) describe ESTE
stack —Spark + Lakekeeper + Keycloak + expiración a 5 min + `credential`— y está
**cerrado como *not planned***. El reportante añade el dato que decide el diagnóstico:

> *«a similar setup on **Trino works correctly**»*

⇒ El hueco es de la implementación de **Spark**, no del protocolo ni de Keycloak. Y hay
dos razones más para no parchear el OAuth2 nativo:

1. su endpoint OAuth2 está **DEPRECADO** desde Iceberg (Java) 1.6.0 y **se elimina en
   Iceberg 2.0**;
2. el manager integrado **falla con proveedores de identidad externos** por no cumplir
   el estándar OAuth2 — que es literalmente nuestro caso.

### 🏁 EL ARREGLO (2026-08-10) — dos piezas, y son independientes a propósito

| | Qué cura | Dónde |
|---|---|---|
| ⭐ **AuthManager pluggable** (Iceberg ≥ 1.9; aquí 1.11.0) | **la causa**: refresca en segundo plano | `--packages …authmgr-oauth2-runtime:1.1.1` en el CR + `rest.auth.*` en `sesiones.py` |
| ⭐ **auto-recuperación del puente** | la **CLASE**: sesión inservible, venga de donde venga | `PoolSesiones.invalidar()` + reintento ÚNICO en `app.py` |

```python
rest.auth.type          = com.dremio.iceberg.authmgr.oauth2.OAuth2Manager
rest.auth.oauth2.token-endpoint / client-id / client-secret / scope
rest.auth.oauth2.token-refresh.idle-timeout = PT1800S   # alineado con INACTIVIDAD_S
```

⚠️ El `idle-timeout` por defecto es **PT30S**: el agente de refresco se duerme a los
30 s sin uso, y una sesión del pool vive ociosa hasta 30 min. Dos relojes distintos
para la misma sesión es cómo se cuelan los fallos que «sólo pasan a veces» — se
alinean.

⛔ **Descartado: habilitar `token-exchange` en Keycloak.** Arreglaría hoy el mecanismo
que Iceberg retira mañana.
⛔ **Descartado: subir el TTL.** 5 min no es el problema —OAuth2 recomienda tokens
cortos PORQUE el cliente renueva— y alargarlos empeora la deuda ya anotada («secretos
por rotar»).

### ⭐⭐ El gate que lo mide, y por qué tarda seis minutos

`scripts/bridge/b8-gate-sesion-larga.ts`. **B8 era invisible para todos los demás gates
porque todos corrían EN FRÍO**: creaban la sesión y consultaban en el mismo minuto,
dentro de la ventana de validez del token. Salían verdes mientras el editor moría a los
5 minutos.

Es el §12·2 en su forma más cara: la sonda debe medir el mismo objeto, la misma
identidad, **el mismo MOMENTO** y el mismo vocabulario. Un usuario no lanza su segunda
query 800 ms después de la primera.

⭐ Y el gate no se conforma con «devolvió filas»: distingue **cuál de los dos
mecanismos actuó**. Sin eso, un sistema que se cae y se levanta cada cinco minutos
aprobaría igual que uno sano.

⛔⛔ **Y ese veredicto NO se calcula por el TIEMPO — se intentó y casi sale mal.** La
primera versión usaba un umbral (< 3 s ⇒ caliente). La 2ª query tardó **4.879 ms** y el
gate la declaró «en frío»: **falso**. La sesión estaba viva y renovada; esos
milisegundos eran la metadata Iceberg fría tras seis minutos, no una sesión nueva
(≈8.000 ms). Lo que lo aclaró fue contar los eventos en Index — la 2ª query dejó los
MISMOS dos que la 1ª, y una sesión nueva deja más.

⇒ El puente expone ahora **`recreaciones_por_auth`** en `/admin/pool` (autenticado; no
en `/healthz`, que es público) y el gate lo lee ANTES y DESPUÉS. *Un umbral de tiempo es
una inferencia; un contador es un hecho.* Y la recuperación dejó de ser silenciosa:
`invalidar()` **loguea**, porque un sistema que se cae y se levanta sin decirlo sólo se
manifiesta como «a veces va lento».

### 🏁 EL RESULTADO (2026-08-10)

```
① 4.038 ms (sesión nueva)   ·   espera 360 s   ·   ② 5.433 ms
recreaciones_por_auth: 0 → 0
```

**El contador no se movió ⇒ la sesión no se recreó ⇒ el AuthManager renovó.** Y la 2ª
query tardó 5.433 ms **en caliente**, que es exactamente lo que habría vuelto a engañar
a un umbral de tiempo.

### 💶 Coste (precios de lista, `europe-west1`)

| | Mes |
|---|---|
| nodo `n2-standard-4` + disco | **$161** |
| tarifa de cluster GKE (regional) | $73 |
| LB del puente + NAT + IP + KMS | ~$25 |
| **régimen actual (1-2 nodos)** | **~$260-420** |

⭐ Las dos palancas sin usar: **el cluster es REGIONAL con un node pool de UNA zona**
—paga tarifa regional sin beneficio, y el free tier cubre los zonales (−$73/mes)— y
**Spot** (−77 % en nodos), hoy denegado por la cuenta de trial.

⚠️ **Suspender ahorra menos de lo que parece:** el suelo fijo (~$97) no se suspende y
`minNodeCount=1` deja un nodo encendido. Con `min=0`, 12 h/día apagado baja a ~$258.
**El scale-down SÍ funciona: medido, 800 s.**

### ⭐ Apagar y encender el cómputo — es MODO DE OPERACIÓN NORMAL

El cómputo se apaga a diario para ahorrar, y eso significa que **«Spark no sirve» es
casi siempre «Spark está apagado»**. Se comprueba PRIMERO:

```bash
kubectl -n spark get pods                 # vacío = apagado, no averiado
kubectl -n spark get sparkconnectserver carbon-connect -o jsonpath='{.spec.clusterOperation}'
```

Encender (el interruptor del CR, no `kubectl scale` — el operador lo revertiría):

```bash
kubectl -n spark patch sparkconnectserver carbon-connect --type=merge \
  -p '{"spec":{"clusterOperation":{"stopped":false}}}'
kubectl -n spark scale deploy/spark-bridge --replicas=1
```

Medido el 08-10: **Spark Connect + 2 executors listos en ~30 s; el puente en ~2 min**
(la readiness probe es lo lento). Apagar = lo mismo con `stopped:true` y `--replicas=0`.

---

## 11 · Los horizontes

### Horizonte 1 · cerrar el motor (semanas)

Terminar **B3/B4/B7** y las 25 sondas contra ANSI. Es lo que convierte «Spark sirve
el editor» en «Spark es el motor de la plataforma, y las tablas se mantienen solas».

### Horizonte 2 · la gobernanza efectiva

**Encender OpenFGA** (hoy `allowall`) y decidir fila/columna. Hoy la política llega
hasta tabla; el producto que vendemos habla de contexto gobernado, y eso acaba
necesitando granularidad más fina.

### Horizonte 3 · ⭐⭐ la proyección ontológica — el producto

> **CQRS a nivel de datos: el catálogo es el SoT de escritura; el grafo es un
> READ-MODEL proyectado.**

El catálogo **promociona a contexto por proyección** — no hay objeto intermedio. Y la
cuña frente a Stardog es que **nuestro catálogo es NATIVO**: ellos importan metadata y
aproximan permisos; nosotros **heredamos**. La pieza que lo hace posible es ReBAC
(OpenFGA), porque la gobernanza del grafo tiene que emanar del catálogo por relación.

⚠️ Y lo que hay que resolver ahí: **gobernar el TRAVERSING**, no sólo el resolve. Un
grafo permite llegar a un nodo por caminos que nadie autorizó explícitamente.

### Horizonte 4 · los agentes

**El agente NUNCA ve las tablas.** Consume el grafo proyectado. Ése es el producto:
*Agentic Data Cloud*, no un lakehouse con un chat encima.

---

## 12 · Las reglas que la práctica dejó

No son estilo: **cada una costó una medición equivocada.**

1. ⭐⭐ **Un veredicto no se calcula por AUSENCIA.** «No apareció la palabra mala» no
   es un aprobado. Cada gate enumera sus salidas válidas y sale con código propio
   cuando falta alguna.
2. ⭐⭐ **La sonda tiene que medir el mismo objeto, la misma identidad, el mismo
   momento y el mismo vocabulario que el sistema real.** Un verde sobre otra
   coordenada es peor que no medir.
3. ⭐ **Un gate que sólo comprueba lo que NO se puede hacer aprueba un sistema que no
   puede hacer nada.** Todo negativo necesita su positivo al lado.
4. ⭐ **El formato de salida es parte del gate.** Truncar un error por un extremo
   destruye la parte útil — y no siempre el mismo extremo.
5. ⭐ **Un health-check dice que el proceso vive; sólo un e2e que ESCRIBA dice que el
   camino de escritura existe.**
6. **Exponer un servicio cambia la clasificación de todo lo que ya devolvía.** Lo que
   era diagnóstico interno pasa a ser público sin que nadie edite una línea.
7. **El gate de entrada de un motor se escribe ANTES de tocar el cluster.** Trino
   llegó a F7 sin servir una sola query de usuario.
8. **Declarado ≠ efectivo.** Un permiso «que está en la plantilla» y no existe es el
   peor síntoma posible. **Corolario medido el 08-10:** `vercel env pull` escribe
   `KEY=""` para las variables de tipo `sensitive` —sin avisar—, así que copiarlas de
   un entorno a otro **crea variables vacías** que `vercel env ls` lista como
   presentes. *Presencia no es valor.* La fuente de verdad de `BRIDGE_JWT_SECRET` es
   el secreto del cluster, que es contra quien valida el puente.
9. ⭐⭐ **Un fallback silencioso no causa el fallo: impide leerlo, y eso sale más
   caro.** El editor sirvió DuckDB durante días sin un solo error, porque «el motor
   que quería no está» y «todo va bien» eran el mismo byte en la respuesta.
   ⇒ Donde haya degradación automática, que sea RUIDOSA o que no exista.
10. ⭐ **Un endpoint de diagnóstico que no es público para Clerk no diagnostica
    nada.** `auth.protect()` responde **404**, no 401 — el mismo código con el que
    diría «no existo». Se leyó como «el deploy no llega» y costó tres deploys y un
    revert de `vercel.json` en el sitio equivocado. El repo YA lo avisaba en
    `proxy.ts` para `/api/iceberg` («costó una tarde encontrarlo») y aun así se
    repitió: **un aviso en un comentario no es un gate.**
11. **Antes de buscar la causa en el código, comprobar que el sistema está
    ENCENDIDO.** El día que Spark «no servía», `carbon-connect` estaba en
    `clusterOperation.stopped: true` y `spark-bridge` en `replicas: 0`. Y el
    `/healthz` del puente devolvió **200** a las 12:23 y **503** a las 13:15: una
    sonda de salud es válida en su instante, no para el resto de la sesión.
12. **Los previews van detrás de Vercel SSO** (`all_except_custom_domains`), así que
    un gate sin `x-vercel-protection-bypass` **sólo puede medir producción** — y
    medir sólo producción fue lo que dejó pasar días con Preview mal cableado.
13. ⭐⭐ **§12·2 no es un consejo: es el error que más veces se repitió el 08-10.**
    Tres sondas seguidas midieron con el vocabulario equivocado y las tres
    produjeron un diagnóstico FALSO que apuntaba al sistema:
      · `workspaceId: "probe-ws"` → 401 «el puente rechaza» — era `_es_uuid()`;
      · `main.default.diets` → `Forbidden (unknown-table)` «falta un grant» — el
        nombre lógico **no existe en Iceberg**: el físico es `ds_<datasetId sin
        guiones>`, y quien traduce es `buildDuckReadPlan`, no el motor;
      · `sed` sobre un `.env` con CRLF → `\r` en la cabecera ⇒ 401 por longitud.
    ⇒ **Cuando una sonda dice que el sistema está roto, sospechar de la sonda
    primero.** Cuesta 30 s descartarla y horas perseguir el fantasma.

### ⭐⭐⭐ 08-10 · LA CARA RESUELVE NOMBRES LÓGICOS — el patrón Unity Catalog

Hasta hoy la cara exponía `ds_<uuid>` **como nombre de tabla**, y el nombre lógico
(`diets`) sólo existía en Index. Funcionaba porque **duck-server lo resolvía con su
propio AST** (M2c) — y se rompió en cuanto entró un segundo motor: Spark recibía
`SELECT * FROM diets` y contestaba `TABLE_OR_VIEW_NOT_FOUND`, porque en su catálogo
la tabla se llama `ds_6bfc4167…`.

**Lo que dice el sector** (medido, no supuesto):

> *«Clients reference the table **by name, not by path**, and use the catalog to
> resolve the table's storage location.»* — Unity Catalog
>
> Y al crear una managed table, UC crea un directorio con **nombre generado al
> azar**. Es exactamente nuestro `ds_<uuid>`… **sólo que ellos lo ponen en la
> UBICACIÓN y nosotros lo pusimos en el NOMBRE.**

En Iceberg el identificador (`namespace.tabla`) es **independiente** de la ubicación
física: nada obligaba a meter el uuid en el nombre.

⇒ La resolución se ha movido **al catálogo** (`lib/governance/catalog-names.ts`), que
es donde el estándar la pone. Con eso vale para Spark, DuckDB, Karma y PyIceberg sin
tocar ninguno, y **M2c deja de ser un requisito del motor**.

⭐ Tres propiedades que se conservan a propósito:
1. **No autoriza.** Traduce y ya; decide `catalog-authz`, después y sobre el nombre
   ya físico. Un permiso decidido en dos sitios acaba divergiendo.
2. **`ds_<hex>` sigue pasando intacto** — `warehouse-writer` no se toca.
3. **Un nombre que no existe se reenvía tal cual** y muere con `NoSuchTable`. Un 403
   diría «no puedes» cuando lo cierto es «no está».

⚠️ **Límite dicho:** sólo se traduce el segmento de TABLA. Las tablas de metadata
llevan la tabla base dentro del namespace y ahí no se traduce (hoy las usa el
mantenimiento, que ya va en físico).

⚠️ **Y los nombres, medidos:** de 89 datasets con tabla física, **54 son
identificadores SQL válidos y 35 no** (6 llevan punto). Se expone el nombre **tal
cual** —lo que hace Databricks— así que esos 35 hay que citarlos con backticks. Se
descartó slugificar: introduciría una SEGUNDA traducción, que es el problema que
esto viene a quitar.

### 🏁 08-10 · el puente se autenticaba con el principal SIN lectura

`CATALOG_CREDENTIAL` del deployment apuntaba a `secret/carbon-catalog-oauth-etl`
(`lakekeeper-spark-etl`), cuyo ÚNICO privilegio es `CATALOG_MANAGE_CONTENT`. Por eso
`SHOW NAMESPACES` pasaba y `loadTable` daba **Forbidden**: el principal podía gestionar
contenido y **no leer datos**.

Arreglado apuntando a `secret/carbon-catalog-oauth` (`lakekeeper-spark`), que tiene los
**mismos 7 privilegios que `lakekeeper-duck-server`** — el motor al que sustituye.
⭐ Ése es el criterio, y no «los que hagan falta»: **paridad exacta con el motor
reemplazado**, ni un permiso más. El día que exista B4 (escritura), habrá que
revisarlo: `lakekeeper-spark` no puede escribir a propósito.

⚠️ Y la trampa que esto deja: **`SHOW NAMESPACES` verde NO prueba que se puedan leer
datos.** Son privilegios distintos. Un gate de motor tiene que llegar al `SELECT *`.

---

## 13 · Los documentos que importan

| Doc | Para qué |
|---|---|
| ⭐ **este** | la foto completa. Manda sobre todo lo demás |
| [`sustrato-02.md`](sustrato-02.md) | el diario del 08-09: demolición de Trino, absorción de Spark, `can_commit` |
| [`sustrato-01.md`](sustrato-01.md) | el del 08-08 · **§7 = claims retiradas** |
| [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md) | el puente: fases B0-B7 con sus gates |
| [`platform-thesis.md`](platform-thesis.md) | el norte: el cliente compra contexto |
| [`ontology-projection.md`](ontology-projection.md) | el horizonte 3 |
| ⚠️ [`federated-catalog-wedge.md`](federated-catalog-wedge.md) | **se queda sin caso**: sostiene que la cuña es la federación, y la federación salió con Trino |
