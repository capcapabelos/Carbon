# Approach · Enlazar la Observabilidad con el Warehouse — Trino delante de Iceberg

> **Qué desbloquea:** que las cuatro pantallas de «Observabilidad del dato»
> ([`semantic-context-graph.md §3.1.2`](./semantic-context-graph.md)) tengan **números** en
> vez de ceros, sobre las tablas reales del Warehouse.
>
> **Estado — 2026-08-02: F0 ✅ · F1 ✅ · F2 ✅ en dev, pendiente en prod.** Trino 483 en
> `om-carbon-01` (sólo lectura comprobada), **120 tablas ingeridas con FQN estable**, y el
> **perfilado funcionando** sobre `main.test` tras migrar sus 32 tablas.
> El bloqueo era nuestro: las tablas pre-D·4 arrastraban `__row_index` y el ORM de
> SQLAlchemy descarta los atributos con doble guión bajo, dejando la tabla sin clave
> primaria. Se resolvió **soltando las columnas** (§4·F2), no renombrándolas.
> **Falta:** migrar `main.default` (78), `bench` (11) y `datasets` (11), y el primer test
> de calidad real — que es el criterio de la tarjeta.
> Artefactos: [`infra/openmetadata/`](../../infra/openmetadata/) (`docker-compose.trino.yml` + `trino/`).
>
> ⚠️ **Convención:** lo marcado **`[confirmar]`** cambia entre versiones y se verifica en el
> momento de ejecutar. Lo demás es alcance y decisión. Mismo criterio que el
> [runbook de OpenMetadata](../runbooks/openmetadata-standup.md).

---

## 0 · La pregunta que había que responder primero

**«¿La data pasa de nuestro servidor al de OpenMetadata?»** No. Son dos planos, y sólo uno
mueve filas:

| Plano | Quién habla con quién | Qué viaja |
|---|---|---|
| **Metadata** (siempre) | la ingesta de OM (en la VM) → Lakekeeper | tablas, columnas, tipos, linaje → al Postgres **de OM** |
| **Dato** (sólo con perfilado/tests) | un motor SQL → R2 | la fila se lee **donde vive**; vuelve el **número** |

Carbon (Vercel) no proxya nada de esto. Lo único que Carbon escribe en OM es la
**configuración** de la ingesta — que es justo lo que la política N2-bis le permite
(`databaseService` + `ingestionPipeline`), y nada de metadata.

**La única excepción, y es una decisión de gobernanza, no un checkbox:** `failedRowsSample`
y los datos de muestra **sí** persisten filas reales dentro de OM. Con el norte de que OM
es el SoT de *metadata*, eso mete dato en el metastore. Se despliega **apagado** (§5).

---

## 1 · Por qué Trino, y por qué no un conector propio

**OpenMetadata 1.13.3 no tiene conector Iceberg.** Comprobado en su repo: no existe
`iceberg` en `ingestion/src/metadata/ingestion/source/database/` (50 conectores, ninguno) ni
`icebergConnection.json` en las conexiones. Así que «apuntar OM al Warehouse» no es
configurar un conector: hay que decidir *por dónde*.

Dos caminos, y los separa **un flag de su propio esquema de conexión**:

| | `customDatabaseConnection` (pyiceberg propio) | `trinoConnection` |
|---|---|---|
| `supportsMetadataExtraction` | ✅ | ✅ |
| `supportsLineageExtraction` | ❌ | ✅ |
| **`supportsProfiler`** | **❌** | **✅** |
| Infra nueva | ninguna | un servicio en la VM |
| Código nuestro | una clase Python que mantener | ninguno |

Un conector propio da el catálogo y **nada más**: el perfilado y la ejecución de tests de
calidad quedarían fuera para siempre. Es decir, las cuatro pantallas que se acaban de
portar seguirían en cero. **Eso es lo que decide, no el rendimiento.**

Trino, además, encaja con la cintura estrecha en vez de forzarla: habla Iceberg REST contra
**Lakekeeper**, que ya es el punto único. No añade un segundo catálogo ni un segundo
formato — sólo un motor más detrás de la misma puerta, que es exactamente el modelo
(«cómputo plural, catálogo único», [`INFRA.md`](../INFRA.md)).

---

## 2 · En qué capa vive — y por qué NO es la capa de motores

Trino son **dos cosas**, y la confusión entre ellas es cara.

| | Qué es | Capa | ¿Lo necesita la observabilidad? |
|---|---|---|---|
| **(a)** el **proceso** Trino | un servicio en el compose de la VM + un `databaseService` en OM | **infra** | **Sí. Es lo único que hace falta** |
| **(b)** un **`EngineAdapter`** en Carbon | tercer motor detrás de Junction, junto a DuckDB y Karma | `lib/compute/engines/` | **No** |

**El consumidor de (a) es la ingesta de OM: Python, en la VM, con su propia conexión
SQLAlchemy.** Ese camino no pasa por Junction — Junction es TypeScript en Vercel. Registrar
Trino en `lib/compute/engines/` no aporta nada al perfilado, y creer que sí es construir la
pieza equivocada y descubrirlo cuando las pantallas siguen vacías.

**Sobre «paridad con Karma y DuckDB»: no la hay, y es a propósito.** Karma es sólo lectura
(índice), DuckDB es cómputo + DML al 100% ([`duckdbengine.md`](./duckdbengine.md)). Son
especializaciones detrás de la cintura, no clones. Trino sería una tercera —escaneo
distribuido—, no un par.

**(b) sigue siendo una decisión legítima, aparte y posterior.** Trino como motor
*scale-out* de Carbon, para lo que no le cabe en memoria a duck-server. Requisitos para
abrir esa puerta, y ninguno se cumple hoy:

1. una consulta **medida** que DuckDB no aguante (hoy no hay ninguna anotada);
2. un tercer brazo en el comparador `equivalence.ts` — sus 25 sondas existen justo para que
   dos motores no diverjan en silencio; con tres motores y dos brazos, divergen.

**Lo bueno: el mismo proceso sirve para las dos.** Montarlo ahora en infra no cierra nada.
Lo único a saber es que el perfilado de OM (escaneos completos para estadísticas de
columna) competiría con las consultas interactivas en el mismo coordinador. A esta escala
da igual; ése sería el día de separarlos.

---

## 3 · Las tres cosas que estuvieron a punto de ser suposiciones

Las tres se midieron. Las tres cambian la configuración.

### 3.1 · 🔴 **CORREGIDO (2026-08-04): el vending SÍ funciona, y Trino ya no lleva llave**

> Lo que sigue se escribió el 2026-08-02 y **su conclusión era falsa**. Lo que estaba roto
> era **el vending de LAKEKEEPER contra R2** (lakekeeper#1630) — no la Temp-Credentials API
> de R2, que llamada directamente acota por prefijo y aísla (3/3 con control negativo en
> `scripts/storage/r2-vending-spike.ts`).
>
> **Hoy la puerta acuña la llave** y Trino corre con `vended-credentials-enabled=true` y
> **cero llaves estáticas** — verificado con el motor: `SELECT` en `main.default` ✅, en
> `main.test` ✗, `grep '^s3.aws-'` → 0.
>
> *Se midió una implementación y se concluyó sobre una capacidad.* Es el error que más
> veces se ha repetido en este proyecto; el original se deja debajo para que se vea cómo
> suena cuando se comete.

<details><summary>El diagnóstico original del 2026-08-02</summary>

La respuesta bonita era: Lakekeeper vende credenciales STS, Trino las consume
(`iceberg.rest-catalog.vended-credentials-enabled=true`), y la VM **nunca** ve una llave de
R2. Con eso desaparecía el problema del quinto tocador del perímetro.

No se puede, y la prueba está en nuestro propio [`INFRA.md`](../INFRA.md): se probó
`LAKEHOUSE_REST_VENDING=1` el 2026-07-09 contra este mismo R2 y **rompió lecturas y
escrituras** (`HeadObject` 400, `CreateMultipartUpload` 400) — la Temp-Credentials API de R2
no soporta `actions` todavía ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)).
Que Trino sólo vaya a leer no salva: **la lectura también falla**.

Y la ruta SOTA que INFRA.md difiere —**remote-signing**— **Trino no la soporta**
([trinodb/trino#21189](https://github.com/trinodb/trino/issues/21189)); usa su filesystem S3
nativo, no el `FileIO` de Iceberg con `s3.signer`.

⇒ **Llave estática de R2, de sólo lectura.** No es pereza: es lo único que queda.

</details>

### 3.2 · ~~Trino es el 5º sitio que toca R2~~ → **ya no toca R2 con llave propia (2026-08-04)**

[`INFRA.md`](../INFRA.md) lista cuatro y avisa de que **el cuarto es el que se olvida**
(Lakekeeper guarda su propia `storage-credential`, y rotar sin actualizarla rompe toda
escritura con un síntoma engañoso). Trino hace cinco. Con dos reglas que no son opcionales:

- **llave propia**, distinta de la de duck-server — dos servicios con la misma llave no se
  rotan por separado;
- **read-only**, acotada al bucket `lakehouse`. El layout pone `data/` y `metadata/` bajo un
  prefijo único por tabla (`s3://lakehouse/warehouse/<ns>/ds_<uuid>/…`), así que una sola
  credencial acotada cubre las dos.

Entra en `check:storage-perimeter` y en la tabla de INFRA.md **antes** de desplegar, no
después.

### 3.3 · Los namespaces son de dos niveles, y Trino los ignora por defecto

El warehouse `lakehouse` tiene los namespaces `main.default` (prod), `main.test` (dev),
más los legacy `datasets` y `bench`. Son de **dos niveles**.

Trino soporta namespaces anidados en el catálogo REST desde la **463**, pero
`iceberg.rest-catalog.nested-namespace-enabled` viene a `false`. Sin él, Trino sólo ve el
nivel de arriba (`main`) y el catálogo **aparece vacío, sin error**. Es el fallo más caro de
esta lista porque parece un problema de permisos y no lo es.

Que son de dos niveles **de verdad** se confirmó contra el catálogo antes de instalar nada:
la raíz devuelve `[datasets] [bench] [main] [test]` y los hijos de `main` son
`["main","default"]` y `["main","test"]` — tuplas, no un nombre con punto.

✅ **RESUELTO (2026-08-02).** Con el flag puesto, `SHOW SCHEMAS` **sí** lista los anidados:
`main.default` y `main.test` aparecen junto a los de primer nivel. La preocupación de
[trino#22916](https://github.com/trinodb/trino/issues/22916) no aplica a esta versión.
La comilla doble en las consultas sí es obligatoria: `lakehouse."main.default"`.

### 3.4 · La red — el fallo que sólo aparece arrancándolo

El compose oficial de OM declara **su propia red** (`app_net`, con subred fija) y mete ahí
a los cuatro servicios. Un servicio nuevo que no la declare cae en la red `default` del
proyecto, **que Compose crea en ese momento**, y queda incomunicado.

Pasó: Trino arrancó sano y con el catálogo funcionando, pero la ingesta de OM no lo
resolvía. El `up` lo dice —`Network openmetadata_default Creating`— y es fácil leerlo como
ruido. Corregido con `networks: [app_net]` en el servicio. La comprobación que lo cierra no
es que Trino esté sano, es **preguntárselo a la ingesta**:

```bash
docker exec openmetadata_ingestion curl -s -o /dev/null -w '%{http_code}\n' http://trino:8080/v1/info
```

---

## 4 · Fases y gates

### F0 · Trino en pie (nada de OM todavía)

Copiar `docker-compose.trino.yml` y `trino/` a la VM, rellenar los tres secretos del `.env`
y levantar.

```bash
docker compose -f docker-compose-postgres.yml \
               -f docker-compose.override.yml \
               -f docker-compose.trino.yml up -d trino
```

> ### ✅ F0 CERRADO — `om-carbon-01`, 2026-08-02
>
> | Gate | Resultado |
> |---|---|
> | contenedor sano | `healthy` a los ~20 s |
> | alcanzable desde la ingesta | `http://trino:8080/v1/info` → **200** (tras corregir la red, §3.4) |
> | 1 · `SHOW SCHEMAS` | `bench` `datasets` **`main.default`** **`main.test`** `test` `test.w_7b50…` → **los anidados salen** |
> | 2 · listar tablas | **78** tablas en `main.default` |
> | 3 · **leer el dato** | `SELECT count(*)` → `6` y `3` sobre tablas reales ⇒ la llave R2 llega al Parquet |
> | 4 · **la invariante** | `CREATE TABLE` → `Access Denied` · `INSERT` → `Access Denied` · canario **no existe** |
>
> El gate 3 es el que no se puede saltar: los gates 1 y 2 pasan con la lectura del dato
> rota, porque listar es catálogo y leer es storage.

**Gate F0 — las cuatro, en orden:**

```bash
docker compose exec trino trino --catalog lakehouse --execute "SHOW SCHEMAS"
```

1. el healthcheck pasa a `healthy` (el coordinador tarda más en estar listo que en arrancar);
2. `SHOW SCHEMAS` lista **`main.default` y `main.test`**, no sólo `main` → §3.3;
3. `SHOW TABLES FROM lakehouse."main.default"` devuelve las tablas reales del Warehouse;
4. un `SELECT count(*)` sobre una tabla real responde — eso prueba que la llave de R2 llega
   al dato, no sólo al catálogo. **El paso 3 puede pasar con el paso 4 roto**: listar es
   catálogo, leer es storage. Es el mismo engaño del `LIST tables` 200 de INFRA.md.

Y una comprobación que no es de humo sino de invariante:

```bash
docker compose exec trino trino --catalog lakehouse \
  --execute "CREATE TABLE lakehouse.\"main.test\".canary_trino (x int)"   # debe FALLAR
```

Si eso crea una tabla, la ACL de sólo lectura no se aplicó y hay una segunda ruta de
escritura sobre el Warehouse. Se para todo hasta arreglarlo (§ *La invariante*).

### F1 · El servicio en OpenMetadata + la metadata

Crear el `databaseService` de tipo Trino y correr la ingesta de metadata, con **perfilado
apagado**.

**Gate F1** — las dos mitades del §7 del runbook, y la segunda no es opcional:

- una tabla real del Warehouse es visible en OM con su esquema;
- **su FQN es idéntico entre dos ejecuciones seguidas de la ingesta.**

> ### ✅ F1 CERRADO — 2026-08-02
>
> Servicio `carbon-warehouse` (Trino) + pipeline `carbon-warehouse_metadata`, acotado a
> `main.default` (prod). **78 tablas, 713 columnas**, todas con esquema.
>
> | | |
> |---|---|
> | FQN de ejemplo | `carbon-warehouse.lakehouse."main.default".ds_07e1…` |
> | **FQN entre 2 ejecuciones** | 78 = 78, **0 nuevos, 0 perdidos** |
> | **`id` de entidad** | **0 cambiados** — OM no recreó nada, que es más fuerte que lo que pedía el gate |
> | columnas | 713 = 713 |
>
> **Dos cabos sueltos, ninguno bloquea F2:**
>
> 1. **`pipelineStatus` se queda a 0 runs** aunque la ingesta corre y escribe. El estado lo
>    reporta el contenedor de ingesta con **su propio bot** (`ingestion-bot`), no con el de
>    Carbon — así que el 403 de `Trigger` no lo explica. La consecuencia práctica es que la
>    pantalla de ingestas de OM no enseña historial: hay que mirar el resultado, no el
>    semáforo. **Y ése es justo el fallo del que avisa la lección 4 de
>    [`legacy-plane-removal`](../../CLAUDE.md): un health-check dice que el proceso vive; sólo
>    mirar lo escrito dice que el camino funciona.**
> 2. **`__row_index` y `__row_id` aparecen como columnas de negocio.** Son el carrier interno
>    del Index, y en OM salen al mismo nivel que `zone_name` o `capacity_limit`. Para las
>    pantallas de calidad da igual; para **Pods (N4) no**, porque la invariante es que el
>    agente nunca vea las tablas y mucho menos su fontanería. Se resuelve al modelar el Pod,
>    no en la ingesta.

### F2 · Perfilado y tests de calidad — donde las pantallas se llenan

Encender el perfilado sobre **una** tabla primero, con muestreo, y mirar el consumo (§ nota
de memoria del compose). Luego una prueba de calidad de verdad.

**Gate F2:** la tarjeta «Estado de Casos de Prueba» de la pestaña Resumen deja de ser una
línea plana en cero. Ése es el criterio de éxito de todo este documento.

> ### ✅ F2 · EL BLOQUEO ESTÁ LEVANTADO (2026-08-02) — perfilado real en `main.test`
>
> Migradas **32/32** tablas de `main.test` (fase 0 sort-order + fase 1 drop) y relanzado el
> profiler sobre una de ellas:
>
> ```
> antes:   Profiler Summary [0 Records, 1 Errors]  · could not assemble any primary key columns
> después: Profiler Summary [17 Records, 0 Errors] · Workflow Success %: 100.0
> perfil:  {"columnCount": 5.0, "rowCount": 3.0, "profileSampleType": "PERCENTAGE"}
> ```
>
> `rowCount 3` / `columnCount 5` coinciden con lo que Trino ve de esa tabla. **El perfilado
> funciona.** Queda migrar `main.default` (78), `bench` (11) y `datasets` (11), y después el
> test de calidad de verdad, que es el criterio de la tarjeta.
>
> **Dos ceros falsos por el camino, y los dos casi hacen reportar lo contrario de la verdad:**
> `No implementation found for trino` en el log es de `profiler/metrics/system/system.py`
> —métricas de DML del sistema, que sólo existen para Redshift/Snowflake/BigQuery—, o sea
> **cosmético**. Y `/tables/{uuid}/tableProfile` devuelve **lista vacía** en vez de 404: ese
> endpoint espera el **FQN**, no el id. Con el id parecía que no había perfil, y lo había.
>
> ### El diagnóstico que llevó hasta aquí
>
> El perfilado corre y falla en 4 s sobre **las 78 tablas**:
>
> ```
> Mapper[…ds_07e139…] could not assemble any primary key columns
> ```
>
> **Causa raíz, medida (no inferida).** El profiler de OM mapea cada tabla con el ORM de
> SQLAlchemy, y `build_orm_col` marca **la primera columna como PK** («The first col seen is
> used as PK» — necesita una, aunque sea de mentira, porque sólo lee). Nuestras tablas
> empiezan por **`__row_index`**, y el declarativo de SQLAlchemy **descarta los atributos
> que empiezan por doble guión bajo**: la columna desaparece y con ella la PK. En SQLAlchemy
> 2.x eso ya no es un warning, es un error duro.
>
> Reproducido dentro del contenedor (SQLAlchemy 2.0.49), que es lo que convierte la
> sospecha en diagnóstico:
>
> | 1ª columna | Resultado |
> |---|---|
> | `__row_index` | **FALLA** — mismo error, literal, que en producción |
> | `_row_index` | OK · pk=`_row_index` |
> | `row_index` | OK · pk=`row_index` |
>
> Es **el doble guión bajo**, ni el nombre ni el tipo.
>
> **Alcance: total.** Las 78 tablas empiezan por `__row_index`; cero se salvan. Y hay más
> carriers dentro: `__row_id` (78), `__created_at` (2), `__parsed_extra` (1).
>
> **No es sólo el profiler.** `SQATestSuiteInterface` hereda de `SQAInterfaceMixin`, que usa
> el mismo `ometa_to_sqa_orm` ⇒ **los tests de calidad fallarían igual**. O sea que lo
> bloqueado no es una métrica: es el objetivo entero de este documento.
>
> #### La salida NO es renombrar ni reordenar: es SOLTARLAS
>
> Se barajaron dos apaños —mover los carriers al final o pasarlos a un solo guión bajo—
> y los dos funcionaban en el experimento. **Los dos estaban mal encuadrados**, porque
> daban por vigente una convención que ya se había retirado:
>
> | Evidencia | Qué dice |
> |---|---|
> | `npm run check:row-index-seam` | **baseline 0**; los 5 hits vivos son harnesses de `scripts/duckdb/`. Cero en `app`/`lib`/`components`/`services` |
> | `writer.py` → `native_fields()` | *«son EXACTAMENTE los de negocio — ya no se antepone ninguna columna de identidad»* (D·4) |
> | Trino sobre `main.test` | **42 tablas, 32 con carrier → 10 sin.** Las nacidas tras D·4 ya salen limpias |
>
> **Las columnas son RESIDUO de tablas escritas antes de D·4**, no política vigente. Y no
> tienen ningún consumidor: comprobado también `__row_id`, que el trinquete no cubre — sus
> ~20 apariciones son comentarios históricos o código que las **excluye**.
>
> ⇒ **`ALTER TABLE … DROP COLUMN` sobre las tablas legadas.** En Iceberg es metadata-only.
>
> **Gate del motor — SONDEADO Y VERDE** (`scripts/duckdb/probe-drop-column.ts`, sobre una
> scratch propia en `main.test`, sin tocar ninguna tabla real):
>
> ```
> ✅ CREATE scratch (__row_index, __row_id, id, nombre)
> ✅ DROP __row_index   ✅ DROP __row_id
> ✅ SELECT → columns=[id, nombre]  rows=[{"id":7,"nombre":"x"}]
> ```
>
> El dato sobrevive. La migración de las **132** tablas (78 `main.default` · 32 `main.test`
> · 11 `bench` · 11 `datasets`) es un bucle de SQL por el motor que ya existe, no un
> descenso a pyiceberg.
>
> ⚠️ Dos trampas del instrumento, aprendidas a golpes: el catálogo va montado como **`lake`**
> (no `lakehouse`) y el modo estricto exige **`write_target` en cada escritura**. La primera
> versión de la sonda dio ocho ❌ seguidos que eran del instrumento, no del motor.
>
> #### 🔴 La migración tiene un paso PREVIO que no estaba en el plan
>
> `scripts/duckdb/drop-legacy-identity-columns.ts` (dry-run por defecto, lista blanca
> cerrada a las tres de D·4). Corrido con `--apply` sobre `main.test`:
> **0 migradas · 32 fallidas**, todas idénticas, **nada tocado**:
>
> ```
> Cannot find source column for sort field:
> SortField { source_id: 1, transform: identity, direction: ascending }
> CommitFailedException · Conflict_409
> ```
>
> Las tablas pre-D·4 llevan **`SortOrder ASC` sobre `__row_index`** — lo dice el propio
> `writer.py`: *«D-4 · Aquí se declaraba además SortOrder ASC sobre __row_index»*.
> Confirmado leyendo el catálogo:
>
> | | `default-sort-order-id` | sort-orders | campo 1 |
> |---|---|---|---|
> | legada | **1** | `[{0:[]}, {1:["1:identity"]}]` | `__row_index` |
> | post-D·4 | **0** | `[{0:[]}]` | `id` |
>
> ⇒ Hay que poner el `default-sort-order-id` a **0** *antes* de soltar (el orden vacío ya
> existe en cada tabla). Eso **no se expresa en el SQL de DuckDB**: es un `updateTable`
> contra el catálogo Iceberg, o pyiceberg desde ml-runner.
>
> ⚠️ **Y arrastra una decisión de gobernanza.** Ese mismo SortOrder es lo que hoy CIERRA
> `INSERT`/`UPDATE` sobre esas tablas en DuckDB (D·2). Quitarlo las deja escribibles. No es
> un paso de migración: es un cambio de postura sobre 132 tablas.
>
> #### Dos trampas del censo, las dos midiendo en falso
>
> 1. **`duckdb_columns()` INVENTA.** El catálogo Iceberg montado es perezoso: hasta que se
>    toca la tabla devuelve **una fila falsa** —columna `__`, tipo `UNKNOWN`— en vez de
>    fallar. Daba 14 tablas con carriers donde Trino ve 32, y 28 columnas `__` inexistentes.
>    `DESCRIBE` sí fuerza la resolución, y entonces **coincide con Trino: 32**. Dos motores
>    independientes de acuerdo es lo que hace fiable el censo.
> 2. Si la lista blanca no hubiera estado cerrada a las tres de D·4, el script habría
>    intentado soltar esa columna `__` fantasma en 28 tablas. La contención pagó sola.
>
> #### Por qué esto había sobrevivido invisible
>
> `lib/compute/junction.ts:1556` — la puerta **filtra** toda columna `__` a la salida:
> *«la identidad reservada es del CONTRATO, no del usuario»*. Todas las superficies de
> Carbon ven las tablas limpias. **OpenMetadata es el primer consumidor que NO pasa por la
> puerta** — lee Trino directo y ve el esquema físico crudo. El filtro que hacía el residuo
> invisible es exactamente lo que lo dejó sobrevivir.
>
> #### Un embuste vivo que salió de paso
>
> `lib/lakehouse/iceberg-native-write.ts:319` estampa `has_identity: true` **hardcodeado**,
> con el comentario «native writes always carry the identity cols». Falso desde D·4. Hay
> otro camino que sí lo comprueba contra el catálogo (`6bf0666`, cerró H7); éste se quedó
> afirmando. Cada write nativo escribe un hecho falso en el control-plane.

### F3 · Ampliar

Resto de tablas, concurrencia 1–2, y **volver a medir la memoria de la VM** con el
perfilado corriendo — el número del runbook (§7, 6,7 GiB en reposo) es el suelo, no el techo.

---

## 5 · Lo que se despliega apagado, a propósito

| Ajuste | Por qué |
|---|---|
| **`failedRowsSample` / sample data** | es lo ÚNICO que guarda filas reales dentro de OM. Decisión de gobernanza (§0), no un checkbox |
| **Perfilado, en F0–F1** | es lo que más memoria mueve; se enciende con un gate delante (F2) |
| **Puerto de Trino en el host** | un motor SQL **sin autenticación** con lectura sobre todo el Warehouse. No hay razón para abrirlo: `docker compose exec trino trino` |

---

## 6 · La invariante que esto no puede romper

**El escritor del Warehouse es `warehouse-writer`, uno y sólo uno.** La atomicidad vive en
el catálogo, en un CAS sobre el puntero ([`INFRA.md`](../INFRA.md)); una segunda ruta de
escritura sobre las mismas tablas la rompe.

Por eso Trino entra con **tres** capas de sólo lectura, no una:

1. `access-control.name=read-only` — Trino rechaza la escritura aunque se la pidan;
2. llave R2 de sólo lectura — el storage la rechaza aunque Trino lo intentara;
3. cliente de Keycloak con permiso de lectura — el catálogo no le deja commitear un puntero.

Cualquiera bastaría en teoría. Se ponen las tres porque lo que protegen no es una
preferencia de seguridad: es la invariante.

---

## 7 · El nombre que se congela hoy

El FQN que OM asigna es `<servicio>.<catálogo Trino>.<namespace>.<tabla>`, y **los Pods
anclan por FQN** (N4). Se decide una vez:

| Pieza | Valor | Dónde se fija |
|---|---|---|
| catálogo Trino | **`lakehouse`** | el NOMBRE del fichero `trino/catalog/lakehouse.properties` |
| servicio en OM | **`carbon-warehouse`** `[confirmar]` al crearlo | la entidad `databaseService` |

El catálogo se llama igual que el warehouse de Lakekeeper para que la coordenada del
Warehouse y la de OM se lean la una desde la otra. Renombrar cualquiera de los dos deja
cada atributo de cada Pod apuntando a la nada — y no avisa.

---

## 8 · Rollback

`docker compose -f docker-compose.trino.yml down` y borrar el `databaseService` de OM.
No hay estado que compensar: Trino no escribe (§6) y la metadata ingerida vive en el
Postgres de OM, que se restaura del `pg_dump` del §8 del runbook. Revocar después las dos
credenciales (Keycloak y R2) — un rollback que deja las llaves vivas no es un rollback.
