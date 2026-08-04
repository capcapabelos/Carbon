# La infraestructura del warehouse — qué es, y en qué orden atacarla

> **El target.** Transacciones de **petabytes, constantes y consistentes**. Todo lo que
> sigue se prioriza contra ese objetivo, no contra el tamaño actual del warehouse.
>
> **Qué es este doc.** El sustrato medido sobre el que se construye el plano de datos
> Iceberg + Parquet, y las decisiones que esa medición impone.
>
> **Qué NO es.** El diseño del plano. Aquí no se elige motor: se establece qué **permite y
> qué prohíbe** la infraestructura, para que esa elección sea una deducción.
>
> Medido contra la infra viva el **2026-07-31**. Reproducible:
> `scripts/dataspaces/warehouse-infra-probe.ts` (infraestructura) ·
> `scripts/dataspaces/warehouse-census.ts` (contenido).

---

## 0 · Las tres capas, y dónde vive la atomicidad

```
   R2  ──────────────  los BYTES        inmutables, egress gratis, coste por OPERACIÓN
   Lakekeeper  ──────  la AUTORIDAD     quién puede qué, y cuál es la versión buena
   Postgres (suyo)  ─  la ATOMICIDAD    un puntero por tabla, con compare-and-swap
```

**Iceberg no logra ACID en el storage. Lo logra en el catálogo.** El catálogo guarda
exactamente un dato por tabla —el puntero al `metadata.json` vigente— y un commit es un
**compare-and-swap** sobre ese puntero. Lakekeeper corre sobre Postgres, así que **ese CAS
es una transacción de PostgreSQL**.

Acabamos de demoler el plano de datos de Postgres, y la infraestructura del warehouse
tiene Postgres en el corazón. **No es una recaída: es la tesis funcionando.**

| | Qué guarda | Con qué crece |
|---|---|---|
| El PG que demolimos | **las filas** | con el DATO |
| El PG de Lakekeeper | **un puntero por tabla** | con el nº de TABLAS |

A escala de petabytes esto es la propiedad **más valiosa** del diseño: el punto de
serialización no toca el dato. Un commit de 1 TB y uno de 1 KB cuestan al catálogo
exactamente lo mismo — una fila.

---

## 1 · Lo que corre, medido

**Lakekeeper `0.13.0`** · warehouse `lakehouse` (`4fb824d4-…`) · Iceberg format v1/2/3
permitidos, **defecto v2**.

| Parámetro real | Valor | Lectura |
|---|---|---|
| `authz-backend` | **`allow-all`** | ⚠️ **no hay autorización**: cualquier token puede todo |
| `sts-enabled` | **`false`** | vending apagado |
| `remote-signing-enabled` | **`false`** | signing apagado |
| `storage-credential-type` | `access-key` | credencial estática, no rol |
| `delete-profile` | ~~`hard`~~ → **`soft · 7 días`** | ✅ **corregido el 2026-07-31 (P3)** — un DROP es recuperable |
| `flavor` | `s3-compat` | Lakekeeper sabe que no es AWS |
| `default-format-version` | **`2`** | v3 está permitido y **no se usa** |
| colas activas | `tabular_expiration` · `tabular_purge` · `task_log_cleanup` | ⚠️ **`expire_snapshots` NO está** ⇒ los snapshots no se expiran solos |

**Endpoints del catálogo (25).** Los que deciden:

| | |
|---|---|
| `POST /v1/{prefix}/transactions/commit` | ✅ **multi-table commit SÍ existe** |
| `GET …/tables/{table}/credentials` | ✅ el endpoint de vending existe (apagado) |
| `POST …/views` | ✅ vistas Iceberg |
| `…/plan` | ❌ **sin server-side scan planning** → el cliente planifica |
| `…/sign` | ❌ no en el catálogo (vive en la Management API, y está off) |

> ### ⚠️ Dos correcciones a la versión anterior de este doc
>
> **(a) SÍ hay transacciones multi-tabla.** Escribí que no, siguiendo la documentación
> general de Lakekeeper. **La infraestructura viva dice lo contrario**:
> `POST /v1/{prefix}/transactions/commit` está expuesto. La doc describía el producto;
> el endpoint describe *esta* instalación. Gana el endpoint.
>
> **(b) «Encender el vending» no es la prioridad, y remote signing tampoco es el
> destino.** Ver P1 — el target de petabytes le da la vuelta al análisis.

---

## Las prioridades, ordenadas contra el target

> ### ⚠️ Orden revisado tras mirar a Databricks y Snowflake
>
> P1 —la delegación— **resultó no ser un bloqueante**: los dos referentes de esta escala no
> delegan, tienen el cómputo del lado del servicio, y sobre R2 usan una credencial estática
> igual que nosotros. El detalle está [dentro de P1](#-cómo-lo-resuelven-databricks-y-snowflake--y-por-qué-la-pregunta-estaba-mal-planteada).
> Se conserva como P1 en el documento porque **el análisis es el que reordena todo lo
> demás**, pero el orden de ejecución real pasa a ser:
>
> **P3 (soft-delete) → P2 (autorización) → P4 (formato v3) → P5 (metadata) → P1 (diferido)**
>
> ### 🏁 Estado al cierre de la sesión del 2026-07-31
>
> | | |
> |---|---|
> | **P1** delegación | ✅ **resuelto por encuadre** — no delegamos (cómputo server-side, como Databricks/Snowflake). El [perímetro](storage-perimeter.md) A·B·C hecho; **D (rotación) pendiente** |
> | **P3** retención | ✅ `delete-profile: soft · 7 días`. ⛔ la expiración de snapshots **no es configurable** en Lakekeeper 0.13.0 |
> | **P2** autorización | 🔴 **Cedar NO existe en el build OSS de Lakekeeper** (medido 2026-08-04: sólo `crates/authz-openfga`; con `cedar` puesto arranca en `AllowAll` sin quejarse). El camino se cerró **en la autenticación** — `LAKEKEEPER__OPENID_AUDIENCE`, audiencia sólo para las identidades internas ⇒ Trino no puede hablar con el catálogo. Las políticas siguen escritas y valen el día que haya autorizador |
> | **P4** formato v3 | pendiente |
> | **P5** metadata | pendiente — y ahora sabemos que Lakekeeper **ni compacta ni expira snapshots**: las dos son trabajo nuestro |

### 🥇 P1 · La delegación de acceso — y por qué el camino obvio es el equivocado a escala

**El estado:** las **dos** vías de delegación están apagadas en la configuración del
warehouse (`sts-enabled: false`, `remote-signing-enabled: false`), y el acceso a R2 va con
una **credencial estática** nuestra. Ningún motor puede leer el warehouse sin pasar por
nuestro backend o llevar las llaves puestas.

Eso deja la arquitectura entera —cintura estrecha, motores plurales detrás de la puerta—
apoyada en una capacidad que no está encendida.

#### Las dos vías no son intercambiables, y a petabytes se separan

| | Vended credentials | Remote signing |
|---|---|---|
| Qué entrega el catálogo | una credencial temporal | **una firma por cada request** |
| Llamadas al catálogo | **1 por sesión** | **1 por operación S3** |
| ¿Escala a petabytes? | **sí** | **no** — el catálogo se vuelve cuello y SPOF |
| Depende del STS del storage | **sí** ← aquí muere en R2 | no (SigV4 estándar) |
| Estado en R2 | ⛔ bloqueado por Cloudflare | ✅ técnicamente viable |

**Esto invierte la recomendación fácil.** Remote signing es lo que *funciona hoy* en R2,
pero es exactamente lo que **no** se quiere a escala: con petabytes en millones de
ficheros, cada `GET` exige un round-trip al catálogo para firmarlo. El catálogo pasa de
guardar un puntero por tabla —barato, precioso— a estar en el camino de **cada byte**.
Es la propiedad más valiosa del diseño, destruida.

⇒ **Remote signing es un PUENTE, no el destino.** Sirve para desbloquear motores plurales
ya, sabiendo que hay que salir de él.

#### 🔴 CORREGIDO (2026-08-04): el vending NO estaba bloqueado — lo estaba el de Lakekeeper

> Lo de abajo mide bien y **concluye mal**. Falló `LAKEHOUSE_REST_VENDING=1`, es decir
> **Lakekeeper llamando a la Temp-Credentials API de R2**. De ahí se dedujo «R2 no puede».
>
> **R2 sí puede.** Llamada por nosotros, esa API acota por prefijo, caduca, y el acotado
> aísla — 3/3 con control negativo (`scripts/storage/r2-vending-spike.ts`). Desde el
> 2026-08-04 **la puerta acuña la llave** en `loadTable` con delegación, detrás de
> `TABLE_READ_DATA`, y Trino lee R2 sin ninguna credencial permanente.
>
> ⇒ **Remote signing deja de hacer falta**: no era un puente hacia el destino, era un rodeo
> alrededor de un obstáculo que no estaba donde creíamos.

<details><summary>El diagnóstico original del 2026-07-09, y de quién es la culpa</summary>

Se intentó, medido en vivo el 2026-07-09: WRITES fallan en `CreateMultipartUpload`, READS
en `HeadObject`, HTTP 400. **La causa es de R2**: su API de Temporary Credentials **no
soporta scoping por `actions`** —sólo con firma local, no en el endpoint que Lakekeeper
llama—, así que la credencial emitida no concede multipart. Sin multipart no hay escritura
de Parquet de tamaño real. Seguimiento: `lakekeeper#1630`.

</details>

**Re-verificado el 2026-07-31:** la documentación de Cloudflare sigue diciendo *«scope by
action is currently supported via local signing only»*. Sin cambios.

#### ⭐ Cómo lo resuelven Databricks y Snowflake — y por qué la pregunta estaba mal planteada

Antes de decidir cómo delegar, conviene mirar qué hacen los dos que ya operan a esta
escala. La respuesta es incómoda y liberadora a la vez:

> **Ni Databricks ni Snowflake resuelven esto delegando. Lo resuelven teniendo el CÓMPUTO
> DEL LADO DEL SERVICIO.**

**Snowflake.** Un *external volume* guarda una entidad IAM y **es Snowflake quien accede al
storage** con ella; el cliente nunca lo toca. Su propia documentación de ingeniería lo dice
sin ambigüedad: *«Snowflake does not directly vend credentials to client engines»*. Cuando
hay un catálogo externo, Snowflake es **consumidor** de credenciales vendidas, no vendedor.

**Databricks.** Su cómputo (los clusters) accede al storage con las credenciales del
servicio. El *credential vending* de Unity Catalog existe, pero es una feature **secundaria
y reciente**, pensada para el caso «un motor externo que no controlamos —Daft, DuckDB,
Ray— quiere leer».

**Y sobre R2 en concreto, el dato que cierra la discusión:** Unity Catalog se conecta a R2
**con un token de API estático** (account id + access key + secret) guardado en el
*storage credential*. **No usa STS. No hace downscoping.** El scoping lo consigue eligiendo
el token (read-only vs read-write) y aplicando permisos en el catálogo.

⇒ **Databricks, con todos sus recursos, hace sobre R2 exactamente lo que hacemos nosotros
hoy.** No hay una técnica que se nos esté escapando: R2 no ofrece downscoping por acción, y
nadie ha inventado cómo evitarlo.

#### La pregunta correcta

No es *«¿cómo delegamos?»* sino **«¿queremos motores del lado del CLIENTE o del
SERVICIO?»**. Y eso ya está medio respondido: `ml-runner` y `duck-server` **son** cómputo
del lado del servicio. Con esa forma:

- la credencial estática **es la respuesta correcta**, no una deuda;
- **P1 deja de ser un bloqueante** y pasa a ser una decisión de producto;
- lo único que exige delegación de verdad es abrir el warehouse a motores **que no
  controlamos** — que es precisamente el caso **Gaia-X / EDC**, compartir dato con una
  contraparte. Ése es el que justifica el vending, y no ha llegado aún.

#### ¿Abrir una cuenta de S3, entonces?

**No por esto.** Y a este target, el argumento económico es contundente: el egress de S3
ronda los **$0.09/GB**; en R2 es **$0**. Un petabyte servido al exterior son **~$92.000 en
S3 y cero en R2** — recurrente. Cambiar de storage para ganar un downscoping que sólo
necesitaríamos frente a terceros no confiables sería pagar esa factura por una capacidad
que hoy no se usa.

Lo que sí queda como salida **si y cuando** llegue el caso de terceros: híbrido — R2 para
todo (egress gratis) y un bucket S3 con STS completo sólo para lo que se comparte fuera. La
cintura estrecha ya está diseñada para varios substratos detrás.

**Conclusión de P1: baja de prioridad.** No es un bloqueante técnico, es una decisión
diferible que depende de si habrá motores de terceros. Lo que sube en su lugar es P2 —
porque si el cómputo es nuestro, la gobernanza del catálogo es lo único que separa a un
tenant de otro.

---

### 🥈 P2 · `authz-backend: allow-all` — no hay autorización, y el target es multi-tenant

Cualquier portador de un token puede hacer **cualquier cosa** sobre **cualquier tabla**.
Hoy el único cliente es nuestro backend, así que el daño está contenido por accidente, no
por diseño.

En cuanto P1 se resuelva —motores plurales accediendo directo— **esto pasa a ser el agujero
principal**: la delegación entrega acceso a R2 sin que nadie decida a qué. Y con petabytes
y varios tenants, el catálogo es el único sitio donde esa decisión puede vivir: es lo
único que ve todas las tablas.

Lakekeeper soporta backends de autorización pluggables (OpenFGA). **P2 y no P1 sólo porque
P1 lo bloquea**: sin delegación no hay a quién autorizar.

---

### 🥉 P3 · `delete-profile: hard` — no hay red, y a petabytes eso no es aceptable

Lakekeeper **soporta soft-delete con retención y undrop**. Este warehouse está configurado
en `hard`: un `DROP TABLE` borra de verdad, sin ventana de recuperación.

Con tablas de KB es una anécdota. **Con petabytes es una pérdida irreversible a un comando
de distancia** — y la demolición que acabamos de hacer es el recordatorio de lo fácil que
es que un `DROP` alcance algo que no debía.

Es la prioridad con **mejor relación valor/coste de todo el doc**: es un cambio de
configuración del warehouse, no de código.

---

### 4️⃣ P4 · El formato: v2 por defecto, con v3 disponible y sin usar

`allowed-format-versions: [1, 2, 3]` · `default-format-version: 2`.

Iceberg **v3** trae lo que importa exactamente para este target:

- **Deletion vectors** — merge-on-read eficiente. En v2 cada borrado posicional es un
  fichero más que el lector debe abrir y cruzar; a petabytes con updates constantes, eso
  es la diferencia entre viable e inviable.
- **Row lineage** — trazabilidad a nivel de fila, que encaja con el lineage con epicentro
  en el Warehouse que ya está en el norte del producto.

Hoy no hay merge-on-read en el warehouse (0 delete files, medido), así que **no urge**.
Pero la decisión de crear tablas en v2 o v3 hay que tomarla **antes** de que existan
petabytes en el formato viejo — migrar formato con datos dentro es caro, y es la misma
lección que la demolición: se mueve un sustrato cuando no hay nada encima.

---

### 5️⃣ P5 · El metadata es el coste, y no hay scan planning en servidor

Con egress gratis y lecturas a $0.36/M, el dato es casi gratis; lo que se paga es la
cadena para llegar a él: `catálogo → metadata.json → manifest list → manifest → footer →
datos`.

Y `…/plan` **no existe**: no hay server-side scan planning, así que **el cliente lee los
manifests**. Con el warehouse actual (un fichero por tabla) es irrelevante. A petabytes,
planificar un scan significa leer y filtrar miles de manifests **en cada consulta** — y ahí
es donde un índice (Karma) o una caché de metadata dejan de ser optimización y pasan a ser
requisito.

Es P5 porque **depende de las anteriores**: sin delegación (P1) el cliente que planifica es
siempre el nuestro, y el problema no aparece.

---

## Lo que queda por medir

1. **¿Rinde `FsspecFileIO` sobre R2?** Remote signing sólo está implementado para él en
   PyIceberg; hoy usamos `PyArrowFileIO`. Medible en minutos con el warehouse actual.
2. **El coste real de un round-trip de metadata** contra R2, con números en vez de teoría.
3. **Si `POST /transactions/commit` funciona de verdad** end-to-end con pyiceberg, o sólo
   está expuesto. Es lo que decidiría si el split de pipeline puede ser atómico.

> **Nota de higiene para P1:** hubo un bug de PyIceberg por el que, tras el refactor de
> `AuthManager`, el signer dejaba de recibir el token y remote signing daba **401** contra
> Lakekeeper. Está corregido (`iceberg-python#2846`); fijar una versión que lo incluya
> antes de invertir en esa vía.

---
*Cruza con: [warehouse-as-narrow-waist.md](warehouse-as-narrow-waist.md) (la tesis) · [warehouse-open-catalog.md](warehouse-open-catalog.md) (por qué Lakekeeper) · [legacy-plane-removal.md](legacy-plane-removal.md) (el terreno despejado) · [junction.md](junction.md) (la puerta) · [INFRA.md](../INFRA.md).*
