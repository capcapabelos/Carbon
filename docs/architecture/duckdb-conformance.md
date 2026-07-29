# DuckDB y la estructura del Warehouse — informe de conformidad

> **Entregable (2026-07-29).** DuckDB **lee** conforme y **escribe sin conformar**. El read path lleva desde F4a gobernado por la puerta y con la cintura unificada; el write path, cableado ayer (F4b), ejecuta **el SQL del usuario tal cual**. Todo lo que el Warehouse impone —identidad, layout, atribución, tenencia— o lo pone la puerta desde fuera, o no lo pone nadie.
>
> La distancia no es un refactor: son **cuatro guardas que faltan** y **dos límites reales del motor** que hay que declarar y aceptar, no cerrar.
>
> Método: seis dimensiones mapeadas en paralelo sobre el código, cada hallazgo pasado después por un agente que intentaba **refutarlo**. Lo refutado está en §6 para que nadie lo re-descubra. Lo que no se verificó se dice con esas palabras.

---

## 1 · TL;DR

| Dimensión | Veredicto | Qué falta |
|---|---|---|
| **Identidad** (`__row_index`/`__row_id`/`__created_at`) | ❌ | DuckDB no estampa ninguna, y nada lo impide |
| **Layout físico** (SortOrder, file-size, row-group, retención) | ❌ | Escribe sin pasar por el chokepoint de creación; ninguna propiedad honrada |
| **Atribución / control-plane** | ⚠️ | La forma está; faltaba el fail-loud (**arreglado hoy**) |
| **Catálogo / naming** | ✅ | La fórmula del FQN coincide y hay test de conformidad |
| **Tenencia server-side** | ⚠️ | El cerrojo del *destino* funciona; el del *origen* no existe |
| **JOP** | ⚠️ | `open`/`apply` sí; `ratify` solo puede decir `unverifiable` |

**Alcanzabilidad — lee esto antes de alarmarte o de relajarte.** Casi todo lo de abajo vive tras el canary de `sql-editor.dml`, y **ya está encendido para un dataset** (`animal_events`, `main.test`). Los demás siguen apagados. Pero **dos de los huecos no dependen del canary en absoluto**: viven en el read path (§3·H5) y en `/columns` (§3·H4).

---

## 2 · La estructura: contra qué se mide el encaje

No se puede juzgar si algo calza sin decir contra qué. Cada convención, con su motivo declarado en el propio código.

**Tres columnas de identidad, primeras, dos obligatorias.** `writer.py:251-264` define `__row_index` (long, `nullable:False`), `__row_id` (string, `nullable:False`) y `__created_at`; `native_fields` (`:271-273`) las antepone **siempre**. *Por qué:* `__row_index` es el cursor de la paginación keyset y el eje de ordenación — `read_service.py:131-138` lanza si se pide lectura ordenada sobre una tabla sin él. Y hay una asimetría deliberada: la puerta **oculta** la identidad en toda lectura (`junction.ts:1236`) pero **no existe la operación inversa** en escritura.

**Un único chokepoint de creación.** `writer.py:334-354` (`_create_native_table`) es, según su propio docstring, *«the single chokepoint … so the layout cannot drift»*: aplica las 7 `TABLE_WRITE_PROPERTIES` y después el SortOrder ASC sobre `__row_index`. *Por qué:* el tamaño de fichero y de row-group existen para que *«a cold scan reads a small, prunable set of files»* (`:285-287`); `history.expire.*` es la retención **declarada en la tabla** para que cualquier motor que recolecte honre la misma regla.

**Un SortOrder verdadero por construcción, no impuesto.** `writer.py:279-284` es explícito: la declaración *«is TRUTHFUL»* porque el escritor emite `__row_index` monótono, y avisa de que pyiceberg **no re-ordena al escribir** — es metadata advisory. El mecanismo es real: `writer.py:494-504` restampa desde el offset del snapshot vigente antes de cada append.

**Toda escritura deja acta, y falla ruidoso si no puede.** `iceberg-native-write.ts` abre ledger → ejecuta → cierra comprobando el error (`:275-278`) → inserta `iceberg_sync_log` con la misma comprobación (`:299-302`) → persiste stats. *Por qué:* sin la fila de sync_log el oráculo `iceberg_freshness` **no puede reportar `caught_up` nunca**, y *«devolver éxito propagaría una mentira de frescura»*.

**La marca de operación.** `writer.py:116-121` estampa `carbon.operation-id` vía `snapshot_properties` en cada commit. Es lo que permite a `ratify` preguntarle al catálogo «¿aterrizó la MÍA?».

---

## 3 · Los huecos confirmados

### H1 · No estampa ninguna columna de identidad, y nada lo impide — **alto**

El write path ejecuta el SQL verbatim: `duck.py:569-588` es `_ensure_namespace_locked` opcional + `self._con.execute(sql)`. Un grep de `__row_index|__row_id|__created_at` en todo `services/duck-server/` da **una sola aparición**, y es para *excluirlas* del shadow-diff (`query.py:167-170`).

Cuatro consecuencias, en orden de gravedad real:

1. **`INSERT` posicional roto por construcción.** La identidad va primera en la tabla física y la puerta la oculta en lectura: el usuario ve N columnas y escribe N valores contra una tabla de 3+N. *El desenlace exacto no está verificado* (¿falla por aridad, o mapea negocio dentro de la identidad?) — es el gate D·0.
2. **Campos `required` sin valor.** `__row_index`/`__row_id` son `nullable:False`. *No verificado* si el escritor Iceberg de DuckDB lo impone.
3. **El peor caso, y el que no salta a la vista:** un usuario que **sí** suministra identidad queda sin policía. Un `__row_id` duplicado o un `__row_index` no monótono invalidan **en silencio** el SortOrder del que depende el pruning.
4. **La promesa publicada deja de ser verdad.** Un `UPDATE` aterriza filas con rango `__row_index` arbitrario; la declaración «truthful … pre-ordered by construction» pasa a ser una afirmación sobre *un* escritor estampada como propiedad *de la tabla*.

**Calibración honesta del punto 4:** hoy no rompe corrección — `read_service.py:170` re-ordena en memoria en vez de fiarse. Cuesta rendimiento. El daño llega el día que otro motor (Karma, un compactador) sí crea la promesa.

### H2 · `CREATE OR REPLACE TABLE` recrea la tabla fuera del chokepoint — **alto**

El verbo está aceptado en los cuatro eslabones: `sql-parse.ts:106` → `route.ts` → `junction.ts:424` y `:443-448` → `duck.py:246`. Y `duck.py:557-559` documenta `ensure_namespace` como necesario *«para CTAS»*: no es un verbo que se coló, es un caso **diseñado**.

La tabla resultante pierde de golpe las 7 propiedades, el SortOrder y las 3 columnas de identidad (el esquema pasa a ser el del `SELECT`). A partir de ahí `read_service.py:134-138` **rechaza en voz alta** toda lectura keyset: el browse paginado de ese dataset deja de funcionar aunque el dato esté.

**Agravante:** el control-plane estampa `has_identity: true` igualmente, así que la puerta *afirma* que la identidad está lista, `read()` toma el brazo Iceberg y revienta ahí — en vez de degradar a PG, que es para lo que existe el gate.

*Lo que NO pasa (refutado):* no puede crear tablas huérfanas. `junction.ts:1092-1101` exige que el destino resuelva en el catálogo del principal, así que un CTAS solo puede apuntar a un dataset que ya existe.

### H3 · El control-plane del DML no comprobaba ni un error — **alto** · ✅ arreglado hoy

Las tres escrituras post-frontera de `withDmlControlPlane` se hacían sin destructurar `error`, y `supabaseAdmin` es supabase-js estándar: **devuelve `{error}`, no lanza**. El retorno de éxito era incondicional. Es el bug B1 reintroducido, y **lo introduje yo ayer**.

Aquí duele más que en el path nativo: `ratify` **no puede rescatar** una txn de DuckDB, porque sale con `unverifiable` sin escribir estado en cuanto ve `attributable:false`. No hay reaper.

Arreglado copiando el patrón que ya existía: `ControlPlaneUnrecordedError` en las dos escrituras obligatorias, incidente registrado en la de stats. Cero piezas nuevas.

### H4 · `/columns` ejecuta SQL interpolado y salta todos los guardas — **alto**

`duck.py:516` interpola el FQN en un f-string ejecutable: `self._con.execute(f"SELECT * FROM {fqn} LIMIT 0")`. El FQN entra **crudo** del body — `metadata.py:36` declara `tables: list[str]` sin patrón ni validador. El guard de `;` existe **solo** en `/query` (`query.py:83-85`); `/columns` no pasa por ahí ni llama al clasificador.

Verificado empíricamente contra DuckDB 1.5.4 (la misma versión que reporta el server): un `SELECT … LIMIT 0; DROP TABLE t; …` se acepta como multi-statement y la tabla queda borrada.

Es **una segunda puerta sin guardia** sobre la misma conexión que tiene adjunto Lakekeeper y las credenciales R2. Sin fila de ledger ni de sync_log. El consumidor real es Node, que pre-cualifica los FQN, así que el vector exige alcanzar el endpoint directamente. **No cubierto** por `redteam_verify.py`, que blinda un único endpoint.

### H5 · Exfiltración por el READ path — **alto**

Tres hechos que se componen:

1. **La SECRET de R2 se crea sin cláusula `SCOPE`** (`duck.py:403-412`) → alcanza todo `s3://`. `httpfs` va cargado y nada setea `enable_external_access=false`.
2. **El clasificador lo considera lectura**: `SELECT * FROM t, read_parquet('s3://otro/x.parquet')` → `read`, así que no pasa por `write_target` ni por ningún filtro.
3. **Node no lo ve tras una coma**: `sql-parse.ts:39` usa `/(?:FROM|JOIN)\s+([a-zA-Z_]\w*)/gi`, así que en `FROM ventas, read_parquet(…)` solo extrae `ventas`. Ese token no entra en `plan.baseTables` y la validación de tenencia (`junction.ts:1072-1082`) nunca lo mira.

Un usuario del SQL Editor manda `SELECT * FROM mi_tabla, read_parquet('s3://<bucket>/<prefijo ajeno>/**/*.parquet')`: la puerta valida la tenencia de la única tabla que ve, firma el JWT, y duck-server lee el objeto ajeno con la god-key compartida.

**Y el agravante mata la objeción de «hay que adivinar rutas»:** `SELECT count(*) FROM t, duckdb_tables()` ejecuta, y `duckdb_tables()` es justo lo que `duck.py:479-489` usa para enumerar **todas** las tablas del catálogo adjunto. Después se lee la tabla ajena por FQN, que tampoco ve `extractTableNames`.

*Nota metodológica: la cadena está inferida de código leído extremo a extremo y verificada por partes en DuckDB local; **no se ejecutó contra el duck-server desplegado**.*

### H6 · La ventana delta cuenta una txn `APPEND` sin filas en `dataset_rows` — **alto**

`junction.ts:443-449` devuelve `'APPEND'` para un `INSERT`. La vista `dataset_transactions_all` lo expone tal cual, sin filtrar por sink. `incremental.ts:109-110` devuelve `true` para `['APPEND']` → `isDelta`. Pero `deltaPredicate` filtra `transaction_id IN (…)` **sobre `dataset_rows`**, donde el write de DuckDB no dejó nada.

El build incremental hace un JOIN vacío, anexa 0 filas y **aun así avanza el watermark** (`transformPaths.ts:405-408`). Las filas quedan fuera de esa ventana y de todas las futuras. Pérdida silenciosa y permanente, con el build en `success`.

**Alcanzabilidad:** exige dos opt-in en conjunción — el canary del dataset **y** que el nodo esté en modo `incremental` (no es el default). Ambos alcanzables.

**La guarda barata:** excluir de la ventana las txns con `metadata->>'sink' = 'iceberg_native'` — el mismo predicado que `sync-poller.ts:177-181` ya usa. Reusa un mecanismo existente.

### H7 · `has_identity: true` es un literal — **medio**

`junction.ts` lo estampa sin inspeccionar nada. Su consumidor, `freshness.ts:91-107`, decide con él si el brazo Iceberg está listo. Los otros tres escritores que lo ponen a `true` **sí** estampan identidad.

**Calibración:** el caso donde el literal es *falso* es el CTAS (H2), no el `INSERT` sobre tabla nativa — ahí las columnas siguen y `true` dice la verdad. El defecto es la **afirmación infundada**, no el valor. Anotado ya en el código con esa distinción.

### H8 · Nadie configura el layout, y nadie compacta — **medio**

`duck.py:378-421` es el setup completo del motor: extensiones, dos SECRETs y el `ATTACH`. **Ni un `SET`**, ni `target_file_size`, ni `row_group_size`. `config.py` no expone ninguna perilla de layout. Y no hay remedio aguas abajo: **no existe compactación en todo el repo** — el único job de mantenimiento es la retención.

---

## 4 · De quién es cada hueco

Esto cambia quién arregla qué, y es la parte que más se confunde.

| Hueco | Dueño | Por qué |
|---|---|---|
| H1 identidad, H2 CTAS | **La puerta** | DuckDB no puede saber el offset del snapshot; el que conoce el contrato es quien despacha |
| H3 fail-loud | **La puerta** | Era código nuestro de ayer. Arreglado |
| H4 `/columns` | **duck-server** (código nuestro) | Un endpoint que interpola SQL sin guarda |
| H5 exfiltración | **duck-server + la puerta** | La SECRET sin scope es de duck-server; el `extractTableNames` ciego, de la puerta |
| H6 ventana delta | **La puerta** (consumidores) | El emisor es nuevo; el whitelist de `type` asumía un solo emisor |
| H8 layout | **duck-server** | Es donde se abre el motor |
| Atribución (`operation-id`) | **DuckDB** (el motor) | Límite real: su commit Iceberg no expone `snapshot_properties` |

Sólo **uno** de los huecos es un límite del motor. Los demás son nuestros.

---

## 5 · Plan por fases

- **D·0 · GATE — medir qué hace de verdad un `INSERT`.** Sobre `animal_events` (ya flipeado): un `INSERT` con N valores de negocio contra una tabla de 3+N columnas. ¿Falla por aridad? ¿Mete negocio en la identidad? ¿Deja `__row_index` null? **Sin esta medición, H1 es una hipótesis bien fundada, no un hecho**, y de la respuesta depende si la solución es proyectar identidad o restringir verbos. También: confirmar contra la BD si el pin del canary sigue puesto.
- **D·1 · Cerrar `/columns`** (H4). Validar el FQN contra un patrón y rechazar `;`. Es la única de la lista que no depende de ninguna decisión.
- **D·2 · Restringir los verbos** hasta que exista chokepoint de creación (H1/H2): la puerta rechaza `CREATE [OR REPLACE] TABLE` — un rechazo en `runQuery`, no una pieza nueva. `DELETE` es hoy el verbo más conforme que tiene DuckDB (§6).
- **D·3 · Cerrar el read path** (H5): allowlist de funciones de tabla en el clasificador, y que la puerta **rechace** cuando el planificador no reconozca un token en posición de tabla, en vez de dejarlo pasar.
- **D·4 · La guarda de la ventana delta** (H6): excluir las txns `iceberg_native` o degradar a rebuild.

---

## 6 · Lo que NO es un problema

Investigado y **refutado**. Está aquí para no re-descubrirlo.

**El cerrojo del destino SÍ funciona — y el informe original lo exageraba.** `query.py:104-111`: si viaja `write_target`, `write_target_matches` **debe** ser cierto o es un 403, siempre, con flag o sin él. Y falla cerrado: `extract_write_target` ancla en `^`, así que un `WITH … INSERT` devuelve `None` y el match da `False` → rechazo. Lo que está en `False` por defecto es `duck_require_write_target` (`config.py:65`), que solo decide si un write **sin** destino se rechaza. La puerta siempre lo manda, así que el path de F4b está cubierto; el hueco real es que otro llamante (un harness) podría escribir sin declararlo. **Ponerlo a `True` es una env-var**, y ahora que la ruta gobernada siempre manda el destino, ya no rompe nada.

**El clasificador read/write de duck-server es sólido.** `duck.py:187-222` pela `EXPLAIN`/opciones/CTEs, detecta CTE data-modifying y cierra con **verbo desconocido ⇒ write**. Se atacó con E-strings, dollar-quoting y comentarios anidados: el deny-by-default absorbe la divergencia. *No confundir «el clasificador es bueno» con «duck-server impone tenencia»: sólo lo primero es cierto.*

**`iceberg_snapshot_id: null` no rompe el enrutado.** `20261225_lakehouse_read_router.sql:186-192` calcula `caught_up` con un `EXISTS` sobre `status` y `pg_transaction_id`. Ni el snapshot id, ni `rows`, ni `has_identity` participan. Se pierde observabilidad, no corrección.

**El mirror PG→Iceberg reconoce el write de DuckDB y no lo republica.** `sync-poller.ts:177-181` filtra por `metadata->>'sink' = 'iceberg_native'`, que la txn lleva. Y no hay carrera: la fila de ledger se inserta **antes** de ejecutar. El riesgo de obliteración es el `sync.full`, no el mirror.

**Los positional-deletes cross-engine funcionan.** Verificado empíricamente, no inferido: `scripts/duckdb/f4-cross-engine-delete-harness.ts`, verde contra Lakekeeper+R2 en vivo. Un `DELETE` de DuckDB **preserva** el `__row_index` de las filas restantes. Es el verbo más conforme que tiene.

**La fórmula del nombre físico coincide** y hay test de conformidad. Dos matices: ese test **no corre en CI** (el único workflow está filtrado a `services/ml-runner/**`), y su aserción tiene una rama permisiva por la que una mutación probable pasaría.

**El CTAS huérfano es imposible por la puerta:** `junction.ts:1092-1101` exige que el destino resuelva en el catálogo del principal.

**El `commit-retry` a 0 de duck-server no incumple la propiedad de la tabla.** Son mecanismos distintos: `commit.retry.num-retries=4` es el retry del CAS de metadatos dentro del commit de pyiceberg; `duck_write_max_retries=0` apaga la re-ejecución del statement completo, que es la variante que `writer.py:323-326` declara insegura. El 0 es deliberado.

**La expiración de snapshots no amenaza específicamente a DuckDB.** `compensate` fija el snapshot **padre**, nunca el de la operación: la amenaza es idéntica para pyiceberg.

---

## 7 · Decisiones para el owner

1. **¿Proyectar identidad o restringir verbos?** (H1) Proyectarla obliga a que duck-server conozca el offset del snapshot, es decir, a convertirlo en un **escritor con estado** — que es justo lo que hoy no es, y su virtud. **Recomendación: restringir.** Admitir `DELETE` y `UPDATE` sobre tablas nativas (que preservan identidad) y rechazar `INSERT`/`CTAS` hasta que exista el chokepoint de creación. Coste: el SQL Editor no podrá insertar filas — sólo mutar las que hay.
2. **¿`duck_require_write_target = True` ya?** **Recomendación: sí.** Es una env-var, la ruta gobernada siempre manda el destino, y cierra el caso «un llamante escribe sin declarar». Coste: cualquier harness que escriba sin destino empezará a recibir 403 — que es lo que se quiere.
3. **¿H5 bloquea el canary?** El hueco del read path **no lo introdujo F4b** y existe desde que el SQL Editor lee por DuckDB. **Recomendación: tratarlo como incidente propio y no como parte de esta línea de trabajo**, pero antes que D·2 — porque hoy es alcanzable por cualquier usuario del editor, sin canary y sin escribir nada.

---
*Cruza con: [junction.md](junction.md) · [junction-write-spectrum.md](junction-write-spectrum.md) · [junction-f4-sql-editor.md](junction-f4-sql-editor.md) · [duckdbengine.md](duckdbengine.md).*
