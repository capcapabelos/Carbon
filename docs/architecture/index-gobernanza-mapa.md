# ⭐⭐⭐ El MAPA DE POSICIÓN — Index Catalog como plano de gobernanza unificado

> **Qué es este documento.** No es un plan ni un approach: es una **definición de
> hecho**. Para cada concepto de gobernanza que la industria ya tiene resuelto,
> dice **cuatro cosas y siempre las mismas**:
>
> ```
> ① EL MODELO      · quién es la referencia, qué vocabulario tiene, cuál es su madurez
> ② LA DERIVACIÓN  · de qué dato NUESTRO sale — si no sale de ninguno, es una declaración
> ③ DÓNDE ESTAMOS  · medido, con el comando que lo demuestra
> ④ LA AUTORIDAD   · quién puede decir que NO, y dónde
> ```
>
> **Abierto: 2026-08-12.** Es la base sobre la que giran
> [`plano-gobernado-approach.md`](plano-gobernado-approach.md) (el plan) y
> [`sustrato-07.md`](sustrato-07.md) (la foto). Donde discrepen, **el sustrato manda
> en los hechos y esto manda en el encuadre**.

---

## 1 · La tesis, en tres frases

> **① Un solo sitio donde la gobernanza se DEFINE: Index.**
> **② N sitios donde se APLICA: la cara, la puerta y el motor.**
> **③ Cero sitios donde se COPIE.**

Es literalmente el movimiento de Unity Catalog —*govern once, protect everywhere*—
y también el de Lake Formation, Polaris y Gravitino. La diferencia no está en la
idea: está en **de qué deriva cada pieza**. Y ahí es donde se gana o se pierde.

### 1·1 · ⚠️ Y una precisión que cambia lo que significa «copiar UC OSS»

**Las políticas ABAC de Unity Catalog —row filter, column mask, governed tags— son
del producto GESTIONADO de Databricks, no del proyecto open source.** Toda su
documentación vive en `docs.databricks.com`, no en el repo OSS.

⇒ **No hay implementación que instalar.** Lo que hay es un **modelo público,
maduro y GA (mayo 2026)** que se puede estudiar entero. Es decir: el §2 del
approach —*se toma el modelo, se deriva el sustrato, se evita el producto*— aquí
no es una preferencia, **es la única opción disponible**.

---

## 2 · Los cinco PLANOS DE AUTORIDAD

La pregunta *«¿cuál es la naturaleza de su autoridad?»* no tiene una respuesta:
tiene cinco, y confundirlas es el origen de la mayoría de los errores de diseño.

```
┌─ ① IDENTIDAD ─────────────────────────────────────────────────────────┐
│  QUIÉN ERES.  Clerk (humanos) · Keycloak (servicios)                   │
│  Autoridad EXTERNA y no negociable: el catálogo la referencia,         │
│  no la administra.  ⇒ «no modifiques los grupos aquí: usa tu IdP»      │
└───────────────────────────────┬───────────────────────────────────────┘
┌─ ② RETÍCULA (grants) ─────────▼───────────────────────────────────────┐
│  QUÉ OBJETOS PUEDES TOCAR.  Index · `privilege_grants`                 │
│  Autoridad DECLARATIVA y ADITIVA: concede, nunca deniega.              │
│  Grano GRUESO. Es la frontera del objeto, no de su contenido.          │
└───────────────────────────────┬───────────────────────────────────────┘
┌─ ③ POLÍTICA (celda) ──────────▼───────────────────────────────────────┐
│  QUÉ VES DENTRO.  filtro de fila · máscara · proyección                │
│  Autoridad RESTRICTIVA: sólo quita. Se define en Index y se APLICA     │
│  en el motor (o en el catálogo, si algún día planifica).               │
│  ⛔ NO EXISTE TODAVÍA                                                   │
└───────────────────────────────┬───────────────────────────────────────┘
┌─ ④ CONTRATO (ODCS) ───────────▼───────────────────────────────────────┐
│  QUÉ ES EL DATO Y QUÉ GARANTIZA.  semántica · calidad · clasificación  │
│  Autoridad del PRODUCTOR, y nace en la INGESTA. Es lo que ALIMENTA ③   │
│  (las etiquetas) y lo que define el TIPO de la ontología.              │
│  ⛔ NO EXISTE TODAVÍA                                                   │
└───────────────────────────────┬───────────────────────────────────────┘
┌─ ⑤ APLICACIÓN ────────────────▼───────────────────────────────────────┐
│  DÓNDE SE EJERCE.  la cara `/api/iceberg` · la puerta Junction · motor │
│  Autoridad OPERATIVA: es el único plano que puede decir «no» de verdad.│
│  Los otros cuatro sólo tienen razón; éste tiene el interruptor.        │
└───────────────────────────────────────────────────────────────────────┘
```

⭐⭐ **Y el invariante que los une:** *los planos ①-④ **definen**; sólo el ⑤
**impide**.* Un plano superior sin punto de aplicación es exactamente lo que
`privilege.ts` avisa en su cabecera: **«C3 sin C5 es decoración»**.

⚠️ **Lo que hoy NO tiene autoridad, y hay que saberlo:**

| Pieza | Qué NO puede decir |
|---|---|
| **Cloudflare R2** | Nada. Los bytes no saben de nadie, y está bien así |
| **Lakekeeper** | Nada de *nuestros* grants: tiene los suyos y no los cruza |
| **OpenMetadata** | Nada: es productor de etiquetas, no fuente de verdad |
| **OpenFGA** | Nada **todavía**: desplegado e inerte (`AUTHZ_BACKEND=allowall`) |
| ⚠️ **El vendado STS** | **Lo esquiva todo**: mientras se venda credencial, la política de fila es decorativa |

---

## 3 · LOS GRANTS QUE PROPONEMOS — qué son, dónde se definen, qué autoridad tienen

### 3·1 · El vocabulario: **40 privilegios en 6 familias**

Definidos en **`lib/governance/privilege.ts`** — y esto es una decisión, no un
accidente: **el vocabulario vive en TypeScript porque es donde además se sabe
DÓNDE puede concederse cada uno (`grantableOn`) y QUÉ implica (`implies`)**. El
`CHECK` de la migración es sólo un patrón (`^(WORKSPACE|CATALOG|SCHEMA|TABLE|VIEW|POLICY)_[A-Z_]+$`):
ataja la basura evidente y no repite la lista, porque el mismo conocimiento en dos
lenguajes ya nos costó una fase.

| Familia | Cuántos | Qué gobierna |
|---|---|---|
| `WORKSPACE_*` | 4 | El inquilino. **Nuestro, no de Polaris** — tenemos un nivel por encima del catálogo |
| `CATALOG_*` | 7 | Contenido, metadata, propiedades y **adjuntar política** |
| `SCHEMA_*` | 8 | El namespace lógico (≠ el físico, que es opaco desde N·3) |
| `TABLE_*` | 10 | Incluido ⭐ `TABLE_READ_DATA` — **leer FILAS, que NINGÚN `*_METADATA` implica** |
| `VIEW_*` | 6 | Conviven con `TABLE_*` sobre el securable `dataset` |
| `POLICY_*` | 6 | La entidad de política — **existe el vocabulario, no el objeto** |

### 3·2 · Dónde viven: **Index, y sólo Index**

```
principal_roles ──┬─ principal_role_members   (el sujeto: user | service | agent | job)
                  └─ catalog_role_bindings ──┬─ catalog_roles
                                             └─ privilege_grants  ← EL GRANT
                                                (privilege × securable_kind × securable_id)
                        ▼
                  principal_grants  (VISTA que aplana la cadena; no decide nada)
```

Cuatro securables — `workspace` › `catalog` › `schema` › `dataset` — **el mismo
eje que usan las políticas (C1) y el registro de uso (C2)**. Que los tres pilares
compartan jerarquía no es elegancia: es lo que permite cruzar *«qué se usó»*,
*«bajo qué política»* y *«con qué permiso»* con un `JOIN` en vez de con una tabla
de traducción.

⚠️ **No hay tabla `principals`, y es deliberado.** Un principal es un par
`(kind, id)`; crear un registro propio obligaría a sincronizarlo con Clerk, con
las cuentas de servicio y con los agentes, y a decidir qué pasa cuando divergen.
**La identidad es de otro sistema; aquí sólo se referencia** (plano ①).

### 3·3 · Quién los recibe: **roles, nunca personas**

| Sujeto | De dónde DERIVA | Rol | Estado |
|---|---|---|---|
| **Humanos** | `workspace_members` (que mantiene Clerk) | `ws-owner` · `ws-admin` · `ws-editor` · `ws-viewer` · `ws-guest` | 🏁 **12 sujetos, 08-12** |
| **Servicios** | Declarados: el `client_id` de Keycloak **es** el `principal_id` | `warehouse-writer` · `query-engines` · `etl-engines` · `maintenance` · `sql-editor` · `catalog-profilers` · `operators` | 🏁 368 grants |
| **Agentes** | ⛔ nada todavía | — | el vocabulario existe (`'agent'`), el sujeto no |
| **Jobs** | ⛔ nada todavía | — | ídem |

⭐ **Los humanos se DERIVAN y los servicios se DECLARAN, y no es incoherencia:**
un servicio no está escrito en ninguna otra parte, así que declararlo es la única
opción honesta; una persona sí lo está, así que declararla sería duplicar la
verdad. **La regla no es «derivar siempre»: es «derivar cuando hay de qué».**

### 3·4 · ⭐ La naturaleza de su autoridad — seis propiedades

| | Propiedad | Consecuencia, dicha entera |
|---|---|---|
| ① | **ADITIVO, SIN `deny`** | Igual que Polaris. Un `forbid` explícito es competencia de Cedar/OpenFGA — meterlo aquí serían **dos motores de política**, que es lo que la decisión del owner descartó |
| ② | **HEREDA hacia abajo** por la cadena de securables | ⭐⭐ Y es lo que hace que **los future grants de Snowflake no hagan falta**: un dataset nuevo en un contenedor concedido **nace cubierto** |
| ③ | **IMPLICA transitivamente** (`CATALOG_MANAGE_CONTENT` → 10 más) | Se calcula con visitados: un ciclo accidental sería un error de datos, pero un bucle en el camino de autorización sería una **caída** |
| ④ | **Gana el MÁS ESPECÍFICO** | No por precedencia (el modelo es aditivo, cualquiera bastaría) sino **para explicar**: el nivel más cercano al objeto es el que un humano espera ver |
| ⑤ | **Devuelve el PORQUÉ, no un booleano** | Sin el `grantedBy`, una autorización **no se puede auditar** |
| ⑥ | ⚠️ **Grano GRUESO, y sólo eso** | Decide *si tocas la tabla*, nunca *qué ves dentro*. Eso es el plano ③, y **no existe** |

### 3·5 · Dónde se APLICA hoy — dos puertas, dos preguntas distintas

| Punto | Módulo | Pregunta | Estado |
|---|---|---|---|
| **La cara Iceberg REST** | `catalog-authz.ts` | **«¿puede este MOTOR?»** | 🏁 **VIVO**, fail-closed, con asiento en `access_events` |
| **La puerta (Junction)** | `user-authz.ts` | **«¿puede esta PERSONA?»** | ⚠️ **`shadow`** — mide y registra, **no deniega** |

⭐ **La decisión más importante de la cara**, y merece repetirse: `loadTable` **sin**
delegación pide `TABLE_READ_PROPERTIES`; **con** `X-Iceberg-Access-Delegation` pide
además `TABLE_READ_DATA`. Porque son dos cosas: la primera devuelve *dónde está* la
tabla; la segunda, **la llave para leer sus bytes**.

### 3·6 · ⛔ Los seis límites, sin maquillar

1. **No hay `deny`** ⇒ no se puede expresar «todos menos éste».
2. **No hay etiquetas** ⇒ cada política sería por objeto: **N tablas = N políticas**.
3. **No hay grano fino** ⇒ ni fila, ni columna, ni proyección.
4. **`Principal.purpose` existe y no se usa** ⇒ no hay acceso por propósito.
5. ⚠️ **Un grant de `workspace` alcanza al DATO.** UC dice que los grants de
   *metastore* **no** se heredan al dato; nosotros heredamos desde el workspace.
   **Divergencia consciente**: nuestro `workspace` juega el papel de *contenedor de
   catálogos*, no de metastore. Queda anotada porque el día que exista un grant
   «de administración del inquilino» habrá que separar los dos ejes.
6. **Nadie puede conceder por API todavía salvo el `operator`**: `WORKSPACE_MANAGE_ACCESS`
   está sólo en `ws-owner`. La superficie del cliente (F·5) **no existe**.

---

## 4 · ⭐⭐⭐ EL MAPA — dónde estamos, concepto a concepto

Leyenda: 🏁 hecho y medido · 🟡 parcial · ⛔ no existe · ⚠️ existe y engaña

| # | Concepto | ① El modelo (referencia · madurez) | ② De qué dato NUESTRO deriva | ③ Dónde estamos | ④ Quién puede decir NO |
|---|---|---|---|---|---|
| **1** | **Retícula de privilegios** sobre securables con herencia | **UC** + **Polaris**. Maduro y estándar de facto | `privilege_grants` — ya existe | 🏁 **40 privilegios · 368+12 sujetos · herencia y implicaciones probadas** | la cara (motor) 🏁 · la puerta (persona) 🟡 `shadow` |
| **2** | **Sujetos = roles del IdP**, nunca personas | **Snowflake** («no ata privilegios a usuarios») · **UC** (grupos vía SCIM) | `workspace_members` ← Clerk | 🏁 **derivado el 08-12** · reproyecta en los 3 handlers | — |
| **3** | **Future grants** (que un objeto nazca con permisos) | **Snowflake** `ON FUTURE` · **LF** por herencia de etiqueta | — | 🏁 ⭐⭐ **INNECESARIO**: nuestra herencia ya lo es (medido, 123/123) | — |
| **4** | **Propiedad de primera clase**, y de un ROL | **Snowflake** («los roles poseen objetos») · **UC** (el dueño tiene todo sobre ESE objeto) | ⛔ `datasets.created_by` **es «quién lo tecleó»**, no el dueño (14 apuntan a servicios) | ⛔ **aplazado con motivo medido** | — |
| **5** | **Separación de deberes** (conceder ≠ crear) | **Snowflake** (`SECURITYADMIN` ≠ `SYSADMIN`) · **UC** (`MANAGE` o propiedad) | El propio enum de Clerk: `owner` ≠ `admin` | 🏁 **sólo `ws-owner` concede** — salió gratis | Index (declarativo) |
| **6** | ⭐⭐ **Etiquetas gobernadas** (ABAC) | **UC**, **GA mayo 2026**: pares clave-valor de nivel CUENTA sobre catálogos, esquemas, tablas, **columnas**, modelos y volúmenes · **LF-Tags** (el más antiguo y maduro) | ⛔ nada | ⛔ **el multiplicador que falta**: sin él, N tablas = N políticas | — |
| **7** | **Filtro de fila** y **máscara de columna** | **UC** (política adjunta a catálogo/esquema/tabla, con `WHEN` y `MATCH COLUMNS`) · **Snowflake** · **LF** (cell-level) | ⛔ nada | ⛔ | el MOTOR (§7·ter) |
| **8** | **Política de proyección** (unir por `email` sin poder leerlo) | **Snowflake** (objeto aparte) | ⭐ **el plan ya distingue lo proyectado de lo usado en predicados** | 🟡 **casi cae sola** — la ventaja que ellos dan por supuesta | el MOTOR |
| **9** | **Política de agregación** (tamaño mínimo de grupo) | **Snowflake** | — | ⏳ conocida y **aplazada**, no olvidada | — |
| **10** | ⭐ **Composición de políticas** | **UC/Snowflake**: hay que satisfacerlas TODAS, y **una fila excluida por el filtro tampoco cuenta en los agregados** | — | ⛔ — y sin esa segunda mitad, **la agregación es un canal lateral** | — |
| **11** | ⭐ **Server-side scan planning** (`planTableScan`) | **Spec REST de Iceberg 1.11** (mayo 2026). ⭐⭐ **Gravitino 1.2.0 YA LO IMPLEMENTA** (marzo 2026); **Polaris** lo usa para la gobernanza de Snowflake | La cara `/api/iceberg/v1` **ya es** un Iceberg REST gobernado — es donde entraría | ⛔ **Lakekeeper NO lo implementa** (25 endpoints, ninguno de plan) · cliente 1.11.0 SÍ puesto | el CATÁLOGO, para todos los motores |
| **12** | ⚠️ **Vendado vs aplicación** | **UC**: *«tablas con filtros o máscaras NO se sirven por credencial vendida»* · **Dremio** lo declara arquitectura | `GET …/tables/{t}/credentials` es endpoint de primera clase de nuestro catálogo | ⚠️ **VENDAMOS SIEMPRE** ⇒ cualquier política de fila sería **decorativa** | ⛔ **nadie** — es el agujero |
| **13** | **Contrato de activo** (semántica + gobernanza + calidad) | **ODCS v3.1.0** (Bitol/LF) — **validación JSON Schema estricta**, de facto | ⛔ la ingesta escribe **sin contrato y sin etiquetas** | ⛔ — y es **lo que define el TIPO** de la ontología | el productor, en la ingesta |
| **14** | **Clasificación automática** | **UC** (*agentic data classification*, GA 05-2026) → produce las etiquetas | OpenMetadata, **degradado a productor** | ⛔ | — (necesita revisión humana) |
| **15** | **Un solo modelo de tipos y permisos** | **UC** · **Foundry** (Actions) | ⚠️ **DOS planos que no se hablan**: `action_types` tiene su propio permiso | ⚠️ **se rehace** (4 ejecuciones en toda su historia) | dos motores ⇒ **divergen siempre** |
| **16** | **Policy as code** | **Cedar** / **OPA** | Decidido Cedar, **sin activar** · **OpenFGA** desplegado e **inerte** | 🟡 la pieza está, no está enchufada | — |
| **17** | **Registro de acceso** (quién leyó qué, bajo qué política) | **UC** (audit) · **Snowflake** | `access_events` con el **mismo eje de securables** | 🏁 la cara deja asiento en cada decisión | — |
| **18** | **Federación de catálogos** | **Polaris 1.3** · **Gravitino** (multi-fuente) | — | ⛔ fuera del norte (decidido 08-11) | — |

---

## 5 · Los jugadores, y **dónde aplica cada uno**

La pregunta que los ordena no es «qué features tiene» sino **«dónde está su punto
de aplicación»** — porque eso decide si su gobernanza sobrevive a cambiar de motor.

| Quién | Dónde aplica | Qué le copiamos | Qué NO |
|---|---|---|---|
| ⭐⭐ **Unity Catalog** | Catálogo + motor propio | **Todo el modelo**: securables, herencia, governed tags, ABAC, la regla de composición | El producto: **la parte ABAC no es OSS** (§1·1) |
| **Snowflake Horizon** | Su motor + **Scan Plan API** para los demás | Los grants a roles, la propiedad de rol, la separación de deberes, la taxonomía de 5 políticas | ⚠️ *«sólo gobierna dentro de Snowflake»* — el modelo que evitamos |
| ⭐ **Apache Polaris** (TLP feb-2026) | **El catálogo** | El vocabulario de privilegios (ya calcado) y el **policy store externalizado** | Su grano fino: **no tiene** — manda a «la capa del motor» |
| ⭐⭐ **Apache Gravitino** | **El catálogo**, y ⭐ **planifica en servidor desde 1.2.0** | ⭐ **La prueba de que ⑪ es alcanzable hoy en OSS** | El producto entero: es un *metadata lake* federado, otro problema |
| **AWS Lake Formation** | Catálogo + motores AWS | ⭐ **LF-Tags: el ABAC más maduro** y la herencia de etiqueta que hace que un dataset nuevo herede políticas | El acoplamiento a IAM |
| **Dremio** | Catálogo grueso + motor fino | ⭐ **El encuadre de tres capas** (metadata → catálogo → motor) | — |
| **Starburst / Trino** | El motor (OPA/Ranger) | El patrón «autorizar desde el plan analizado» — **ya adoptado** (`plan-reader`) | El impuesto por motor |
| **OpenMetadata / DataHub / Atlas** | **En ningún sitio**: describen | El sistema de tipos como referencia histórica · producir etiquetas | ⚠️ **Ser fuente de verdad** — describir no es gobernar |
| **Immuta / Privacera** | Superposición sobre el motor | — | Una segunda fuente de política |

⭐⭐ **Y el patrón que comparten los cinco primeros, que es la conclusión del mapa:**

> **La frontera GRUESA se aplica en el CATÁLOGO. El grano FINO se aplica donde el
> catálogo llegue — y todos están MOVIÉNDOLO hacia el catálogo** (Snowflake con su
> Scan Plan API, UC con ABAC cross-engine, Gravitino con el scan planning offload).
> **Nadie se está moviendo en la otra dirección.**

---

## 6 · ⭐⭐⭐ Lo que este mapa CAMBIA de decisiones ya tomadas

### 6·1 · La salida **C** de F·0 estaba mal evaluada

`plano-gobernado-approach.md` §7·bis dice, sobre cambiar de catálogo:
*«Ninguno lo tiene maduro todavía: UC lo tiene en beta»*.

⛔ **Eso ya no es cierto.** **Gravitino 1.2.0 (marzo 2026) implementa scan planning
offload** en su servidor Iceberg REST, y motores como DuckDB y Spark **ya delegan
en él**. Polaris lo usa para proyectar la gobernanza de Snowflake sobre motores
externos.

⇒ **No cambia la recomendación —sigue siendo A, aplicar en el motor—, pero cambia
su MOTIVO.** Ya no es «porque nadie lo tiene»; es «porque migrar el control-plane
cuesta más que construir el aplicador **si y sólo si el aplicador se construye para
mudarse**». Y hace que el diseño de F·4 tenga una obligación concreta:

> El aplicador recibe *(principal, objetos resueltos, política)* y devuelve
> *(filtros, máscaras)*. **Sin saber quién lo llama.** El día que el catálogo
> planifique —el nuestro o el que lo sustituya— se mueve la llamada, no la lógica.

⚠️ **Y abre una pregunta que no estaba planteada:** *¿Lakekeeper es el catálogo
definitivo?* No hay que contestarla hoy, pero sí dejar de asumir que sí. `[medir]`

### 6·2 · Las etiquetas suben de prioridad **por encima de las políticas**

UC lo confirma con su modelo GA: **las etiquetas heredan hacia abajo** (una etiqueta
en el esquema alcanza a sus tablas; una en el catálogo, a todo) **salvo en columnas,
que no heredan de su tabla**. Ese detalle es el que convierte «etiquetar» en barato.

⇒ **Sin etiquetas, cada política es por objeto.** Con 123 datasets y creciendo, eso
no es un inconveniente: es el techo del sistema.

### 6·3 · El contrato ODCS no es «documentación»: es **la fuente del tipo**

ODCS v3.1.0 (validación JSON Schema **estricta**) hace que un contrato sea
interpretable igual por todas las herramientas. Y en nuestro norte —donde la
ontología es el **espacio de acción**— eso significa que **el contrato que nace en
la ingesta ES la definición del tipo**, no un adorno alrededor.

---

## 7 · El orden que se deriva del mapa

No es el orden de lo importante: es el orden de **lo que desbloquea a lo demás**.

```
🏁 0 · SUJETOS                    ← hecho (F·2·0). Sin esto no había a quién aplicar
⭐ 1 · ENCENDER la aplicación      ← los grants existen y NO gobiernan (`shadow`)
⭐ 2 · ETIQUETAS en Index          ← el multiplicador: sin ellas, N tablas = N políticas
   3 · CONTRATO en la ingesta      ← quien PRODUCE las etiquetas, y define el tipo
   4 · POLÍTICA como objeto        ← con dueño, versión y `SHOW` privilegiado
   5 · CONMUTAR el vendado         ← «hay política ⇒ no vendo credencial». Sin esto, 4 es decorativo
   6 · EL APLICADOR en el motor    ← construido para mudarse al catálogo
   7 · UN SOLO plano de tipos      ← la Action escribiendo por la puerta
   8 · EL GRAFO como proyección    ← y sólo entonces
```

⚠️ **El paso 5 es el que se salta todo el mundo**, y es el que decide si los pasos
2-4 gobiernan o decoran. Mientras se venda credencial STS para leer el Parquet
directo, **cualquier política de fila se esquiva pidiendo la llave**.

---

## 8 · 🏁 LAS SEIS PREGUNTAS, CONTESTADAS CONTRA EL ESTÁNDAR (2026-08-12)

> Ninguna se contesta por criterio propio si la industria ya la tiene resuelta. Y
> donde la respuesta sale de **nuestro propio código**, va con el fichero y la línea.

### 8·1 · ⭐⭐⭐ ¿Gravitino en vez de Lakekeeper?

> ⛔ **CORRECCIÓN (misma fecha, tras medirlo).** La primera versión de esta sección
> concluía «hoy no» apoyándose en que perderíamos *«OpenFGA por defecto, OPA bridge,
> Cedar y permisos heredados hasta tabla y vista»*. **Eso era falso**: son
> capacidades del producto Lakekeeper que **nuestro despliegue no usa**. Lo corrige
> el owner y lo confirma la medición de abajo. **Un argumento construido sobre
> capacidades que no hemos encendido no compara dos sistemas: compara dos folletos.**

#### 8·1·a · ⭐ Lo que de verdad le pedimos a Lakekeeper, medido

| Capacidad del folleto | En NUESTRO despliegue | Evidencia |
|---|---|---|
| **OpenFGA como autorizador** | ⛔ **INERTE** — `AUTHZ_BACKEND` sigue en `allowall` | `docs/runbooks/openfga-standup.md`: *«F4·0 despliega OpenFGA y NADA MÁS»* |
| **Cedar** | ⛔ **NO EXISTE EN EL OSS** — no es que no lo usemos: *«el workspace sólo tiene `crates/authz-openfga`, no hay crate de Cedar»*, y el binario falla con cualquier otro backend | `infra/lakekeeper/policies/README.md` · `docs/runbooks/index-catalog-rest-face.md` |
| **OPA bridge** | ⛔ **Es de TRINO** — las 14 políticas son `trino_*` y las consume `f1-trino.yaml`. **Y Trino está fuera del norte** (08-09) | `infra/gke/opa-bridge/` |
| **Remote signing / vending STS** | ⛔ **Los dos en `false`** | `lib/storage/tenant-warehouse.ts:125-126` |
| **Herencia de permisos hasta tabla y vista** | ⛔ La hace **nuestro** `decidePrivilege`, no Lakekeeper | `lib/governance/privilege.ts` |

⇒ **Hoy Lakekeeper es, para nosotros, un almacén de metadatos Iceberg. Toda la
gobernanza es nuestra.**

**Y el coste de salida, medido por los endpoints que llamamos:**

```
/v1/config · /v1/{prefix}/namespaces · …/tables · …/tables/{table}   ← spec Iceberg REST
                                                                       PORTABLE a cualquier IRC
/management/v1/warehouse                                             ← LO ÚNICO propietario
                                                                       …y sólo lo llama la ruta de
                                                                       warehouses DEDICADOS, que
                                                                       hoy no usa ningún inquilino
```

⇒ ⭐⭐ **No hay atadura de API.** El coste real de migrar no es el código: es **el
registro** — ~82-84 tablas, 9 warehouses, el OIDC de Keycloak y el perfil de storage.

#### 8·1·b · Los dos argumentos de superficie, retirados

- ⛔ **«Servidor JVM».** Ya operamos una flota JVM en GKE (Spark Connect + ejecutores;
  Trino mientras dure). Un catálogo JVM **no es una categoría nueva** de coste.
- ⛔ **«Topología de federación».** **No federamos**: se copia al bucket. Es
  complejidad que no usaríamos, no un coste que pagaríamos.

#### 8·1·c · Lo que Gravitino da, y encaja con el norte

| | |
|---|---|
| ⭐⭐⭐ **`/scan` nativo** | **La PRIMERA implementación OSS de Iceberg REST que lo envía** (1.2, marzo 2026): evalúa los filtros de partición **en el servidor**, devuelve la lista de ficheros ya hecha, y **cachea** el trabajo de metadata. DuckDB y Spark ya delegan |
| ⭐⭐ **Un solo RBAC sobre TODO** | `Privilege · SecurableObject · Role · User · Group` — **casi nuestro modelo, uno a uno** |
| ⭐⭐ **La MALLA** | Iceberg + Hive + RDBMS + Kafka + **ficheros (filesets)** + **activos de IA / modelos** + UDFs, bajo una API |
| Mantenimiento de tablas (TMS) | Compactación y expiración programadas — hoy lo hacemos a mano |

⭐ **Y lo que esto tumbaría de nuestro propio plan:** con `/scan` nativo, **el
aplicador «en el motor» de F·4 deja de ser el destino y pasa a ser innecesario** — y
con él, el *impuesto por motor* que era su mayor pega.

#### 8·1·d · ⛔ Los DOS riesgos que sí deciden, y ninguno es el que yo puse

| | Riesgo | Por qué es serio |
|---|---|---|
| **R1** | ⛔⛔ **¿Soporta Cloudflare R2?** Gravitino documenta S3, GCS, OSS y ADLS. Para almacenes S3-compatibles el *path-style access* es **una mejora ABIERTA** (issue #6504) — y R2 necesita exactamente eso, más `region=auto` y endpoint propio | **Es la misma razón por la que se descartó Polaris.** Si no soporta R2, no hay conversación |
| **R2** | ⚠️ **Su ABAC es futuro**: *«implementará un motor ABAC»* para etiquetas dinámicas. Y su RBAC **empuja los permisos hacia abajo, hoy a Apache Ranger** | ⇒ **Gravitino NO nos da etiquetas hoy** — que es nuestra pieza nº 2 (§7·2). Y «empujar a Ranger» es el producto que decidimos no adoptar |

#### 8·1·e · 🏁 R1 — **MEDIDO: SÍ, GRAVITINO HABLA R2** (2026-08-12)

Sonda real: `apache/gravitino-iceberg-rest:1.2.0` en Docker, backend `jdbc`
(SQLite, **que la imagen ya trae**), apuntando a **nuestro bucket** con un prefijo
aislado.

```
gravitino.iceberg-rest.s3-endpoint          = <nuestro endpoint R2>
gravitino.iceberg-rest.s3-region            = auto
gravitino.iceberg-rest.s3-path-style-access = true
gravitino.iceberg-rest.io-impl              = org.apache.iceberg.aws.s3.S3FileIO
```

🏁 **Y verificado LISTANDO EL BUCKET, no creyéndole al servidor:**

```
_probe-gravitino/probe/r1/metadata/00000-6cf0bf0c….metadata.json   731 bytes
_probe-gravitino/probe/r2t/metadata/00000-a900401e….metadata.json  674 bytes
```

⇒ **El riesgo que descartó a Polaris NO aplica a Gravitino.** El `path-style-access`
que R2 exige entró por el issue #6504 → PR #6541 (**cerrado**, 0.9.0) y está en el
mapa de variables de la imagen (`GRAVITINO_S3_PATH_STYLE_ACCESS`).

**Tres trampas del instrumento, anotadas porque volverán:**

| | |
|---|---|
| ⛔ | **El backend `memory` NO toca el almacenamiento.** Declara la ruta `s3://…` y sirve de memoria: la primera sonda dio «verde» con **cero objetos** en el bucket. Un catálogo en memoria no prueba nada de storage |
| ⛔ | **`:latest` (1.3.x) está roto**: `NoSuchMethodError` de Jackson (`BufferRecycler.releaseToPool`) en cuanto se crea nada. **1.2.0 funciona.** Un fallo de dependencias se lee como fallo de R2 si no se mira la causa |
| ⚠️ | **El contrato de variables CAMBIÓ entre versiones**: 1.2.0 usa `GRAVITINO_S3_*`, `latest` usa `GRAVITINO_ICEBERG_REST_S3_*`. Y el arranque **reescribe su propio `.conf`**, así que montarlo read-only revienta |

#### 8·1·f · 🏁 R2 — **MEDIDO: el `/plan` está GOBERNADO, pero es frontera GRUESA**

**① El endpoint existe, y es la diferencia directa con Lakekeeper** — mismo
instrumento, misma disciplina que F·0 (`endpoints[]`, que es lo autoritativo):

```
Gravitino 1.2.0  → 24 endpoints · POST /v1/{prefix}/tables/{table}/plan
Gravitino latest → 24 endpoints · POST /v1/{prefix}/namespaces/{ns}/tables/{table}/plan
Lakekeeper       → 25 endpoints · ⛔ NINGUNO
```

**② Y SÍ autoriza** — leído en la fuente
(`IcebergTableOperations.java`, anotación del propio endpoint):

```java
@Path("{table}/plan")
@AuthorizationExpression(
    expression = "ANY(OWNER, METALAKE, CATALOG) || SCHEMA_OWNER_WITH_USE_CATALOG || "
               + "ANY_USE_CATALOG && ANY_USE_SCHEMA && "
               + "(TABLE::OWNER || ANY_SELECT_TABLE || ANY_MODIFY_TABLE)",
    accessMetadataType = MetadataObject.Type.TABLE)
public Response planTableScan(…, @HeaderParam(X_ICEBERG_ACCESS_DELEGATION) String accessDelegation)
```

⇒ **Planificar es una operación autorizada por principal sobre la tabla**, con la
misma retícula que el resto (owner · `SELECT`/`MODIFY` · herencia por catálogo y
esquema). Y **acepta la delegación de credencial en el propio plan** ⇒ credenciales
**con alcance de plan**, que es estrictamente mejor que por tabla.

**③ ⛔ Pero NO aplica política de celda.** En ese camino **no hay inyección de filtro
de fila ni de máscara**: los `filters` y `projections` los trae el cliente. El scan
planning de Gravitino es **poda de particiones en servidor + caché + frontera
gruesa**, no el «aplica la política una vez para N motores» de UC o Snowflake.

> ⭐⭐ **Y aun así es exactamente lo que necesitábamos, por una razón distinta a la
> que buscábamos: no nos da la política, nos da EL SITIO donde ponerla** — un punto
> del catálogo, ya autorizado por principal, por el que pasa toda lectura de todo
> motor. Es literalmente la «costura» que el §6·1 pedía construir «para mudarse»…
> sólo que ya existiría, y sería del estándar en vez de nuestra.

⚠️ **Reserva honesta del instrumento:** mi `POST` al `/plan` devolvió 404 con la
forma de ruta de 1.3 y **500 con las dos formas declaradas por 1.2.0** — la ruta
existe (500 ≠ 404) y no conseguí un plan válido sobre una tabla vacía. **El veredicto
se apoya en `endpoints[]` y en el código, no en mi POST** — que es la misma corrección
que hubo que hacerle a la sonda de F·0.

---

### 8·1·g · ⭐⭐⭐ Y ENTONCES, ¿SE ABSORBE EN KUBERNETES?

**Sí, pero no la bestia entera — y ése es el matiz que cambia el coste.**

**Son DOS artefactos distintos, y sólo uno hace falta:**

| | Qué es | Chart | Qué nos da |
|---|---|---|---|
| ⭐ **Iceberg REST server** *(el que medí)* | Un servidor IRC solo | `iceberg-rest-catalog-chart` | `/plan` · R2 · vending · el catálogo Iceberg |
| **Gravitino server completo** | El *metalake* federado: Hive, RDBMS, Kafka, filesets, modelos, UDFs, TMS, UI | `chart` (k8s 1.29+, Helm 3+, backend MySQL embebido o **PostgreSQL externo**) | La MALLA |

⇒ **La adopción es por etapas, no un salto:** entra el **IRC server** —que es lo que
sustituye a Lakekeeper y trae `/plan`—, y el metalake completo entra **el día que la
malla Data+AI sea el producto**, no antes. Empezar por el pequeño hace la decisión
**reversible**.

**Dónde ponerlo: en el cluster de Spark, y por una razón concreta.** El scan planning
está **en el camino de lectura de toda query**; un salto de red extra entre el
planificador y el motor se paga en cada una. Hoy Lakekeeper vive en Railway y Spark
en GKE — co-locarlos es una mejora, no sólo un traslado.

⛔ **Y el techo que manda sobre todo esto: `CPUS_ALL_REGIONS = 12`**, con subida
denegada, sobre nodos `n2-standard-2` donde el impuesto de sistema es el **77 %**.
⇒ **Sólo cabe si Trino sale** — que ya está decidido (Spark = cómputo · StarRocks =
serving). **La salida de Trino no es un ahorro: es el presupuesto de esta operación.**

#### ⭐⭐ La decisión de diseño que hay que tomar ANTES de instalar nada

Gravitino trae **su propia retícula** (`Privilege · SecurableObject · Role · User ·
Group`) y **empuja los permisos hacia abajo**, hoy a Apache Ranger. Si entra sin
decidir esto, tendríamos **dos retículas** — que es el error del plano ontológico
otra vez, con mejor vocabulario.

```
   Index  ──DEFINE──▶  se PROYECTA a la retícula de Gravitino  ──APLICA──▶  /plan
   (una sola fuente)     (destino de proyección, NUNCA 2ª fuente)
```

⇒ **Index sigue siendo el origen; la retícula de Gravitino es un destino de
proyección** — exactamente el patrón que Gravitino ya usa con Ranger, aplicado un
nivel más arriba. Es lo mismo que hicimos con los grants de usuario: **derivar, no
declarar**; sólo que ahora el destino es otro sistema.

#### ⭐ Y la buena noticia sobre el coste de migrar

**No hay que mover datos.** La spec REST tiene `POST …/namespaces/{ns}/register`
—que Lakekeeper ya declara— y las tablas son **punteros a metadata en R2**. Migrar
las ~82-84 tablas es **un bucle de re-registro**, no una copia. Lo caro no son los
bytes: son el OIDC, el perfil de storage y la cara.

#### El veredicto, ahora sí con las dos medidas hechas

> 🏁 **R1 verde · R2 verde con matiz** ⇒ **la objeción que descartaba a Gravitino ha
> caído, y la que queda —que no aplica celda— también la incumple Lakekeeper, que
> además no tiene ni el sitio donde ponerla.**
>
> ⇒ **Gravitino pasa de «no compensa» a ser la opción por defecto para el catálogo**,
> con dos condiciones: entra **sólo el IRC server**, y entra con **Index como única
> fuente de la retícula**.

⭐ **La salida B queda como respaldo, no como plan:** Lakekeeper es Apache-2.0 y Rust,
y `/plan` es un endpoint de spec estabilizada — contribuirlo sigue siendo posible si
la migración se complica. Pero **construir lo que otro ya tiene en producción, para
un catálogo que no vamos a usar en su parte de gobernanza, es el peor de los dos
caminos.**

### 8·2 · ¿La etiqueta se ata al workspace o al catálogo? → **TAXONOMÍA GLOBAL, aplicación por securable**

**Lo que hace el estándar, literal:** en UC las *governed tags* son **pares
clave-valor definidos a nivel CUENTA** y se **aplican** a catálogos, esquemas,
tablas, columnas, modelos y volúmenes. En Lake Formation, las **LF-Tags** son
igualmente del **Data Catalog de la cuenta**. Los dos separan lo mismo:

```
la TAXONOMÍA   (qué etiquetas existen)      →  global, de la plataforma
la APLICACIÓN  (qué objeto lleva cuál)      →  por securable, por inquilino
```

⇒ **Para nosotros:** la taxonomía es de **plataforma**, no por workspace. Si cada
inquilino inventara su propio `PII`, **ninguna política sería portable** y la
clasificación automática no tendría contra qué clasificar.

⭐ **Y el matiz que lo hace viable en multiinquilino** —que UC ya resuelve con
permisos, no con jerarquía—: `CREATE` de etiquetas a nivel cuenta · `ASSIGN` sobre
la etiqueta **y** `APPLY TAG` sobre el objeto para poder ponerla. ⇒ un cliente puede
etiquetar sin poder inventar vocabulario; y si necesita el suyo, entra **con el
namespace de su workspace**, no en la taxonomía común.

### 8·3 · ¿Las columnas heredan etiquetas de su tabla? → **NO. Y hay que copiar el NO**

**El estándar es explícito y asimétrico:** los securables **heredan** las etiquetas
de su catálogo o esquema padre, y la herencia **se puede sobreescribir en todos los
niveles salvo en columnas**; ⭐ **las columnas NO heredan de su tabla — hay que
aplicarlas directamente**. Y las funciones de introspección lo refuerzan:
`has_tag()` sobre una tabla mira etiquetas directas **e heredadas**, pero **sobre una
columna sólo las directas**.

**Por qué**, y es la parte que se entiende mal: si una columna heredara `PII` de su
tabla, **etiquetar una tabla enmascararía TODAS sus columnas** — y la etiqueta
dejaría de decir *qué* es sensible para decir sólo *dónde hay algo* sensible. La
herencia sirve para **alcanzar** objetos; el grano de columna sirve para
**identificarlos**, y son cosas distintas.

⇒ **Copiamos el modelo entero, asimetría incluida.** Y con él viene su coste: la
clasificación de columnas **no sale gratis** — la produce el contrato de la ingesta
(§4·13) o un clasificador, nunca la jerarquía.

### 8·4 · ¿`agent` y `job` son principales de primera clase? → **SÍ, y la industria va tarde**

**Lo que dice la industria en 2026:** Microsoft, Okta y Google han enviado
primitivas de identidad de agente y OWASP publicó su **NHI Top 10** — y aun así
**sólo el 28 % de las organizaciones puede trazar las acciones de un agente hasta un
humano patrocinador**, y sólo el 18 % confía en que su IAM aguante agentes. La
recomendación es unánime y operativa:

> **Identidad propia por agente, nunca una cuenta de servicio compartida — porque
> «la atribución no se puede retrofitear».**

**Nuestra posición:** el vocabulario **ya los admite** (`'user' | 'service' |
'agent' | 'job'`, el mismo que `access_events`) y **no hay ni un sujeto de esos dos
tipos**. Así que el cabo suelto **no es el tipo**: son dos cosas que faltan alrededor.

1. ⭐⭐ **El PATROCINADOR humano.** Un agente que escribe tiene que poder atribuirse a
   la persona que lo lanzó. Es la métrica que la industria mide (28 %) y hoy no la
   tenemos. Es una relación, no una fila — ⇒ **es el primer caso de uso real de
   OpenFGA** (§8·5).
2. ⭐ **El PROPÓSITO acotado.** `Principal.purpose` **existe en el código y no se
   usa** (§3·6·4). Es literalmente lo que la literatura de 2026 llama *delegation and
   scope*: el agente no hereda los permisos de su patrocinador, hereda **un
   subconjunto declarado**.

⚠️ Y esto no es futuro lejano: **nuestro norte es que los agentes consuman contexto
gobernado**. El día que uno escriba, la pregunta «¿quién fue?» tiene que tener
respuesta, y la atribución no se añade después.

### 8·5 · OpenFGA: ¿cabida o sobre-iterar? → **AMBAS, y depende de POR DÓNDE entre**

⭐⭐⭐ **El hallazgo que lo decide: Lakekeeper usa OpenFGA como su sistema de
autorización por defecto**, con permisos «heredados hasta tablas y vistas
individuales» y modelos RBAC/ReBAC/ABAC. Es decir: **en nuestro stack OpenFGA ya
tiene dueño, y no somos nosotros.**

| Por dónde entraría | Veredicto |
|---|---|
| ⛔ **Como decisor de la RETÍCULA** (nuestros grants) | **SOBRE-ITERAR.** Tendríamos **dos ReBAC sobre el mismo árbol** —el de Lakekeeper y el nuestro— y el estado de autorización en dos sitios. Es el anti-patrón que la propia literatura nombra: *«cada servicio haciendo su propia autorización»* y *«mantener el estado en varios sitios»*. Y es exactamente el error que estamos retirando del plano ontológico |
| ⭐⭐ **Como decisor del TRAVERSING del grafo** | **SÍ, y es su caso canónico.** *«Puedo ver esta entidad porque estoy relacionado con aquélla»* es lo que una retícula jerárquica **no sabe expresar** y ReBAC sí. Cuando la ontología se proyecte, gobernar el recorrido es un problema de relaciones, no de filas |
| 🟡 Como registro del **patrocinador** de un agente | **SÍ** (§8·4·1): «este agente actúa por cuenta de esta persona» es una relación |

⇒ **OpenFGA no entra por debajo: entra por arriba.** Y hasta entonces, que siga
**inerte es la decisión correcta**, no un pendiente. Lo que sí hay que corregir es la
frase del approach que lo pinta como *«el decisor de la retícula que ya existe»*:
ese puesto **ya está ocupado por `decidePrivilege` y por el OpenFGA de Lakekeeper**.

### 8·6 · ¿El grant de `workspace` debe alcanzar al dato? → **SÍ. La divergencia era de NOMBRE, no de modelo**

**El estándar:** en UC los grants a nivel **metastore NO se heredan a los hijos** —
gobiernan operaciones de ámbito metastore (`CREATE CATALOG`), **no el acceso al
dato**. Los grants de **catálogo**, en cambio, **sí heredan hacia abajo**.

**La comparación correcta**, que es donde estaba el error:

```
UC:        cuenta  →  metastore  →  CATÁLOGO  →  esquema  →  tabla
                      (no hereda)   (SÍ hereda al dato)
nosotros:            workspace   →  catalog   →  schema   →  dataset
                      ↑ juega el papel del CATÁLOGO de UC, no el del metastore
```

⇒ **Nuestra herencia es correcta y coincide con el estándar.** Lo que engaña es el
nombre: `workspace` suena a *cuenta* y funciona como *contenedor de catálogos*.

⚠️ **Pero deja un cabo REAL, y es concreto:** en el mismo nivel conviven hoy
`WORKSPACE_MANAGE_CONTENT` (que **hereda al dato**, correctamente) y
`WORKSPACE_MANAGE_ACCESS` (que gobierna **la retícula**, y no debería tener nada que
ver con el dato). Son **los dos ejes de UC metidos en un solo nivel**. Hoy no hace
daño porque `MANAGE_ACCESS` no implica nada; el día que se le cuelgue una
implicación, heredaría por donde no debe. ⇒ **anotarlo como invariante con test**, no
como refactor.

### 8·7 · ⛔ Y DOS HALLAZGOS EN NUESTRO CÓDIGO QUE TOCAN A LO ANTERIOR

#### ① La afirmación «hoy vendamos credencial STS» **NO está medida**

`lib/storage/tenant-warehouse.ts:125-126` construye el perfil de almacenamiento con:

```ts
'sts-enabled': false,
'remote-signing-enabled': false,
```

**Ni vending temporal ni firma remota.** Y hay un segundo matiz que lo complica: esa
ruta sólo corre para **warehouses dedicados**, y hoy **no tiene ninguno** (`pool`, no
`silo`) ⇒ **el warehouse compartido —el que de verdad sirve— se configuró fuera de
este código**.

⇒ ⛔ **`sustrato-07` §5·3 y `plano-gobernado` §4 afirman «vendamos credencial STS
(900 s)» y esa frase no tiene comando detrás.** Puede ser cierta, falsa, o cierta por
otra vía. **Hay que medirla contra Lakekeeper antes de construir nada encima**,
porque el paso 5 entero cuelga de ella. `[medir]`

#### ② La palanca del paso 5 **ya existe, y es un flag**

Lakekeeper soporta **remote signing para S3 con *role assumption*** — y el estándar
lo describe como *«control de acceso por fichero más fuerte, a cambio de latencia»*,
frente al vending, que entrega la llave y se aparta. **Con firma remota el catálogo
sigue en el camino de lectura de cada fichero.**

⇒ **«Conmutar el vendado» (§7·5) puede no ser una obra: puede ser cambiar
`remote-signing-enabled` por tabla con política.** Eso rebaja radicalmente el coste
del paso que ahora mismo bloquea toda la política de celda. `[medir la latencia]`

---

## 8·bis · Lo que queda ABIERTO de verdad tras contestar las seis

| | Cabo | Qué lo cierra |
|---|---|---|
| 🏁 | ~~**R1 · ¿Gravitino habla R2?**~~ | **SÍ**, medido listando el bucket (§8·1·e) |
| 🏁 | ~~**R2 · ¿su `/plan` aplica política?**~~ | **Autoriza por principal, NO aplica celda** (§8·1·f). Nos da **el sitio**, no la política |
| ⭐ | **La migración: re-registrar ~82-84 tablas** | `POST …/register` — punteros, no datos. Medir el bucle |
| ⭐ | **Sacar Trino del cluster** | Es **el presupuesto** de meter el IRC server bajo `CPUS_ALL_REGIONS=12` |
| ⛔ | **¿Vendamos STS de verdad?** | Un `GET` al warehouse compartido de Lakekeeper. **Bloquea el paso 5** |
| ⛔ | **¿Cuánto cuesta la firma remota?** | Medir latencia de una query real con `remote-signing-enabled` |
| 🟡 | **Contribuir `/scan` a Lakekeeper** | Deja de ser plan B y pasa a ser **el** plan si R1 sale rojo |
| 🟡 | **El patrocinador humano de un agente** | Primer caso de uso de OpenFGA, y la métrica que la industria falla (28 %) |
| 🟡 | `WORKSPACE_MANAGE_ACCESS` vs `_CONTENT` en el mismo nivel | Un test de invariante, no un refactor |

---

## 8·ter · ⭐⭐⭐ La regla que este episodio deja

> **UN ARGUMENTO CONSTRUIDO SOBRE CAPACIDADES QUE NO HEMOS ENCENDIDO NO COMPARA DOS
> SISTEMAS: COMPARA DOS FOLLETOS.**
>
> La primera versión de §8·1 defendió quedarse con Lakekeeper listando como pérdidas
> **OpenFGA (inerte), Cedar (no existe en el OSS) y el OPA bridge (es de Trino, que
> sale)**. Las tres estaban en su README y **ninguna en nuestro `docker-compose`**.
>
> El antídoto es el mismo del §2·4, aplicado a lo que YA tenemos y no sólo a lo que
> vamos a adoptar: **antes de contar una capacidad como propia, buscar el comando que
> demuestra que está encendida.**

---

## 8·quater · 🏁 G·1 — EL IRC, ABSORBIDO (2026-08-12)

`infra/gke/g1-gravitino-irc.yaml` · gate `scripts/warehouse/g1-irc-gate.ts`

```
namespace catalog · gravitino-irc 1/1 Running · ClusterIP, SIN ruta externa
nodo: el MISMO que Spark  (no hizo falta un segundo nodo)
✅ metadata.json escrito en R2 DESDE DENTRO DEL CLUSTER, verificado listando el bucket
```

**El estado del cluster que lo hizo posible, medido antes:** el namespace `trino`
está **vacío** — Trino ya salió, y con él bajó de 3 nodos a **1 × `n2-standard-4`**.
El nodo estaba al **82 % de CPU y 79 % de memoria**, y el IRC cupo con `requests`
deliberadamente modestas (250m/1Gi): si no hubiera cabido, quería que lo dijera el
planificador y no que lo pagara Spark con un desalojo.

⚠️ **Nace inerte, y «inerte» aquí significa tres cosas concretas:** nadie le apunta ·
`ClusterIP` sin Gateway ni LB · y el backend es **SQLite sobre `emptyDir`, efímero a
propósito** — un catálogo que se pierde al reiniciar **no puede confundirse con
producción por accidente**.

### ⛔⛔ La decisión que G·1 NO toma, y que es la más grande

**El almacén de registro.** Un catálogo Iceberg es, sobre todo, **el sitio donde se
serializa el commit** (el CAS sobre el puntero de metadata). Dos medidas lo dejan
abierto:

1. ⛔ **El Postgres de control está en `us-east-1` (Supabase) y el cómputo en
   `europe-west1`.** El catálogo está en el camino de **toda** lectura ⇒ apuntarlo
   ahí es un salto transatlántico por query. *(Y ya había una sospecha registrada de
   que ese cruce mató workers de Trino.)*
2. ⛔ **La imagen no trae driver de PostgreSQL** — sólo `sqlite-jdbc`. Meterlo exige
   initContainer o imagen propia.

---

## 8·quater·bis · ⭐⭐⭐ DÓNDE VIVE LA BASE DEL CATÁLOGO — las opciones, medidas

### Los números, tomados desde el cómputo (GKE `europe-west1`)

| Destino | Conexión TCP | Total |
|---|---|---|
| **Lakekeeper (Railway)** — *el catálogo de HOY* | 46 ms | **222 ms** |
| **Supabase `us-east-1`** — *donde vive Index* | **119 ms** | — |
| Cloudflare R2 (WEUR) — *los bytes* | 30 ms | 66 ms |
| ⭐ **Gravitino IRC, mismo nodo** | **1,3 ms** | **5,2 ms** |

> ⭐⭐ **El catálogo en el cluster es ~40× más rápido que el de hoy.** Y no es una
> optimización: **una query de N tablas hace ≥ N cargas de tabla**, así que la
> latencia del catálogo se multiplica por el ancho de la consulta. Con 5 tablas,
> 222 ms pasan a ser **más de un segundo antes de leer un solo byte**.

⛔ **Y el número que descarta una opción entera: 119 ms a `us-east-1`.** Una base de
catálogo ahí haría **varios** viajes por carga de tabla. Sería peor que hoy.

### ⛔ La corrección: QUÉ ES INDEX CATALOG (y qué medí mal)

> **El primer censo midió `pg_database_size()` —541 MB— y lo llamó «Index». Es
> falso.** Eso es el proyecto de Supabase entero: producto (`brain_embeddings`
> 293 MB, `chat_sessions` 105 MB), legacy (`objects` 71 MB, del plano ontológico
> **que se rehace**) y los esquemas del propio proveedor.
>
> ⭐ **Index Catalog no es una base de datos: es un conjunto concreto de tablas** —
> el plano de control del Warehouse. Medir el continente y llamarlo contenido es
> la misma clase de error que comparar folletos: el número sale, y no mide lo que
> dice medir.

**Index Catalog, medido de verdad** (`g2b-index-catalog-real.ts`):

| Pilar | Tablas | Filas |
|---|---|---|
| **Taxonomía** — qué existe | `catalogs` · `schemas` · `datasets` · `tenant_warehouses` | 10 · 16 · 123 · 8 |
| **Retícula** — quién puede | `principal_roles` · `principal_role_members` · `catalog_roles` · `catalog_role_bindings` · `privilege_grants` | 96 · 76 · 56 · 120 · 248 |
| **Ledger** — qué se escribió | `dataset_transactions` · `iceberg_sync_log` · `dataset_schema_versions` | 988 · 237 · 71 |
| **Uso** — quién tocó qué | `access_events` | 4.558 |
| **Política** — bajo qué regla | `policies` · `policy_attachments` | 0 · 0 |

```
INDEX CATALOG  ......  6,5 MB · 6.607 filas · 15 tablas
la BASE que lo aloja   541 MB
⇒ Index Catalog es el 1,21 % de la base donde vive.
```

> ⭐⭐⭐ **Mover Index Catalog NO es mover Supabase.** Son cosas de escala distinta, y
> confundirlas hacía parecer una migración de plataforma lo que son **6,5 MB**. Las
> 316 políticas RLS, las 308 funciones y los 6 esquemas del proveedor **son de lo
> otro**, no de esto.

⇒ Y eso pone sobre la mesa la opción que usa el estándar: en UC y en Snowflake **el
metastore es su propia base**, no la base de la aplicación.

### Las cinco opciones, sin maquillar

| | Opción | Latencia | Coste | Cierra §4·4 | Veredicto |
|---|---|---|---|---|---|
| **A** | **Cloud SQL PostgreSQL en `europe-west1`** — sólo para el catálogo | ~1-3 ms | ~25-50 €/mes · backups y PITR incluidos · **no consume `CPUS_ALL_REGIONS`** | ⛔ No (Index sigue lejos) | ⭐ **El paso inmediato** |
| **B** | **PostgreSQL dentro del cluster** (StatefulSet + PVC) | ~0,5 ms | ⛔ Consume del nodo (**al 82 %**) ⇒ 2º nodo ≈ +70 €/mes, **y del techo de 12 CPU** | ⛔ No | ⛔ **No.** Seríamos dueños de la HA, los backups y las actualizaciones **de la base donde vive la atomicidad del lakehouse** — y un PVC ya nos dejó un worker muerto para siempre |
| **C** | **Seguir en Supabase `us-east-1`** | ⛔ 119 ms × N | 0 | ⛔ No | ⛔ **Descartada por medición** |
| **D** | **Mover el proyecto de Supabase ENTERO** | ~1-3 ms | Alto | ✅ Sí | ⛔ **No**, y ya no por el motivo que dije: arrastraría 534 MB **que no son Index Catalog** (producto y legacy), más 316 RLS, 308 funciones y 6 esquemas del proveedor. **Es mover otra cosa** |
| ⭐⭐ **E** | **INDEX CATALOG y el catálogo, juntos en su propia base en `europe-west1`** | ~1-3 ms | Como A | ✅ **SÍ** | ⭐⭐ **El destino, y son 6,5 MB.** Es lo que hacen UC y Snowflake: **el metastore es su propia base**, no la de la aplicación |

### ⇒ La recomendación — y con el número correcto, cambia

```
PASO 1  ·  A — una base en europe-west1 para el catálogo de Gravitino
              ganas los 40× de latencia, sin tocar nada más, reversible

PASO 2  ·  E — Index Catalog (6,5 MB · 15 tablas) se muda a ESA MISMA base
              ⇒ commit y asiento en UNA transacción ⇒ §4·4 cerrada
```

**A es E sin su segunda mitad**, así que el paso 1 no es trabajo tirado: es la misma
base, ocupada primero por el catálogo y después por la gobernanza.

⭐ **Y con 6,5 MB medidos, los dos pasos pueden ser uno solo.** Lo que separaba a A
de E no era el tamaño —eso era el error de medición—: es **el acoplamiento**. Lo
único que hay que medir antes de fusionarlos es **cuántas consultas cruzan hoy las 15
tablas de Index Catalog con las tablas de producto** (hay una deuda conocida de
*«desacoplar dataset de project_files»*). **Ése es el precio real, y son consultas, no
bytes.** `[medir]`

---

## 8·quinquies · ⭐⭐⭐ LAS TRES PREGUNTAS DEL OWNER, Y RESULTAN SER UNA

### ① «¿IRC e Index son una sola unidad?» → **Sí en el PLANO, no en el ESQUEMA**

La intuición es correcta y conviene afilar en qué sentido:

| | ¿Una unidad? | Por qué |
|---|---|---|
| **Como plano lógico** | ⭐ **SÍ** | Los dos responden *«qué existe y quién puede tocarlo»*. Partirlo es tener dos verdades sobre el mismo objeto |
| **Como esquema de base de datos** | ⛔ **NO** | Las tablas del catálogo las versiona **su** migración. Fundirlas ata nuestras migraciones a las suyas — y es justo el acoplamiento que el §2·③ evita |
| ⭐⭐ **Como frontera de FALLO y de LATENCIA** | **SÍ, Y ES LO QUE HOY NO SE CUMPLE** | Ver abajo |

⭐⭐ **Y ahí está el hallazgo:** hoy Index vive en `us-east-1` y el cómputo en
`europe-west1`. **La «unidad» ya está partida, y por un océano.** La pregunta
correcta no es si fusionarlos, es **dónde vive el par** — porque de esa distancia
depende que la comprobación *«¿esta tabla tiene política?»* sea un `JOIN` local o una
llamada de red **en el camino de toda lectura** (§7·q·3·④).

⇒ **La unidad es la BASE DE DATOS y la REGIÓN, no el esquema.** El catálogo y el
Index en el mismo Postgres, en la misma región que el cómputo, en **esquemas
separados**.

### ② «¿Es Index el que se proyecta a la retícula de Gravitino?» → **DEPENDE DE UNA SOLA DECISIÓN**

Y no son dos preguntas, son dos ramas de la misma:

```
RAMA A · LA CARA SIGUE DELANTE          (lo de hoy, con Lakekeeper detrás)
   motor ─▶ /api/iceberg (autoriza) ─▶ Gravitino IRC ─▶ R2
   · Index es la ÚNICA retícula · NO se proyecta NADA · la autorización de
     Gravitino se queda APAGADA, igual que la de Lakekeeper hoy
   · ⛔ y el Spark Connector NO se puede usar (③)

RAMA B · GRAVITINO APLICA
   motor ─▶ Gravitino (autoriza con SU retícula) ─▶ R2
   · hay que PROYECTAR Index ─▶ retícula de Gravitino (como él proyecta a Ranger)
   · ⭐ se gana que `/plan` autorice de verdad, y el Spark Connector
   · ⛔ se gana también un segundo sitio con estado de autorización
```

> **Recomendación: entrar por A y diseñar para B.** A es un cambio de pieza detrás de
> una puerta que no se mueve —el riesgo está acotado y la migración es contenida—.
> B es el destino, porque es lo que hace que `/plan` valga para algo… **y por eso el
> día que se proyecte, la proyección tiene que ser DERIVADA de Index, no una segunda
> declaración.** Exactamente el movimiento de F·2·0, con otro destino.

### ③ El **Gravitino Spark Connector** — y por qué hoy sería un RETROCESO

**Medido en su documentación:**

```
spark.plugins                = org.apache.gravitino.spark.connector.plugin.GravitinoSparkPlugin
spark.sql.gravitino.uri      = http://<servidor Gravitino>:8090     ← el servidor COMPLETO
spark.sql.gravitino.metalake = <metalake>                            ← concepto del servidor
spark.sql.gravitino.enableIcebergSupport = true
```

⇒ ⛔ **NO funciona con el IRC standalone** (puerto 9001): exige el **servidor
Gravitino completo** y su API de metalake. G·1 **no** lo habilita, y eso está bien.

**Y lo que de verdad importa, que es lo que el owner intuía: sí cambia el modelo de
lectura y escritura, y hoy en la dirección equivocada.**

| | Hoy (catálogo REST detrás de la cara) | Con el Spark Connector |
|---|---|---|
| Quién configura el catálogo en Spark | **Nosotros**, apuntando a la cara | **Gravitino**, que le entrega hasta las propiedades de storage |
| Por dónde pasa la lectura | ⭐ **Por la cara, que autoriza** | **Directo a Gravitino** |
| Quién aplica | Index | La retícula de Gravitino |

> ⛔⛔ **El connector PUENTEA la cara.** Y la cara es donde vive toda nuestra
> gobernanza — su propio módulo lo dice: *«no cierra la red; si los motores pueden
> apuntar al catálogo directamente, esto no aplica nada»*.
>
> ⇒ **El Spark Connector no es una mejora que se activa: es la RAMA B entera.** Sólo
> es adoptable cuando la retícula esté proyectada dentro de Gravitino. Antes de eso,
> encenderlo sería quitar el punto de aplicación a cambio de comodidad.

⭐ **Y lo que sí gana cuando llegue:** federación real en Spark —Hive, JDBC, Paimon,
Glue y Iceberg **bajo un `USE catalog`**—, que es el diagrama de ETL del owner y el
sustrato de Carbon Flows. Sus operaciones cubren `INSERT/OVERWRITE`, `MERGE INTO`,
`DELETE`, `UPDATE`, `CALL` y *time travel*. ⚠️ **No** cubre vistas, tablas de
metadata Iceberg, ni `CREATE OR REPLACE` atómico — tres cosas que hoy sí usamos.

---

## 8·sexies · ⭐⭐ QUÉ HACE LAKEKEEPER HOY — el inventario de lo que se retira

| Papel | ¿Lo usamos? | Al migrar |
|---|---|---|
| ⭐⭐⭐ **El catálogo de registro** (nombre → puntero de metadata) | **SÍ, es el núcleo** | Lo asume Gravitino |
| ⭐⭐⭐ **El CAS del commit** — *donde vive la atomicidad* | **SÍ.** Invariante nº4: *«Index nunca serializa escrituras; el CAS es suyo»* | Lo asume el backend JDBC de Gravitino |
| Los endpoints de la spec REST | SÍ | **Idénticos** — es estándar |
| **Warehouses** (9, uno por inquilino) | SÍ | ⚠️ Concepto propio: en Gravitino son *catálogos* del metalake. **Hay que traducir** |
| OIDC con Keycloak | SÍ | Hay que rehacerlo |
| `POST /transactions/commit` | Declarado, **sin estrenar** | Se pierde/gana según lo declare Gravitino `[medir]` |
| Protección de borrado | Sí, pasiva | Comprobar equivalente |
| **OpenFGA / OPA / Cedar** | ⛔ **NO** — inerte, de Trino, e inexistente en el OSS | **No se retira nada: no estaba encendido** |
| `/management/v1/warehouse` | Sólo la ruta de warehouses dedicados, **que no usa nadie** | Único acoplamiento de API |

⭐ **Y migrar no mueve datos:** las tablas son punteros a metadata en R2 y la spec
tiene `POST …/namespaces/{ns}/register`. Es **un bucle de re-registro**.

---

## 8·septies · ⭐⭐⭐ EL PLANO DE ESCRITURA, VISTO DESDE ARRIBA

`escrituras-sustrato-debilidades.md` se escribió **antes** de saber que íbamos a
absorber Gravitino. Releído desde aquí, **seis de sus siete debilidades no cambian —
y la séptima se puede cerrar de raíz.**

| | Debilidad | ¿La toca Gravitino? |
|---|---|---|
| 4·1 | Una escritura toca **una** tabla | ⛔ **No.** El commit multi-tabla es de la spec, no del producto |
| 4·2 | Sin reintento ante conflicto | ⛔ **No.** Iceberg es optimista: reintentar es del **cliente** |
| 4·3 | Sin nivel de aislamiento declarado | ⛔ **No** |
| ⭐⭐ **4·4** | **Fallo parcial con reconciliación MANUAL** (`ControlPlaneUnrecordedError`) | 🏁 **SÍ — Y ES LA GRANDE** |
| 4·5 | Una sentencia por ejecución | ⛔ **No.** Es nuestro ejecutor |
| 4·6 | El verbo, por la primera palabra del texto | ⛔ **No.** Es nuestro parser |
| 4·7 | Guardianes con condición caducada | ⛔ **No.** Es disciplina nuestra |

### ⭐⭐⭐ Por qué 4·4 es exactamente la intuición de «una sola unidad»

El agujero de 4·4 existe **porque el commit y su asiento viven en dos sistemas**: el
catálogo commitea en su base, e Index anota en la suya. Entre las dos hay una
ventana, y cuando falla ahí, alguien reconcilia **a mano**.

```
HOY      catálogo (su PG) ──✂── Index (nuestro PG)     ⇒ ventana ⇒ reconciliación manual
DESTINO  catálogo (esquema A) ── Index (esquema B) en el MISMO Postgres
         ⇒ el commit y su asiento pueden caber en UNA transacción
```

> ⭐⭐ **«Una sola unidad» no era una preferencia de despliegue: era la única forma de
> cerrar 4·4 sin inventar un protocolo de dos fases.**

⚠️ **Con dos condiciones que hay que decir enteras:** ① el backend del catálogo tiene
que ser **nuestro** Postgres (no SQLite ni una base ajena) y ② **en la misma región
que el cómputo** — hoy no se cumple ninguna de las dos. Y ③ escribir en las tablas
del catálogo dentro de nuestra transacción **es acoplarse a su esquema interno**, así
que el asiento se hace **alrededor**, no dentro: misma conexión, misma transacción,
tablas distintas.

⇒ **El orden se reordena solo:** el paso siguiente no es «pasar tablas a Gravitino»,
es **decidir dónde vive su base**. De esa decisión cuelgan la latencia de toda
lectura y la única debilidad de escritura que la absorción puede cerrar.

---

## 9 · Fuentes

- **Unity Catalog / ABAC (GA mayo 2026):**
  [conceptos núcleo de ABAC](https://docs.databricks.com/aws/en/data-governance/unity-catalog/abac/core-concepts) ·
  [ABAC en UC](https://docs.databricks.com/gcp/en/data-governance/unity-catalog/abac/) ·
  [anuncio de GA](https://www.databricks.com/blog/abac-row-filtering-and-column-masking-policies-governed-tags-and-data-classification-are-now) ·
  [cuándo ABAC vs filtros de tabla](https://learn.microsoft.com/en-us/azure/databricks/data-governance/unity-catalog/abac/abac-vs-rls-cm) ·
  [escalar gobernanza con ABAC](https://www.databricks.com/blog/how-scale-data-governance-attribute-based-access-control-unity-catalog)
- **Iceberg · scan planning en servidor:**
  [scan planning en el REST catalog](https://medium.com/data-engineering-with-dremio/iceberg-rest-catalog-overview-7-scan-planning-4b4bf2a46e4d) ·
  [Iceberg 1.11.0, novedades](https://lakeops.dev/blog/apache-iceberg-1-11-whats-new) ·
  [estado de los catálogos Iceberg, junio 2026](https://dev.to/alexmercedcoder/the-state-of-apache-iceberg-catalogs-in-june-2026-265e) ·
  [soporte de cliente en iceberg-go](https://github.com/apache/iceberg-go/issues/1178)
- **Apache Gravitino:** [resumen 2025 y hoja de ruta](https://gravitino.apache.org/blog/2025-summary/) · [repo](https://github.com/apache/gravitino)
- **Apache Polaris:** [el estado en julio 2026 — «la capa de gobernanza del lakehouse abierto»](https://dev.to/alexmercedcoder/the-state-of-apache-polaris-in-july-2026-from-incubating-catalog-to-the-governance-layer-of-the-1n3h) ·
  [policy store](https://polaris.apache.org/releases/1.0.0/policy/) ·
  [Polaris 1.3.0](https://www.dremio.com/blog/the-release-of-apache-polaris-1-3-0-incubating-improvements-to-catalog-federation-handling-non-apache-iceberg-datasets-and-more/)
- **ODCS / Bitol:** [ODCS v3.1.0](https://bitol-io.github.io/open-data-contract-standard/v3.1.0/home/) · [anuncio de v3.1.0](https://bitol.io/bitol-announces-odcs-v3-1-0-stronger-smarter-and-stricter/)
- **AWS Lake Formation:** [control de acceso por etiquetas](https://docs.aws.amazon.com/lake-formation/latest/dg/TBAC-overview.html) ·
  [grano fino a escala](https://aws.amazon.com/blogs/big-data/scaling-fine-grained-access-control-for-enterprise-lakehouse-using-sagemaker-unified-studio-and-aws-lake-formation/)
- **El panorama:** [Snowflake Horizon vs Open Catalog](https://www.selectstar.com/resources/snowflake-horizon-catalog-vs-open-catalog) ·
  [UC vs Snowflake Horizon](https://www.celestinfo.com/unity-catalog-vs-snowflake-governance.html)
- **Nuestro:** [`plano-gobernado-approach.md`](plano-gobernado-approach.md) · [`sustrato-07.md`](sustrato-07.md) · `lib/governance/privilege.ts` · `lib/governance/catalog-authz.ts` · `lib/governance/membership-grants.ts`
