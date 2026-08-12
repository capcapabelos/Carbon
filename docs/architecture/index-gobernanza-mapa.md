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

## 8 · Las preguntas abiertas que este mapa deja

| | Pregunta | Por qué importa |
|---|---|---|
| **1** | ⭐ ¿**Lakekeeper** es el catálogo definitivo, ahora que Gravitino planifica en servidor? | Decide si el aplicador de F·4 es un puente o un destino |
| **2** | ¿La etiqueta se ata al **workspace** (nuestra «cuenta») o al catálogo? | UC las hace de nivel cuenta. Elegir mal duplica la taxonomía por inquilino |
| **3** | ¿Las columnas **heredan** etiquetas de su tabla? | UC dice **NO**, deliberadamente. Copiarlo mal abre PII sin querer |
| **4** | ¿`agent` y `job` son principales de primera clase? | El vocabulario ya los admite y **no hay ni un sujeto**. Con agentes escribiendo, se nota el día 1 |
| **5** | ¿Dónde entra **OpenFGA**: decisor de esta retícula o del **traversing** del grafo? | Está desplegado e inerte. Si acaba siendo una segunda fuente de política, es el error del §3·3 otra vez |
| **6** | ¿El grant de `workspace` debe seguir alcanzando al dato? | Es nuestra única divergencia deliberada con UC (§3·6·5) |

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
