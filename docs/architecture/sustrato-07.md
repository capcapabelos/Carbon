# Sustrato · 07 — la arquitectura entera, tras el viraje

> **Fecha de la medición: 2026-08-12.** Sucede a [`sustrato-06`](sustrato-06.md)
> (08-11), [`05`](sustrato-05.md), [`04`](sustrato-04.md), [`03`](sustrato-03.md),
> [`02`](sustrato-02.md) y [`01`](sustrato-01.md), **todos congelados**: la gracia de
> numerarlos es poder ver qué era verdad en qué momento.
>
> **Regla, la de siempre: cada hecho lleva el comando que lo demuestra.** Lo que no lo
> lleva va marcado como pendiente (§10) u opinión (§11).
>
> ⚠️ **Esta foto se COTEJÓ, no se copió.** Los números de abajo se volvieron a medir el
> 08-12; ninguno se heredó del 06.
>
> **Manda sobre cualquier approach o runbook donde discrepen.**
>
> ---
>
> **⭐ Lo que cambió desde el 06, en seis líneas:**
> 1. 🏁 **N·5 CERRADO y verificado en producción por el owner**: la coordenada
>    direcciona; los nueve nombres duplicados dejan de ser ambiguos.
> 2. 🏁 **El primer VERBO nuevo en producción** —`ALTER TABLE … ADD COLUMN`— y **con su
>    reconciliación de Index**, que es la mitad que hace que no mienta.
> 3. ⭐⭐⭐ **VIRAJE DE PARADIGMA: la ontología no es un grafo, es el espacio de ACCIÓN.**
>    Tipos, permisos, validaciones y políticas **son** la ontología; el grafo es cómo se
>    representa. El plano ontológico actual **se rehace**.
> 4. ⭐⭐ **El principio rector, explícito:** se toma prestado el MODELO y se **deriva**
>    en nuestro sustrato. *Un tipo que no deriva del catálogo es una declaración; uno
>    derivado es un contrato.*
> 5. ⭐ **La fricción con Iceberg NO existe** —no aplica seguridad de celda por diseño, y
>    ningún formato lo hace—. La fricción es **dónde aplicamos**.
> 6. ⭐⭐⭐ **Los grants de usuario son la pieza que falta en CINCO sitios** — verbos,
>    políticas, superficie del cliente, Actions y errores. Una ausencia, cinco síntomas.

---

## 1 · Qué estamos construyendo, en un párrafo

> **El cliente compra CONTEXTO, no velocidad.** Nuestro producto es **conocimiento
> consumible por agentes**, y el lakehouse es el sustrato que lo hace posible.

Y desde el 08-12, con el norte afilado:

> **Los bytes no saben de nadie. El catálogo lo sabe todo y es donde se APLICA. Todo lo
> demás son proyecciones que leen por la misma puerta, y por eso heredan la política sin
> reimplementarla.**
>
> **Un agente no consume un espacio de exploración: consume un ESPACIO DE ACCIÓN
> ACOTADO.**

---

## 2 · El mapa, por capas

```
 ┌── PROYECCIONES ────────────────────────────────────────────────┐
 │ SQL Editor · dashboards · pipelines · notebooks · la ontología │
 │ ⚠️ sólo el SQL Editor pasa hoy por la puerta                   │
 └──────────────────────────────┬─────────────────────────────────┘
        ⭐ JUNCTION — LA PUERTA (lib/compute)
        loadItemForConsumption · runQuery
                  ┌────────────┴────────────┐
        REGISTRO DE MOTORES          LA CARA /api/iceberg
        spark (el único elegible)    Iceberg REST gobernado
        duckdb · karma · mlrunner · pg          │
                  └────────────┬────────────┘
        ┌──────────────────────┴────────────────────┐
        │  CINTURA ESTRECHA: Iceberg + Lakekeeper   │
        └──────────────────────┬────────────────────┘
                     Cloudflare R2 (Parquet)

 En paralelo, EL PLANO DE CONTROL:  PostgreSQL (Index) · OpenFGA · Keycloak · Clerk
```

---

## 3 · Cada capa, medida hoy

### 3·1 · Bytes — Iceberg + R2

| | |
|---|---|
| Formato | Apache Iceberg · runtime **`iceberg-spark-runtime-4.1_2.13-1.11.0.jar`** |
| Almacenamiento | **Cloudflare R2**, bucket `lakehouse`, WEUR |
| Perímetro | `warehouse-writer` RW · `duck-server` RO · **Lakekeeper** · `ml-runner` ninguna |

⚠️ **Lo que Iceberg NO da, y es por DISEÑO: seguridad de fila y de columna.** No es una
carencia suya —Delta y Hudi igual—: la seguridad pertenece al **catálogo y al motor**.
⇒ **migrar de formato no compraría nada** en esa materia (§5·3).

### 3·2 · Catálogo — Lakekeeper

| | |
|---|---|
| Tipo | Iceberg REST (`type=rest`), en Railway |
| Warehouses | **9** — 1 compartido + 8 por inquilino · **7 de 8 ya se sirven del suyo** |
| Endpoints declarados | **25** |
| ⛔ `planTableScan` | **NO lo implementa** — ninguno de plan / plan-tasks |
| ⭐ `…/tables/{table}/credentials` | **SÍ**: el vendado es endpoint de primera clase |

Comandos: `scripts/warehouse/f0-scan-planning.ts` · `scripts/warehouse/n2-que-es-w-uuid.ts`

### 3·3 · Cómputo — GKE

```
carbon-connect-server-0                        1/1  Running    ← Spark 4.1.2
spark-bridge-…-f9xnd                           1/1  Running    ← el puente HTTP→Connect
spark-connect-server-…-exec-1 / exec-2         1/1  Running    ← 2 executors
nodo: 223m CPU (5 %) · 5.132 Mi (38 %)
```

| Motor | Papel |
|---|---|
| ⭐ **spark** | **el único ELEGIBLE**: `elegirMotorDeLectura` devuelve `spark` en sus dos ramas |
| **duckdb** | disponible, **no elegido en ninguna rama** |
| karma · mlrunner · pg | vivos, no elegibles para live-SQL |

⚠️ **La suspensión NO vive en el cluster**: `clusterOperation.stopped` del CR + las
réplicas del puente. Un cluster `RUNNING` con el cómputo a cero da un `503:
unconditional drop overload` del Gateway, que **miente**: no es carga, es ausencia de
destino.

### 3·4 · La puerta — Junction

Dos entradas (`loadItemForConsumption`, `runQuery`). Resuelve catálogo lógico → binding
físico → **valida la tenencia tabla por tabla** → construye el `GovernanceContext` →
elige motor → despacha.

⭐ **Y desde hoy, el PLAN del motor puede mandar** (`PLAN_MANDA`): el destino de una
escritura se le pregunta al plan en vez de sacarlo del texto, con **fallo cerrado**.

### 3·5 · Index — el plano de control, medido

```
datasets .................. 123        catalogs / schemas ..... 10 / 16
workspaces / members ......  8 / 12
principal_grants .......... 368        🏁 de USUARIO: 12 sujetos (F·2·0, derivados)
object_types / link / action  17 / 4 / 4
objects ................... 27.042     action_type_executions ....... 4
```

⇒ La retícula **existe, tiene la forma correcta** (`securable_kind`+`securable_id`, con
herencia por cadena) y **desde el 08-12 tiene sujetos humanos**: 12, todos **derivados**
de `workspace_members` (F·2·0). §5·6 y §12.

### 3·6 · Producción — medida desde el propio runtime

```
deployment ...... dpl_7E5oAuA7S87oweMg2GJfweGUvM7c  → app.paladio.io
selección ....... lectura: spark · escritura: spark
interruptores ... planManda: true · auditor: shadow · coordenada: ESTRICTA
                  ⭐ userAuthz: SHADOW  (F·2·0·②, desplegado el 08-12)
```

⭐ **`USER_AUTHZ=shadow` VIVO y leído desde el runtime** (`/api/diag/motor`), no desde
la consola de Vercel — la distinción no es pedantería: *«que la variable esté puesta no
es lo mismo que «llega al runtime», y esa diferencia ya costó una tarde»*.

⚠️ **Y el modo `shadow` no tiene síntoma visible**: la puerta mide y calla, y sólo
escribe cuando denegaría. Con los 12 usuarios sembrados, **la salida esperada es CERO
líneas** — que es indistinguible de «el camino nunca se ejecutó». Por eso lo que prueba
que decide es el gate `g2` (17/17), no el silencio del log.

⚠️ **El despliegue sale del working tree local** (no hay integración con git) ⇒ se
despliega desde un `git worktree` limpio.

### 3·7 · ⚠️ El plano ontológico — legacy, y decidido

`action_types` tiene **la forma correcta** de una Action de Foundry —contrato,
`target_object_type_id`, `can_execute_action_type`, versiones, trazas,
`denial_context`— **y dos defectos que lo invalidan**:

1. escribe los objetos **en PG, sin pasar por la puerta**;
2. tiene **su propio modelo de permisos**, distinto de `principal_grants`.

🏁 **Se rehace** (decisión del owner, §5·2). Y es barato: **4 ejecuciones en toda su
historia** — es arquitectura sin tráfico.

---

## 4 · Carbon SQL y el parser — dónde están

**Carbon SQL v1 = Apache Spark SQL 4.1.2**, bundle `2026_08`. El catálogo de
divergencias **corta de verdad**: `blockingForSpark` rechaza **antes** del round-trip.

⚠️ **Los 7 interruptores 🔴 siguen sin pinnear** en el cluster: casan por ser los
defaults de Spark 4.1.2, no por decisión nuestra.

**Quién parsea:** el motor **audita** (`shadow`) y, desde hoy, **manda en el destino de
escritura**. Los escáneres de texto siguen construyendo el plan.

⭐ **Medido en P·0:** `AnalyzePlan` de Spark Connect **no** devuelve objetos
estructurados —14 métodos, ninguno responde «qué objetos toca»—. **Pero el texto del
plan lleva más de lo que buscábamos**: coordenada **segmentada**, **el privilegio que el
motor exige** (`__required_write_privileges__`, compuesto) y **el rol destino/fuente**.
⇒ **el texto del plan ES el contrato**, y `plan-reader` deja de ser un raspador
provisional para ser pieza central.

---

## 5 · ⭐⭐⭐ EL VIRAJE — lo que cambió de paradigma

### 5·1 · La ontología es el espacio de ACCIÓN, no de exploración

> **La ontología de Foundry funciona con agentes por las ACTIONS** —operaciones de
> escritura tipadas, validadas y con permisos— **no por ser un grafo**.

⇒ **Tipos, permisos, validaciones y políticas SON la ontología.** El grafo, los
traversales y SPARQL son **cómo se representa**. Ontop y el patrón VKG bajan de rango:
correctos para **navegar**, no son el núcleo.

Y su corolario: **entidad ↔ tabla · relación ↔ FK y linaje · clasificación ↔ etiqueta ·
atributo ↔ columna · acción ↔ verbo gobernado · interfaz ↔ la puerta.** La ontología no
es un sistema nuevo: **es un mapeo**.

### 5·2 · El principio rector: tomar el MODELO, DERIVAR en nuestro sustrato

> **Un tipo que no deriva del catálogo es una DECLARACIÓN. Un tipo derivado del catálogo
> es un CONTRATO.**

El plano ontológico legacy copió **la forma** de Foundry sin plano de datos debajo: tiene
el vocabulario correcto y no gobierna nada. **La lección no es «no copiar»** — es que el
modelo se estudia, la **derivación** se construye, y el **producto** se evita salvo
prueba en contrario.

### 5·3 · La fricción con Iceberg no existe; la fricción es dónde se aplica

Iceberg no da seguridad de celda **por diseño**. Lo que sí es un problema estructural:

> ⛔⛔ Hoy vendamos credencial STS para que el motor lea el Parquet directo. **Mientras
> eso siga, cualquier política de fila es DECORATIVA.**

🏁 **Y lo contesta el estándar, no nosotros:** UC **deshabilita el vending en tablas con
filtros o máscaras**; Polaris manda el grano fino «a la capa del motor»; Dremio lo
declara como arquitectura. ⇒ **la decisión es POR TABLA y automática**: la existencia de
política conmuta el modo de servir esa tabla. **Decidido por el owner: se prescinde del
vending para tablas y vistas con política.**

### 5·4 · Tres capas, y cada una en su sitio

```
metadata  →  ETIQUETAS que alimentan la política
catálogo  →  frontera GRUESA (¿puede ver la tabla?) + vending SI no hay política
motor     →  grano FINO: filtro de fila · máscara de columna · proyección
```

### 5·5 · Lo que queda parcialmente obsoleto del paradigma anterior

| | Qué | Por qué |
|---|---|---|
| ⛔ | «No dependeremos de server-side scan planning» (07-08) | Es **el** mecanismo de la industria para política entre motores. **Reabierta** |
| ⛔⛔ | El vendado directo | §5·3 |
| 🟡 | «El cómputo es plural y desechable» | Sólo se sostiene **si la política se aplica en el catálogo** |
| 🟡 | La retícula por securable **uno a uno** | El modelo maduro concede sobre **etiquetas** |
| 🟡 | Karma con planificación propia | Quien planifica en cliente **se salta la política** |
| 🟡 | OpenMetadata como **fuente de verdad** | Degradado a **productor de etiquetas**: la verdad vive en Index |

### 5·6 · ⭐⭐⭐ Una pieza ausente, cinco síntomas

**Los grants de usuario** (0 de 368) bloquean **cinco frentes** que parecían
independientes:

| Frente | Se atasca en | Y es lo mismo |
|---|---|---|
| **Verbos** | `DML_VERBS_PERMITIDOS` | Prohíbe **globalmente** porque no puede autorizar **por objeto** |
| **Políticas de celda** | no se pueden probar | Una política sin sujetos no tiene a quién aplicarse |
| **Superficie del cliente** | no existe | «Que el cliente defina sus roles» **es** administrar grants |
| **Actions** | tienen su propio permiso | Se fabricó porque el bueno no llegaba a los usuarios |
| **Errores** | «no existe» vs «no puedes» | La forma del error es una decisión de autorización |

> **Cuando el modelo de autorización no alcanza, cada superficie se fabrica el suyo.**

---

## 6 · Lo que está PROBADO — con su gate

**Vigentes del 06:** Spark arranca · lee por la cara · vending acotado · 8/8 de
aislamiento · W0-W5 · C0-C5 · P·0-P·6 · **el paradigma de nombres entero (N·3-N·6)**.

**Lo añadido el 08-12:**

| | Qué | Evidencia |
|---|---|---|
| 🏁 | ⭐ **N·5 · la coordenada DIRECCIONA** — cuatro defectos encadenados | `n4-la-coordenada-desambigua.ts` · **verificado en producción por el owner** |
| 🏁 | ⭐ **`ALTER TABLE … ADD COLUMN` en producción, con reconciliación de Index** | `p5-canary-alter-add-column.ts` → 4/4 |
| 🏁 | **El plan del motor MANDA en el destino**, con fallo cerrado | `p3-canary-plan-manda.ts` → 4/4 |
| 🏁 | **El privilegio compuesto ya no se corta** (`INSERT,DELETE`) | corpus + 36 fixtures del motor real |
| 🏁 | **F·0** · Lakekeeper NO planifica en servidor | `f0-scan-planning.ts` |
| 🏁 | **F·1** · el vendado, contestado por el estándar | UC · Polaris · Dremio · Snowflake |
| 🏁 | **Sesión de planificación** — rompe la circularidad de orden | 9 tests, incluido lo que NO lleva |
| 🏁 | El copiado del editor en **JSON**, sin romperse con `BIGINT` | control negativo |

```
768 tests (50 ficheros) · tsc sin errores nuevos · 35 commits desde el 06
check:sin-espejo 🏁 · check:carbon-sql-contract ✅
check:plan-diferencial → 34 comparados · 13 discrepancias (0 nuevas)
                        · empates que PIERDEN coordenada: 0
```

---

## 7 · Lo que está ABIERTO

### Bloqueantes del norte

| | |
|---|---|
| 🏁 ~~**F·2·0 · los grants de USUARIO**~~ | **HECHO 08-12** (§12): 12 sujetos derivados · aplicador cableado y **apagado** (`USER_AUTHZ=off`) ⇒ queda **encenderlo** |
| 🏁 ~~**Future grants por esquema**~~ | **NO HACEN FALTA** (§12): la herencia por la cadena ya lo es. Medido sobre los 123 datasets |
| ⛔ **Política de celda** | No hay modelo, ni etiquetas, ni aplicador |
| ⛔ **Un solo modelo de tipos y permisos** | Hoy hay dos planos que no se hablan (§3·7) |

### Deuda del plano de ESCRITURA (medida el 08-12)

| | |
|---|---|
| ⛔⛔ | **Una escritura toca UNA tabla** (`writeTarget?: string`) — y el catálogo **ya declara `POST …/transactions/commit`**, sin estrenar |
| ⛔ | **Sin reintento ante conflicto de commit** (Iceberg es optimista: el perdedor debe reintentar) |
| ⛔ | **Sin nivel de aislamiento declarado** (serializable vs snapshot) |
| ⚠️ | Fallo parcial con **reconciliación manual** (`ControlPlaneUnrecordedError`) |
| ⚠️ | **Una sentencia por ejecución** ⇒ sin transacción multi-sentencia |

### Deuda de sustrato

⚠️ 4 fallos **preexistentes** en `lib/lakehouse` · el inquilino con 123 tablas sin mudar
· `BRIDGE_JWT_SECRET` simétrico · **el puente no escala (1 réplica)** · **OpenFGA
inerte** · los 7 interruptores 🔴 sin pinnear · `CPUS_ALL_REGIONS = 12` ·
⛔ **un BIGINT pierde precisión al llegar al cliente** · el cluster se llama
`trino-compute-clone`.

---

## 8 · Las prioridades — por DAÑO

```
P0 · lo que YA cobra intereses
     1. ⭐ ENCENDER `USER_AUTHZ`         ← los grants existen y NO gobiernan (§12)
     2. el BIGINT del transporte        ← corrompe dato de usuario, en silencio
     3. reintento ante conflicto        ← con agentes escribiendo, se nota el día 1

P1 · el plano gobernado
     4. modelo de políticas (F·2)  ·  etiquetas desde la ingesta (F·3)
     5. el aplicador de celda (F·4)     ← en el MOTOR, construido para mudarse
     6. commit multi-tabla              ← la capacidad ya está comprada

P2 · el plano ontológico, REHECHO
     7. un modelo de tipos · una retícula · la Action escribiendo por la puerta
     8. y sólo entonces el grafo, como proyección

P3 · sustrato  ⛔ bajo el techo de CPUS_ALL_REGIONS = 12
```

---

## 9 · Las reglas que la práctica dejó

Las 45 anteriores siguen vigentes. **Lo que añadió el 08-12:**

46. ⭐⭐⭐ **UN MODELO SE COPIA; UNA IMPLEMENTACIÓN SIN SU SUSTRATO, NO.** Copiar la forma
    de Foundry sin plano de datos produjo un plano con el vocabulario correcto que no
    gobierna nada. La pregunta que lo evita: **¿de qué dato NUESTRO deriva esto?**
47. ⭐⭐ **CUANDO EL MODELO DE AUTORIZACIÓN NO ALCANZA, CADA SUPERFICIE SE FABRICA EL
    SUYO.** `can_execute_action_type` no es una rareza: es el síntoma. Una pieza ausente
    explicaba cinco síntomas que parecían independientes.
48. ⭐⭐ **UN MENSAJE SÓLO ES HONESTO SI SU PRIMERA LÍNEA YA ES LA VERDAD.** Arreglar la
    cola del rechazo y dejar el titular equivocado **no es arreglarlo**: quien lo lee se
    para en la primera frase.
49. ⭐⭐ **UN GUARDIÁN CON CONDICIÓN DE RETIRADA HAY QUE RELEERLA — Y DOS EN UNA SESIÓN
    YA NO ES CASUALIDAD.** `ALTER` e `INSERT` bloqueados por motivos caducados. Cada
    entrada de una lista de prohibiciones debería llevar **su condición de retirada y la
    fecha en que se comprobó**.
50. ⭐⭐ **UN VERBO SIN SU RECONCILIACIÓN NO ES UN VERBO NUEVO: ES UNA MENTIRA NUEVA.**
    `ADD COLUMN` sin actualizar Index dejaría Iceberg con 8 columnas e Index diciendo 7,
    **sin que nada falle**.
51. ⭐⭐ **EL CANARY VE LO QUE 768 TESTS NO.** Los dos gates que bloqueaban el `ALTER`
    —una tercera lista de verbos y la cualificación del destino— salieron **en vivo**,
    con todos los tests en verde.
52. ⭐ **UNA SONDA QUE MEZCLA DOS CAUSAS NO MIDE: OPINA.** La de F·0 confundió «ruta
    inexistente» con «tabla no encontrada»; la de P·1 pintó de `READ` lo que el motor
    **no decía**. El veredicto se apoya en lo autoritativo, y se dice cuál es.
53. ⭐ **PREGUNTARLE AL ESTÁNDAR ES MÁS BARATO QUE DECIDIR.** F·1 se planteó como una
    decisión binaria y global; la industria ya la tenía resuelta **por tabla y
    automática** — mejor y más barata que la que íbamos a tomar.
54. ⭐⭐⭐ **UNA SONDA QUE NO LLEGA AL CASO NO LO APRUEBA: LO IGNORA — Y SE LEE
    IGUAL.** Los dos gates de F·2·0 salieron verdes sin haber medido nunca al
    `viewer`, porque el único inquilino con datasets sólo tiene `owner` y `admin`.
    Un verde con cobertura parcial es indistinguible de un verde completo, así que
    **el gate tiene que decir sobre QUÉ pobló** — y un veredicto con **cero
    comprobaciones no es un permiso**: es que no había nada que comprobar.
55. ⭐⭐ **ANTES DE COPIAR UN MECANISMO, COMPROBAR SI SU PROBLEMA ES EL NUESTRO.**
    Los *future grants* de Snowflake existen porque allí un grant de esquema no
    alcanza a las tablas. El nuestro **hereda por la cadena** ⇒ la pieza entera
    sobraba. Preguntarle al estándar es barato (53); **comprobar si su problema es
    el tuyo sale gratis y ahorra más**.
56. ⭐⭐ **UNA DERIVACIÓN QUE NO RETIRA NO ES UNA DERIVACIÓN: ES UN VOLCADO.** La
    mitad que se olvida de una proyección es la `baja` — degradar a alguien tiene
    que QUITARLE el rol viejo. Y por eso se cablea **donde el origen cambia**, no
    en un script que hay que acordarse de correr.
57. ⭐ **UNA COLUMNA CON NOMBRE DE DUEÑO NO ES EL DUEÑO.** `datasets.created_by`
    mezcla usuarios y servicios: dice **quién lo tecleó**. Derivar autorización de
    ella habría metido servicios como sujetos humanos.

---

## 10 · Los documentos que importan

| Doc | Para qué |
|---|---|
| ⭐ **este** | la foto completa. Manda sobre todo lo demás |
| ⭐⭐⭐ [`index-gobernanza-mapa.md`](index-gobernanza-mapa.md) | **la DEFINICIÓN DE HECHO**: dónde estamos concepto a concepto frente al estándar · los 5 planos de autoridad · qué hace cada jugador |
| ⭐⭐⭐ [`plano-gobernado-approach.md`](plano-gobernado-approach.md) | **el approach VIVO** del plano gobernado · F·0-F·7 · bitácora por sesión |
| ⭐⭐ [`escrituras-sustrato-debilidades.md`](escrituras-sustrato-debilidades.md) | por qué un verbo cuesta tanto, y qué le falta a la escritura |
| ⭐⭐ [`parser-al-motor-spec.md`](parser-al-motor-spec.md) · [`p1-inventario-verbos.md`](p1-inventario-verbos.md) | el parser al motor · las 28 formas medidas |
| ⭐ [`errores-gobernados-approach.md`](errores-gobernados-approach.md) | condición + SQLSTATE + parámetros · y por qué toca a OpenFGA |
| ⭐⭐ [`carbon-sql-contract-approach.md`](carbon-sql-contract-approach.md) | el contrato y los corpus |
| 🧊 [`06`](sustrato-06.md) · [`05`](sustrato-05.md) · [`04`](sustrato-04.md) · [`03`](sustrato-03.md) · [`02`](sustrato-02.md) · [`01`](sustrato-01.md) | congelados |

### Los gates que se corren

```bash
# en frío — sin red, sin motor
npm run check:sin-espejo
npm run check:carbon-sql-contract
npm run check:plan-diferencial
npx vitest run lib/compute lib/warehouse lib/governance     # 768

# contra el motor (kubectl exec al puente)
kubectl exec -i -n spark <pod> -- python3 - < scripts/bridge/p1-inventario-verbos.py

# por la puerta (necesitan .env.local)
npx dotenv -e .env.local -- npx tsx scripts/governance/p3-canary-plan-manda.ts
npx dotenv -e .env.local -- npx tsx scripts/governance/p5-canary-alter-add-column.ts
npx dotenv -e .env.local -- npx tsx scripts/warehouse/f0-scan-planning.ts
npx tsx scripts/warehouse/n4-la-coordenada-desambigua.ts

# el runtime de producción, que dice lo que VE
curl -H "x-diag-key: $SECRET" https://app.paladio.io/api/diag/motor
```

---

## 11 · ⭐ Lo primero que hay que hacer en la próxima sesión

🏁 **F·2·0 está HECHA y `shadow` está VIVO en producción** (§12). Lo siguiente:

```
① LEER la sombra — a quién denegaría. Y con los 12 sembrados, lo esperado es NADA:
   por eso hay que provocar el caso, no esperar a que aparezca
② el CANARY del camino entero — HTTP, no la función que la puerta llama
③ y sólo entonces `enforce`, con su control negativo en vivo
④ ⛔ MEDIR SI VENDAMOS STS DE VERDAD — bloquea el paso 5 entero (mapa §8·7)
```

⚠️ **Hoy los grants existen y todavía no impiden nada**: `shadow` mide y calla.
`enforce` es una variable y un despliegue, y es lo que separa «modelado» de
«gobernado».

---

## 12 · 🏁 F·2·0 — LOS GRANTS DE USUARIO (2026-08-12, sesión 2)

**Detalle completo:** [`plano-gobernado-approach.md`](plano-gobernado-approach.md) §7·octies.

| | Qué | Evidencia |
|---|---|---|
| 🏁 | ⭐⭐ **12 sujetos humanos en la retícula, ninguno declarado** — proyección de `workspace_members` | `g1-derivar-grants-de-usuario.ts --apply` → **24/24** |
| 🏁 | ⭐⭐ **La separación de deberes, en vivo**: sólo `owner` concede; `admin` administra el dato y **no** la retícula | `g2-aplicador-de-usuario.ts` → **17/17** |
| 🏁 | **El aplicador para HUMANOS** (`user-authz.ts`), cableado en lectura, escritura y `CREATE` · `USER_AUTHZ` `off`/`shadow`/`enforce` | `tsc` · 788 tests |
| 🏁 | ⭐⭐ **Los future grants NO hacen falta**: la herencia por la cadena ya lo es | `g3-future-grants.ts` → **5/5** sobre los 123 datasets |
| 🏁 | La proyección se rehace donde la membresía cambia (3 handlers de Clerk + el alta) | `clerk-webhook/route.ts` · `tenant-provisioning.ts` ③·bis |

**Y tres cosas que sólo se supieron al medir:**

1. ⛔ **`datasets.created_by` no es «el dueño»: es «quién lo tecleó»** — 14 datasets lo
   tienen apuntando a un SERVICIO. Por eso la **propiedad** sale del primer corte con
   motivo, no por olvido.
2. ⭐⭐⭐ **El guardián del `CREATE` llevaba su condición de retirada escrita y caducó**
   — *tercera* vez (regla 49).
3. ⚠️ **Dos sondas verdes que no habían medido el caso `viewer`** — el único inquilino
   con datos sólo tiene `owner` y `admin`. Ver la regla 54.
