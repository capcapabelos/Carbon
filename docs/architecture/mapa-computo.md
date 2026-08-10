# El mapa del cómputo — Spark, el cluster y la paridad

> **Fecha: 2026-08-10.** Documento de PERSPECTIVA, no de fase: contesta «¿cómo llega
> una query desde el editor hasta el Parquet?», «¿dónde somos débiles frente a los
> líderes?» y «¿es Rubix la referencia correcta para expandir Spark?».
>
> Manda [`sustrato-03.md`](sustrato-03.md) sobre los hechos; esto ordena y mira lejos.
>
> **Regla de siempre: lo medido lleva su comando; lo demás va marcado como opinión.**

---

## 1 · El pipeline completo — de la tecla al Parquet

```
  ① NAVEGADOR · CarbonSqlEditor.tsx
     el usuario escribe SQL · Monaco (pgsql) · Idempotency-Key por intento
                    │  POST /api/sql-editor/execute
                    ▼
  ② SUPERFICIE · app/api/sql-editor/execute  (Vercel · Next.js)
     Clerk da el principal · gramática de catálogo (¿es DDL curado?)
     clasifica lectura/escritura · DECLARA el destino (no lo parsea)
                    │  runQuery(sql, principal, { writeTarget })
                    ▼
  ③ ⭐ LA PUERTA · lib/compute/junction.ts   ← la política vive aquí
     catálogo lógico → plan físico → TENENCIA TABLA POR TABLA
     elige motor · abre la txn del LEDGER (durable, ANTES de ejecutar)
                    │  HTTPS + JWT (HS256, TTL 120 s)
                    ▼
  ④ EL PUENTE · services/spark-bridge  (GKE, 1 réplica)
     HTTP entra, gRPC sale · POOL DE SESIONES CALIENTES por inquilino
     (LRU 8 · 30 min · AuthManager que refresca el token en 2º plano)
                    │  gRPC Spark Connect
                    ▼
  ⑤ EL MOTOR · carbon-connect-server-0 + 2 executors  (Spark 4.1.2)
     parsea, planifica, ejecuta · para leer/escribir pide la tabla al catálogo
                    │  Iceberg REST  ──►  CATALOG_URI=app.paladio.io/api/iceberg
                    ▼
  ⑥ ⭐ LA CARA · app/api/iceberg/v1/[...path]  ← el catálogo GOBERNADO
     autoriza (Index) · comprueba el prefijo del inquilino · resuelve
     `diets` ↔ `ds_<uuid>` · FIRMA el commit · acuña credencial acotada
                    │
                    ▼
  ⑦ LAKEKEEPER (Railway) → STS 900 s → ⑧ CLOUDFLARE R2 (Parquet + metadata)
                    │
                    └──► de vuelta: ⑥ anota `access_events` · ③ cierra el ledger
```

**Lo que hace especial a este camino, en una frase por pieza:**

| | |
|---|---|
| ③ **la puerta** | es la única que sabe **quién** pregunta y **qué** puede tocar. El destino se **declara**, no se parsea |
| ④ **el puente** | existe porque **Spark Connect no tiene cliente Node**, y su trabajo real no es traducir: es **sostener sesiones calientes** (primera query 5.832 ms · p50 caliente 125 ms · **47×**) |
| ⑥ **la cara** | hace dos cosas que **el motor no puede**: resolver nombres lógicos y firmar el commit. Hechas aquí, valen para **todos los motores a la vez** |

⇒ **Dos puertas y una cintura.** La puerta del producto (③) y la puerta de los motores
(⑥); entre ellas, todo lo que es dato pasa por **Iceberg + Lakekeeper**.

### El viaje del `UPDATE main.default.diets` que ejecutaste

```
txn 7f55f64c  UPDATE committed  row_count=5  ventana 10.868 ms
   engine=spark · attributable=true · attribution=exclusive
   write_target=main.default.`diets`
   landed=true · snapshot=8478955347166888000     ⇒ RECONCILIABLE
   snapshots 1 → 2 · filas 5 → 5
```

⛔ **Y lo único que NO es correcto: `rowsAffected: 0`.** Afectó 5. Es un defecto
conocido y acotado: `sparkEngine.runQuery` no devuelve `commit`, y la puerta hace
`r.commit?.rows ?? 0`. **Spark no devuelve filas afectadas en un DML por SQL**, así que
el arreglo honesto no es inventar el número: es **devolver `null` y que la UI muestre
«—»**. Un `0` dice *«no afectó nada»*, que es falso; un `—` dice *«el motor no lo
reporta»*, que es cierto. El total sí lo sabemos (el ledger apunta `row_count=5`,
preguntado al catálogo).

---

## 2 · ⭐⭐⭐ ¿Es Rubix la referencia? Sí — y dice **lo contrario** de lo que parece

La intuición es buena y la fuente lo confirma… pero **invierte la conclusión**.

> Rubix nació en 2017 como *«un motor de **scheduling y ejecución** seguro, escalable e
> inteligente **para Spark y otros frameworks de cómputo distribuido**»*, y Foundry
> corre sobre *«una malla de cómputo basada en Kubernetes, autoescalada y endurecida
> (Palantir Rubix)»*.

⇒ **Rubix es la MALLA, no el motor.** Lo que Palantir centralizó fue *dónde y cómo se
ejecuta*, no *con qué*. Y la prueba está en su propia guía de elección de motor:

| Lo que hace Foundry | |
|---|---|
| `@lightweight` con **Polars** | *«tu opción por defecto para transforms de producción»* |
| **Spark** | *«la única opción cuando el dato excede la capacidad de un solo nodo»* — el umbral que citan es **~10 M filas** |
| **DuckDB / Polars** | *«a menudo la opción más simple y rápida»* para cargas medianas |
| **Flink** | streaming |

Y lo dicen sin rodeos: ***«Spark tiene más overhead para operaciones pequeñas»***.

### ⇒ Lo que esto significa para nosotros

⭐ **La arquitectura que ya tenemos es la de Rubix**, y está escrita en el sustrato
desde hace dos días: *«el cómputo es PLURAL y desechable; los motores entran y salen
por un registro; ninguno es la arquitectura»* + *«la cintura estrecha es el catálogo»*.

⛔ **«Expandir Spark como motor único» sería alejarnos de la referencia, no acercarnos.**
Un `SELECT * FROM diets LIMIT 10` sobre 5 filas tarda **6-15 s** por Spark. Esa misma
query por un motor de un nodo tarda milisegundos. Foundry no lo resolvió metiendo todo
en Spark: lo resolvió **eligiendo motor por tamaño**, sobre una malla común.

⇒ **Lo que sí hay que centralizar —y es lo que Rubix enseña— son tres cosas, ninguna
de ellas «el motor»:**

1. **El sustrato de ejecución** (Kubernetes): un sitio donde todo cómputo corre, se
   autoescala y se apaga. Hoy tenemos el cluster, pero **sólo Spark vive en él** — el
   resto (duck-server, ml-runner, warehouse-writer) está repartido en Railway.
2. **La cintura** (catálogo + formato): ya la tenemos, y es la pieza más madura.
3. **La elección de motor como POLÍTICA declarada**, no como accidente. Hoy
   `elegirMotorDeLectura` devuelve `spark` siempre. Eso fue **correcto para cerrar el
   fallback silencioso**, y es **insuficiente como destino**.

---

## 3 · Dónde somos débiles — medido, no supuesto

### 3·1 · Dialecto y semántica

| | Estado | Riesgo |
|---|---|---|
| **Corpus de LECTURA** | 🏁 medido: **16/25** · 7 ruidosas · **2 silenciosas** (cortadas antes del motor) | acotado |
| ⚠️ **Corpus de ESCRITURA** | ⛔ **nunca medido**. El DML pasó de DuckDB SQL a Spark SQL sin ejercer un corpus | **el mayor** — una divergencia silenciosa aquí **corrompe datos**, no resultados |
| ⚠️ **ANSI de Spark 4** | confirmado activo (`spark.sql.ansi.enabled=true`), **el corpus no lo cubre** | casts y overflow **lanzan** donde DuckDB devolvía `null` |
| **`rowsAffected`** | siempre 0 con Spark | visible al usuario, mina la confianza |

⭐ **La asimetría que ordena la prioridad:** una divergencia de lectura da un número
raro que alguien puede ver; una de escritura **deja el dato mal y nadie mira**.

### 3·2 · Profundidad analítica — lo que los líderes tienen y nosotros no

| | Ellos | Nosotros |
|---|---|---|
| **Vistas materializadas** | Databricks y Snowflake, con refresco incremental | ⛔ no existen |
| **Time travel en SQL** | `SELECT … VERSION AS OF` / `TIMESTAMP AS OF` | ⛔ los snapshots existen, **el SQL no los expone** |
| **Streaming / tablas continuas** | Structured Streaming · Flink · streaming tables | ⛔ todo es batch |
| **Mantenimiento automático** | compaction y expiración gestionadas | ⛔ **144 tablas sin compactar ni expirar** (B7) |
| **Resultados grandes** | `EXTERNAL_LINKS` a object storage | ⛔ **todo inline** (B3) |
| **Geoespacial / vectores** | tipos nativos; Iceberg **v3** trae geo, `variant` y row lineage | ⛔ nada |
| **Concurrencia de serving** | warehouses elásticos e independientes | ⚠️ **1 puente, 1 réplica, sesiones en proceso** ⇒ sin afinidad no escala |

### 3·3 · Sustrato

- ⛔ **Cuota dura: `CPUS_ALL_REGIONS = 12`**, subida **denegada** (cuenta de trial), y
  Spot también (`PREEMPTIBLE_CPUS = 0`). **Ningún plan de escala es real hasta que eso
  cambie** — es el techo de todo lo demás.
- ⚠️ El cluster es **regional con un node pool de una zona**: paga tarifa regional sin
  beneficio (−$73/mes si se corrige).
- ⚠️ `BRIDGE_JWT_SECRET` es **simétrico** y sin rotar — y desde W4 ese conducto también
  **crea tablas**.
- ⚠️ **56 huérfanas · 20 fantasmas** de deriva Index↔físico.

---

## 4 · El norte, en tres movimientos

> ⚠️ Esto es **propuesta**, no medición. Cada punto necesita su spec y sus gates.

### M1 · Elegir motor por TAMAÑO, no por defecto — «el Rubix nuestro»

`elegirMotorDeLectura` pasa de devolver `spark` siempre a decidir con una **política
declarada y medible**, que es exactamente lo que hace Foundry:

```
metadata de la tabla (filas · bytes · ficheros)  →  motor
    pequeño / interactivo   →  motor de un nodo   (ms)
    grande / distribuido    →  Spark              (segundos, pero escala)
    escritura gobernada     →  Spark              (hoy es el único que firma)
```

⭐ **Y el dato para decidir ya lo tenemos**: `getTableStatus` devuelve filas, bytes y
número de ficheros sin escanear nada. La política puede leerse del catálogo.

⛔ **Con una condición innegociable, y es la lección de esta semana:** la elección debe
ser **ruidosa y observable** (`[junction] motor=…`), y **nunca** un `try/catch`. El
fallback silencioso ya nos costó días de servir DuckDB creyendo que era Spark.

⚠️ Y un requisito previo que no se puede saltar: **el corpus diferencial de escritura**.
Volver a tener dos motores sin haber medido la divergencia de DML sería reabrir el
agujero con conocimiento de causa.

### M2 · Subir el resto del cómputo a la malla

Hoy sólo Spark vive en el cluster. `duck-server`, `ml-runner` y `warehouse-writer`
están en Railway — es decir, **hay dos sustratos de ejecución**, y Rubix enseña que el
valor está en tener uno. No es urgente; es la dirección.

### M3 · Cerrar la paridad por orden de daño, no de vistosidad

```
1. corpus de ESCRITURA + ANSI      ← corrompe datos en silencio
2. mantenimiento Iceberg (B7)      ← 144 tablas; no llega con la escala, llega con el TIEMPO
3. rowsAffected honesto            ← barato, visible, mina la confianza cada día
4. resultados grandes (B3)         ← techo duro de producto
5. time travel en SQL              ← los snapshots YA están; falta exponerlos
6. vistas materializadas           ← el salto analítico grande
```

⭐ **El orden no es por dificultad: es por qué pasa si no se hace.** Los tres primeros
son deuda que ya está cobrando intereses; los tres últimos son producto que aún no
existe.

---

## 5 · Lo que este documento NO decide

| | |
|---|---|
| **Qué motor de un nodo** | DuckDB está desplegado y probado, pero salió de la puerta a propósito (no pasa por la cara ⇒ no firma). Reincorporarlo exige resolver **eso**, no sólo enchufarlo |
| **Iceberg v3** | geo, `variant` y row lineage cambian el formato. Depende de que Lakekeeper y Spark lo soporten |
| **Streaming** | Foundry usa Flink. Aquí no hay caso de uso declarado todavía |
| **La cuota** | mientras sean 12 vCPU denegadas, la escala es teórica |

---

## 6 · Documentos

| Doc | Para qué |
|---|---|
| ⭐ [`sustrato-03.md`](sustrato-03.md) | la foto completa. Manda sobre esto |
| [`w-write-path-approach.md`](w-write-path-approach.md) | el camino de escritura, W0-W5 |
| [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md) | el puente y su latencia |
| [`platform-thesis.md`](platform-thesis.md) | el norte: el cliente compra contexto |
