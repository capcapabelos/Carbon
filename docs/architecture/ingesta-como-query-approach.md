# La ingesta como QUERY — retirar el tubo hecho a mano

> **Approach abierto: 2026-08-13.** Propone, no describe. **Regla de la casa: cada
> hecho lleva el comando que lo demuestra**; lo que no lo lleva va marcado como
> pendiente (⏳) u opinión.
>
> Sucede en ambición —no en contenido— a [`INGESTION.md`](../piezas/INGESTION.md),
> que describe el tubo actual, e [`I·0`](../piezas/INGESTION.md) que midió su puerta.
> Se apoya en el hallazgo G2 de [`repaso-paradigma-e2e.md`](repaso-paradigma-e2e.md)
> §4·5·ter.

---

## 1 · El norte, en una frase

> **La ingesta deja de ser un programa y pasa a ser una sentencia.**
>
> ```sql
> CREATE TABLE <destino> AS SELECT * FROM <fuente>
> ```

Hoy la ingesta es un carril propio: un worker Node que sondea, un traductor de tipos
escrito a mano, un transporte NDJSON, un fan-out, un escritor PyIceberg y un
plano de control aparte. **Nada de eso existe porque haga falta: existe porque cuando
se escribió no había motor.** Ahora lo hay.

---

## 2 · ⛔ Esto NO es «cambiar de catálogo», y por eso §4·6 no se hereda

El repaso ordenó *«antes de cambiar de catálogo, la ingesta tiene que pasar por la
cara»* con tres razones. **Se escribieron contra una SUSTITUCIÓN** (Polaris). Frente a
lo que propone este documento hay que releerlas, no heredarlas:

| Razón de §4·6 | ¿Sobrevive? |
|---|---|
| «Hoy entra por fuera el 100 % del dato; cambiar lo de debajo no protege una puerta que no se cruza» | ⭐ **Se INVIERTE.** Si la ingesta es una query, entra por Junction — que **es** la puerta. Retirar el tubo no es una alternativa a gobernarlo: es la forma fuerte de gobernarlo |
| «La cara es la capa que absorbe el cambio» | ✅ **Refuerza**: sigue delante, y ahora también de la ingesta |
| «Si cambias el catálogo primero, meter la ingesta por la cara hay que hacerlo igual después» | ✅ **Sigue en pie**, y es el motivo de mantener I·1·b como red mientras el tubo viva (§7) |

---

## 3 · ⭐⭐⭐ El corte que ordena todo: son DOS mitades, y sólo una necesita Gravitino

Es la distinción que decide el coste, y conviene hacerla antes que nada:

```
① LA EJECUCIÓN — «el tubo muere»
   Spark lee la fuente por JDBC y escribe Iceberg por la puerta.
   ⇒ NO necesita ningún catálogo nuevo. El sustrato ya está en pie.

② EL REGISTRO — «la fuente deja de ser un tubo y pasa a ser un OBJETO»
   La conexión se da de alta como catálogo; sus tablas existen en el plano de
   metadatos sin copiarse, y el CONTRATO deriva de ahí.
   ⇒ esto SÍ es Gravitino (G2: «una conexión, en su vocabulario, es un catálogo»).
```

> ⭐ **La mitad que retira el tubo no depende de la decisión de catálogo.** Se puede
> hacer hoy, es reversible, y deja la decisión Polaris/Gravitino exactamente igual de
> abierta que ahora. Meterlas en el mismo paquete sería atar una obra barata y medible
> a una decisión de plataforma que todavía no está tomada.

---

## 4 · FASE A — el tubo muere · sin catálogo nuevo

### Lo que se retira, y no es poco

| Pieza | Qué la sustituye |
|---|---|
| `postgresql-adapter.ts` — introspección + lotes | el dialecto JDBC de Spark |
| `normalizeDbType` → `BASE_TYPE_TO_ICEBERG` | el mapeo de tipos del motor |
| `ingest-client.ts` — transporte NDJSON | ninguno: no hay dato cruzando Node |
| `fanout-client.ts` + orquestador de particiones | el paralelismo de Spark |
| `writer.py` — las 4 ramas de escritura | `CREATE TABLE … AS SELECT` / `MERGE INTO` |
| `iceberg-native-write.ts` — plano de control propio | el ledger de Junction, que ya existe |

⭐ **Y lo que se gana sin escribirlo**: la escritura pasa por `plan-reader`, la firma
el commit la cara, el asiento cae en `access_events`, y la autorización la decide
`decidePrivilege` — **cuatro piezas que hoy la ingesta no toca y que no habría que
construir**.

### Los gates, en orden de lo que puede tumbar la fase

| | Qué | Gate |
|---|---|---|
| 🏁 **T·0** | ⭐ **¿Puede Spark leer una fuente real?** | **HECHO 2026-08-13** — §4·bis |
| ⛔ **T·1** | **La sentencia entera, por la puerta** | **INTENTADO 2026-08-13 — ROJO**, y encontró tres defectos de la cara (§4·ter) |
| **T·2** | ⭐⭐ **Los tipos, EN DIFERENCIAL** — la misma tabla por los dos carriles, esquema Iceberg columna a columna | **0 columnas que el carril nuevo degrade** · y ≥1 que mejore. Candidata cantada: hoy todo `Decimal` cae a `decimal(38,9)` fijo ⇒ `numeric(20,10)` **pierde escala en silencio**. Spark preserva la escala del origen |
| **T·3** | ⛔ **La credencial: cómo llega el secreto al motor** | Un canary donde el motor lee la fuente **y el secreto no aparece** ni en el plan, ni en los logs, ni en el ledger. Es el gate que puede obligar a rediseñar la fase |
| **T·4** | **El delta**: `MERGE INTO … USING (SELECT … WHERE cursor > x)` en vez de `table.upsert` | `ratify` dice `committed` sobre una incremental (§7) |
| **T·5** | **Retirar**, pieza a pieza, con trinquete por cada una | `grep` a 0 + un `check:` que lo mantenga |

⚠️ **T·2 es el gate que justifica la fase ante alguien que no la quiera hacer**, y por
eso va antes que retirar nada: convierte «es más elegante» en «pierde menos dato».

---

## 4·bis · 🏁 T·0 — MEDIDO (2026-08-13)

`infra/gke/t0-ingesta-jdbc.yaml` — Postgres desechable levantado en el namespace,
Spark en `--master local[1]`, todo destruido al acabar. **No tocó producción**: ni
`carbon-connect`, ni el warehouse, ni un dato de cliente.

*(Se bajó a un Job de un pod porque el nodo está al **88 % de CPU y 87 % de memoria**
en requests — el perfil de `s2` (driver + 2 executors) no cabía.)*

```
GATE 1  driver org.postgresql.Driver CARGADO           ← por `--packages` (Ivy)
GATE 2  count(*) = 1                                   ← Spark LEE Postgres por JDBC
GATE 5  negativo OK (tabla inexistente → excepción)
```

⇒ **La Fase A se sostiene.** El driver entra por el mismo mecanismo que Iceberg —una
coordenada Maven en `--packages`—, y el CR `carbon-connect` ya lo usa para dos.

### ⭐⭐ El diferencial de tipos — lo que decide si la fase merece la pena

| Columna origen | HOY | SPARK | |
|---|---|---|---|
| `numeric(20,10)` | `decimal(38,9)` | **`decimal(20,10)`** | ⭐ **MEJORA** |
| `text[]` | `string` (JSON) | **`array<string>`** | ⭐ **MEJORA** |
| `time` | `time` | `timestamp` | ⛔ **REGRESIÓN** |
| `smallint` | `int` | `smallint` | ⚠️ falsa alarma (§ abajo) |
| las otras 11 | — | — | = |

⭐ **Y la mejora está probada EN EL VALOR, no sólo en el tipo:** la fila llevaba
`1.0123456789` —diez decimales— y llegó **entera**. Por el carril de hoy el décimo se
cae en silencio, porque `Decimal` mapea a `decimal(38,9)` **fijo**.

> Eso es lo que convierte *«es más elegante»* en *«pierde menos dato»*, que era el
> propósito del gate.

### ⚠️ Tres reservas del instrumento, y una es un fallo mío

1. ⛔ **`time → timestamp` es la única regresión real.** El dialecto JDBC de Spark no
   tiene tipo TIME y lo eleva a `timestamp`, inventando fecha. Iceberg **sí** tiene
   `time`, y el carril de hoy lo mapea bien. Hay que resolverlo (cast explícito en el
   `SELECT`, o dialecto propio) antes de retirar nada.
2. ⚠️ **`smallint` NO es una regresión: es mi comparación la que está mal planteada.**
   Comparé **tipos de Spark** contra **tipos de Iceberg**. Iceberg no tiene entero de
   16 bits, así que al escribir volvería a `int` y el punto desaparece. **La
   comparación buena es Iceberg-contra-Iceberg, y ésa exige la escritura (T·1).**
3. ⛔ **Y el diferencial TAPÓ un empate que no lo es.** Normalicé `timestamptz` y
   `timestamp` a la misma familia para no contar ruido, y con eso escondí que **Spark
   colapsa las DOS variantes de Postgres en un solo `timestamp`**. Hoy el carril
   inventa zona para el local; Spark pierde la zona del que sí la tiene. **Ninguno de
   los dos es fiel, y el carril nuevo no lo arregla.** Una normalización que evita
   ruido puede esconder señal — hay que declararla.

### ⚠️ Y un fallo del gate 1, que es la lección más cara

La v1 comprobaba el driver con `_jvm.java.lang.Class.forName(...)` y dio **FALLO con el
driver perfectamente resuelto** — el log de Ivy lo mostraba descargado y añadido al
contexto. `Class.forName` usa el classloader del llamante, que vía py4j es el del
sistema, y los jars de `--packages` viven en el de usuario.

⇒ Dos correcciones, y la segunda importa más: se pregunta con el **context
classloader**, y **el gate pasó a ser informativo**. Hacía `sys.exit(1)`, así que un
fallo del instrumento **abortó la medición entera** — una sonda escrita para separar
dos causas introdujo una tercera y se paró en ella (regla 52).

---

## 4·ter · ⛔ T·1 — ROJO, y lo que encuentra vale más que un verde (2026-08-13)

`infra/gke/t1-ingesta-ctas.yaml` · identidad `lakekeeper-spark-etl` (rol `writer`:
el único de los que viven en el cluster que puede crear **y soltar** lo que crea).

**Lo que SÍ quedó probado:**

```
GATE 1  namespaces = ['main','prod','karma']   ← el prefijo de inquilino viaja
GATE 2  bounds reales lo=1 hi=5000 · particiones de lectura = 4
        (fetchsize=10000, partitionColumn=id, bounds LEÍDOS de la fuente)
```

**Y donde murió:**

```
AtomicCreateTableAsSelectExec → writeToTable → commitStagedChanges
  RESTException 404: la tabla no existe en este catálogo (main.default.t1_canary_ctas)
```

### ⛔ ① Spark hace CTAS **ATÓMICO**, y la cara no lo sirve

`CREATE TABLE … AS SELECT` **no es una operación REST**: Spark **escenifica** la tabla
(`stage-create`), escribe los ficheros, y **commitea lo escenificado** en una llamada
aparte. Son tres operaciones, y la tercera muere con el `unknown-table` de la cara
sobre el **nombre lógico**.

> ⭐ **La cara nació midiendo el `CREATE TABLE` del SQL Editor, que es `CREATE` +
> `INSERT` por separado.** El camino atómico es otro, y **nunca se había ejercido**.
> Es la regla 51 otra vez: el canary ve lo que los tests no.

### ⛔⛔ ② Un fallo DESPUÉS de materializar deja huérfana la fila de Index

La compensación de la cara (`compensateMaterialise`) sólo corre `if (materializado &&
!res.ok)` — es decir, **si el `createTable` de aguas arriba rechaza**. Aquí ese paso
fue bien y el fallo llegó en una llamada REST **posterior**, así que no compensó nada.

Medido, y limpiado a mano:

```
datasets → t1_canary_ctas · row_count 0 · created_by lakekeeper-spark-etl
           físico: prod.w_7b50….ds_f9d32d1c…
¿hay tabla en el catálogo? → 404   ⇒ fila huérfana PURA (sin bytes detrás)
```

### ⛔⛔ ③ Y el motor **no puede repararlo solo**: `DROP` no reconcilia Index

La segunda pasada murió con `TABLE_OR_VIEW_ALREADY_EXISTS` **después de un
`DROP TABLE IF EXISTS` que no lanzó**. ⇒ el `DROP` se llevó (o no encontró) la tabla
del catálogo y **dejó la fila de Index en pie**, así que el `CREATE` siguiente la
sigue viendo.

> ⛔ **Ésta es la peor de las tres**: una deriva que el motor crea y **no puede
> deshacer**, y que además **bloquea el reintento**. La cara materializa al crear y no
> reconcilia al soltar — las dos mitades de W4 no están.

### ⚠️ ④ Menor: `…/tables/{t}/metrics` no está gobernada

`RESTMetricsReporter` la llama tras cada scan y recibe el 404 honesto de la cara
(*«operación no gobernada»*). **No es fatal** —queda en `WARN`— pero ensucia el log de
cualquier motor real. Está en la lista de rutas que la cara deja fuera a propósito.

### Lo que esto NO dice

⚠️ **No dice que la ingesta como query no funcione.** Dice que **la cara no sirve el
camino atómico**, que es distinto y es reparable. El de dos pasos no llegó a medirse
—lo bloqueó el huérfano de ②— así que sigue ⏳.

### El orden que sale de aquí

| | Qué | Gate |
|---|---|---|
| **T·1·a** | **Compensar también los fallos posteriores** — el registro en Index tiene que deshacerse si la tabla no llega a existir | Un CTAS atómico fallido deja **0 filas** en `datasets` |
| **T·1·b** | **`dropTable` reconcilia Index** | Soltar una tabla y que el `CREATE` siguiente **funcione** |
| **T·1·c** | **Servir el camino atómico** (`stage-create` + commit escenificado) | El CTAS de Spark pasa entero |
| **T·1·d** | Medir el camino de dos pasos, que es el que la cara ya sirve | `CREATE` + `INSERT … SELECT` verde, con firma y asiento |

⭐ **Y a/b son de la cara, no de la ingesta**: los sufre igual cualquier motor que
escriba. Salen de aquí porque este canary fue el primero en ejercerlos.

---

## 5 · FASE B — la fuente pasa a ser un OBJETO

Medido en G2: montar un catálogo ajeno **funciona con el bucle cerrado** —se creó un
schema a través de Gravitino y el catálogo de abajo lo vio—, y se adopta como
**superposición**, sin migrar y reversible:

```
la cara ──▶ Gravitino (tipos + federación) ──▶ Lakekeeper (sigue siendo el registro)
```

Lo que compra, y sólo se puede comprar aquí:

1. **El contrato ODCS deja de faltar.** `INGESTION.md` ya dice que *«no falta
   información para el contrato, falta el objeto donde ponerla»* — el objeto es éste.
2. **El dataset es gobernable antes de copiarse un byte.** Grants y etiquetas dejan de
   llegar tarde, que es lo que F·3 del plano gobernado persigue.
3. **Un solo modelo de tipos** — el concepto ⑮ del mapa, hoy dos planos que no se
   hablan.

### ⚠️ Corrección al repaso §4·5·ter

Dice *«adoptarlo no nos da gobernanza»* apoyándose en el 405 de `/roles`. **Ese 405 es
`gravitino.authorization.enable` SIN PONER, no un techo del producto** — y el servidor
completo no está en pie. La afirmación honesta es **«no la hemos medido encendida»**.
Es exactamente el error que el propio repaso nombra en §4·2: *«un argumento construido
sobre capacidades que no hemos encendido no compara dos sistemas: compara dos
folletos»*.

⇒ **Gate B·0, antes de cualquier juicio sobre su gobernanza:** levantar el metalake
completo con `authorization.enable=true` y medir `/roles`, `/users`, `/groups` — y si
su modelo se deriva de algo nuestro o se declara, que es la pregunta del §2 del plano
gobernado.

---

## 6 · Lo que **NO** desaparece — para que esto no se lea como un folleto

- ⛔ **El calendario y el cursor.** CTAS es un snapshot completo. Quién decide *cuándo*
  y *desde dónde* sigue siendo del control-plane. El worker no muere: **adelgaza a
  planificador**.
- ⛔ **El CDC.** Federar no da captura de cambios. `lib/workers/cdc` sigue igual.
- ⛔ **La política.** Ni Gravitino ni Spark la traen: se sigue escribiendo aquí.
- ⚠️ **La red.** Hoy el worker de Railway alcanza el Postgres del cliente; mañana tiene
  que alcanzarlo el executor de GKE. Es un problema de egress, y es real.
- ⚠️ **La CPU.** El repaso midió el cluster **al 88 %**, con `CPUS_ALL_REGIONS = 12`.
  La ingesta pasaría a competir con el SQL Editor por el mismo cómputo.

---

## 7 · Qué le hace esto a I·1·b y a I·2

- **I·1·b (apuntar el escritor a la cara) sigue valiendo, y baja de rango.** Es la red
  mientras el tubo viva, y su coste ya está pagado salvo el release. Pero si T·0 y T·1
  salen verdes, la vida restante del tubo es corta — y eso cambia cuánto merece
  invertir en gobernarlo.
- ⭐⭐ **I·2 se DISUELVE, no se resuelve.** Su problema entero es que `table.upsert()`
  de pyiceberg no acepta `snapshot_properties`, y de ahí que `isAttributable()` declare
  `upsert` no-verificable. **Un `MERGE INTO` por la puerta no tiene ese problema**: lo
  firma la cara como cualquier otro commit. La pieza no hay que construirla — hay que
  quitar la que la hacía necesaria.

---

## 8 · Lo que está SIN MEDIR (⏳) — y decide

| | Qué | Por qué decide |
|---|---|---|
| 🏁 | ~~Driver JDBC en la imagen~~ | **MEDIDO**: entra por `--packages` (§4·bis) |
| ⛔ | **`time → timestamp`** — la única regresión medida | Bloquea retirar el traductor: hoy ese tipo se mapea bien y el carril nuevo lo degrada |
| ⛔ | **La fidelidad de zona horaria** — ninguno de los dos carriles la conserva | Lo tapó mi propia normalización (§4·bis). Es un problema **preexistente**, no de la fase, pero deja de poder ignorarse |
| ⏳ | **Lectura particionada** (`partitionColumn`/`numPartitions`) contra una fuente real | Es lo que sustituye al fan-out. Sin ella, la fase no escala y el fan-out no se puede retirar |
| ⏳ | **Egress GKE → Postgres del cliente** | Puede exigir VPC/peering por cliente, y eso es infraestructura, no código |
| ⏳ | **El secreto en el motor** (T·3) | Puede obligar a un broker de credenciales y cambiar la forma de la fase |
| ⏳ | **Gravitino con autorización encendida** (B·0) | Corrige el juicio de §4·5·ter |

---

## 9 · La frase que resume el approach

> **El sustrato ya está puesto; lo que falta es dejar de rodearlo.** Spark, la cara,
> Junction, el plan-reader, el ledger y la firma del commit existen y funcionan — y la
> ingesta, que es por donde entra el 100 % del dato nuevo, es la única superficie que
> los esquiva enteros, con un tubo escrito a mano cuando no había ninguno de ellos.
