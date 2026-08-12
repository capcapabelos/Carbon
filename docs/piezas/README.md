# 🧭 LAS PIEZAS — el atlas de la arquitectura

> **Qué es esto y en qué se diferencia de todo lo demás.**
>
> `docs/architecture/*-approach.md` son **planes**: qué vamos a hacer y por qué.
> `sustrato-NN.md` son **fotos**: cómo estaba todo un día concreto.
> **Esto es otra cosa: el estado VIVO de cada pieza, una por documento.**
>
> Un approach caduca cuando se ejecuta. Una foto se congela. **Una pieza se
> actualiza** — y por eso lleva versión, fecha de última medición y un historial.

---

## 1 · Por qué una pieza por documento

Hasta ahora, para saber «cómo funcionan los grants» había que leer §7·sexies de un
approach, §12 de un sustrato y tres runbooks. La información existía y **no estaba
localizada**, que operativamente es casi lo mismo que no tenerla.

⇒ **Una pieza = un documento = una respuesta a «¿qué es esto y en qué estado está?»**

Y una regla que hace que no se pudra: **cada pieza declara su última medición con el
comando que la produjo.** Una pieza sin fecha de medición es una opinión con formato.

---

## 2 · El atlas

| Pieza | Qué gobierna | Estado | Doc |
|---|---|---|---|
| ⭐ **GRANTS** | Quién puede tocar qué objeto — la retícula | 🏁 **v1.0 · aplicando** | [GRANTS.md](GRANTS.md) |
| **INDEX-CATALOG** | El plano de control: taxonomía, retícula, ledger, uso, política | ⏳ pendiente | `INDEX-CATALOG.md` |
| **ICEBERG-FACE** | La cara REST gobernada: quién entra al catálogo | ⏳ pendiente | `ICEBERG-FACE.md` |
| **COMPUTE** | Los motores y quién elige cuál | ⏳ pendiente | `COMPUTE.md` |
| **CATALOG-STORE** | El catálogo de registro y dónde se serializa el commit | ⏳ pendiente | `CATALOG-STORE.md` |
| **TAGS** | Las etiquetas gobernadas — el sustantivo de la política | ⛔ **no existe** | `TAGS.md` |
| **ROW-POLICY** | Filtro de fila · máscara de columna · proyección | ⛔ **no existe** | `ROW-POLICY.md` |
| **CONTRACT** | El contrato de activo (ODCS) que nace en la ingesta | ⛔ **no existe** | `CONTRACT.md` |
| **INGESTION** | De la fuente al lakehouse — el principio del flujo | ⏳ pendiente | `INGESTION.md` |
| **ONTOLOGY** | Tipos, acciones y la proyección a grafo | ⚠️ legacy, se rehace | `ONTOLOGY.md` |

**Leyenda:** 🏁 en producción y medido · ⏳ existe y falta documentarlo · ⛔ no existe
todavía · ⚠️ existe y hay que rehacerlo.

---

## 3 · La plantilla — qué lleva TODA pieza

Ocho secciones, siempre las mismas y siempre en este orden. Que sean iguales es lo
que hace el atlas navegable: se sabe dónde mirar sin leer.

```
0 · CABECERA      versión · estado · última medición · qué manda sobre ella
1 · QUÉ ES        en una frase. Y **qué NO es** — que ahorra más que la definición
2 · SU NATURALEZA el modelo, en un diagrama. La forma antes que los detalles
3 · DÓNDE VIVE    ficheros, tablas, servicios — con rutas reales
4 · QUIÉN LA EJERCE  los puntos de aplicación, y qué pregunta hace cada uno
5 · LO MEDIDO     números, cada uno con el comando que lo produce
6 · EL ESTÁNDAR   qué hace la industria · qué tomamos · qué NO
7 · LO QUE FALTA  con su gate: cómo se sabrá que está hecho
8 · HISTORIAL     una línea por versión
```

### Las tres reglas de la casa, aplicadas aquí

1. **Cada hecho lleva su comando.** Lo que no lo lleva va marcado como pendiente
   (§7) u opinión.
2. **Qué NO es, antes que qué es.** La mayoría de los errores de esta arquitectura
   vinieron de confundir una pieza con otra —medir la base y llamarla Index, contar
   como propia una capacidad del folleto—. La sección «qué no es» es el antídoto.
3. **La versión sube cuando cambia la NATURALEZA, no cuando cambia un número.**
   Remedir no es una versión nueva; cambiar dónde se aplica, sí.

---

## 4 · Cómo se relaciona con el resto

```
docs/piezas/           ← el ESTADO VIVO de cada pieza        (esto)
docs/architecture/
  index-gobernanza-mapa.md   ← la DEFINICIÓN DE HECHO: dónde estamos vs el estándar
  *-approach.md              ← los PLANES: qué vamos a hacer
  sustrato-NN.md             ← las FOTOS congeladas
docs/runbooks/               ← los PROCEDIMIENTOS: cómo se opera
```

⚠️ **Y la regla de precedencia, para cuando discrepen:** manda **la pieza** sobre
cómo funciona algo hoy · manda **el mapa** sobre dónde estamos frente al estándar ·
manda **el sustrato** sobre qué era verdad en su fecha · **el approach nunca manda
sobre los hechos**: describe intención.
