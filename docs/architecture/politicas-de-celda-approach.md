# Políticas de celda, definidas por el cliente — approach

> **Fecha: 2026-08-12.** Qué hace falta para que **el cliente** defina sus roles y sus
> políticas —hasta el nivel de **celda**— sobre sus propios activos, **desde la
> ingesta**.
>
> **Regla de la casa: cada hecho lleva el comando que lo demuestra.** Lo que no lo lleva
> va marcado como pendiente u opinión.
>
> Manda [`sustrato-06.md`](sustrato-06.md) donde discrepen. Se relaciona con
> [`parser-al-motor-spec.md`](parser-al-motor-spec.md) (los verbos son el MEDIO, no el
> objetivo) y con [`errores-gobernados-approach.md`](errores-gobernados-approach.md)
> (la forma de un error es una decisión de autorización).

---

## 1 · Dónde estamos, sin tapujos

| Lo que hace falta | Estado real | Evidencia |
|---|---|---|
| **El cliente define ROLES** en su organización | ⛔ **No existe.** Los roles son de Clerk (owner/member), no del cliente | — |
| **El cliente define POLÍTICAS** | ⛔ **No existe superficie.** La retícula es nuestra y se administra a mano | — |
| **Nivel de CELDA** (fila y columna) | ⛔ **No existe, y no es un olvido**: Iceberg no lo da (§2) | `sustrato-06` §3 |
| **Sobre SUS activos** | 🟡 A medias: `securable_kind`/`securable_id` ya modela el objeto | `principal_grants` |
| **Para sujetos de usuario** | ⛔ **368 de 368 grants son de SERVICIOS.** Cero de usuario | medido 2026-08-12 |
| **Desde la INGESTA** | ⛔ La ingesta escribe sin política ni etiquetas; la gobernanza se aplica al leer | — |
| El punto de aplicación por objeto | ✅ **Existe y funciona**: la cara autoriza por inquilino y tabla en cada petición | `CATALOG_OPS` |
| El plan del motor con objetos resueltos | ✅ **Hecho hoy** | P·0/P·1/P·3 |

**Traducción honesta:** tenemos **el suelo** (un punto de aplicación por objeto, y el
plan de la query resuelto) y **no tenemos el producto** (modelo de políticas del
cliente, superficie para definirlas, y aplicación a nivel de fila/columna).

---

## 2 · La pregunta incómoda — y no es la que parece

> *«¿Nos conviene migrar ahora, antes de tenerlo todo construido sobre Iceberg?»*

**La respuesta corta: la fricción NO es con Iceberg, y migrar no la quitaría.**

Iceberg **no aplica seguridad de fila ni de columna, y es deliberado**: la seguridad
pertenece al **catálogo y al motor**, no al formato de fichero. No es una carencia de
Iceberg — es la misma decisión en Delta, Hudi y cualquier formato abierto. Cambiar de
formato **no compra nada aquí**.

⇒ La fricción real es **dónde aplicamos**, y ahí sí tenemos un problema estructural:

> ⛔⛔ **Hoy vendamos credencial de almacenamiento (STS 900 s) para que el motor lea el
> Parquet directamente. Mientras eso siga así, cualquier política de fila es
> DECORATIVA:** quien tiene el fichero tiene todas las filas.

Esa es la pregunta incómoda de verdad, y no se resuelve migrando de formato: se
resuelve decidiendo **quién planifica el escaneo**.

---

## 3 · ⭐⭐⭐ El hallazgo que reordena el plan

**Iceberg 1.11 introdujo el *scan planning* en el servidor**, y es exactamente el
mecanismo que la industria ha elegido para esto:

> En vez de recorrer los manifiestos en local, el motor manda **un `POST …/plan`** al
> catálogo REST. El catálogo lee la metadata, **aplica los filtros de fila y las
> máscaras de columna que la política permita a ESE llamante**, y devuelve un plan que
> apunta **sólo a los datos autorizados**.

Con eso, **la política se aplica una vez, en el catálogo, y vale para todos los
motores** — cualquiera que implemente el cliente de scan planning de Iceberg 1.11
(Spark, y DuckDB cuando lo soporte) recibe las mismas políticas **sin runtime
propietario**. Unity Catalog ya lo expone así (ABAC cross-engine, en beta).

### ⭐ Y lo medido en nuestro cluster

```
/stackable/.ivy2.5.2/cache/org.apache.iceberg/iceberg-spark-runtime-4.1_2.13/jars/
        iceberg-spark-runtime-4.1_2.13-1.11.0.jar
```

**Ya corremos Iceberg 1.11.0.** El lado CLIENTE está puesto. Lo que falta es el lado
**servidor**: que Lakekeeper —o quien haga de cara— implemente `planTableScan` y evalúe
política al planificar.

⚠️ **No verificado**: si Lakekeeper implementa hoy el scan planning servidor. Es la
**primera medición** del plan (§7, F·0), y de su respuesta depende todo lo demás.

---

## 4 · Los conceptos clave que hay que aprender

| Concepto | Qué es, y por qué nos afecta |
|---|---|
| **ABAC** (atributos) vs **RBAC** (roles) vs **ReBAC** (relaciones) | La política moderna **no se escribe sobre objetos uno a uno**: se escribe sobre **etiquetas**. «Enmascara toda columna etiquetada `PII` para quien no sea `data-steward`». Es lo que hace que N tablas nuevas no cuesten N políticas |
| **Etiquetas / clasificaciones** | El sustantivo sobre el que se escribe la política. Nacen **en la ingesta** (detección de PII, dominio, región) y son lo que hace posible «desde la ingesta» |
| **Row filter** y **column mask** como **objetos de primera clase** | No son un `WHERE` que alguien añade: son objetos del catálogo, versionados, con dueño y auditoría. Es la diferencia entre una política y una costumbre |
| **Server-side scan planning** | §3. El punto donde la política deja de depender del motor |
| **Credential vending vs enforcement** | La tensión de §2: vender credencial es rápido y **anula** la política de fila. No se pueden tener las dos sin decidir |
| **Policy as code** (OPA/Rego, Cedar) | La política como artefacto versionado y evaluable, no como filas en una tabla. ⚠️ Ya hay una decisión previa nuestra por **Cedar**, sin activar (`scripts/governance/check-cedar.ts`) |
| **Data contracts** (ODCS) | El sitio donde viven **definiciones, validaciones y guardarraíles** de un activo — incluido «esto es PII y sólo estos roles lo ven». Es el eslabón «desde la ingesta» |
| **Purpose-based access** | Autorizar por PROPÓSITO, no sólo por identidad. Nuestro `Principal` ya tiene un campo `purpose` sin usar |

---

## 5 · Qué hay ya construido y publicado que podamos usar

| Pieza | Qué aporta | Estado para nosotros |
|---|---|---|
| ⭐ **Unity Catalog OSS** (Apache 2.0, LF AI & Data) | **El modelo de referencia publicado**: row filters, column masks y **ABAC por etiquetas**, sobre Iceberg/Delta/Hudi. Es el vocabulario que conviene copiar aunque no usemos el producto | leer el modelo · decidir si adoptamos el producto |
| **Apache Polaris** · **Apache Gravitino** | Catálogos REST de Iceberg con privilegios granulares. Polaris ofrece el juego más fino; Gravitino va detrás y añade catálogo de modelos | alternativas a Lakekeeper, no complementos |
| ⭐ **La propia spec REST de Iceberg** (`planTableScan`) | **El estándar**, no el producto de nadie. Si aplicamos ahí, cualquier motor conforme hereda la política | 1.11 ya en nuestro cluster |
| **OpenFGA** | ReBAC. Ya desplegado, autorizando a Lakekeeper | inerte en nuestra app |
| **Cedar** / **OPA-Rego** | Lenguaje de política. Cedar ya evaluado aquí | decidido y sin activar |
| ⭐ **OpenMetadata** | **Clasificación y etiquetas desde la ingesta**, glosario, contratos de datos. Es la pieza «desde la ingesta» | VM propia ya levantada |
| **ODCS / Bitol** (Linux Foundation) | El estándar abierto de **contratos de datos**: propiedades con semántica de negocio **y atributos de gobernanza** (p. ej. exigir que un campo esté etiquetado PII y que sólo ciertos roles accedan) | adoptar el esquema, no reinventarlo |
| ~~Apache Ranger~~ | El patrón sí, el producto no — decidido y razonado | ver `parser-al-motor-spec.md` §8·bis |

⚠️ **Y la reserva honesta:** los estándares de **intercambio** de políticas siguen «en
trabajo» y la gobernanza continúa **fragmentada entre fabricantes**. ⇒ conviene copiar
el **modelo** de UC y aplicar sobre el **estándar de Iceberg**, pero no esperar a que
exista un formato de política interoperable: no lo hay todavía.

---

## 6 · ⚠️⚠️ Qué queda parcialmente OBSOLETO de nuestro paradigma

Esto es lo que pediste sin tapujos. Cinco piezas.

### 6·1 · ⛔ «No dependeremos de server-side scan planning»

Decidido el **2026-07-08** en [`openface-sota-lakekeeper.md`](openface-sota-lakekeeper.md),
con el motivo de que Karma planificaba en cliente. **Hoy esa decisión juega en contra**:
el scan planning servidor es *precisamente* el mecanismo con el que la industria aplica
políticas de celda entre motores. **Parcialmente obsoleta — hay que reabrirla.**

### 6·2 · ⛔⛔ El vendado de credencial directo

`warehouse-writer` RW · `duck-server` RO · STS 900 s. **Incompatible con política de
fila**: si el motor puede leer el Parquet, la política es decorativa. O el acceso al
objeto pasa a ser sólo a través del plan autorizado, o las políticas de celda son un
adorno. **No hay término medio, y es la decisión más cara del documento.**

### 6·3 · 🟡 «El cómputo es plural y desechable»

Sigue siendo cierto **sólo si la política se aplica en el catálogo**. Si se aplicara en
el motor, cada motor nuevo obligaría a reimplementar filtros y máscaras — y la
pluralidad pasaría de virtud a impuesto. ⇒ **§3 no es sólo una opción técnica: es lo que
mantiene viva nuestra tesis de cómputo plural.**

### 6·4 · 🟡 La retícula por SECURABLE, uno a uno

`principal_grants` concede sobre `securable_id`. El modelo maduro concede sobre
**etiquetas**. Con 92 datasets y creciendo, conceder objeto a objeto no escala ni es
administrable por el cliente. **La tabla no se tira — se le añade el eje de etiquetas.**

### 6·5 · 🟡 Karma como lector con índice propio

Si la planificación autorizada la hace el catálogo, **un motor que planifica en cliente
se salta la política**. Karma no queda descartado, pero pasa a estar **detrás** de la
puerta o fuera del camino de datos gobernados.

### ✅ Y lo que se REFUERZA

- **«La cintura estrecha es el catálogo, no un motor»** — sale reforzada: el catálogo
  pasa de guardar metadatos a **ser el punto de aplicación**.
- **OpenMetadata como SoT de metadata desde la ingesta** — encaja exactamente: es donde
  nacen las etiquetas sobre las que se escribe la política.
- **Todo lo construido hoy** (plan resuelto, puerta por objeto, verbos gobernados) es
  el prerrequisito, no un desvío.

---

## 7 · El plan — F·0 a F·6

| | Qué | Gate |
|---|---|---|
| **F·0** | ⭐ **¿Implementa Lakekeeper `planTableScan`?** Y si no, ¿está en su hoja de ruta? De la respuesta depende **si aplicamos en el catálogo o en el motor** | una sonda contra Lakekeeper · y leer su spec soportada |
| **F·1** | **La decisión del §6·2**, escrita: qué pasa con el vendado directo cuando hay política. Sin esto, lo demás es decorado | documento con las dos opciones y su coste medido |
| **F·2** | **El modelo de políticas**, copiando el vocabulario de UC: `tag`, `row_filter`, `column_mask`, `principal`, `role` — como objetos de Index con dueño y versión | esquema + tests · sin superficie todavía |
| **F·3** | **Las etiquetas nacen en la ingesta** (OpenMetadata): clasificación automática de PII y dominio, propagada a Index | un dataset ingerido llega con sus etiquetas puestas |
| **F·4** | **El aplicador**: filtro y máscara inyectados donde se decidió en F·0/F·1 | un usuario sin permiso ve **menos filas**, y no puede esquivarlo por otra puerta · **con control negativo** |
| **F·5** | **La superficie del cliente**: roles y políticas definidas por él, no por nosotros | un cliente crea un rol y una política sin que intervenga nadie |
| **F·6** | **OpenFGA de verdad**, cuando las relaciones superen a las filas | ver `errores-gobernados-approach.md` §7 |

⚠️ **F·0 y F·1 antes que cualquier línea de código.** Son dos preguntas, no dos
implementaciones — y las dos pueden invalidar el resto del plan.

---

## 8 · Los riesgos, sin maquillar

1. **Esto es producto nuevo, no una fase más.** Modelo, API y UI. Es el trabajo más
   grande que tiene el proyecto por delante, y compararlo con «añadir un verbo» sería
   engañarnos.
2. **La política de celda cuesta rendimiento.** Planificar en el servidor añade un salto
   y trabajo al catálogo, justo en el camino de toda lectura.
3. **Si Lakekeeper no lo implementa**, la alternativa es aplicar en el motor — y con
   ella vuelve el impuesto de §6·3, o hay que cambiar de catálogo. Ninguna es barata.
4. **Las etiquetas mal puestas son peores que no tenerlas**: una política que depende de
   una clasificación automática hereda sus falsos negativos. Toda clasificación
   automática necesita revisión humana antes de gobernar.
5. **El estándar de intercambio de políticas todavía no existe.** Lo que escribamos será
   nuestro durante un tiempo; conviene que el **modelo** sea el de UC para que migrar
   luego sea traducir, no rehacer.

---

## 9 · Fuentes

- [Securing Iceberg with row/column access control](https://iceberglakehouse.com/posts/iceberg-row-column-access-control/) ·
  [Governance of Apache Iceberg Tables](https://datalakehousehub.com/blog/2024-10-governing-apache-iceberg-tables/)
- [Apache Iceberg 1.11.0 — novedades](https://lakeops.dev/blog/apache-iceberg-1-11-whats-new) ·
  [Announcing Iceberg 1.11.0 (Google OSS)](https://opensource.googleblog.com/2026/05/announcing-apache-iceberg-1110.html) ·
  [Scan planning en el REST catalog](https://medium.com/data-engineering-with-dremio/iceberg-rest-catalog-overview-7-scan-planning-4b4bf2a46e4d) ·
  [Soporte en duckdb-iceberg (#977)](https://github.com/duckdb/duckdb-iceberg/issues/977)
- [Row filters and column masks — Databricks](https://docs.databricks.com/aws/en/data-governance/unity-catalog/filters-and-masks/) ·
  [Unity Catalog y la nueva era de Iceberg](https://www.databricks.com/blog/unity-catalog-and-next-era-apache-icebergtm)
- [Comparativa de catálogos](https://www.onehouse.ai/blog/comprehensive-data-catalog-comparison) ·
  [El estado de los catálogos Iceberg, junio 2026](https://dev.to/alexmercedcoder/the-state-of-apache-iceberg-catalogs-in-june-2026-265e)
- [Open Data Contract Standard (Bitol / LF AI & Data)](https://bitol-io.github.io/open-data-contract-standard/v3.0.1/home/) ·
  [Data contracts en OpenMetadata](https://docs.open-metadata.org/v1.12.x/how-to-guides/data-contracts/spec)
