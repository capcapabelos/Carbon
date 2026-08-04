# El aislamiento del almacenamiento — *pool*, prefijo por organización y llave acuñada

> **Entregable canónico (2026-08-04).** Sucede a [index-catalog-rest-face.md](../runbooks/index-catalog-rest-face.md),
> que cerró el camino del **catálogo**. Éste cierra el del **almacenamiento**, que es la
> capa donde la tenencia sigue siendo lógica.
>
> **Sustituye al planteamiento anterior de este mismo fichero** («un bucket y una llave por
> organización»). Lo medido se conserva entero — §3 — porque es lo que hizo cambiar el
> diseño dos veces en el mismo día. Lo que cambia es la conclusión, y el motivo está en §1.
>
> Cruza con: [storage-perimeter.md](storage-perimeter.md) · [warehouse-authorization.md](warehouse-authorization.md) · [index-catalog-sota.md](index-catalog-sota.md) · [agentic-data-cloud.md](agentic-data-cloud.md)

---

## 1 · La idea de AWS, que tiene nombre y veinte años de rodaje

AWS documenta este problema exacto —aislar inquilinos en almacenamiento de objetos— como
dos patrones con nombre ([Design patterns for multi-tenant access control on Amazon S3](https://aws.amazon.com/blogs/storage/design-patterns-for-multi-tenant-access-control-on-amazon-s3)):

| | Qué es | Su veredicto |
|---|---|---|
| **silo** | **un bucket por inquilino** | **anti-patrón a escala.** 100 buckets por cuenta (1.000 pidiéndolo), nombres globales y públicos. *«Works well with tens or hundreds; does not scale for larger populations»* |
| **pool** | **un bucket, un PREFIJO por inquilino** | el patrón por defecto — miles de inquilinos en un bucket |

Y el pool no aísla solo. Lo que lo hace seguro es la segunda mitad, que AWS publica como
patrón aparte: la [**token vending machine**](https://docs.aws.amazon.com/prescriptive-guidance/latest/patterns/implement-saas-tenant-isolation-for-amazon-s3-by-using-an-aws-lambda-token-vending-machine.html)
— un servicio que **acuña credenciales temporales acotadas al prefijo del inquilino** en
cada petición, en vez de repartir llaves largas.

> **La forma del patrón, en una línea:** *el prefijo es la frontera; la máquina de acuñar
> es lo que la hace cumplir.* Sin la segunda, la primera es una convención de nombres.

---

## 2 · La traducción directa a nuestra estructura

**La buena noticia es que la mitad difícil ya está construida.** Éste es el mapa, pieza a
pieza, sin nada que inventar:

| Patrón de AWS | Nuestra pieza | Estado |
|---|---|---|
| *pool* — un bucket | bucket `lakehouse` | ✅ es lo que hay |
| **prefijo por inquilino** | **`key-prefix` del warehouse en Lakekeeper** | 🔜 **la pieza que falta** |
| *token vending machine* | **la cara Iceberg REST** — `lib/governance/storage-vending.ts` | ✅ **hecha y viva** (2026-08-04) |
| la política que decide a quién se acuña | `TABLE_READ_DATA` de C3 | ✅ existe desde C3 |
| la auditoría de a quién se dio llave | `access_events` | ✅ C2 |

### La pieza que falta, y es de Lakekeeper, no nuestra

Hoy Lakekeeper coloca las tablas **planas**: `<base>/<tabular-uuid>`. Todas las
organizaciones mezcladas, **sin prefijo por el que acotar**. Eso es lo que hacía parecer
que la única frontera posible era el bucket.

Pero la pieza existe, y su documentación es literal:

> *«Buckets can be re-used for multiple Warehouses as long as the `key-prefix` is
> different.»* — [Lakekeeper · storage](https://docs.lakekeeper.io/docs/nightly/storage/)

⇒ **Un warehouse por organización, con su `key-prefix`.** Un bucket, N warehouses, N
prefijos. El *pool* de AWS, dicho en el vocabulario que ya usamos.

```
  bucket lakehouse
    └── w_<organización>/            ← key-prefix del warehouse de esa organización
          └── <tabla-uuid>/metadata/…
                    ▲
       la puerta acuña una credencial acotada a ESE prefijo, con caducidad,
       y sólo si el principal tiene TABLE_READ_DATA sobre esa tabla
```

### ⭐ Y esto es más limpio por una razón que no es de comodidad

**La frontera del inquilino pasa a ser un objeto del catálogo, no un recurso de la nube.**
Es exactamente el primitivo de Databricks —*external location* + *storage credential*— y
tiene tres consecuencias que se notan:

- **la llave deja de vivir en el entorno de un motor y pasa a vivir en el catálogo**,
  cifrada (`LAKEKEEPER__PG_ENCRYPTION_KEY`). Es donde debe estar;
- **una organización se da de alta con una fila, no con una llamada a Cloudflare** ⇒ el
  alta es transaccional, auditable y reversible, en vez de un efecto secundario en un
  proveedor externo que hay que reconciliar;
- **el proveedor deja de estar en el vocabulario del producto.** «Espacio de la
  organización» sobrevive a un cambio de R2 a S3 o a Azure; «bucket» no.

---

## 3 · Lo medido (2026-08-04, en vivo) — se conserva porque es lo que corrigió el diseño

### 3.1 · El punto de partida

| | |
|---|---|
| Warehouses en Lakekeeper | **1** — `lakehouse` (`key-prefix: warehouse`, `sts-enabled: false`, soft-delete 7 d) |
| Datasets | 112, **todos de un workspace** (`7b500f4d…`); hay 4 workspaces |
| Ficheros del repo que nombran bucket o llaves | **19** (TS y Python) |
| La cara Iceberg REST | resuelve y **cachea UN** prefijo de warehouse (`upstreamPrefix()`) |

### 3.2 · El censo de Cloudflare — un bucket y cuatro tokens

| Token | Alcance | Permiso | Quién |
|---|---|---|---|
| `R2 Account Token writer` | bucket `lakehouse` | Object **Read & Write** | warehouse-writer |
| `R2 Account Token` | bucket `lakehouse` | Object Read only | duck-server |
| `R2 Account Token Trino` | bucket `lakehouse` | Object Read only | Trino *(retirado: ya usa llave acuñada)* |
| 🔴 `Cloudflare Agent Token - 2026-06-30` | **All buckets** | Admin Read only | *(de usuario, sin dueño declarado)* |

🔴 **Hay un token comodín sobre todos los buckets.** Hoy da igual porque sólo hay uno; el
día que existan buckets de excepción (§5), los verá por construcción. **Retirarlo es P1.**

### 3.3 · ⭐ El techo que tumbó el «token por organización»

**Cloudflare admite 500 tokens de cuenta y 50 de usuario, y no está pensado para miles.**
Con un token de lectura y otro de escritura por organización, el techo real ronda las
**160-250 organizaciones**. Un producto no puede tener su límite de clientes en la cuota
de API de su proveedor de almacenamiento.

> **La lección, que vale más que el dato:** se midió **antes** de escribir la provisión, y
> cambió el diseño entero. Con trescientos clientes en producción eso no se cambia: se
> rehace la plataforma.

### 3.4 · ✅ El spike del vending — 3 verdes / 0 rojos

`scripts/storage/r2-vending-spike.ts`, contra el R2 de producción:

```
① credencial acuñada — caduca en 900 s
② 200 — lee un objeto DENTRO del prefijo (1.726 bytes)
③ ⭐ AccessDenied — y NO puede leer uno FUERA
```

> 🔴 **Y corrige una premisa que cuatro documentos daban por cerrada.** *«R2 no soporta
> vending»* es **falso**. Lo cierto es otra cosa: **el vending de Lakekeeper contra R2
> está roto** ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)).
> La Temp-Credentials API, llamada directamente, acota por prefijo y el acotado **aísla de
> verdad** — medido con control negativo, que es el único que vale.
>
> Es la misma forma de error que el 404 de Clerk de esa mañana: **se midió una
> implementación y se concluyó sobre una capacidad.**

### 3.5 · Los dos campos de R2, que no pesan igual

De la [documentación de Cloudflare](https://developers.cloudflare.com/r2/reference/data-location/), literal:

- `locationHint` → *«a best effort and not a guarantee»* ⇒ **preferencia** de rendimiento;
- jurisdicción (`eu`, `fedramp`) → *«once created, the jurisdiction cannot be changed»* ⇒
  **compromiso**, y para siempre.

⇒ La única pregunta que merece hacérsele a un cliente es la residencia. La región puede
decidirla Cloudflare por proximidad de uso real.

---

## 4 · ⭐ La corrección, y la limpieza que arrastra

**El bucket por organización deja de ser la arquitectura y pasa a ser la excepción.**

Se construyó en este orden equivocado —la provisión **antes** que lo que la consume— y el
síntoma fue tener que inventar mecanismos para mantener sincronizado algo con nada:

| Lo que se construyó | Veredicto |
|---|---|
| `lib/storage/tenant-bucket.ts` (nombre, provisión idempotente) | ✅ **se queda** — es la vía de la excepción (§5) |
| El botón de alta en `Organization → Storage` | ✅ **se queda**, hablando de *espacio* y no de *bucket* |
| El barrido `tenant-bucket-scheduler` | 🔁 **se queda como REPARACIÓN**, no como creador |
| 🔴 El enganche en `createDatasetArtifact` | ❌ **se retira** |

**Por qué se retira el enganche del chokepoint**, y es el corazón de la limpieza: dejaba
**tres creadores del mismo objeto** —botón, chokepoint y barrido— para un recurso que hoy
no recibe datos. Un objeto con tres dueños no tiene ninguno. La provisión es **un acto**,
y su sitio es el alta del espacio de la organización, no el camino caliente del nacimiento
de un dataset.

> **El criterio, para la próxima:** *si hace falta un mecanismo para mantener algo
> sincronizado con nada, lo que sobra no es el mecanismo — es haber construido ese algo
> antes de tiempo.*

---

## 5 · Cuándo SÍ un bucket propio — la excepción, y es principiada

El silo no desaparece: se reserva para los dos casos donde el prefijo no basta, y los dos
son **contractuales, no técnicos**:

1. **Residencia legal.** La jurisdicción (`eu`) es una propiedad **del bucket**: no se
   puede prefijar. Un cliente que exige que sus objetos no salgan de la UE **necesita su
   bucket**, y ésa es la razón correcta para dárselo.
2. **«El dato no sale de mi cuenta» (BYOB).** El cliente trae su propio bucket y su propia
   credencial; el catálogo apunta ahí. Es lo que desbloquea las cuentas grandes, y la
   arquitectura ya lo permite porque el storage profile es del warehouse.

En los dos casos, lo que cambia es **dónde apunta el warehouse** — no el modelo. Ésa es la
prueba de que la abstracción es la correcta.

---

## 6 · El plan, por fases

Cada fase termina en algo comprobable, y ninguna deja el sistema peor que la anterior.

### **P0 · La limpieza** *(inmediata, resta código)*
- retirar `ensureTenantBucket` de `createDatasetArtifact`;
- el barrido pasa a estar documentado como **reparación**;
- retirar el token comodín `Cloudflare Agent Token` (§3.2).

**Gate:** `facade-smoke` verde y ningún bucket nuevo creado por un nacimiento de dataset.

### **P1 · El warehouse por organización** — ✅ **HECHO (2026-08-04)** · 9 verdes
Provisión de un warehouse en Lakekeeper por organización, con
`key-prefix = w_<workspace sin guiones>/` sobre el bucket compartido, y su fila en Index
(`workspace_id`, `warehouse_id`, `key_prefix`, región, jurisdicción, estado).

⭐ **El estado deja de deducirse llamando a Cloudflare y pasa a ser una fila** — que es
consultable, auditable y se une con el resto del catálogo.

**Gate:** una organización nueva nace con warehouse y prefijo propios; sus tablas nacen
**dentro** de su prefijo. Verificado leyendo el `metadata-location`, no la configuración.

### **P2 · La cara deja de asumir un solo warehouse** — ✅ **HECHO** · `c5-face-gate` sigue en 16 verdes
`upstreamPrefix()` resuelve y cachea **por inquilino**. Es pequeño y localizado, y sin él
P1 no se puede servir.

**Gate:** dos organizaciones con warehouses distintos resuelven por la misma cara sin
contaminarse. El gate negativo: el prefijo de A **no** sirve para pedir una tabla de B —
ya está probado como `cross-tenant` en `c5-face-gate`.

### **P3 · La tabla nace DENTRO de su organización** — ✅ **HECHO (2026-08-04)**

El escritor leía el warehouse de una variable de entorno, lo que lo hacía un proceso de un
solo inquilino. Ahora el inquilino se resuelve en Carbon y viaja en la petición.

```
s3://lakehouse/test/w_cccc70a526ff412aba9299970b49c341/019fce5d-…
```

**El gate no mira configuración: mira el `metadata-location` de una tabla recién nacida**
(`p3-born-in-tenant-gate.ts`, 3 verdes). Todo lo demás se puede tener entero y seguir
escribiendo en el espacio compartido sin que nada falle — la escritura devuelve 200, la
tabla existe, la consulta funciona. Lo único que no cuadra es dónde están los bytes.

⚠️ **Y corrió ROJO primero, con el código ya pusheado**: el proceso desplegado aún no lo
llevaba. Ésa es la distinción que este gate existe para hacer — *configurado* ≠ *aplicado*.

### **P3-bis · La llave acuñada, acotada al prefijo de la organización**
El vending ya acota **por tabla**; aquí se ata al prefijo del warehouse para que ninguna
credencial pueda salir de su organización aunque el objetivo se calcule mal.

**Gate negativo (el que vale):** con la llave acuñada para A, un `GET` a un objeto de B
devuelve `AccessDenied`. Es el mismo control que el spike, ahora sobre el camino real.

### **P4 · Retirar las llaves estáticas que quedan** — 🟡 **PARCIAL (2026-08-04)**

| Quién | Antes | Ahora |
|---|---|---|
| **karma** | llaves de R2 **en un servicio INERTE** (`KARMA_SQL_URL` ausente en Carbon) | ✅ **retiradas** — el perímetro baja de 4 tocadores a 3 |
| **duck-server** | su secret de DuckDB iba **SIN SCOPE**: *«alcanza todo `s3://`»*, y lo avisaba en cada arranque | ✅ `DUCK_S3_SCOPE=s3://lakehouse/` — arranca con `r2 secret SCOPED to s3://lakehouse/`, y `facade-smoke` verde DESPUÉS |

**Las dos excepciones que quedan, y sus motivos son distintos:**

- 🔴 **`duck-server` conserva su llave (de sólo lectura) porque se ata DIRECTAMENTE a
  Lakekeeper** (`CREATE SECRET lake_oauth` + attach): **se salta la cara a nivel de
  catálogo**, que es el bypass que cerramos para Trino. Atarlo a la cara choca con lo que
  P1 construyó — **DuckDB ata un catálogo por CONEXIÓN y ahora hay un warehouse por
  inquilino**, así que una conexión no puede servir a dos organizaciones sin re-atar. Es
  un approach, no una variable.
- 🔴 **`warehouse-writer` conserva la suya porque no hay a quién pedírsela**: la puerta
  acuña en `loadTable` con delegación, y el camino de escritura no pasa por ahí. Salidas:
  aceptarla como infraestructura —igual que la de Lakekeeper, que nadie discute— o
  **extender el vending a la escritura**, acuñando RW acotado al prefijo en el momento del
  commit, lo que toca el ledger.

> **No se da por cerrada.** El vending cubre **lectura**, y sólo para quien **entra por la
> cara**. Cada excepción incumple una de las dos condiciones.

<details><summary>El planteamiento original</summary>
`warehouse-writer` y `duck-server` piden credencial en vez de llevarla. Lakekeeper conserva
la suya: es la infraestructura del catálogo, no un inquilino.

> *Crear las nuevas no separa nada — separar es que la vieja deje de servir para algo.*
> El trinquete `check:storage-perimeter` es donde esto se fija.

**Gate:** el entorno de los dos servicios ya no tiene llave de R2, y `facade-smoke` sigue
verde. Sin lo segundo, lo primero es una avería.

</details>

### ~~**P5 · Migrar lo que ya existe**~~ — ❌ **RETIRADA (decisión del owner, 2026-08-04)**

Las 112 tablas del inquilino histórico **no se migran**: son sustrato de desarrollo, no
dato de cliente. Se quedan donde están, en `warehouse/<uuid>/`.

⭐ **Con eso desaparece la única fase con riesgo de pérdida del plan**, y con ella la
ventana en la que un inquilino tendría tablas en dos warehouses. Lo que queda es sólo
construcción hacia delante.

---

## 7 · Lo que este approach NO cubre

- **El control por tabla dentro de una organización.** Una vez el motor tiene la llave de
  su prefijo, lee los bytes de esa organización tenga grant o no sobre cada tabla — salvo
  que el vending acote por tabla, que es lo que hoy hace. Es una decisión por operación,
  no una propiedad del modelo, y conviene no venderla como tal.
- **El cifrado por inquilino.** Otra frontera, otro approach.
- **El coste por organización.** R2 factura por cuenta; atribuir por prefijo exige leer
  métricas que hoy no consumimos.
