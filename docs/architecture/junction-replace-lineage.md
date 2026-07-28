# El `replace` destructivo — recuperar el linaje de los datasets nativos

> **Entregable (2026-07-28).** Cada escritura en modo `replace` **dropea la tabla Iceberg y crea una nueva**, destruyendo toda su historia de snapshots. `replace` es el modo de `sync.full`, `manual.table` e `ingest.api` — la mayoría de la escritura de Carbon. Consecuencia: **los datasets nativos no tienen time-travel, ni auditoría, ni compensación posible.**
>
> No es una hipótesis: salió midiendo el bucle completo de JOP en vivo sobre `animal_events`.

---

## 1 · La evidencia

**En el código** (`services/ml-runner/app/lakehouse/writer.py`), dos sitios:

| Línea | Función | Qué hace |
|---|---|---|
| `:530` | `open_or_create_native_table` | `replace` → `drop_table` + create **incondicional**. Es el path del ingest chunked, el que se usa de verdad. |
| `:320` | `write_snapshot` | dropea cuando el esquema no coincide |

El propio docstring lo declara: *«replace → drop any existing table and CREATE FRESH … the add_files commit is then the fresh table's single snapshot»*.

**Medido en vivo** (`scripts/dataspaces/jop-e2e-loop.ts`, sobre `animal_events`):

- tras un `replace`, `compensate` responde `no-prior-state` — **no hay snapshot padre**;
- una **segunda** escritura hace que la primera pase de `landed:true` a `landed:false`: su snapshot fue dropeado y **`ratify` ya no puede confirmarla**;
- la tabla vuelve siempre a `snapshots=1`.

---

## 2 · Por qué está así, y por qué el motivo no se sostiene

El `drop` es la vía de escape ante un **cambio de esquema**: *«a schema change must re-snapshot»* (`writer.py:378`).

Ese razonamiento es **falso en Iceberg**. La evolución de esquema es **metadata-only** —añadir, borrar, renombrar, reordenar y ensanchar tipos— resuelta en milisegundos sobre IDs de columna estables, **sin reescribir un solo fichero de datos**, independientemente del tamaño de la tabla. Es la característica insignia del formato.

> El problema que `drop+create` resuelve es exactamente el que Iceberg fue diseñado para eliminar.

Y no es cuestión de estilo: la documentación presenta el reemplazo atómico como algo que **conserva** la historia (*«creates a new snapshot … but keeps table history»*), y existe un issue en el propio proyecto titulado **«Replace table shouldn't clear table history»** ([apache/iceberg#2233](https://github.com/apache/iceberg/issues/2233)). La comunidad lo trata como defecto, no como alternativa.

---

## 3 · Qué se pierde hoy (más de lo que parece)

1. **Time-travel** — inexistente para todo dataset nativo. Se está pagando Iceberg y tirando su principal ventaja en cada full sync.
2. **Auditoría** — no se puede responder "¿cómo estaba esta tabla ayer?".
3. **Compensación** — `compensate` no puede fijar un estado previo que ya no existe.
4. **Ratificación retroactiva** — `ratify` deja de poder confirmar cualquier operación anterior al último `replace`.
5. **Y es el mecanismo del riesgo ya conocido**: que un `sync.full` posterior *«oblitere en silencio»* un write de DuckDB no es una metáfora — es literalmente este `drop_table`.

---

## 4 · La forma correcta: DOS cosas, no una

Sustituir el drop por `overwrite` a secas **no basta** — no cubre el caso que motivó el drop. La semántica de `CREATE OR REPLACE TABLE` son dos operaciones:

| Eje | Primitiva | Efecto |
|---|---|---|
| **Esquema** | `table.update_schema().union_by_name(nuevo)` | metadata-only, **antes** del contenido |
| **Contenido** | `table.overwrite(df)` / delete-all + `add_files` | un commit; los snapshots previos **se conservan** |

Ambas existen en pyiceberg.

### El coste real, y cómo se paga

Conservar historia significa que los ficheros antiguos **permanecen hasta expirar** — real, y más con un full sync frecuente sobre tablas grandes. La respuesta de Iceberg **no es destruir de forma anticipada**, es una política de retención: `expire_snapshots` como job de mantenimiento, con `history.expire.max-snapshot-age-ms` y `min-snapshots-to-keep`.

Es un dial, no un binario. **Incluso conservando unos pocos snapshots** se recupera compensación, `ratify` y auditoría en la ventana reciente, que es donde importan.

### El caso residual donde el drop SÍ es legítimo

`union_by_name` cubre cambios aditivos y compatibles; Iceberg solo permite **ensanchar** tipos. Un cambio genuinamente incompatible —estrechar un tipo, o reusar un nombre con otro significado— no es expresable como evolución metadata-only.

El manejo correcto no es *dropear siempre*, sino **evolucionar cuando se puede y dropear solo cuando el cambio es de verdad incompatible, como decisión explícita y registrada**. El writer ya tiene el gancho: `_schema_matches` (`:284`) sabe cuándo difiere — simplemente elige siempre la rama destructiva.

---

## 5 · La incógnita que hay que cerrar ANTES de tocar nada

**Nuestro path real no usa `overwrite`: usa `add_files` sobre chunks Parquet** (init → stage → commit). Para preservar historia haría falta *borrar todo + `add_files`* **en una sola transacción**.

⚠️ **Hay que verificar que pyiceberg permite combinar un delete y un `add_files` dentro de la misma `Transaction`.** Si no lo permite, el commit dejaría de ser atómico — y cambiaríamos un problema por otro peor. Esto es un gate, no un detalle.

Alternativa si no se puede: usar `overwrite(arrow_table)` en el path no-chunked (donde el dataset cabe en memoria) y dejar el chunked con drop hasta resolverlo — pero eso deja el linaje roto justo en las tablas grandes, que son las que más lo necesitan.

---

## 6 · Plan

- **R·0 · GATE — verificar la atomicidad.** Probar en un scratch de `main.test` si `Transaction` admite delete + `add_files` en un commit. **Sin esto verificado, no se avanza.**
- **R·1 · Evolución de esquema en vez de drop.** En `open_or_create_native_table`: si el esquema difiere, intentar `update_schema().union_by_name()`; solo dropear si la evolución es imposible, y **registrarlo** (incidente, no `warn`).
- **R·2 · Reemplazo preservando linaje.** Sustituir el drop+create por delete-all + `add_files` (o `overwrite`) según R·0.
- **R·3 · Política de retención.** `expire_snapshots` programado + propiedades de tabla por defecto. Sin esto, R·2 se traduce en crecimiento ilimitado de almacenamiento.
- **R·4 · Verificación.** Re-correr `jop-e2e-loop.ts`: tras el arreglo debe dar `would-pin`/`pinned` con `parentSnapshotId` = el snapshot anterior, y una segunda escritura debe dar `superseded` en vez de `nothing-to-compensate`. **Ese harness ya está escrito y hoy afirma el comportamiento destructivo — invertir sus aserciones ES la prueba del arreglo.**

---

## 7 · Decisiones para el owner

1. **¿Retención por defecto?** Sugerencia: conservar por tiempo (p.ej. 7 días) **y** un mínimo de snapshots (p.ej. 5), lo que garantiza ventana de recuperación aunque el sync sea muy frecuente. Coste: almacenamiento en R2 proporcional a la rotación.
2. **¿Qué hacer ante un cambio de esquema incompatible?** Sugerencia: **fallar loud** y exigir una acción explícita, en vez de dropear en silencio como hoy. Coste: un sync que hoy "se arregla solo" pasaría a requerir intervención — pero hoy se arregla destruyendo historia sin avisar.
3. **¿Alcance?** ¿Se aplica a todos los datasets nativos o se empieza por un canary? Sugerencia: canary sobre `main.test`, con el harness de R·4 como gate.

---
*Entregable. Cruza con: [junction.md](junction.md) (JOP) · [junction-b1b2-control-plane-repair.md](junction-b1b2-control-plane-repair.md) · `scripts/dataspaces/jop-e2e-loop.ts` (la medición). Fuentes: [Spark DDL](https://iceberg.apache.org/docs/latest/spark-ddl/) · [apache/iceberg#2233](https://github.com/apache/iceberg/issues/2233) · [PyIceberg API](https://py.iceberg.apache.org/api/) · [Schema evolution](https://iceberg.apache.org/docs/latest/evolution/).*
