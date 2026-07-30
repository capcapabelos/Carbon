# DuckDB y la estructura del Warehouse — informe de conformidad

> ⚠️ **ENCUADRE SUPERADO (2026-07-29).** Este documento pregunta *«cómo hacemos que DuckDB encaje en el contrato»*. La pregunta mejor es *«por qué el contrato tiene dos tercios que el formato no conoce»* — y está en **[warehouse-scaffolding-retirement.md](warehouse-scaffolding-retirement.md)** (lo que sale de Postgres) + **[warehouse-index.md](warehouse-index.md)** (lo que se queda, y cómo se llama).
>
> **Sigue vigente, y es la PRIORIDAD 1 del handoff:** el §3 de **seguridad** (H4 `/columns`, H5 exfiltración por el read path) — porque **no dependen del canary** y son alcanzables hoy por cualquier usuario del editor. Más la matriz de verbos medida (§2.bis).
>
> ⚠️ **Un matiz que la revisión 2 del otro documento añade y que aquí importa:** la disolución por sustracción **no es gratis**. Derivar exige que el motor **marque su commit**, y DuckDB hoy **no puede** (`attributable:false`): sin `snapshot_properties` en duck-server, ninguna derivación puede rescatar su txn. El trabajo previo real es ese.

> **Entregable (2026-07-29).** DuckDB **lee** conforme y **escribe sin conformar**. El read path lleva desde F4a gobernado por la puerta y con la cintura unificada; el write path, cableado ayer (F4b), ejecuta **el SQL del usuario tal cual**. Todo lo que el Warehouse impone —identidad, layout, atribución, tenencia— o lo pone la puerta desde fuera, o no lo pone nadie.
>
> La distancia no es un refactor: son **cuatro guardas que faltan** y **dos límites reales del motor** que hay que declarar y aceptar, no cerrar.
>
> Método: seis dimensiones mapeadas en paralelo sobre el código, cada hallazgo pasado después por un agente que intentaba **refutarlo**. Lo refutado está en §6 para que nadie lo re-descubra. Lo que no se verificó se dice con esas palabras.

---

## 1 · TL;DR

| Dimensión | Veredicto | Qué falta |
|---|---|---|
| **Identidad** (`__row_index`/`__row_id`/`__created_at`) | ❌ | No estampa ninguna — pero el motor rehúsa `INSERT`/`UPDATE` sobre tablas ordenadas (§2.bis), así que hoy está tapado **por accidente** |
| **Layout físico** (SortOrder, file-size, row-group, retención) | ❌ | Escribe sin pasar por el chokepoint de creación; ninguna propiedad honrada |
| **Atribución / control-plane** | ⚠️ | **MEDIDO (2026-07-30): la marca en el commit NO es alcanzable** — la extensión sólo tiene propiedades de TABLA/SCHEMA, no de snapshot summary. Sustituto entregado: observación ANTES/DESPUÉS con veredicto `exclusive`/`ambiguous`/`unknown` (`7ea3bd1`). Sigue `attributable:false`: inferencia ≠ prueba |
| **Catálogo / naming** | ✅ | La fórmula del FQN coincide y hay test de conformidad |
| **Tenencia server-side** | ⚠️ | El cerrojo del *destino* funciona; el del *origen* no existe |
| **JOP** | ⚠️ | `open`/`apply` sí; `ratify` solo puede decir `unverifiable` |

**D·0 ejecutado (§2.bis):** sobre una tabla nativa, DuckDB **sólo puede `DELETE` y `MERGE`**. `INSERT` y `UPDATE` los rehúsa la extensión porque toda tabla nativa declara SortOrder. Esa protección **no la puso Carbon y desaparecerá**.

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

## 2.bis · D·0 EJECUTADO — la matriz de verbos, medida

Corrido el 2026-07-29 sobre `animal_events` (`main.test`, el dataset flipeado). Todo se restauró al estado inicial. Harness permanente: `scripts/duckdb/verb-conformance.ts`.

| Verbo | Resultado sobre una tabla nativa |
|---|---|
| `INSERT` | ❌ `Not implemented Error: INSERT into a sorted iceberg table is not supported yet` |
| `UPDATE` | ❌ `Not implemented Error: Update on a sorted iceberg table is not supported yet` |
| `DELETE` | ✅ acepta |
| `MERGE` (sin inserción) | ✅ acepta |

**Toda tabla nativa declara SortOrder ASC sobre `__row_index`** (`writer.py:352-353`), y la extensión Iceberg de DuckDB **rehúsa escribir en tablas ordenadas**. De ahí que `INSERT` y `UPDATE` sean estructuralmente inalcanzables hoy.

Y un INSERT posicional con los 6 valores de negocio contra la tabla de 9 columnas falla limpio y antes: `Binder Error: table … has 9 columns but 6 values were supplied`.

> 🔴 **YA NO ES «EL DÍA QUE LO IMPLEMENTEN» — YA ESTÁ (medido 2026-07-30).** DuckDB 1.5.4 trae el setting **`unsafe_iceberg_ignore_sort_order`**: *«Allow INSERT/UPDATE on iceberg tables that declare a sort order, without applying that sort order to the written data»*. La protección accidental **se desactiva con un flag**, no hace falta esperar a una versión futura. **D·2 (restringir verbos en la puerta) no era un seguro para el futuro: era load-bearing ya cuando se hizo.**

> **Esto invierte la decisión principal del §7, pero no la anula: la protección es ACCIDENTAL.** No la puso Carbon — la pone una limitación de la extensión, declarada como *«not supported **yet**»*. El día que la implementen, el peor caso de H1 pasa a ser alcanzable **sin que nadie toque una línea de Carbon**. Por eso el harness es permanente y hay que re-correrlo tras cada upgrade de DuckDB.

**Ironía que conviene nombrar:** el SortOrder que declaramos para el *pruning de lectura* es, hoy, lo único que protege la *conformidad de escritura*. Es load-bearing por accidente.

**Y otro hallazgo del baseline que refuta al informe:** las columnas de identidad de la tabla física son **`nullable=YES`**, pese a que `writer.py:258-259` las declara `nullable: False`. La consecuencia #2 de H1 («campos required sin valor») estaba mal fundada: nada impediría un null. No se investigó si el `nullable` se pierde al crear o si esa tabla es anterior a la restricción.

---

## 3 · Los huecos confirmados

### H1 · No estampa ninguna columna de identidad, y nada lo impide — **alto** · *mitigado por accidente, ver §2.bis*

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

### H8 · Nadie configura el layout, y nadie compacta — **medio** · ⚠️ **LA MITAD ESTÁ REFUTADA (medido 2026-07-30)**

> **El LAYOUT sí se honra. La premisa de abajo —«duck-server no setea nada ⇒ ninguna propiedad honrada»— confunde dónde vive el layout.** No es una preocupación de sesión: viaja en la **metadata de la tabla**, y ahí es donde `_create_native_table` la declara.
>
> La prueba está en los propios settings de DuckDB 1.5.4, que existen **para poder DESACTIVAR** ese comportamiento:
> · `ignore_target_file_size_for_partitioned_tables` — *«Ignore **unsupported** `write.target-file-size-bytes` table property for partitioned tables»*
> · `ignore_row_group_size_for_partitioned_tables` — *«Ignore **unsupported** `write.parquet.row-group-size-bytes` table property for partitioned tables»*
>
> Un setting para *ignorar* una propiedad sólo tiene sentido si por defecto **se honra**. Y son **exactamente las dos** que declara `TABLE_WRITE_PROPERTIES` (`writer.py:317-318`). La excepción documentada es para tablas **particionadas**, y **las nuestras no lo están** (no hay `PartitionSpec` en el writer).
>
> Es decir: el diseño de *«declararlo en la tabla para que cualquier motor lo honre»* —el mismo que `writer.py` argumenta para `history.expire.*`— **ya funciona cross-engine**, y que duck-server no setee nada es CORRECTO, no un hueco.
>
> *Confirmación definitiva pendiente (barata): medir el tamaño de los ficheros escritos por DuckDB sobre una tabla nativa. La evidencia documental es fuerte pero no es una medición.*
>
> 🔴 **CORRECCIÓN (2026-07-30, sesión 2) — lo que sigue debajo está REFUTADO, y de dos formas independientes. No construir sobre ello.**
>
> **(a) La primitiva no es la que se creía.** Un `replace` publica `delete-all + add_files` en una `Transaction`, cierto — pero los `paths` salen de un **stream de filas EXTERNO**: `run_lakehouse_ingest(rows: AsyncIterator)` (`ingest_service.py:432-516`) o un Parquet ya materializado. **No existe en todo el stack un camino que LEA la tabla Iceberg y la reescriba.** Repetir el `replace` desde el ORIGEN sobre una tabla que ha recibido DML **borra el DML** — y las tablas que necesitarían compactarse son exactamente ésas. Eso no es compactar: es perder datos. Falta una primitiva ***self-replace*** (leer lo visible → reescribir), y no es un scheduler: es un camino de datos nuevo.
> **Y un daño colateral que el encuadre no veía:** el `replace` **re-acuña `__row_id`** (uuid4 por fila; `ingest_service.py:318`, sólo estable con `upsert`+PK), que la ontología usa como puntero de procedencia y cascada de borrado.
>
> **(b) La urgencia es cero hoy.** Medido en vivo sobre los 15 datasets nativos: **0 tablas con delete files**. Incluida `animal_events`, el único dataset con DML real —4 `DELETE` + 3 `UPDATE` commiteados el 2026-07-29—: `total-delete-files="0"`, `total-records=4`, y el `count(*)` de DuckDB también **4**. El reconciliador de N·2c no se salta ninguna tabla, y de paso queda medido que la guarda **funciona**: DuckDB puebla `total-delete-files` en el summary que escribe (el modo de fallo silencioso habría sido que faltara la clave, porque el endpoint la trata como `False` si es `None`).
>
> **Disparador para volver a la mesa:** `n2b-shadow` reporta «tablas con delete files». Mientras sea 0, la compactación no es prioridad. Ver `index-handoff.md` §5·8-9 y §7.

> ~~**⭐ Y la compactación NO necesita una primitiva nueva — YA la tenemos, sin llamarla así.**~~ *(refutado arriba)*
>
> Medido en los dos motores: **no existe ninguna API de compactación**. En DuckDB no hay función `compact`/`rewrite`/`optimize` en la extensión; en pyiceberg 0.11.1 no existen `rewrite_data_files`, `rewrite_manifests` ni `remove_orphan_files`.
>
> Pero **un `replace` sobre una tabla nativa YA ES una compactación**: reescribe todos los data files y **colapsa los delete files**, y `writer.py` re-estampa `__row_index` monótono, así que preserva la identidad y devuelve el SortOrder a verdadero. El compactador no es una capacidad de motor que nos falte — **es un scheduler sobre una primitiva que ya corre en producción**.
>
> Compone con lo construido en N·2b: `getTableStatus` devuelve `hasDeleteFiles`, así que el job puede apuntar **exactamente a las tablas que lo necesitan** en vez de reescribir todo.
>
> **Lo que hay que aceptar, y por eso merece entregable propio:** es una reescritura COMPLETA (cara en tablas grandes; a escala de mil millones de filas no valdría), publica snapshots nuevos, y reescribe **datos de producción** — así que necesita canary, dry-run y el mismo cortacircuitos que `ratify` y el reconciliador. No se improvisa.
>
> **Lo que SÍ sigue en pie es la compactación** — y ya no es cosmética: cada DML de DuckDB añade **delete files**, y con ellos `total-records` deja de ser el conteo visible. Eso hace que el reconciliador de N·2c **se salte esas tablas** (por diseño) y que el DML caiga al `count(*)`. **Sin compactación, la derivación se degrada según se extiende el DML.**
>
> ⚠️ *El mecanismo es correcto; la premisa fáctica «cada DML de DuckDB añade delete files» **no se ha observado**: 0/15 hoy, con DML real ejercido. Ver la corrección de arriba.*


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

## 5 · Plan por fases — ESTADO (act. 2026-07-29, tarde)

| Paso | Estado |
|---|---|
| **D·0** GATE, medir el `INSERT` | ✅ hecho (§2.bis) |
| **D·1** cerrar `/columns` (H4) | ✅ **hecho** (`8fa079c`) — y de paso `ensure_namespace`, que tenía el mismo agujero |
| **D·2** restringir verbos en la puerta (H1/H2) | ✅ **hecho** (`e241e86`) — sólo `DELETE` y `MERGE`; motivo tipado `verb-not-allowed` |
| **D·3** cerrar el read path (H5) | ✅ **hecho** (`989efdb`) — `scanTableRefs` + lista blanca de funciones de tabla |
| **D·4** guarda de la ventana delta (H6) | ✅ **hecho** (`e241e86`) — ⚠️ **NO como decía este doc**: ver abajo |
| **H7** `has_identity` literal | ✅ **cerrado** (`6bf0666`) — se COMPRUEBA contra el esquema del catálogo; sólo cae al literal si el catálogo no contesta |
| **Snapshot del DML** | ✅ **cerrado** (`6bf0666`) — `iceberg_snapshot_id` deja de ser `null` por definición: se registra el OBSERVADO. ⚠️ observación ≠ marca: la txn sigue `attributable:false` |
| **H8** layout y compactación | 🔓 abierto (medio) |
| `duck_require_write_target = True` | 🔓 abierto — es una env-var; la ruta gobernada ya manda siempre el destino |

> **⚠️ La «guarda barata» de D·4 que este documento proponía era INCORRECTA.** Decía *«excluir de la ventana las txns con `metadata->>'sink' = 'iceberg_native'`»*. Excluirlas no arregla nada: una ventana **vacía** también pasa el gate (`every` sobre `[]` es `true`) y el delta seguiría anexando 0 filas y avanzando el watermark. Lo correcto es **descalificar** la ventana que las contiene → rebuild completo. Degradar a rebuild es recuperable; perder filas no.
>
> **Y un detalle que costaría media hora redescubrir:** la señal NO se puede leer de `dataset_transactions_all` — **la vista no expone `metadata`**, y de las tres tablas del ledger sólo `dataset_transactions` la tiene.

**Sobre H5, con precisión:** lo que se cerró es la **visión** de la puerta, que era el hueco real — la política ya era deny-by-default. La SECRET de R2 **sigue sin `SCOPE` por defecto**: se añadió la perilla (`DUCK_S3_SCOPE`) y el aviso en el arranque, pero activarla exige confirmar el bucket real contra el runtime, no contra el repo.

### El plan original, para referencia

- **D·0 · GATE — medir qué hace de verdad un `INSERT`.** ✅ **HECHO** (§2.bis). `INSERT` y `UPDATE` son inalcanzables; `DELETE` y `MERGE` pasan; el canary sigue puesto. El estado se restauró.
- **D·1 · Cerrar `/columns`** (H4). Validar el FQN contra un patrón y rechazar `;`. Es la única de la lista que no depende de ninguna decisión.
- **D·2 · Restringir los verbos EN LA PUERTA** (H1/H2). Ahora tiene dos motivos, y el segundo es el que manda:
  1. `CREATE [OR REPLACE] TABLE` es el **único vector vivo** de la familia — crea una tabla nueva, así que ningún SortOrder previo lo bloquea, y el resultado nace sin identidad, sin layout y sin SortOrder.
  2. `INSERT`/`UPDATE` hay que rechazarlos **aunque hoy fallen solos**: la protección es de la extensión y desaparecerá. Rechazarlos en la puerta convierte un error de motor ilegible (*«not supported yet»*) en un rechazo con motivo, y sobre todo **sigue vigente el día que DuckDB los implemente**. Un rechazo en `runQuery`; cero piezas nuevas.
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

1. **¿Proyectar identidad o restringir verbos?** (H1) — **D·0 ya la respondió a medias.** Proyectarla obliga a convertir duck-server en un **escritor con estado**, que es justo lo que hoy no es y es su virtud. Y ya no compra nada a corto plazo: el motor rehúsa `INSERT`/`UPDATE` sobre tablas ordenadas de todas formas. **Recomendación: restringir en la puerta** — admitir `DELETE` y `MERGE` (los dos que el motor acepta y que preservan identidad; el harness cross-engine ya midió que `DELETE` conserva el `__row_index` de las filas restantes) y rechazar `INSERT`, `UPDATE` y `CREATE TABLE`. **Coste: casi ninguno hoy** —dos de los tres ya fallan solos— y el beneficio es que la restricción **sobrevive al día que DuckDB implemente la escritura ordenada**, que es cuando importaría.
2. **¿`duck_require_write_target = True` ya?** **Recomendación: sí.** Es una env-var, la ruta gobernada siempre manda el destino, y cierra el caso «un llamante escribe sin declarar». Coste: cualquier harness que escriba sin destino empezará a recibir 403 — que es lo que se quiere.
3. **¿H5 bloquea el canary?** El hueco del read path **no lo introdujo F4b** y existe desde que el SQL Editor lee por DuckDB. **Recomendación: tratarlo como incidente propio y no como parte de esta línea de trabajo**, pero antes que D·2 — porque hoy es alcanzable por cualquier usuario del editor, sin canary y sin escribir nada.

---
*Cruza con: [junction.md](junction.md) · [junction-write-spectrum.md](junction-write-spectrum.md) · [junction-f4-sql-editor.md](junction-f4-sql-editor.md) · [duckdbengine.md](duckdbengine.md).*
