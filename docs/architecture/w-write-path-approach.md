# W · El camino de ESCRITURA del SQL Editor — approach

> **Fecha: 2026-08-10.** Sucede a [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md)
> §B4, que planteó «el brazo de escritura» como una fase más del puente. **No lo es.**
> Este documento existe porque al medirlo aparecieron cuatro bloqueantes que ese plan
> no contemplaba, y uno de ellos —los sort orders huérfanos— no está en ningún sitio.
>
> **Regla, la de siempre: cada hecho lleva el comando que lo demuestra.** Lo que no lo
> lleva va marcado como decisión (§4) o como riesgo (§7).
>
> Manda [`sustrato-03.md`](sustrato-03.md) donde discrepen.

---

## 1 · Qué se construye, y por qué no es «dejar escribir a Spark»

**El DML del SQL Editor hoy NO es atribuible.** La última transacción del editor en el
ledger:

```json
{"sink":"iceberg_native","engine":"duckdb","writer":"sql-editor.dml","attributable":false}
```

`attributable: false` significa que **el dato y su procedencia se pueden
desincronizar**: DuckDB no firma el commit, así que nadie puede probar después qué
operación produjo qué snapshot. `ratify.ts` ya tiene un veredicto para eso —
`unverifiable` — y lo emite porque no le queda otra.

Spark **sí** sabe hacerlo. S5·1 lo cerró: las opciones `snapshot-property.*` viajan
**dentro del mismo commit** que los datos, y el ledger lo refleja:

```json
{"sink":"iceberg_native","engine":"spark","writer":"s5-1-gate","attributable":true}
```

⇒ Migrar la escritura del editor a Spark no es un cambio de motor: es **cerrar el
agujero de procedencia** y, de paso, mover el punto de aplicación de la política.

⚠️ **Y ése es el cambio de verdad.** Hoy hay dos caminos con dos aplicadores:

| Camino | Pasa por la cara | Quién aplica |
|---|---|---|
| **DuckDB** (el DML de hoy) | ⛔ **NO** — cero eventos en `access_events` | OpenFGA |
| **Spark** (lo que se propone) | ✅ sí | **Index** |

---

## 2 · Lo MEDIDO — el estado real, no el documentado

```bash
# el DML actual no es atribuible, y el ledger tiene entradas colgadas
select type, status, count(*) from dataset_transactions group by 1,2;
#   SNAPSHOT/committed 868 · APPEND/open 9 · UPDATE/open 6 · …  ⇒ 10 abiertas, la más vieja del 01-08

# NINGÚN principal de lectura tiene privilegios de escritura
select principal_id, privilege from principal_grants where privilege like '%WRITE%';
#   lakekeeper-spark-maintenance → TABLE_WRITE_DATA · TABLE_WRITE_PROPERTIES
#   lakekeeper-spark             → (ninguno)
#   lakekeeper-duck-server       → (ninguno)   ← y aun así escribe: no pasa por la cara
```

**Las cuatro sondas contra el sistema vivo**, por el puente:

| Sonda | Resultado |
|---|---|
| `SELECT * FROM main.test.animal_events` | ✅ **SUCCEEDED** — la lectura está cerrada |
| `INSERT INTO main.test.animal_events … WHERE 1=0` | ⛔ `ValidationException: Cannot find source column for sort field: identity(1) ASC NULLS LAST` |
| `CREATE TABLE main.test.__probe (id INT)` | ⛔ `Forbidden: … no puede loadTable (**unknown-table**)` |
| `ALTER TABLE … WRITE UNORDERED` | ⛔ `ForbiddenException` |

⇒ **La escritura no falla por una razón: falla por tres, y en cascada.**

### ⛔⛔ El bloqueante que no estaba en ningún documento

**Diez tablas tienen un SORT ORDER HUÉRFANO.** El sort order apunta al field-id `1` —
la columna de identidad legacy que retiró `scripts/duckdb/drop-legacy-identity-columns.ts`—
y esa columna ya no existe en el schema.

```
tablas inspeccionadas : 119
con sort order huérfano: 10   (todas source-id 1)
   main.default.caretakers · main.default.fighter_jets · main.test.diets ·
   main.test.animal_events · main.test.bronze_sellers · main.test.censo_poblacional · …
```

⭐ **La lectura funciona y la escritura no**, porque Spark sólo *vincula* el sort order
al escribir. Por eso el problema llevaba meses invisible: **ningún gate de lectura podía
verlo**.

Y es un defecto conocido de Iceberg —[`apache/iceberg#8614`](https://github.com/apache/iceberg/issues/8614),
*«Dropping a previous Iceberg sort order field causes ValidationException»*— **cerrado
como «not planned»**, igual que el de la renovación de tokens. Dos bugs upstream sin
dueño en el mismo camino.

### Y la deriva, ahora cuantificada

**32 tablas físicas sin dataset en Index** (403 `unknown-table` al cargarlas). El
sustrato la mencionaba en cualitativo; ahora tiene número.

---

## 3 · Lo que dice la industria

| Pregunta | Lo que hace el sector |
|---|---|
| **¿Quién es el escritor: el usuario o el servicio?** | **El servicio.** Unity Catalog usa *«an internal warehouse identity, not the user identity»* para refrescos gobernados. La trazabilidad no vive en la credencial de storage: vive en el **log del catálogo**, que registra cada vend con *«which engine, which table, which operation, at what time»*. |
| **¿Dónde se aplica la política?** | **Una vez, en el catálogo.** *«Governance is applied once at the catalog level, and any engine accessing the catalog adheres to the same rules»* — que es exactamente lo que la cara ya hace para lectura. |
| **¿Cómo se hace una escritura gobernada y atómica?** | **Write-Audit-Publish sobre branches de Iceberg.** Se escribe a una branch aislada, se audita y se publica con `fast-forward` o `cherry-pick`: metadata-only, atómico, zero-copy. ⭐ *«Apache Spark is the **only** compute engine that fully supports this pattern.»* |
| **¿Y la idempotencia de un reintento?** | **`WAP.id`**: la operación se marca ANTES de ejecutar; Iceberg reconoce el id y no duplica. |
| **¿Quién crea la tabla?** | El catálogo. En Unity Catalog `CREATE TABLE` exige permiso **en el schema padre** y es el catálogo quien crea el directorio con **nombre generado**. El usuario pone el nombre lógico; el catálogo, el físico. |

---

## 4 · Las decisiones, con su porqué

### ⭐ D1 · El escritor es un PRINCIPAL DE SERVICIO, y la política es de Index

No hay identity passthrough. El sustrato ya lo descartó (§5: «la cara es un proxy de
confianza») y el estándar lo respalda: la auditoría no depende de que el token de
storage lleve el nombre del usuario, sino de que **el catálogo registre quién pidió
qué**. Eso ya existe: `access_events` + `carbon.operation-id` en el snapshot.

### ⭐ D2 · UN principal para leer y escribir — y el menor privilegio se aplica POR DATASET

El puente sostiene **una sesión por inquilino** y una sesión Spark tiene **un**
principal. Las alternativas —dos catálogos en la sesión, o dos sesiones— o ensucian el
SQL del usuario (`INSERT INTO carbon_w…`) o duplican el coste de sesión fría, que es el
**47×** que manda sobre el diseño del puente.

⇒ `lakekeeper-spark` recibe `TABLE_WRITE_DATA` + `TABLE_WRITE_PROPERTIES`. **El control
de quién escribe qué NO se hace por principal: se hace por dataset en Index**, que es
donde vive la política real y donde ya se aplica la lectura.

⚠️ **Esto ROMPE a propósito el criterio que se usó para la lectura** («paridad exacta
con el motor reemplazado»). Allí valía porque DuckDB leía por la cara. Aquí no aplica:
**DuckDB escribe sin pasar por la cara**, así que no hay paridad que copiar. El criterio
correcto aquí es el del catálogo: privilegio al conducto, política al objeto.

### ⭐ D3 · WAP **no** para el DML interactivo — pero `WAP.id` **sí**, y por otra razón

Un `INSERT` de un usuario en un editor no necesita una fase de auditoría: añadiría
latencia y una branch por sentencia a cambio de nada.

**Pero hay un problema real que `WAP.id` resuelve y que ya está medido: las 10
transacciones `open` colgadas.** Hoy `withDmlControlPlane` abre la transacción, ejecuta
y la cierra; si el proceso muere entre el commit de Iceberg y el cierre del ledger,
queda una entrada abierta — y el dato está escrito. Eso es precisamente lo que se ve en
la tabla.

⇒ Se reusa **el mismo `carbon.operation-id` que ya viaja en el snapshot** como `WAP.id`.
Una sola marca que sirve para las dos cosas: **atribuir** (S5·1) y **deduplicar** un
reintento. Sin ledger nuevo, sin branch por sentencia.

⭐ WAP completo (branch + audit + publish) se reserva para cuando existan las
expectations de calidad. Entonces será el mecanismo correcto — no ahora.

### ⭐ D4 · El `CREATE TABLE` lo materializa LA CARA

Hoy `createTable` muere con `unknown-table` porque la cara exige que el dataset exista
en Index. La pieza que falta es el orden inverso, y es el de Unity Catalog:

```
motor: CREATE TABLE main.default.ventas
   → la cara autoriza CREATE en el SCHEMA padre (no en la tabla, que no existe)
   → la cara CREA el dataset en Index  ⇒ obtiene su uuid
   → reenvía a Lakekeeper como `ds_<uuid>`      (el nombre físico lo pone el catálogo)
   → devuelve al motor el nombre LÓGICO
```

Es la misma asimetría que ya resolvió la lectura el 08-10: **el usuario nombra, el
catálogo identifica**.

### D5 · Los sort orders se reparan con `WRITE UNORDERED`, y va PRIMERO

Es la única forma documentada de retirar una referencia huérfana sin recrear la tabla.
⚠️ **Medido: hoy devuelve `ForbiddenException`** ⇒ la reparación depende de D2. Por eso
los grants no son «una fase más»: son el prerrequisito de todas.

---

## 5 · Las fases, con su gate

Cada gate enumera sus salidas válidas y **sale con código propio**; ninguno aprueba por
ausencia de error (§12·1 del sustrato).

| | Fase | Gate |
|---|---|---|
| **W0** | ⭐ **Grants de escritura** a `lakekeeper-spark` (D2) | `ALTER TABLE … WRITE UNORDERED` deja de dar `Forbidden` · **y el control negativo**: un dataset SIN grant sigue denegado |
| **W1** | ⭐ **Reparar los 10 sort orders** (D5) | el barrido de las 119 tablas da **0 huérfanos** · y un `INSERT … WHERE 1=0` pasa en las 10 |
| **W2** | **El brazo de escritura del puente** — `sparkEngine.write`, `elegirMotorDeLectura(write)` → spark | un `INSERT` real por el editor deja un snapshot **con `carbon.operation-id`** · y `attributable: true` en el ledger |
| **W3** | **Idempotencia** — `carbon.operation-id` como `WAP.id` (D3) | ejecutar **dos veces** la misma operación deja **UNA** fila · las txn `open` se cierran solas |
| **W4** | **`CREATE TABLE` por la cara** (D4) | crear desde el editor produce dataset en Index **y** tabla física, con el nombre lógico del usuario · y el negativo: sin permiso en el schema, denegado |
| **W5** | **Limpieza** — 10 txn colgadas (`ratifyOpenTransactions`) + 32 tablas huérfanas | `dataset_transactions where status='open'` → 0 · y el censo Index↔físico cuadra |

⭐ **W0 y W1 son prerrequisitos duros de todo lo demás.** W2 no puede ni intentarse antes.

### El orden NO es negociable, y está medido

```
ALTER TABLE … WRITE UNORDERED   →  Forbidden        (necesita W0)
INSERT INTO …                   →  ValidationException  (necesita W1)
CREATE TABLE …                  →  unknown-table    (necesita W4)
```

Cada uno tapa al siguiente. Intentar W2 antes de W1 sólo produce el error de W1 otra vez.

---

## 6 · Lo que este plan NO resuelve — dicho antes, no después

| | |
|---|---|
| **El dialecto de escritura** | El DML del editor pasa de DuckDB SQL a Spark SQL. `MERGE INTO` existe en los dos, pero la semántica ANSI de Spark 4 **lanza** donde DuckDB devolvía `null`. Hay que medirlo con el corpus, igual que B5 midió la lectura |
| **La concurrencia de escritura** | Dos usuarios escribiendo la misma tabla ⇒ el CAS de Lakekeeper rechaza uno. Hoy no hay reintento con backoff en el camino del editor |
| **Row/column-level security** | La política llega hasta TABLA. Un `UPDATE` que sólo debería tocar ciertas filas no se puede acotar hoy |
| **La branch de WAP completa** | Diferida a propósito (D3). Cuando existan expectations |
| **Las 32 tablas huérfanas** | W5 las censa; **qué hacer con ellas —adoptar o borrar— es decisión del owner**, no de este plan |

---

## 7 · Riesgos, y cuál vigilar

1. ⭐⭐ **`WRITE UNORDERED` no está confirmado como reparación por ninguna fuente
   oficial** — el issue upstream está cerrado sin arreglo y la documentación no lo
   afirma. **W1 empieza probándolo en UNA tabla** (`main.test.censo_poblacional`, 4
   filas) antes de tocar las otras nueve. Si no repara, el plan B es recrear la tabla,
   que es caro y hay que saberlo pronto.
2. **Dar escritura a `lakekeeper-spark` amplía el radio de ese principal.** Se acepta
   con D2, pero conviene recordar que `BRIDGE_JWT_SECRET` es **simétrico** y sigue en
   la lista de secretos por rotar: quien lo tenga acuña tokens para cualquier
   inquilino, y a partir de W0 esos tokens también escriben.
3. **El editor pasa a poder destruir datos.** Hasta hoy la escritura era de DuckDB por
   otro camino; a partir de W2 un `DELETE` del editor va por la puerta. El
   `writeTarget` declarado (no parseado del SQL) sigue siendo el cerrojo, y hay que
   mantenerlo.
4. **La deriva Index↔físico crece si W4 falla a medias**: un `CREATE` que registre el
   dataset y luego no cree la tabla física deja una fila fantasma. W4 necesita
   compensación, y `compensate.ts` ya existe.

---

## 8 · Documentos

| Doc | Para qué |
|---|---|
| ⭐ [`sustrato-03.md`](sustrato-03.md) | la foto completa. Manda sobre esto |
| [`b-spark-bridge-approach.md`](b-spark-bridge-approach.md) | el puente · §B4 queda **sustituido** por este documento |
| [`s5-write-maintenance-approach.md`](s5-write-maintenance-approach.md) | el mantenimiento Iceberg (B7), que comparte los grants de W0 |
