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
elegirMotorDeLectura(esWrite)   //  write → duckdb  ·  read → spark si está cableado
```

⛔ **Sin `try { spark } catch { duckdb }`.** Un fallback por excepción convierte «el
motor está caído» en «la query salió con **otro dialecto**», en silencio.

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
| ⭐ **spark** | el motor de la plataforma: ingesta, ETL, ML, notebooks **y el SQL Editor** | lectura cableada |
| **duckdb** | sirve el editor hoy; escritura DML | vivo |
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
| **B4 · el brazo de escritura del puente** | el DML del editor sigue en DuckDB |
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
| ⚠️ **OpenFGA inerte** | desplegado, pero `AUTHZ_BACKEND` sigue en `allowall` |
| ⚠️ **La VM de OpenMetadata** | sigue en pie, y **perfila vía Trino**, que ya no existe |
| ⚠️ **Nombres de un motor demolido** | el cluster se llama `trino-compute-clone` |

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
   peor síntoma posible.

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
