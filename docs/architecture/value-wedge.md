# La cuña — gravedad, alcance y el punto por el que dicen «toma mi dinero»

> **Sesión del owner, 2026-08-03.** Tres preguntas encadenadas: *¿necesitamos gravedad propia como Databricks y Snowflake, o el cross-estate nos exime? · ¿la propuesta de valor es el contexto unificado gobernado, o eso más una capa de sandboxing y ejecución real de agentes? · ¿dónde está el punto por el que Airbus, SEAT o Inditex dicen «toma mi dinero»?*
>
> Y la frase que ordena las tres, del propio owner: *«esto puede que no pase por construir absolutamente todo el pipeline desde el dato hasta la ejecución de la tarea, sino por acoplarse a un punto de dolor y explotarlo, y hacerlo como nadie.»*
>
> **Este documento quita alcance.** Es su función.

---

## 1 · La gravedad: no necesitas la suya, necesitas **otra**

La tensión es real y no se resuelve teniendo las dos: **gravedad de datos** = el dato entra y no sale (coste de cambio). **Cross-estate** = vas donde el dato está (sin coste de cambio… y sin atadura). Perseguir la gravedad de Snowflake es perseguir la única cosa que el cross-estate niega.

> **La salida no es elegir: es que existe un tercer tipo de gravedad, y es mejor para nosotros.**
>
> ### No necesitamos gravedad de DATOS. Necesitamos gravedad de CONTEXTO.

La de Databricks y Snowflake nace de **almacenamiento + cómputo**. Pero lo que impide a un cliente irse no es dónde están los bytes: es **dónde está el significado acumulado, curado y verificado**. Si Airbus lleva dieciocho meses con 400 Pods —con su linaje, sus políticas, sus veredictos de calidad y su bucle de feedback—, **ese activo es el coste de cambio**, viva el Parquet en el S3 de quien viva.

Y tiene tres propiedades que la gravedad de datos no tiene:

| | Gravedad de datos | **Gravedad de contexto** |
|---|---|---|
| Coste de adquirirla | ganar una migración de almacén | **empezar con un caso de uso** |
| Con el uso | no mejora — sólo crece | **compone**: el feedback la hace más lista ([norte §7](agentic-data-cloud.md)) |
| Frente al incumbente | pelea perdida | **él no puede tenerla cross-estate** ([pod-critique.md §2](pod-critique.md)) |

### Y el punto delicado: si el Pod es portable, ¿no se van?

Es la contradicción aparente entre *«unidades portables cross-system»* y *«foso»*. Se resuelve con una distinción que ya usa toda la industria abierta:

> **Se exporta la DEFINICIÓN. No se exporta la MÁQUINA que la mantiene cierta.**

Un Pod puede salir en formato abierto — su semántica, su forma, su contrato. Lo que no sale es lo que mantiene **vivas** su frescura, sus veredictos de calidad, su linaje y su política aplicada. Es el mismo modelo que hace que tus modelos dbt sean portables y su orquestación no, o que tus tablas Iceberg sean portables y la gobernanza de Databricks no.

**La portabilidad es un argumento de venta, no una fuga.** Quita el miedo al lock-in en la primera reunión — que es exactamente el miedo que el sector está empezando a nombrar como *lock-in semántico*.

---

## 2 · Entonces, ¿cuánta infraestructura hace falta de verdad?

La respuesta es **asimétrica**, y ya la fija el criterio de la tesis (*tanto plano de datos como haga falta para hidratar, gobernar y garantizar un Pod*):

| Pieza | ¿Hace falta? | Con qué masa |
|---|---|---|
| **Catálogo y gobernanza** (Index Catalog) | ✅ **Imprescindible** | Es **el producto**, no el soporte |
| **Almacenamiento** | 🟡 sólo para lo que **materializamos** | Los Pods hidratados y el dato que no tiene mejor sitio. **No para ser su almacén** |
| **Cómputo** | 🟡 el que hidrata y **verifica** | No el que responde sus consultas analíticas |
| **Ingesta** | 🟡 para lo que **debe** aterrizar | Cross-estate significa que mucho **no tiene que** aterrizar |

**Sí hace falta gravedad — pero de otro tipo y a una fracción de la masa.** El error sería confundir «necesito un catálogo, algo de almacenamiento y algo de cómputo» con «necesito ser Snowflake».

---

## 3 · Dónde va la propuesta de valor

La opción (b) del owner —*«todo esto **más** una capa de sandboxing, entornos y ejecución real de agentes sobre los ecosistemas»*— **hay que partirla en dos**, porque sus dos mitades no se parecen en nada.

### ✅ (a) El contexto unificado, gobernado, cross-estate, en forma de data product AI-ready

Es el núcleo. No se toca.

### ✅ (b·1) Agentes que se ejecutan **DENTRO** de la plataforma, fabricando Pods

**Y esto no es una extensión opcional: es necesario, y creo que es el segundo mejor movimiento del plan.**

El razonamiento es incómodo y directo: **el valor de una capa de Pods es su cobertura, y hoy la cobertura se hace a mano.** Si fabricar un Pod requiere a un ingeniero de datos leyendo esquemas, `time-to-Pod` se mide en días y la cobertura crece lineal con la plantilla del cliente. **Eso no es un producto revolucionario: es una consultora con software.**

Un agente que lee los esquemas, el linaje, el uso, el glosario y los perfiles, y **propone y fabrica Pods**, es lo que hace que la cobertura crezca sola. Ataca directamente la métrica que acabas de adoptar.

**Y es lo único de esta lista que sólo podemos hacer nosotros**, porque un agente que fabrica data products necesita exactamente lo que sólo nosotros tenemos: sustrato gobernado, trazable y con calidad verificada. Un agente fabricando data products sobre Snowflake va a ciegas en linaje y política.

**Además el radio de daño está contenido**: opera sobre nuestros objetos, bajo nuestra gobernanza, y con el JOP (`ratify`/`compensate`) que ya existe para deshacer.

### ❌ (b·2) Agentes que ejecutan tareas en los sistemas de **PRODUCCIÓN del cliente**

**Recomiendo no construirlo.** Tres razones, en orden de peso:

1. **Competirías en el terreno de quien posee el sistema de registro.** Microsoft (Copilot Studio / Power Platform), Salesforce (Agentforce), ServiceNow, UiPath. Todos ellos ya están dentro del sistema donde hay que actuar; nosotros llegaríamos desde fuera, con menos acceso y menos permisos.
2. **La responsabilidad es de otro orden.** Un agente que escribe en el ERP de Airbus es un acto regulado. Eso cambia el contrato, el seguro y el ciclo de venta — y lo cambia antes de que tengamos el primer cliente.
3. **Es superficie infinita**: una integración por sistema, para siempre.

> **La posición correcta, y es mejor que la que se descarta:**
> ### No competimos por el agente. Hacemos que cualquier agente sea mejor.
>
> Nosotros somos **el contexto y las garantías**; Copilot, Agentforce o el agente propio del cliente son **las manos**. La superficie es **MCP**, no una integración por sistema.

Eso además **amplía el comprador**: no sólo el equipo de datos, sino cualquiera que haya desplegado un agente y esté fallando porque el contexto es malo — que en 2026 son todos.

---

## 4 · ⭐ La cuña: el punto de dolor

La intuición del owner es correcta, y merece nombre propio. **El dolor no es «no tengo un lakehouse».** Nadie firma un cheque por eso. El dolor de 2026, medible y con presupuesto asignado, es:

> ### «Nuestros agentes dan respuestas que no podemos defender — y preparar el contexto para que acierten nos come meses.»

Tiene **dos mitades**, y las dos duelen en la misma reunión:

| | El dolor | Las horas tediosas que se ahorran |
|---|---|---|
| **Grounding** | el copiloto responde mal, o no responde, porque el contexto está disperso y a medias | **el modelo semántico se mantiene A MANO** — Snowflake y Databricks lo admiten: YAML escrito por personas. Y una tubería a medida por cada pregunta nueva |
| **Procedencia** | *«¿por qué ha dicho eso?»* — y nadie lo puede reconstruir | la investigación forense por incidente, y el expediente para auditoría / EU AI Act |

**La segunda mitad es la que abre el presupuesto.** Airbus, SEAT o Inditex tienen presupuesto de cumplimiento antes que presupuesto de eficiencia, y el cumplimiento se compra con evidencia. **Nuestro sobre de confianza** ([pod-critique.md §3·1](pod-critique.md)) es literalmente eso: cada respuesta trazable hasta dato gobernado, con la política que se aplicó y el veredicto de calidad que la respaldaba.

**La cuña, dicha como se vende:**

> *No sustituimos tu almacén. Conectamos tus fuentes —estén donde estén— y en semanas tu agente responde bien **y puedes demostrar por qué**.*

Sin migración, sobre un caso de uso, demostrable. Y cuando hay veinte Pods funcionando, la gravedad de contexto ya está puesta.

### El test para saber si la cuña es real

> **El cliente tiene que poder describir el antes y el después en una frase, sin usar las palabras «plataforma de datos».**

*«Antes, responder a esta pregunta con datos defendibles nos llevaba tres semanas y un ingeniero; ahora el agente la responde y adjunta de dónde sale.»* Eso se compra. *«Tenemos un lakehouse gobernado»* no.

### Una nota de foco sobre los compradores nombrados

**Microsoft y OpenAI no son el mismo comprador que Airbus, SEAT o Inditex** — los primeros comprarían una capa de grounding *detrás* de sus agentes (alianza de plataforma, ciclo largo, muy posterior); los segundos compran un caso de uso resuelto. **Apuntar a los dos a la vez es el síntoma clásico de falta de foco.** El perfil inicial es el segundo grupo: empresa grande, multi-sistema, regulada, con agentes ya desplegados y fallando.

---

## 5 · Qué recorta esta cuña — **corregido por el owner**

> 🔴 **La primera versión de esta sección estaba equivocada y hay que dejarlo escrito.** Decía que *«el pipeline builder, los dashboards, el ML studio, los notebooks y el mapa son un producto distinto»* y que competían con la cuña. La objeción del owner la tumba en una frase:
>
> **«¿Cómo pretendes llegar a ese estado del arte de contexto, desde datos sucios, sin pasar por sistemas de integración de datos? Si las compañías ya tuvieran los datos preparados cross-estate, no contratarían mis servicios.»**
>
> Es correcto. **El desorden ES el mercado.** La integración no es sobrecoste de plataforma: es la línea de fabricación del contexto, y por tanto **la materia prima del foso**. Aplicando el criterio de la tesis con rigor —*¿acorta `time-to-Pod` o aumenta la confianza de un Pod?*— **los pipelines lo pasan de largo**: son literalmente cómo un Pod llega a existir. Lo apliqué mal.

### La formulación correcta: la frontera pasa **por dentro** de cada superficie, no entre superficies

Es la misma regla que ya funcionó para el SQL ([sql-parity-frontier.md](sql-parity-frontier.md)), aplicada al resto. Cada superficie tiene un **modo que fabrica contexto** (dentro) y un **modo que compite por completitud de plataforma** (fuera):

| Superficie | ✅ Modo que fabrica contexto | ❌ Modo que compite por completitud |
|---|---|---|
| **Pipelines / integración** | limpiar, conformar, deduplicar, unir fuentes hasta la forma del Pod. **Núcleo, no periferia** | competir con Airflow/dbt en profundidad de orquestación, retries, DAGs arbitrarios |
| **Analítica y perfilado** | perfilar y **validar** para que un Pod pueda prometer calidad | ser el producto de BI del cliente |
| **Notebooks** | autorar hidrataciones y transformaciones difíciles | ser un entorno de ciencia de datos de propósito general |
| **ML** | atributos **derivados** de un Pod (un `churn_score` es contexto) | ser una plataforma de MLOps |
| **Dashboards / mapa** | *(poco)* visualizar la cobertura y la salud del contexto | superficie de consumo para analistas de negocio |

**Lo que se recorta no son superficies enteras: son los modos de la derecha.** Y el criterio para decidir en cada caso es el mismo que en el resto de la plataforma — *¿sirve a un Pod, o sirve a parecerse a Databricks?*

**Lo que la cuña sí exige y hoy está a medias:** el sobre de confianza (C1 ✅ + C2 + linaje + calidad), el `as-of`, el bucle de fabricación asistida (b·1), la superficie MCP y — si el cross-estate es promesa comercial — la federación.

### ⚠️ Y la cuña, tal y como el owner la enunció, **amplía el alcance**

> *«Cogemos tus datos de distintas fuentes — estructurados o no estructurados, streaming, on-prem — y consigue contexto limpio, portable, fiable, gobernable y trazable e2e, cross-estate, para agentes, LLMs o humanos.»*

Tres de esas palabras son territorio nuevo, y conviene no tragárselas sin decirlo:

| Alcance | Por qué importa | Qué cuesta |
|---|---|---|
| **No estructurado** | **Es exactamente donde Genie NO puede ir** (*structured-data only*, límite documentado). El hueco más grande que deja el incumbente | No son tablas Iceberg: son documentos, trozos, embeddings y un grafo. Capacidad nueva de verdad |
| **Streaming** | Frescura como garantía, no como promesa | Otro camino de ingesta |
| **On-prem** | Es donde vive el dato que **no puede** salir — y en Airbus o SEAT, es mucho | Cambia el modelo de despliegue |

**No caben las tres a la vez con este equipo.** La pregunta de secuencia —*¿qué clase de fuente primero?*— es una decisión de producto, y la respuesta previsible es **no estructurado**, porque es el hueco del rival y donde el contexto vale más por unidad de esfuerzo.

---

## 6 · Lo que queda para el owner

1. **¿Se adopta la cuña de §4 como posicionamiento comercial?** Si sí, todo lo de §5 pasa a revisión explícita, no por sorpresa.
2. **¿Se construye (b·1), la fabricación asistida por agentes?** Mi recomendación: sí, y pronto — es lo que hace que la cobertura escale y ataca `time-to-Pod` de frente.
3. **¿Se descarta (b·2) formalmente**, y la ejecución en producción se sirve **vía MCP** a los agentes del cliente?
4. **Perfil de cliente inicial: ¿empresa multi-sistema regulada, o alianza de plataforma?** No los dos.

---

*Cruza con: [platform-thesis.md](platform-thesis.md) (el criterio) · [pod-critique.md](pod-critique.md) (el foso y el sobre de confianza) · [sql-parity-frontier.md](sql-parity-frontier.md) (la frontera) · [agentic-data-cloud.md](agentic-data-cloud.md) (el norte).*
