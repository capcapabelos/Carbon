# El sustrato de ESCRITURA — debilidades, medidas

> **Fecha: 2026-08-12.** Antes de seguir añadiendo verbos: qué le falta al plano de
> escritura para ser maduro, y por qué añadir un verbo gobernado cuesta tanto hoy.
>
> **Regla de la casa: cada hecho lleva el comando que lo demuestra.**
>
> Alimenta a [`plano-gobernado-approach.md`](plano-gobernado-approach.md) y a
> [`parser-al-motor-spec.md`](parser-al-motor-spec.md). **La interacción de las
> POLÍTICAS con la escritura es una iteración aparte** y no se trata aquí.
>
> ---
>
> ⚠️ **INCISO 2026-08-12 · este documento se escribió ANTES de decidir absorber
> Gravitino.** Releído desde el mapa
> ([`index-gobernanza-mapa.md`](index-gobernanza-mapa.md) §8·septies), el veredicto
> es: **seis de las siete debilidades NO las toca el cambio de catálogo** —son del
> cliente, del ejecutor o del parser, no del sitio donde se commitea—.
>
> ⭐⭐ **La séptima sí, y es la grande: §4·4** (fallo parcial con reconciliación
> manual). Existe **porque el commit y su asiento viven en dos bases**. Si el
> catálogo pasa a compartir Postgres con Index —en la misma región—, **el commit y
> su asiento caben en una transacción** y el agujero se cierra de raíz, sin
> inventar un protocolo de dos fases.
>
> ⇒ **No es una debilidad de escritura: es una consecuencia de la topología.**

---

## 1 · La pregunta

> *«¿La industria unifica “esto escribe” / “sé leer su destino” / “este verbo está
> admitido”, y nosotros lo estamos partiendo? ¿Por qué añadir verbos gobernados nos
> genera tanta fricción?»*

**Sí lo unifican, y sí lo estamos partiendo — pero el diagnóstico de fondo es otro.**

---

## 2 · Lo que hace la industria

Trino expone **un método por operación**, y cada uno recibe **el objeto**:

```java
checkCanInsertIntoTable(context, tabla)
checkCanDeleteFromTable(context, tabla)
checkCanAddColumn(context, tabla)
```

⇒ La pregunta nunca es *«¿está permitido este verbo?»* sino **«¿puede ESTE principal
hacer ESTA operación sobre ESTE objeto?»**. **No existe una lista global de verbos
permitidos** en Trino, ni en Spark, ni en Snowflake. La operación **se deriva del plan
analizado** y el permiso **se comprueba contra el objeto**.

Una sola derivación, N comprobaciones:

```
   plan analizado  →  operación  →  privilegio requerido  →  ¿lo tiene sobre ESE objeto?
```

---

## 3 · ⭐⭐⭐ El diagnóstico: nuestras tres listas son TRES SUCEDÁNEOS de lo mismo

| Lista nuestra | Qué pregunta | De qué es sucedáneo |
|---|---|---|
| `classifyForRouting` | ¿esto escribe? | **del plan** — sin plan, se adivina del texto |
| `locateDmlCommand` | ¿dónde está su destino? | **del plan** — sin plan, se busca con una regex |
| `DML_VERBS_PERMITIDOS` | ¿este verbo está admitido? | ⭐ **de los grants de usuario** |

Las dos primeras ya tienen sustituto construido (P·0-P·3: el plan da verbo y destino).
**La tercera es la que explica la fricción de verdad**, y no es un problema de parsing:

> ⛔ **`DML_VERBS_PERMITIDOS` existe PORQUE no hay grants de usuario.** No pudiendo
> autorizar «este usuario puede borrar de esta tabla», se prohíbe el verbo **para todo
> el mundo**. Es una prohibición **global** que sustituye a una decisión **por objeto**.

⇒ Por eso cada verbo nuevo cuesta tanto: **abrirlo es una decisión de plataforma, no una
concesión de permiso.** En la industria, admitir `DELETE` no es una decisión — es dar
`MODIFY` sobre una tabla a quien corresponda. Aquí es cambiar un `Set` que afecta a
todos los inquilinos a la vez, y por eso da miedo y por eso se documenta con párrafos.

**La consecuencia práctica:** la lista de verbos **no se retira con P·4** (borrar
`locateDmlCommand`). Se retira cuando la retícula funciona para usuarios — es decir,
**los grants de usuario son también el desbloqueo de los verbos**, no sólo de las
políticas.

---

## 4 · Las debilidades del plano de escritura, medidas

Ordenadas por lo que impide construir encima.

### 4·1 · ⛔⛔ Una escritura sólo puede tocar UNA tabla

```ts
writeTarget?: string;     // contract.ts — singular
```

**Y el catálogo YA soporta el commit multi-tabla atómico**: en la lista de endpoints que
midió F·0 aparece

```
POST /v1/{prefix}/transactions/commit
```

y **no lo usa nadie** (`grep` en `lib/`, `app/`, `services/`: cero resultados).

⇒ Es la limitación que más pesa para el norte: **una Action que escriba dos objetos no
puede ser atómica.** La capacidad está comprada y sin estrenar.

### 4·2 · ⛔ No hay reintento ante conflicto de commit

Iceberg usa **control de concurrencia optimista**: los commits concurrentes se validan
contra el estado sobre el que se construyeron, y **el perdedor debe reintentar**. Los
conflictos de sólo-metadata se resuelven refrescando y reintentando.

**No hay ningún bucle de reintento en nuestro camino de escritura.** ⇒ dos escrituras
concurrentes sobre la misma tabla: una falla y se la come el usuario. Hoy no se nota
porque la concurrencia es baja; con agentes escribiendo, se notará el primer día.

### 4·3 · ⛔ No se declara nivel de aislamiento

Iceberg ofrece **serializable** y **snapshot isolation**, con compromisos distintos de
contención. Nosotros **no elegimos ninguno**: heredamos el defecto del motor sin
saberlo. Es una decisión tomada por omisión sobre corrección de datos.

### 4·4 · ⚠️ Un agujero de fallo parcial, conocido y con reconciliación MANUAL

```
ControlPlaneUnrecordedError:
  «el snapshot SE COMMITEÓ pero el control-plane no pudo registrarlo …
   la txn queda 'open' — pendiente de reconciliación.
   NO reintentar a ciegas: los datos ya están escritos.»
```

Está bien identificado y bien dicho —mucho mejor que la media— pero **la reconciliación
la hace una persona**. Existe `compensate` (el 4º verbo del JOP), que es corrección
*a posteriori* y visible, **no un reintento automático**.

### 4·5 · ⚠️ Una sentencia por ejecución

> *«Una sola sentencia por ejecución (salvo un lote de `ALTER TABLE … RENAME TO`).»*

⇒ **No hay transacción multi-sentencia.** Combinado con §4·1, el sustrato hoy no puede
sostener *«esta Action escribe A y B, o no escribe nada»* — que es la definición misma
de una Action.

### 4·6 · 🟡 El verbo se decide por la PRIMERA PALABRA del texto

`dmlVerb(sql)` toma `sql.trimStart().match(/^[A-Za-z]+/)`. Por eso `ALTER TABLE … ADD
COLUMN` y `ALTER TABLE … RENAME TO` —que son cosas distintas, una del motor y otra del
catálogo— colapsan en `ALTER`. Ya se sorteó en P·5 preguntándole al plan, pero **la
función sigue ahí y sigue siendo la que decide** en el resto de caminos.

### 4·7 · 🟡 Dos guardianes con la condición de retirada CADUCADA, en una sola sesión

- `ALTER` — *«exige pasar por el contrato de esquema de Index»*: el contrato ya existe
  ⇒ retirado el 2026-08-12.
- `INSERT` — *«su fuente no se resuelve»*: **medido en frío, la fuente SÍ se resuelve**
  (le sale su CTE al namespace físico).

⇒ Dos en una sesión no es casualidad: **la lista de verbos prohibidos necesita una
relectura entera**, no verbo a verbo. Cada entrada debería llevar su condición de
retirada **y la fecha en que se comprobó por última vez**.

---

## 5 · Lo que SÍ está maduro — para no tirar el niño con el agua

| | |
|---|---|
| **Idempotencia** | `Idempotency-Key` con huella de SQL+destino, 409 ante conflicto de huella, respuesta cacheada. Es de lo mejor construido del repo |
| **Ledger y atribución de snapshot** | cada escritura deja asiento, con el snapshot observado (no inventado) |
| **El destino viaja aparte del SQL** | `writeTarget` autorizado fuera de banda: el motor no puede escribir otra tabla |
| **Guardián del `DELETE` con NULLs** | detecta el corruptor de `<>`/`!=`/`NOT (=)` leyendo el plan normalizado |
| **Reconciliación de Index tras DDL** | fusiona en vez de sobrescribir; conserva lo que Index sabe y el motor no |
| **El destino lo da el PLAN** | desde P·3, sin lista de verbos de por medio |

---

## 6 · El orden que se deduce

```
① grants de USUARIO            desbloquea la retícula … y con ella la lista de verbos
② reintento ante conflicto     + elegir nivel de aislamiento a propósito
③ commit MULTI-TABLA           la capacidad ya está en el catálogo, sin estrenar
④ transacción multi-sentencia  y con ella, la Action atómica
⑤ relectura de la lista        con condición de retirada y fecha por entrada
```

⚠️ **① no es una fase de gobernanza: es la que abarata todo lo demás.** Mientras la
autorización sea global, cada verbo seguirá siendo una decisión de plataforma.

---

## 7 · Fuentes

- [ConnectorAccessControl — Trino SPI](https://javadoc.io/static/io.trino/trino-spi/461/io/trino/spi/connector/ConnectorAccessControl.html) ·
  [SystemAccessControl.java](https://github.com/trinodb/trino/blob/master/core/trino-spi/src/main/java/io/trino/spi/security/SystemAccessControl.java)
- [Iceberg — control de concurrencia optimista](https://iceberglakehouse.com/iceberg/iceberg-optimistic-concurrency-control-occ/) ·
  [conflictos de commit: patrones y arreglos](https://www.ryft.io/blog/handling-commit-conflicts-in-apache-iceberg-patterns-and-fixes) ·
  [escrituras concurrentes](https://iceberglakehouse.com/iceberg/iceberg-concurrent-writes/) ·
  [el modelo de consistencia de Iceberg](https://jack-vanlightly.com/analyses/2024/8/5/apache-icebergs-consistency-model-part-2)
