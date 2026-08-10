# W4 · `CREATE TABLE` desde el editor — mini-spec

> **Fecha: 2026-08-10.** Desarrolla la fase **W4** de
> [`w-write-path-approach.md`](w-write-path-approach.md) §D4.
>
> Existe porque al medirlo el bloqueante resultó ser **otro** que el que el approach
> nombra, y porque hay una decisión de gobernanza que ese plan no contempla: **el
> motor entra con una identidad de SERVICIO, así que un `CREATE` autorizado en el
> catálogo no puede distinguir usuarios.**
>
> **Regla, la de siempre: cada hecho lleva el comando que lo demuestra.**
>
> Manda [`sustrato-03.md`](sustrato-03.md) donde discrepen.

---

## 1 · Lo MEDIDO — no muere donde dice el approach

El approach dice: *«hoy `createTable` muere con `unknown-table` porque la cara exige
que el dataset exista en Index»*. Medido contra el sistema vivo, por el puente:

```
CREATE TABLE main.default.__w4_probe_… (id INT) USING iceberg
   → Forbidden: lakekeeper-spark-editor no puede loadTable (unknown-table)

CREATE TABLE … USING iceberg AS SELECT 1 AS id          (CTAS)
   → Forbidden: … no puede loadTable (unknown-table)

CREATE TABLE main.__ns_inexistente.… (id INT)           (namespace que no existe)
   → Forbidden: … no puede loadTable (unknown-table)
```

⭐ **Los tres mueren en `loadTable`, no en `createTable`.** El cliente Iceberg
comprueba si la tabla existe **antes** de crearla, y la cara contesta *«no puedes»*
donde lo cierto es *«no está»*. El `createTable` **no llega a intentarse nunca**.

⇒ El primer bloqueante de W4 no es la materialización: es un **código de respuesta**.

---

## 2 · Lo que dice el estándar

| | |
|---|---|
| **404 `NoSuchTableException`** | `loadTable` de una tabla **que no existe** |
| **403 `ForbiddenException`** | permisos insuficientes |
| **404 en `createTable`** | el **namespace** no existe (la tabla, obviamente, tampoco) |

⇒ **La cara viola la spec de Iceberg REST**: convierte «no existe» en «no puedes». Y
no es un matiz de purismo — es exactamente lo que impide crear una tabla, porque un
cliente que recibe 403 aborta, y uno que recibe 404 **procede a crearla**.

⭐ **Y el repo ya tenía la regla escrita**, en la resolución de nombres lógicos
(`route.ts`, W‑nombres):

> *«un nombre que no resuelve se reenvía tal cual y muere en el catálogo destino con
> su `NoSuchTableException`. **Convertirlo en 403 aquí diría "no puedes" cuando lo
> cierto es "no está"**»*

La regla existe desde el 08-10 para el resolutor… y `catalog-authz` la contradice tres
capas más abajo: `reason: 'unknown-table'` sale por el mismo `return` 403 que
`no-privilege`. **Un principio escrito en un comentario no es un gate** (§12·10).

---

## 3 · La decisión que el approach no contempla — ⭐⭐ ¿QUIÉN autoriza el `CREATE`?

D4 dice *«la cara autoriza CREATE en el SCHEMA padre»*. La autorización **ya está
modelada así** y es correcta:

```ts
createTable: { requires: ['TABLE_CREATE'], scope: 'namespace', operation: 'ddl' }
```

**Pero el principal que llega es de SERVICIO.** Para Spark, quien pregunta es
`lakekeeper-spark-editor`, no el usuario. ⇒ Autorizar el `CREATE` ahí sólo puede
responder *«¿puede el editor crear tablas en este inquilino?»*, nunca *«¿puede ESTE
usuario?»*. Todos los usuarios del workspace tendrían el mismo permiso.

Para leer y escribir eso no importa, porque **la puerta ya validó tabla por tabla
antes de llamar al motor**. Para crear, la puerta **no interviene**: hoy rechaza el
verbo.

### ⇒ D-W4·1 · El `CREATE` lo autoriza LA PUERTA, y lo materializa LA CARA

Cada uno hace aquello para lo que es el único sitio posible:

```
usuario:  CREATE TABLE ventas (id INT, …)
  puerta  → conoce al USUARIO ⇒ autoriza `TABLE_CREATE` sobre el SCHEMA destino
          → crea el dataset en Index          ⇒ obtiene su uuid
  motor   → CREATE TABLE <ns>.`ventas`        (nombre lógico, como todo lo demás)
  cara    → traduce `ventas` → `ds_<uuid>`    (ya lo hace: `catalog-names.ts`)
          → reenvía a Lakekeeper
```

⭐ **Y esto reconcilia D2, que negaba `TABLE_CREATE` al editor.** El motivo de D2 era:
*«darlo al motor abriría un segundo camino de creación — que es justo lo que produce
la deriva Index↔físico ya medida»*. Ese argumento **se sostiene sobre un mundo sin
D4**: lo que produce deriva es crear la tabla física sin que Index se entere. Aquí el
dataset **nace primero en Index** y el motor sólo materializa lo que ya está
registrado. ⇒ No hay segundo camino: hay uno, y empieza en Index.

⚠️ **El privilegio del principal deja de ser la política y pasa a ser el conducto** —
que es la formulación que este repo ya usa: *privilegio al conducto, política al
objeto*. La política de quién crea vive en Index y la aplica la puerta, contra el
usuario.

⚠️ **Y el conducto hay que cerrarlo por el otro extremo:** el puente exige un JWT
firmado con `BRIDGE_JWT_SECRET`, que sólo tiene la aplicación. Sin eso, dar
`TABLE_CREATE` al principal sí sería un agujero — se podría crear saltándose la
puerta. Es la misma dependencia que ya tiene toda la escritura, y sigue en la lista
de secretos por rotar.

### D-W4·2 · El nombre físico lo pone el catálogo, y ya funciona

Nada nuevo: `ds_<uuid>` lo genera Index al crear el dataset y la traducción la hace
`catalog-names.ts`, que ya está en producción y probada (`b6-gate-nombres`). W4 no
inventa aquí — **reusa**.

### D-W4·3 · La compensación NO es opcional, y ya hay 20 pruebas de por qué

El approach lo avisó: *«un `CREATE` que registre el dataset y luego no cree la tabla
física deja una fila fantasma»*. **W5·c lo cuantificó: hay 20 fantasmas hoy**, y 12 son
artefactos de flujos que fallaron a medias.

⇒ Si la puerta crea el dataset y el motor falla, **la puerta compensa**: borra el
dataset que acaba de crear. `compensate.ts` ya existe. Sin esto, cada `CREATE` fallido
suma una fila fantasma — y W4 se convertiría en la principal fábrica de la deriva que
W5 acaba de censar.

### D-W4·4 · CTAS entra, y no por comodidad

`CREATE TABLE … AS SELECT` es la forma en que un editor SQL crea tablas de verdad; la
tabla vacía es el caso raro. Y **no cambia el diseño**: la puerta autoriza y crea el
dataset igual, y el motor materializa con datos en vez de sin ellos.

⚠️ Lo que sí añade es que **la fuente hay que resolverla**, y el write-path hoy
**sólo cualifica el destino** — es exactamente el motivo por el que `INSERT … SELECT`
está fuera de `DML_VERBS_PERMITIDOS`. ⇒ CTAS depende de que la lectura y la escritura
compartan resolución, y eso es lo que hay que medir antes de prometerlo.

---

## 4 · Las fases, con su gate

| | Fase | Qué entrega | Gate |
|---|---|---|---|
| 🏁 **W4·0** | **«no está» deja de ser «no puedes»** — **HECHO Y DESPLEGADO** | `unknown-table` → **404 `NoSuchTableException`** | ✅ `w4-0-gate-no-esta.ts` **salida 0 contra producción**: `200 / 404 / 403`, las tres distintas. Ver §4·bis |
| **W4·1** | **La puerta autoriza y crea el dataset** (D-W4·1) | `CREATE TABLE` sale de `verb-not-allowed` · Index registra el dataset con el usuario como autor | crear desde la puerta produce dataset en Index · **y el negativo: un usuario sin `TABLE_CREATE` en el schema, denegado** |
| **W4·2** | **La materialización física** | el motor crea `ds_<uuid>` y la cara traduce | la tabla existe en el catálogo **y** `SELECT` por el nombre lógico devuelve su esquema |
| **W4·3** | ⛔ **La compensación** (D-W4·3) | un fallo del motor borra el dataset recién creado | forzar el fallo del motor deja **cero** filas nuevas en `datasets` |
| **W4·4** | **CTAS** (D-W4·4) | `CREATE TABLE … AS SELECT` | la tabla nace con las filas del `SELECT` · y la fuente resuelve por nombre lógico |

### 4·bis · 🏁 W4·0, CERRADO CONTRA PRODUCCIÓN (2026-08-10)

```
① tabla que EXISTE + privilegio        → 200
② tabla que NO EXISTE                  → 404 NoSuchTableException
③ tabla propia bajo prefijo AJENO      → 403 «la tabla no es del inquilino declarado»
🏁 salida 0
```

⭐ **Y lo que de verdad prueba que sirvió: el `CREATE` avanzó de sitio.**

```
antes:  Forbidden: … no puede loadTable (unknown-table)        ← ni se intentaba
ahora:  Forbidden: … no puede createTable — falta TABLE_CREATE ← llega, y nombra lo que falta
```

⇒ El bloqueante pasó de ser **invisible** (el cliente abortaba en una comprobación de
existencia) a ser **accionable**: el error dice exactamente qué privilegio falta, y ese
privilegio es el que W0 le negó al editor a propósito — o sea que el siguiente paso es
la decisión de gobernanza de §3, no un misterio.

⚠️ Regresión comprobada: `w3-b-gate-puerta-escribe.ts` sigue en **verde** tras el
despliegue (el camino de escritura no se tocó).

### El orden, y qué tapa a qué

```
W4·0 antes que todo →  hoy el `createTable` NO SE INTENTA: el cliente aborta en el
                       loadTable previo. Medir W4·1 sin esto mide el error de W4·0.
W4·3 antes de abrir →  sin compensación, cada CREATE fallido es una fila fantasma.
```

---

## 5 · Lo que W4 NO resuelve

| | |
|---|---|
| **Granularidad por usuario en el catálogo** | la sigue sin haber: el principal es de servicio. W4 la recupera **en la puerta**, no en la cara. Un motor que entrara por otra vía no la tendría |
| **`DROP TABLE`** | el editor no lo tiene (W0/D2) y W4 no se lo da. Borrar es otra decisión, con su propio documento (`junction-replace-lineage.md`) |
| **El `replace` destructivo** | `CREATE OR REPLACE` sobre una tabla existente sigue fuera |
| **Las 55 huérfanas** | W4 evita crear nuevas; adoptar las que hay es decisión del owner (W5·c) |

---

## 6 · Documentos

| Doc | Para qué |
|---|---|
| ⭐ [`sustrato-03.md`](sustrato-03.md) | la foto completa. Manda sobre esto |
| [`w-write-path-approach.md`](w-write-path-approach.md) | W0-W5 · **esta spec desarrolla y corrige su §D4** |
| [`w3-ledger-idempotencia.md`](w3-ledger-idempotencia.md) | W3 y W5 · el censo de la deriva que justifica D-W4·3 |
