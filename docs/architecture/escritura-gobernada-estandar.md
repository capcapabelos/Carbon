# ⭐⭐⭐ EL ESTÁNDAR DE ESCRITURA GOBERNADA

> **Abierto: 2026-08-13.** Esto no es un approach ni una pieza: es **el contrato que
> toda escritura al warehouse tiene que cumplir**, y la tabla de quién lo cumple hoy.
>
> **Regla de la casa: cada invariante lleva el fallo MEDIDO que lo obligó.** Un
> invariante sin su fallo es una preferencia.

---

## 1 · Por qué un estándar, y no otra migración

Llevamos seis superficies de escritura y cada una se fabricó su propio camino: el
editor por la puerta, la ingesta por un tubo propio, los pipelines por otro, la API
por un cuarto. Y cada vez que una falla, se arregla **esa**.

> ⛔ **Migrar superficie a superficie es rodear el problema.** El problema es que no
> hay un contrato que diga qué significa «escribir bien», así que cada superficie
> inventa el suyo — que es exactamente la regla 47 aplicada a la escritura: *cuando el
> modelo no alcanza, cada superficie se fabrica el suyo*.

⇒ Se extrae el contrato del único camino que ya tiene las piezas juntas —el **write
path del SQL Editor**— y se convierte en la vara. A partir de ahí:

- **admitir un escritor nuevo** = demostrar que cumple los siete;
- **retirar uno viejo** = enseñar cuáles incumple.

⚠️ **Y el editor no es el ejemplo perfecto: es el que más lejos ha llegado.** Lo que
él mismo no cumple está en §5, porque un estándar que se declara ya cumplido no sirve
para medir a nadie.

---

## 2 · Los siete invariantes

### I·1 · El destino se DECLARA — no se parsea, no se deduce

El llamante declara **a qué tabla escribe** (`opts.writeTarget`), la puerta lo resuelve
contra el catálogo y lo autoriza. El motor lo **impone server-side**: si el DML toca
otra tabla, 403.

> ⛔ **El fallo que lo obligó:** el SQL tratado como TEXTO. Seis bugs, una causa
> (`mapa-computo.md`). Deducir el destino de la sentencia es adivinar, y adivinar en
> una escritura es escribir donde nadie autorizó.

⭐ **Y el plan del motor puede mandar** (`PLAN_MANDA`) con **fallo cerrado**: si el
plan no dice el destino, no se escribe.

**Gate:** un DML cuyo destino no coincide con el declarado → rechazado por el motor,
no por la puerta.

### I·2 · La tenencia se comprueba objeto a objeto

El destino se resuelve por el **mismo catálogo del principal** y ha de vivir en el
**mismo workspace** que las tablas leídas.

> ⛔ **El fallo:** un principal con permisos en su inquilino podía nombrar la tabla de
> otro bajo su propio prefijo. La decisión salía correcta **por accidente** y el
> evento quedaba anotado contra el workspace equivocado — *una auditoría que miente es
> peor que no tenerla*.

**Gate:** nombrar una tabla ajena bajo el prefijo propio → 403, y el intento anotado
contra el inquilino que DECLARÓ ser.

### I·3 · ⭐⭐ El control-plane es de la PUERTA, nunca del motor

La puerta abre la transacción de ledger **antes** de tocar el data-plane, y la cierra
después. El motor sólo ejecuta.

> ⛔ **El fallo:** un DML directo al adaptador **commitea en el catálogo sin dejar
> `dataset_transactions` ni `iceberg_sync_log`**, y el oráculo de frescura no se entera
> nunca. Es el hueco que bloqueó F4b hasta que se cerró con `withDmlControlPlane`.

⚠️ Y el orden importa: **Index primero, almacenamiento después**. Al revés deja bytes
que nadie gobierna — 55 tablas huérfanas lo demostraron (W5·c).

**Gate:** una escritura por esa superficie deja fila en `dataset_transactions` **y**
en `iceberg_sync_log`.

### I·4 · ⭐⭐ La operación se FIRMA DENTRO del commit

El id de la txn de ledger viaja en `snapshot_properties` (`carbon.operation-id`), en
el **mismo commit** que los datos.

> ⛔ **El fallo:** sin firma, *«¿aterrizó la mía?»* sólo se puede contestar por
> correlación temporal. Y cuando el proceso muere entre el commit y su registro, la
> transacción queda `open` para siempre. Se midieron 5 así, con su reparador escrito y
> sin llamar.

⭐ **Quien firma es la CARA**, no el motor: vale para cualquier motor sin tocarlo, y es
el único sitio que sabe quién pregunta.

**Gate:** `getOperationStatus(dataset, txnId)` encuentra el snapshot ⇒ `ratify` dice
`committed`.

### I·5 · Los hechos se PREGUNTAN; lo que no se sabe se declara desconocido

El total de filas, el snapshot vigente y la atribución **se le preguntan al catálogo**
(lectura de metadata, no escaneo). Y lo que no se puede saber **se marca como tal**.

> ⛔ **El fallo:** el control-plane afirmaba tres cosas sin comprobarlas — escribía el
> **delta** de un DML en `datasets.row_count` (corrompiendo las stats en silencio),
> registraba el snapshot como `null` con la nota «el motor no lo devuelve», y ponía
> `has_identity: true` LITERAL. *Una llamada, tres mentiras menos.*

⭐ Y su corolario, que es el que más cuesta: **una escritura no atribuible se declara
`attributable: false`** para que `ratify` no concluya en falso. *Jamás se está en
posición de DEMOSTRAR que nada aterrizó* si el `catch` cubre también el registro.

**Gate:** un DML devuelve el total real, no el delta; y una escritura sin firma sale
`unverifiable`, nunca `aborted`.

### I·6 · Toda decisión de autorización deja asiento

Permitida o denegada, la decisión se anota en `access_events` con el principal, el
securable, la operación y el motivo.

> ⛔ **El fallo:** la ingesta escribe hoy el 100 % del dato nuevo y **no deja ni un
> asiento**. Lo que no queda anotado no se puede auditar ni reconciliar.

**Gate:** una escritura por esa superficie aparece en `access_events`.

### I·7 · Dos preguntas, no una

La cara pregunta **«¿puede este MOTOR?»**. La puerta pregunta **«¿puede esta
PERSONA?»** (`USER_AUTHZ` sobre `principal_grants`).

> ⛔ **El fallo:** durante mucho tiempo sólo existía la primera. Los 368 grants eran
> todos de servicios y no había ni uno de usuario — la pieza ausente que explicaba
> cinco síntomas distintos (§7·sexies del plano gobernado).

**Gate:** un usuario sin grant recibe una denegación real, con control negativo.

---

## 3 · ⭐ La tabla de conformidad — quién cumple qué, HOY

| Superficie | I·1 destino | I·2 tenencia | I·3 control-plane | I·4 firma | I·5 preguntar | I·6 asiento | I·7 persona |
|---|---|---|---|---|---|---|---|
| **`sql-editor.dml`** (el norte) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 `shadow` |
| **`sync.full` / `incremental` / `append`** (la ingesta) | ⛔ | ⛔ | 🟡 propio | 🟡 sólo `replace` | 🟡 | ⛔ | ⛔ |
| **`ingest.api`** | ⛔ | 🟡 | 🟡 propio | 🟡 | 🟡 | ⛔ | ⛔ |
| **`cdc.append`** | ⛔ | ⛔ | 🟡 propio | 🟡 | 🟡 | ⛔ | ⛔ |
| **`pipeline.output`** | ⛔ | 🟡 | 🟡 propio | 🟡 | 🟡 | ⛔ | ⛔ |
| **`manual.table`** | ⛔ | 🟡 | 🟡 propio | 🟡 | 🟡 | ⛔ | ⛔ |
| **`row.edit`** | — | — | — | — | — | — | — |

*(🟡 «propio» = tiene control-plane, pero el SUYO (`withNativeControlPlane`), no el de
la puerta. Cumple el espíritu de I·3 y no el de I·6, porque no pasa por la cara.)*

### Lo que la tabla dice de un vistazo

> ⭐⭐ **La columna que decide es I·6.** Cinco de las seis superficies no dejan asiento
> — y todas por la MISMA causa: **no pasan por la cara**. No son seis problemas: es
> uno, seis veces.

Y la segunda lectura: **la ingesta suspende en seis de siete**. Eso no se arregla
migrando su tubo pieza a pieza — se arregla haciendo que la escritura sea una sentencia
por la puerta, que es lo que dice `ingesta-como-query-approach.md`. **El estándar y ese
approach son la misma conclusión por dos caminos.**

---

## 4 · Cómo se usa

```
ADMITIR un escritor nuevo   → demostrar los siete, con su gate. No hay excepción
                              tácita: la que haga falta se ANOTA con su motivo.
RETIRAR uno viejo           → enseñar cuáles incumple. La tabla es el argumento.
DISCUTIR una superficie     → se discute contra la fila, no contra la opinión.
```

⭐ **Y el orden de ataque sale solo de la tabla**: se empieza por el invariante que más
superficies incumplen (I·6, cinco de seis), no por la superficie que más molesta.

---

## 5 · ⚠️ Lo que el NORTE tampoco cumple

Un estándar que se declara ya cumplido no mide a nadie. El editor:

- **I·7 está en `shadow`**: mide y calla. Los grants existen y **todavía no gobiernan**.
- **Una escritura toca UNA tabla** (`writeTarget` es uno). El catálogo ya declara
  `POST …/transactions/commit` y está sin estrenar.
- **Sin reintento ante conflicto de commit** — Iceberg es optimista y el perdedor debe
  reintentar.
- **Sin nivel de aislamiento declarado** (serializable vs snapshot).
- **Una sentencia por ejecución** ⇒ no hay transacción multi-sentencia.

⇒ Estos cinco no son deuda del editor: son **los invariantes 8 a 12 que el estándar
todavía no puede exigir a nadie**, porque nadie los cumple. Se nombran para que entren
como invariantes el día que el primero los cumpla, y no como sorpresa.

---

## 6 · La frase que resume

> **No hay seis problemas de escritura: hay uno, seis veces.** Cada superficie se
> fabricó su camino porque no existía la vara. La vara es esto — y lo primero que mide
> es que **cinco de seis no dejan asiento, todas por no pasar por la cara**.
