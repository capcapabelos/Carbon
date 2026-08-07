# ⭐ VIRAJE — Trino-first: el punto de aplicación baja al catálogo

> **Cambio de rumbo OFICIAL, 2026-08-06.** Este documento tiene más autoridad que los
> approaches que contradice. Donde otro doc diga lo contrario, manda éste, y la
> discrepancia se corrige allí.
>
> **Se escribe el día que F1 cerró** — Trino 470 sirviendo sobre GKE, cinco gates verdes.
> No antes: un viraje que se decide sin el motor delante es una opinión.
>
> ---
>
> ## La frase
>
> > **Casi todo el sustrato de Carbon se construyó sin saber que íbamos a adoptar un
> > motor distribuido gobernado. Ahora lo tenemos. Adaptar Trino a esa arquitectura
> > sería conservar la razón de ser de piezas que Trino hace obsoletas — y pagar su
> > mantenimiento para siempre.**
>
> **La dirección: se adopta Trino como lo dicta el estándar de la industria, y lo que
> exista para suplir su ausencia se retira.** No al revés.
>
> ⚠️ **Y la disciplina que este viraje se impone a sí mismo:** *«lo que sobra»* NO es
> *«lo que está inerte»*. Son tres categorías distintas (§3, §4, §5) y confundirlas es
> el error simétrico al que este documento corrige. Hay piezas inertes que Trino vuelve
> **más** necesarias.

---

## 1 · La evidencia — medida el 2026-08-06, no argumentada

Todo esto sale del código y del control-plane vivos. Es lo que sostiene el viraje; sin
esto sería entusiasmo.

| # | Pieza | Estado **medido** |
|---|---|---|
| 1 | **Warehouses por inquilino** (P1/P2) | **8 activos** (4 `prod`, 4 `test`), con `key-prefix` aislado — **y VACÍOS**: los **92** datasets nativos viven todos en el warehouse **compartido** (`main.default` 78 · `main.test` 14), de **un solo** workspace |
| 2 | **Cara Iceberg REST de Index** (`/api/iceberg`) | **INERTE** — sin `ENABLE_INDEX_REST_CATALOG` devuelve **404** |
| 3 | **N·1 · namespace opaco** | **implementado y APAGADO** (faltan las dos env-vars) |
| 4 | **Adaptador Trino** · **Adaptador Karma** | **`available: false`** los dos |
| 5 | **Karma** (motor SQL propio, repo aparte) | **5.104 líneas de Rust**, 18 commits, **sin cablear a nada** |
| 6 | **`equivalence.ts` + `feature-probes.ts`** | comparador cross-engine completo… con **`features: []` sin derivar en los 4 motores**. Nunca llegó a decidir nada |
| 7 | **Index · gobernanza** | **7 piezas declaradas y NO aplicadas**; `catalog_grants` y `schema_grants` **no existen** — las tres pestañas *Permissions* son stubs *«Coming soon»* |
| 8 | **Index · procedencia** | **0 de 101** datasets con procedencia. El propio doc: *«la frase que justifica el pilar … en los datos es 0/3»* |
| 9 | **Index · escritura** | **194 puntos de acceso** a `datasets`. Una puerta de lectura, **ninguna** de escritura |
| 10 | **Index · linaje** | **cinco almacenes desconectados**, no una pieza |

> ### Lo que esta tabla dice, y es incómodo
>
> **Filas 2-6: se construyó mucha maquinaria que nunca se encendió.** No porque estuviera
> mal hecha —está bien hecha y bien razonada— sino porque **resolvía problemas que
> existían por no tener un motor distribuido gobernado**. El comparador cross-engine
> existe porque había que garantizar que N motores dijeran lo mismo; Karma existe porque
> hacía falta un motor que escalara; la capa-3 existe porque había que elegir entre
> ellos. **Trino resuelve los tres de una vez, y lleva una década haciéndolo en Netflix,
> Lyft y Expedia.**
>
> **Filas 7-10: la gobernanza está declarada y no aplicada.** Y aquí el viraje va en la
> dirección **contraria** a retirar: hasta hoy el único consumidor era Junction —código
> nuestro, que ve lo que le damos—, así que *«sabe quién debería ver qué y no lo impide»*
> era deuda tolerable. **Con un motor SQL abierto a clientes JDBC que no pasan por
> Junction, eso deja de ser deuda y pasa a ser un agujero.**
>
> **Fila 1 es la más elocuente de todas: el modelo de tenencia correcto ya está
> construido, provisionado y activo — y no tiene ni una tabla dentro.** No es que haya
> que inventarlo: hay que **usarlo**, y ésta es la última ventana en la que mudarse
> cuesta 92 tablas y un inquilino.

---

## 2 · El principio que cambia

**Antes** — el punto de aplicación era la aplicación:

```
    superficies ──▶ JUNCTION (la puerta única, dice sí o no) ──▶ motores ciegos ──▶ datos
```

**Ahora** — el punto de aplicación es el catálogo, y el motor lo ejecuta:

```
    superficies ─┐
    BI · JDBC ───┼──▶ TRINO ──▶ cara Iceberg REST (Index decide) ──▶ Lakekeeper ──▶ R2
    notebooks ───┘      │                                              ▲
    Junction ───────────┘        OPA aplica row-filters/masks ─────────┘
                                 con las políticas que da INDEX
```

> ### La frase del viraje, y hay que entenderla bien porque parece lo contrario de lo que es
>
> > **Index deja de intentar ser el motor de aplicación y pasa a ser la FUENTE DE
> > POLÍTICA que el motor aplica.**
>
> Esto **no degrada** a Index: lo asciende. Hoy Index declara políticas que nadie ejecuta
> (fila 7). Un motor con OPA **sí** las ejecuta — row filters y column masks por fila,
> que Junction **no puede precalcular** porque dependen del dato. ⇒ Index gana un brazo
> ejecutor que nunca tuvo.
>
> Y es exactamente el modelo de Unity Catalog y Polaris: **el catálogo decide, el motor
> aplica.** Lo que se retira no es la gobernanza — es **la pretensión de aplicarla desde
> la capa de aplicación**, que es la que nunca llegó a funcionar.

---

## 3 · Lo que SALE — porque Trino lo hace, y mejor

Cuatro piezas. Ninguna se retira hoy: se retiran **cuando su sustituto de Trino esté
sirviendo tráfico**, con la fase que lo autoriza indicada.

| | Pieza | Qué la sustituye | Retirar en |
|---|---|---|---|
| **S1** | **El comparador cross-engine como CAPA** (`equivalence.ts`, `feature-probes.ts`, el «tercer brazo») | **Conformidad medida contra UN dialecto.** La industria estandariza un dialecto y mide conformidad; no mantiene una lista blanca cruzada entre motores para siempre | **F7** — sobrevive como instrumento de **transición** (comparar DuckDB↔Trino durante la migración) y se retira cuando esa migración acabe |
| **S2** | **La «capa-3 que seleccionará el motor»** | **Trino Gateway**: routing por reglas, salud, blue/green, historial. Nació en Lyft como Presto Gateway | **F6** |
| **S3** | **Karma como MOTOR** (5.104 LOC de Rust, inerte) | El **escaneo distribuido de Trino** + las estadísticas del catálogo Iceberg (Puffin) | **decisión, no fase** — ver §8·3 |
| **S4** | **El shim de dialecto Spark del SQL Editor** | El dialecto ANSI de Trino, y su parser | **F7** |

> **S1 merece un párrafo, porque es el más contraintuitivo.** El comparador está bien
> construido: veredicto ternario, normalización, núcleo puro y testeado. **Y `features[]`
> sigue vacío en los cuatro motores** — nunca llegó a decidir el enrutado de una sola
> query. Es la definición de una capa que resuelve un problema que dejó de existir:
> con un motor principal, *«¿coinciden los motores?»* deja de ser la pregunta y la
> pregunta pasa a ser *«¿es conforme nuestro SQL con el dialecto de Trino?»*.

---

## 4 · Lo que se REFUERZA — y por qué NO es lo mismo que «está inerte»

**Ésta es la sección que impide que el viraje se convierta en demolición.** Las tres
piezas de abajo están inertes o a medias, y **Trino las vuelve más necesarias**, no menos.

| | Pieza | Por qué NO sale |
|---|---|---|
| **R1** | **Index** (el pilar 3) | **Trino no trae gobernanza.** OPA es el mecanismo de *aplicación*; las **políticas, el linaje, la calidad, la procedencia, la ontología y los Pods** tienen que salir de algún sitio, y ese sitio es Index. Un Trino sin Index es un motor sin gobierno. ⇒ **I·2 (puerta de escritura) e I·4 (aplicar o degradar) suben de prioridad**: dejan de ser higiene y pasan a ser prerrequisito de F4 |
| **R2** | **La cara `/api/iceberg`** | Con Trino es **el único** punto donde se gobierna a un motor que no pasa por Junction. Está inerte ⇒ **hay que encenderla y terminarla**, no retirarla. Es literalmente el invariante 5 de `index-frontier` cobrado: *«Index puede ser el punto único porque habla Iceberg REST»* |
| **R3** | **Warehouse por inquilino** (P1/P2/`tenant_warehouses`) | Es **exactamente** lo que Trino consume como catálogo, y es SOTA: el patrón *pool* de AWS y las *external locations* de Databricks. **No hay nada que deshacer** — lo que falta es **P5: meter los datos dentro** (fila 1 de §1) |

> **R3 es la corrección más importante de este documento a su propia tesis.** Es tentador
> leer *«el sustrato se hizo sin saber lo de Trino»* como *«el modelo de tenencia también
> hay que rehacerlo»*. **Falso, y medido:** `inquilino = warehouse = catálogo` es lo que
> hacen Databricks y AWS, es lo que Trino consume sin traducción, y ya está activo en 8
> organizaciones. **Se conserva entero.**

---

## 5 · Lo que se REHACE — diseñado para un mundo sin Trino

| | Pieza | Qué cambia |
|---|---|---|
| **H1** | **La forma del namespace opaco de N·1** (`{env}.w_{workspace}`) | Se diseñó cuando **entorno e inquilino no tenían dónde vivir**. P1 les dio un sitio mejor: el **warehouse** (`carbon-<env>-w-<ws>`). Encender N·1 tal cual pondría el inquilino **DOS VECES** y reintroduciría el anidamiento que Trino no quiere. ⇒ **namespace PLANO**, un solo nivel, expresando el único eje que queda libre: el **schema** de Index |
| **H2** | **Junction como «la puerta única»** | Deja de serlo — los clientes JDBC entran por Trino. **No desaparece**: pasa a ser (a) **cliente privilegiado** y (b) **la puerta de ESCRITURA**, que sigue siendo única y donde el CAS de Lakekeeper sigue mandando |
| **H3** | **Carbon SQL (M0-M6)** | Todo el pilar descansa en *«parser y ejecutor son el mismo binario»* (DuckDB). Con Trino el binario es otro ⇒ el pin de extensiones, la estrictez ANSI, `errors_as_json` y los namespaces anidados **se vuelven a levantar contra el dialecto de Trino** |
| **H4** | **El motor «ciego»** (`QueryRequest` cerrado, rebanada pre-autorizada) | Es una abstracción **con forma de DuckDB**: sirve cuando el motor no tiene capa de autorización. **Trino sí la tiene, y mejor** — y los row filters **no se pueden precalcular en Node** porque dependen de la fila |

> **H1, dicho como coordenada final** — y es el modelo isomorfo a Unity Catalog, tres
> niveles y ni un punto:
>
> ```
>   Trino catalog   ←→   warehouse Lakekeeper   ←→   carbon-<env>-w-<ws>   ✅ ya existe
>   Trino schema    ←→   namespace (1 nivel)    ←→   s_<schema_id>          ⬅ H1
>   Trino table     ←→   tabla                  ←→   ds_<uuid>              ✅ ya opaco
> ```
>
> Con esto mueren de golpe **la ambigüedad del punto**, la necesidad de
> `nested-namespace-enabled`, y el filtro de `listNamespaces` que hoy hace que
> **producción vea desarrollo**.

---

## 6 · Los dos riesgos de este viraje — la autocrítica que se le debe a sí mismo

Un cambio de rumbo que no dice cómo puede salir mal es una consigna.

### ⚠️ R·1 · Confundir §4 con §3 — retirar gobernanza creyendo que Trino la trae

**Trino no tiene linaje, ni calidad, ni ontología, ni procedencia, ni Pods.** Ninguno de
los catálogos del ecosistema los tiene al nivel que la tesis de plataforma exige — el
producto es *conocimiento consumible por agentes*, no el lakehouse. Si se desmonta Index
confiando en que Trino+OPA lo cubre, **se pierde exactamente aquello por lo que existe
Carbon**, y se gana un Trino más que no diferencia de nadie.

**El test:** antes de retirar una pieza, preguntar *«¿qué componente de Trino hace esto?»*
y **nombrarlo**. Si la respuesta es *«OPA, supongo»* o *«el catálogo, de algún modo»*, la
pieza no sale.

### ⚠️ R·2 · Vender como dos capas lo que es una — [trino#27917](https://github.com/trinodb/trino/issues/27917)

**Trino NO propaga la identidad del usuario final al catálogo.** Se autentica con un
usuario técnico y es **el motor** quien aplica los permisos (*compute enforces
permissions*). El bug está **abierto**.

⇒ *«La gobernanza baja al catálogo»* es cierto y significa **una capa buena**, no dos.
Hoy hay una capa a medias en la aplicación; mañana habrá una capa buena en el motor.
**Es una mejora clara, y no es aislamiento criptográfico.** Decir lo contrario sería
justo el error que este repo lleva corrigiendo desde el principio.

> **Corolario operativo:** el aislamiento **duro** entre organizaciones grandes se compra
> con **cluster por inquilino** (la respuesta de Starburst Galaxy), no con configuración.
> Eso es F6, y hay que presupuestarlo como tal.

---

## 7 · Qué cambia en el roadmap, en concreto

| Fase | Antes | Ahora |
|---|---|---|
| **F2** | conectar el catálogo | **conectar al warehouse del INQUILINO, no al compartido** — es el momento de cobrar R3, y P5 entra aquí |
| **F3** | OIDC + JWT | igual |
| **F4** | OPA | **sube de importancia: es donde Index cobra su brazo ejecutor.** Y arrastra **I·2 + I·4** como prerrequisitos — sin políticas que aplicar, OPA no tiene qué hacer |
| **F5** | FTE + autoescalado | igual (y desbloquea el 80 % del ahorro) |
| **F6** | Gateway | **+ cluster por inquilino** como producto de aislamiento duro (R·2) |
| **F7** | el adaptador deja de ser inerte | **+ retirada de S1 y S4** |
| — | **N·1** encender el namespace opaco | **REDISEÑADO (H1): plano, `s_<schema_id>`** |
| — | **Karma** | **DECISIÓN PENDIENTE (§8·3)**, no una fase |

---

## 8 · Las decisiones — ✅ **RATIFICADAS por el owner el 2026-08-06**

> **La formulación que el owner fijó, y es la que manda sobre el título de §3:**
>
> > *«El término no es tanto **suprimir** sino **reformular, matizar y REFORZAR** el
> > sustrato existente — y deshacerse de ciertas cosas legacy.»*
>
> Es una corrección importante al tono: este viraje **no es una demolición**. Tres de las
> piezas grandes se refuerzan (§4) y sólo una lista corta y nombrada sale (§3).

| | Decisión | Estado |
|---|---|---|
| **1** | **Se ratifica el viraje**: el punto de aplicación baja al catálogo; Index pasa de *aplicar* a *ser la fuente de política* | ✅ **RATIFICADO** |
| **2** | **Se REFUERZAN** los tres de §4: **Index** (software propietario), **la cara** `/api/iceberg`, y el **warehouse por inquilino** | ✅ **RATIFICADO** |
| **3** | **Se REHACE** la forma de N·1 → namespace **plano `s_<schema_id>`** (H1). Va junto con P5, y es la última ventana barata | ✅ **RATIFICADO** |
| **4** | **Sale** todo lo de §3: comparador cross-engine, capa-3 selectora, shim de dialecto Spark, Karma como motor | ✅ **RATIFICADO** — con la cautela de §3: cada uno se retira **cuando su sustituto sirva tráfico**, no antes |
| **5** | **Aislamiento y coste** | ✅ **RESUELTO — y no era el dilema que parecía.** Ver [trino-aislamiento-escalera.md](trino-aislamiento-escalera.md) |

### La 5, en tres líneas, porque cambia el encuadre

*«Cluster por inquilino»* y *«coste por inquilino»* **no son lo mismo**, y por dos razones
medidas:

- **N `TrinoCluster` caben en UN cluster de Kubernetes** ⇒ el cargo de gestión (63 €/mes)
  se paga **una vez para toda la plataforma**, no por inquilino. Era el sumando que hacía
  parecer prohibitivo el dedicado.
- **Un cluster suspendido cuesta ~0 €** y así lo vende Galaxy — que da cluster dedicado
  *incluso en su plan gratuito*, apagándolo a 1-5 min de inactividad. **La fricción del
  free plan no se paga en dinero: se paga en arranque en frío.**

Y aparece el mecanismo que faltaba en la conversación: **Resource Groups**, nativo de
Trino, coste de infra **cero**, con **plantillas por `${USER}`** y **configuración en
PostgreSQL recargada cada segundo sin reiniciar** — o sea, **dar de alta un inquilino con
su cuota es un `INSERT` en Index**. Es este mismo viraje aplicado literalmente: *Index es
la fuente de política, el motor la aplica.*

⇒ **Escalera de cuatro escalones, que es a la vez la escalera de precios:**
E1 pool compartido + Resource Groups (**Free**, ~0,5-2,6 €/mes por inquilino) ·
E2 clusters por perfil (**Pro**) · E3 dedicado **suspendible** (**Business**, ~8-30 €/mes
reales) · E4 dedicado caliente (**Enterprise**, ~195 €/mes).

⚠️ **Con su límite dicho:** Resource Groups **no** garantiza aislamiento frente a un
vecino ruidoso — [trino#28373](https://github.com/trinodb/trino/issues/28373) (abierto):
no limita *drivers*, así que un grupo puede saturar los task slots del cluster. Por eso
E3/E4 existen, y no son sólo un argumento comercial.

### Lo que sigue abierto

**⭐ Karma.** La retirada está ratificada en principio, pero *cuándo* no: son 5.104 líneas
de Rust. **Recomendación: congelar ahora, decidir en F7** con el comparador delante —
retirarlo hoy sería tan apresurado como seguir invirtiendo en él hoy.

---

*Este documento manda sobre: [trino-substrate-approach.md](trino-substrate-approach.md) ·
[junction.md](junction.md) §0 y §159 · [index-frontier.md](index-frontier.md) §5 (la forma
de N·1) · [f2-catalog-substrate-approach.md](f2-catalog-substrate-approach.md).
Se ejecuta por: [../runbooks/trino-absorcion.md](../runbooks/trino-absorcion.md).*
