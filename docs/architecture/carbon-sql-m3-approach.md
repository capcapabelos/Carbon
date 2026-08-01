# M3 · La gramática de catálogo — **approach**

> **Entregable de planificación (2026-08-01).** Convierte el milestone M3 de
> [carbon-sql-milestones.md](carbon-sql-milestones.md) §M3 en un plan ejecutable.
> Nace de **medir** —no de leer— los 15 reconocedores actuales y de cotejar el diseño
> con lo que documentan Databricks/Unity Catalog, Snowflake, Trino, Spark y Cloudflare.
> Sigue la regla que gobierna el plan entero: **cada milestone BORRA lo que sustituye**.
>
> Cruza con: [warehouse-sql-dialect-spec.md](warehouse-sql-dialect-spec.md) (C2, la
> separación de las dos gramáticas) · [warehouse-index.md](warehouse-index.md) (Index
> es quien contesta) · [junction.md](junction.md) (la frontera: el catálogo NO es la
> puerta).

---

> ## ✅ M3 CERRADO — F0 · F1 · F2 · F3 · F4a · F5 (2026-08-01) — leer §8 a §13
>
> **La matriz de catálogo está en 60/60, CERO defectos** (11 tras F1 · 6 tras F2 · 0
> tras F3), con **18 sondas adversariales** añadidas al cerrarla para que 60/60 no fuera
> el resultado de preguntar sólo lo fácil. **F4a**: una sola lectura de Index, y `SHOW`
> y `FROM` ya no pueden divergir. **F5**: la superficie
> **se publica y se GENERA** (comandos · `output` · límites · lo que no está en v1).
> Lo único que queda fuera es **F4b** (`information_schema` joinable), **diferido a M5
> con el mecanismo medido y escrito** — §12.
>
> Los dos agujeros de §0 están cerrados **en código, con test de regresión cada uno**.
> · **H·A** — el SQL del usuario **ya no se ejecuta**: la route no importa
> `executeReadOnlyQuery` (grep = 0). · **H·B** — el motor delata los constructos de
> catálogo y `enforce` responde **403**.
> **Gates:** pytest **206/206** · vitest `lib/warehouse`+`lib/compute` **301/301** ·
> tsc **0** · matriz de catálogo **60/60** · la route: **1148 → 439** líneas.
> ✅ **H·B verificado EN PRODUCCIÓN** tras el despliegue de duck-server: la petición
> exacta que devolvía las 144 tablas responde **403 `catalogo_no_autorizado`**, y
> `SUMMARIZE`/`DESCRIBE`/lecturas normales siguen en 200. La misma query en `shadow`
> sigue devolviendo `144` — o sea, lo que cambió es **este** arreglo y no otra cosa.
>
> **F0 · el instrumento (§9):** la matriz de catálogo **se genera** (60 formas, en frío,
> <1 s) y tiene trinquete con línea base **0** — `npm run check:catalog-sql`.

## ⚠️ 0 · Lo primero, porque cambia la naturaleza del milestone

M3 estaba escrito como una limpieza: *«15 funciones de regex dispersas en una route de
1126 líneas»* → un módulo con tests. Al medirlo, M3 **es la milestone que cierra el
plano de metadata**, y hay dos agujeros **vivos en producción**, los dos medidos hoy.

| | Qué es | Medido |
|---|---|---|
| **H·A** — el `information_schema` **ejecuta SQL del usuario contra Index (Postgres)** | El path de `information_schema.columns` no lo contesta el catálogo: **arma una CTE y se la manda a `executeReadOnlyQuery`**, es decir al Postgres de Index, con el rol `postgres`. El guard (`scanTableRefs`) sólo mira **posiciones de tabla**; una llamada a función en la **proyección** no es una posición de tabla | `SELECT query_to_xml('SELECT count(*) FROM datasets', …) FROM information_schema.columns` → **200, `106`**. Con la forma EXACTA que arma la route, contra la BD real. `current_user = postgres` |
| **H·B** — los constructos de catálogo **del motor** no están gobernados | La resolución estructural de M2c reescribe nodos `BASE_TABLE`. `SHOW ALL TABLES` **no es un `BASE_TABLE`**, así que atraviesa `resolve_mode=enforce` sin que nadie lo mire — y el motor **no sabe filtrar por tenencia** (§1-bis del plan: sólo ve identidades físicas) | `SELECT (SELECT count(*) FROM (SHOW ALL TABLES)) …, count(*) FROM animal_events` con `catalog_slice` de **UNA** tabla y `enforce` → **200 · `144` tablas del lago entero** |

**El eslabón que faltaba en ambos —¿los guards de la route dejan pasar esas formas?— se
cerró importando las funciones de producción**, no copias:

```
A · el guard ve estas OTRAS tablas : []            → PASA a executeReadOnlyQuery (PG)
B · plan.ok : true · baseTables=["animal_events"]  → runQuery lo manda al motor
```

**Alcance real, y hay que decirlo con precisión:** `proxy.ts` (Clerk) protege
`/api/sql-editor/execute`, así que **hace falta una sesión válida** — no es anónimo. Es
**escalada entre tenants**: cualquier usuario autenticado de Carbon puede (A) leer
cualquier tabla del Postgres de Index, incluida `user_credentials`, y (B) enumerar
nombres, columnas y tipos de las **144** tablas del lago, de todos los workspaces. El
**dato** de otro tenant sigue protegido (la rebanada lo rechaza con 403); la
**metadata**, no.

> *(Corrección de una conclusión intermedia de esta misma sesión: primero anoté «no hay
> middleware de auth» porque busqué `middleware.ts`. Next 16 lo llama **`proxy.ts`**.
> Medirlo lo corrigió — y baja la severidad de «anónimo» a «cualquier usuario».)*

**Consecuencia sobre el plan:** M3 deja de ser opcional en el orden. Y su principio
rector deja de ser estético:

> **Todo lo que huela a catálogo se contesta desde Index o se rechaza. Nunca cae al
> motor, y nunca se ejecuta contra el Postgres de Index.**

---

## 1 · Lo que hacen los líderes — y las cuatro lecciones transferibles

Medido en documentación oficial y en el código de Spark, el 2026-08-01.

| Fuente | Qué fija | Qué nos dice |
|---|---|---|
| **Spark / Databricks** — `ShowTablesCommand extends LeafRunnableCommand` | Un comando de catálogo es un **nodo del plan** con un **`output` (esquema de salida) declarado**, que se ejecuta **eagerly en el driver contra el SessionCatalog** — nunca se distribuye a los executors | La forma canónica: *forma declarada + esquema de salida declarado + lo contesta el catálogo*. Nuestro driver es Node, nuestro SessionCatalog es Index, nuestros executors son duck-server. **Un comando de catálogo no debe llegar al motor** — y en Spark no llega por diseño, no por accidente |
| **Unity Catalog** — `information_schema` | *«a SQL-based, privilege-aware, self-describing API»*; **por catálogo** + `system.information_schema` global; **auto-filtrado por privilegios**; identificadores **almacenados en minúscula** (y avisan de no usar `LOWER()` por rendimiento) | La metadata es una **API relacional**, no una colección de comandos. Y el filtrado es **propiedad de la relación**, no de cada handler |
| **Snowflake** — `SHOW` + `RESULT_SCAN` / `->>` | La salida de `SHOW`/`DESCRIBE` **es un result set consultable**; los mismos datos están además en vistas de `INFORMATION_SCHEMA`; `SHOW` tiene **tope declarado de 10.000 filas** y te remiten a la vista para más | `SHOW` es **azúcar sobre una relación**, no una rama de código. Y **el tope se declara** |
| **Trino** | `information_schema` lo sirve el **conector**; los listados pasan por `filterTables`/`filterSchemas` del control de acceso. Y sus incidencias abiertas (#14000, #18514) documentan justo el fallo que nos importa: *«not all tables from `system.metadata` are access control aware»* | El punto de filtrado tiene que ser **uno**. Cuando hay dos caminos a la misma metadata, uno se queda sin comprobar — que es **exactamente H·B** |
| **Iceberg** — metadata tables (`$snapshots`, `$history`, `$files`) | El formato expone sus internos **como tablas virtuales consultables** | Refuerza lo mismo un piso más abajo: la metadata se sirve **como relación**, no como comando |
| **Cloudflare R2 SQL** | Superficie **deliberadamente estrecha y PUBLICADA**: sin DML ni DDL, sin `WINDOW` con nombre, y un changelog que **añade capacidades con fecha** | Una limitación declarada es una decisión; una callada es un resto. Vale igual para la gramática de catálogo |

### Las cuatro lecciones, y qué implican aquí

1. **La relación es la sustancia; el comando es azúcar.** Snowflake y Databricks tienen
   ambos, y los dos salen **de la misma fuente**. Nosotros tenemos hoy dos fuentes
   distintas para la misma pregunta (§2.3).
2. **El filtrado por privilegios es propiedad de la relación**, no de cada handler. Es
   la diferencia entre «seis handlers que se acuerdan de filtrar» y «una relación que no
   sabe devolver lo ajeno».
3. **Un comando de catálogo declara su esquema de salida.** En Spark es un campo
   (`output`). Para nosotros es lo que convierte «SHOW devuelve unas columnas» en un
   **contrato congelado y testeable**.
4. **La superficie se publica, con su tope y sus huecos.** Snowflake declara 10.000
   filas; Cloudflare declara lo que no soporta. Nosotros no declaramos ni una cosa ni la
   otra — y tenemos ambas.

---

## 2 · Lo medido antes de diseñar

### 2.1 · El diferencial EN FRÍO de la gramática actual — 14 formas, **11 defectos**

> ## 📐 Y desde F0, LA MATRIZ SE GENERA: [carbon-sql-catalog-v1.md](../warehouse-sql/carbon-sql-catalog-v1.md)
>
> Esta tabla es la sonda del **2026-08-01**, escrita a mano. Vive como **narrativa** —
> el mismo papel que `01-`/`02-` tras M1. La verdad vigente la produce
> `scripts/duckdb/carbon-sql-catalog-conformance.ts` (**42 formas**, en frío, sobre el
> código de producción), con trinquete: `npm run check:catalog-sql`.
>
> La cuenta cambia, y es correcto que cambie: el **nº12** lo arregló F1 (sale ✅), el
> **nº3** dejó de pertenecer a esta gramática (el evaluador de F1 aplica el tope
> siempre; sobrevive en el modo *external*), y el `?` del glob —anotado aquí como
> «menor» y sin numerar— allí sí se cuenta. **Línea base: 11.**

Mismo método que encontró lo de M1 y M2c: sondas con **verdad conocida**, en frío, sin
producción. Los reconocedores se ejercitaron **verbatim**.

| # | Entrada | Sale hoy | Debería |
|---|---|---|---|
| 1 | `SELECT * FROM t WHERE code = 'A--B'` | `SELECT * FROM t WHERE code = 'A` | el literal intacto |
| 2 | `SELECT '/*' AS a, x FROM t WHERE y = '*/'` | `SELECT ' '` | el literal intacto |
| 3 | `SELECT credit_limit FROM t` | **sin `LIMIT`** (auto-limit saltado) | `… LIMIT 100` |
| 4 | `DESCRIBE SELECT 1` *(forma nativa DuckDB)* | `{kind:'table', ref:'SELECT 1'}` → *«Table "SELECT 1" not found»* | o se reconoce, o se rechaza **declarando** que no está |
| 5 | `DESCRIBE t; DESCRIBE u` | `ref = 't; DESCRIBE u'` | «una sentencia por ejecución» |
| 6 | `SHOW ALL TABLES` | `null` → **cae al motor** | rechazo declarado |
| 7 | `SHOW COLUMNS IN ventas` *(Databricks)* | `null` → **cae al motor** | reconocido (es paridad) |
| 8 | `SHOW TABLES IN main.default.extra LIKE 'a'` | 3er nivel **descartado en silencio** | error de forma |
| 9 | `SHOW TABLES LIKE 'IN ventas'` | `catalog='ventas'` — **leído de dentro del literal** | `like='IN ventas'`, sin catalog |
| 10 | `ALTER TABLE "a;b" RENAME TO c` | `null` (el `;` del identificador citado parte el lote) | un rename de la tabla `a;b` |
| 11 | `CREATE VIEW v (a, b) AS SELECT 1, 2` | vista creada, **lista de columnas descartada en silencio** | error: no soportado |
| 12 | `SELECT 'information_schema.columns' AS x FROM ventas` | se enruta al path PG → *«Joining information_schema…»* | una lectura normal |
| 13-14 | controles (`CREATE VIEW v AS SELECT 1 AS uno`, glob) | correctos | ✔ |

**El patrón, y es UNO solo:** de los 11, **siete** (1, 2, 5, 9, 10, 11, 12) son la misma
causa — **reconocedores que no saben qué es un literal ni un identificador citado**. Es
literalmente el bug que M2c encontró en producción (*«la sustitución por texto reescribe
dentro de las cadenas literales… no falla, miente»*), en la otra mitad del sistema.

Y el tokenizador correcto **ya existe en el repo, en el fichero de al lado**:
`maskNoise` (`sql-parse.ts:85`) ciega literales y comentarios conservando posiciones.
`stripSqlComments` (route) no. `_clean_sql` (Python) es una tercera. **Tres formas de
ignorar un comentario, dos de ellas rotas.**

> ⚠️ **`stripSqlComments` no afecta sólo al DDL.** `internalQuery =
> stripSqlComments(trimmedQuery)` corre sobre **toda** query interna (route:887). Los
> casos 1 y 2 no son de catálogo: son **corrupción de cualquier SELECT** cuyo literal
> lleve `--` o `/*`.

### 2.2 · El estado del sustituido

| | |
|---|---|
| Route | **1.148 líneas** (el plan decía 1.126; se ha movido) |
| Reconocedores de catálogo en ella | **15** |
| Tests que los cubren | **0** — no existe `route.test.ts` ni equivalente |
| Comandos con su forma de salida documentada | 4 de ~9, en `docs/warehouse-sql/01-…`, **marcado como material histórico** |

### 2.3 · Hay DOS catálogos en Node, y deben coincidir

El pecado que M2 erradicó de los parsers sigue vivo en el catálogo:

| | `buildWarehouseCatalog` (`catalog.ts`) | `fetchUserWarehouse` (route) |
|---|---|---|
| Para qué | resolver `FROM` | contestar `SHOW` / `DESCRIBE` / `information_schema` |
| Tope | **`.limit(500)`** | **sin tope** |
| Orden | `updated_at DESC` (desempata duplicados: gana el reciente) | `name ASC` |
| Proyección | 9 columnas | 15 columnas |

Consecuencia directa y comprobable: **un usuario con más de 500 datasets ve en `SHOW
TABLES` tablas que `FROM` no resuelve.** Dos lecturas de `datasets` que responden a la
misma pregunta son la misma clase de deuda que dos parsers.

---

## 3 · El diseño

### 3.1 · La tesis

> **Un comando de catálogo es un `RunnableCommand`: una forma declarada, con un esquema
> de salida declarado, que se responde consultando una RELACIÓN de Index — y que no
> alcanza jamás al motor.**

Es la forma de Spark, con nuestros nombres: **Node = driver · Index = SessionCatalog ·
duck-server = executors**. Y explica por qué la gramática de catálogo puede ser nuestra
sin que eso sea deuda: en Spark también es «propia», porque un comando de catálogo **no
es una query** — es una llamada al catálogo con sintaxis de SQL.

### 3.2 · Las cuatro piezas

```
                    SQL del usuario
                          │
              ┌───────────▼────────────┐
              │  ① TOKENIZADOR ÚNICO   │  literales, comentarios, identificadores
              └───────────┬────────────┘  citados, multi-sentencia. UNO. Ya existe
                          │               el correcto: maskNoise
              ┌───────────▼────────────┐
              │  ② RECONOCEDOR         │  dirigido por ③, no 15 regex
              └───────┬────────┬───────┘
              casa    │        │  no casa
                      │        └────────────▶ ¿huele a catálogo? ──sí──▶ RECHAZO
                      │                        (SHOW/DESCRIBE/USE/information_schema/    DECLARADO
                      ▼                         duckdb_*/pg_*)                          (nunca al motor)
        ┌─────────────────────────┐                    │ no
        │ ③ GRAMÁTICA como DATOS  │                    ▼
        │  comando · forma ·      │            gramática de QUERY → el parser
        │  params · OUTPUT ·      │            del motor (M2, intacto)
        │  versión                │
        └────────────┬────────────┘
                     ▼
        ┌─────────────────────────────────────────────┐
        │ ④ RELACIONES DE METADATA — servidas por INDEX│
        │   catalogs · schemata · tables · views ·     │
        │   columns · history                          │
        │   · filtrado por tenencia DENTRO             │
        │   · identificadores en minúscula             │
        │   · UNA sola lectura de `datasets`           │
        └─────────────────────────────────────────────┘
```

**① El tokenizador.** Se promueve `maskNoise` a pieza pública y se borran
`stripSqlComments` y el `split(';')` ingenuo. Cierra 7 de los 11 defectos de §2.1 **de
una vez**, y arregla de paso la corrupción de literales en queries normales.

**② El reconocedor** no contiene conocimiento: recorre ③ y devuelve
`CatalogCommand | null`. **Falla cerrado**: si algo empieza por una palabra de catálogo
y no casa **ninguna** forma declarada, es un **error de forma con su mensaje**, nunca un
fall-through. Esto es lo que cierra **H·B**, y lo cierra por construcción — no
enumerando lo prohibido.

**③ La gramática, como datos.** Una tabla, no código:

```ts
{
  comando: 'SHOW TABLES',
  desde: 'v1',                                   // versión del contrato en que entró
  forma: [kw('SHOW'), kw('TABLES'), opt(kw('EXTENDED')),
          opt(inRef('coordenada')), opt(like('patron'))],
  relacion: 'tables',                            // de dónde sale la respuesta
  output: [col('database','string'), col('tableName','string'),
           col('isTemporary','boolean'), col('tier','string')],   // ← el contrato
  tope: 10_000,                                  // declarado, como Snowflake
}
```

El `output` **es** el contrato con el usuario (hoy existe de facto — la UI pinta las
claves del objeto — pero no está escrito ni testeado). Y `desde` es lo que permite
congelar sin petrificar: crecer exige **versión nueva**, no un `if` más (§7.4 de la
spec).

**④ Las relaciones.** Un único módulo produce el conjunto —`catalogs`, `schemata`,
`tables`, `views`, `columns`, `history`— con **la tenencia dentro**, no en el caller.
`buildWarehouseCatalog` pasa a **derivarse de él** (§2.3 muere aquí). Cada comando
**desazucara** a un `select` sobre una relación: filtro + glob + proyección + orden +
tope, evaluado por un evaluador cerrado (~40 líneas). Ningún handler vuelve a escribir
un filtro a mano.

### 3.3 · `information_schema` — cómo se cierra H·A

Hoy: se construyen las filas en Node, se serializan a JSONB, y **se le pide a Postgres
que ejecute el SQL del usuario sobre ellas**. La capacidad que compra eso —predicados,
agregados, `ORDER BY` arbitrarios sobre metadata— es real. El precio, medido, es
ejecución arbitraria contra Index.

Dos caminos, y **se hacen los dos, en este orden**:

| | **F1 · matar la ejecución en PG** *(cierra el agujero)* | **F4 · devolverle la potencia** *(recupera y amplía)* |
|---|---|---|
| Cómo | `information_schema.*` pasa a ser **una relación más de ④**, evaluada por el evaluador cerrado | las filas viajan al **motor** como relación inline (CTE `VALUES`), y DuckDB ejecuta el SQL |
| Qué se pierde | joins/agregados arbitrarios sobre metadata → **se declara** (principio Cloudflare) | nada |
| Qué se gana | `executeReadOnlyQuery` **deja de recibir SQL de usuario**. La única llamada viva desaparece → el módulo se puede borrar | **cruzar `information_schema` con tablas reales**, hoy rechazado explícitamente (route:1075) |
| Riesgo | bajo: no toca Junction | medio: `runQuery` hoy rechaza `no-tables`; hay que admitir una lectura sin tablas base pero con relación inline |

> **Por qué F1 primero y no directamente F4:** F4 es mejor destino y peor primer paso.
> Cerrar un agujero medido no debe esperar a una capacidad nueva; y F1 es reversible.

### 3.4 · La frontera, escrita

`junction.md` §0 ya dice que **el catálogo no es la puerta** — las ramas de catálogo se
quedan en la route y no pasan por `runQuery`. M3 no cambia eso: lo **completa** con su
recíproco, que es el que faltaba y el que H·B explota:

> **① Un comando de catálogo nunca alcanza al motor.**
> **② El motor nunca contesta una pregunta de catálogo** — ni por la puerta principal
> (interceptado) ni de tapadillo dentro de una lectura (`SHOW`, `information_schema.*`
> del motor, `duckdb_*`, `pg_*`): la resolución estructural las trata como lo que son,
> **referencias no autorizadas**, y responde 403.

② es trabajo en `sqlast.py`, no en Node: donde `reescribir_refs` recorre el AST buscando
`BASE_TABLE`, tiene que **ver también los nodos de catálogo** y delatarlos. Es una
extensión pequeña de código que ya existe, en el sitio correcto —el único que no puede
divergir del ejecutor— y **con la lección de M2c aplicada de nacimiento**: lo que el
recorrido no ve, no lo gobierna nadie.

---

## 4 · El contrato v1 — qué entra, qué se declara fuera

Se **congela** en estos comandos. La columna «hoy» es lo medido en §2.1.

| Comando | Hoy | v1 |
|---|---|---|
| `SHOW SCHEMAS \| DATABASES [EXTENDED] [IN c] [LIKE g]` | ✅ | ✅ |
| `SHOW TABLES [EXTENDED] [IN c[.s]] [LIKE g]` | ✅ | ✅ |
| `SHOW TABLE EXTENDED IN … LIKE …` | ✅ | ✅ |
| `SHOW VIEWS [IN c[.s]] [LIKE g]` | ✅ | ✅ |
| `SHOW COLUMNS { IN \| FROM } t [IN s]` | ❌ **cae al motor** | ✅ **entra** — es paridad Databricks y hoy es un hueco silencioso |
| `DESCRIBE [TABLE] [EXTENDED] t` | ✅ | ✅ |
| `DESCRIBE HISTORY t [LIMIT n]` | ✅ | ✅ |
| `ALTER TABLE t RENAME TO t2` (+ lote) | ✅ | ✅ |
| `CREATE [OR REPLACE] VIEW …` / `DROP VIEW …` | ✅ | ✅ (su contrato de dialecto es **M4**) |
| `information_schema.{tables,views,columns,schemata}` | sólo `columns`, **y en PG** | ✅ relación de ④ |
| `DESCRIBE <query>` | 🐛 capturado y roto | ❌ **rechazo declarado** (es del motor; se documenta) |
| `SHOW ALL TABLES`, `USE`, `SET`, `duckdb_*`, `pg_*` | ⚠️ fall-through | ❌ **rechazo declarado** |
| Lista de columnas en `CREATE VIEW v (a,b)` | 🐛 descartada en silencio | ❌ **error de forma** |
| Varias sentencias en una ejecución | 🐛 comportamiento indefinido | ❌ salvo el lote de `ALTER … RENAME`, que **se conserva** (es un caso de uso real) |

**Tope declarado:** 10.000 filas por comando de catálogo (Snowflake). Por encima, se
remite a `information_schema` — que es exactamente su respuesta.

---

## 5 · Fases, con lo que cada una BORRA

| | Entregable | Gate (medido) | Borra |
|---|---|---|---|
| **F0** ✅ | El harness de conformidad de **catálogo** (42 formas, en frío) → `carbon-sql-catalog-v1.md` **generado** + trinquete `npm run check:catalog-sql`. Y el movimiento que lo hace posible: los 10 reconocedores salen de la route a `catalog-sql/legacy-recognizers.ts` — **verbatim, sin arreglar ninguno** | **verde**: reproduce los 11 defectos conocidos sin arreglar nada, y el trinquete se verificó **en las dos direcciones** (base 10 → falla por regresión; base 12 → falla por no bajarla) | — *(F0 no borra: hace medible lo que hay)* |
| **F1** ✅ | ① `information_schema` fuera de PG (§3.3) · ② el recorrido del AST delata los nodos de catálogo (§3.4-②) | **verde** — ver §8 | `referencesInfoSchema` · `rewriteInfoSchemaRefs` · `mergeWithCtes` · la 2ª copia de `extractExplainPrefix` · la llamada a `executeReadOnlyQuery` |
| **F2** ✅ | El tokenizador entra en producción: `quitarComentarios` + `partirSentencias`; `parseInLike` y `globToRegex` dejan de mirar texto crudo | **verde** — la matriz baja de **11 a 6 defectos** (nº1, nº2, nº9, nº10 y el `?` del glob), 302 tests Node | `stripSqlComments` (los dos `replace`) · el `split(';')` ingenuo · las dos regex de `parseInLike` |
| **F3** ✅ | `grammar.ts`: **10 comandos declarados como datos** (forma · parámetros · `output` · `desde:`) + un matcher genérico + deny-by-default en la frontera. `SHOW COLUMNS` entra. Los handlers se van con la gramática (`handlers.ts`) | **verde**: matriz **60/60**, 0 defectos · `grep` de reconocedores fuera del módulo = **0** · route **1148 → 439 líneas** (⚠️ el «<300» del plan era irreal: ver §11) | `legacy-recognizers.ts` **entero** — los 10 reconocedores de §1 |
| **F4a** ✅ | `relations.ts`: **una lectura de Index**, y el catálogo de resolución + las relaciones (`tables`/`views`/`schemata`/`columns`) **derivan de ella** | **verde**: test con **600 objetos** — 0 tablas de `SHOW` que `FROM` no resuelva · verificado contra la BD real (106 = 106, 0 divergencias) | `fetchUserWarehouse` · el `.limit(500)` de `buildWarehouseCatalog` · el `select` por id de `handleDescribe` |
| **F4b** ⏸️ | `information_schema` **joinable** con tablas reales, por el motor | — | *(diferido a M5 con el mecanismo medido: §12)* |
| **F5** ✅ | La superficie **generada** desde `GRAMATICA`: comandos · sintaxis · **`output`** · `desde` + los límites con su sitio en el código + lo que NO está en v1 con su motivo | **verde**: el doc es salida del harness, con fecha y versión de contrato · el harness sigue corriendo **en frío** | la tabla de `SHOW` escrita a mano de `01-` |

**M5 queda MÁS barato, no más caro.** Su enunciado —*«`information_schema` y
`SHOW`/`DESCRIBE` 100% desde Index, filtrado por privilegios»*— pasa a ser **una
propiedad de ④**: cuando la relación filtra, filtran los seis comandos a la vez. M5 se
reduce a cortar `duckColumns` y a subir el filtro de `created_by` a privilegios reales.

---

## 6 · Riesgos

| Riesgo | Mitigación |
|---|---|
| **F1 quita capacidad hoy usada** (agregados sobre `information_schema`) | medir primero el uso real; declarar la limitación (Cloudflare) y devolverla en F4. **No se deja el agujero abierto esperando a F4** |
| El reconocedor declarativo se convierte en un mini-parser propio | la gramática está **congelada** en §4 y `desde:` obliga a versión nueva. Si una forma exige recursión, **no entra**: es de la gramática de query |
| El rechazo de `SHOW ALL TABLES` rompe a alguien | es un rechazo **declarado con mensaje** y con la alternativa (`SHOW TABLES`) en el propio error |
| ④ mete una lectura pesada en cada `SHOW` | una lectura de `datasets` por comando, con tope declarado. Es lo que ya hace `fetchUserWarehouse`, sin tope |
| El `output` congelado rompe la UI | la UI **no** lee claves concretas (pinta el objeto genérico) y usa `data.ddl` para refrescar; verificado en `SqlEditorTab.tsx:647` |

---

## 7 · Decisiones del owner

1. **¿F1 se adelanta a M3 y se despliega sola?** Recomendación: **sí**. Los dos
   agujeros están vivos, la superficie ya es autenticada pero cross-tenant, y F1 no
   depende de la gramática. *(Cierra también la decisión §7.2 de la spec —«¿intercepta
   Index o contesta el motor?»— con evidencia: **intercepta Index, siempre**.)*
2. **¿`SHOW COLUMNS` entra en v1?** Recomendación: **sí**. Es paridad Databricks, hoy es
   un hueco que además cae al motor, y con ④ cuesta una fila de la tabla.
3. **¿La tenencia de ④ sigue siendo `created_by`, o pasa a workspace?** Hoy el catálogo
   es **por usuario** y Junction valida **por workspace** — el desajuste está documentado
   (`catalog.ts:12-15`). ④ es el sitio natural para cerrarlo, pero **cambia lo que la
   gente ve** en su árbol. Recomendación: **no** en M3 (que no arrastre un cambio de
   producto), y sí en M5, que es donde vive el filtrado por privilegios.
4. **¿`DESCRIBE <query>` se rechaza o se soporta?** Recomendación: **rechazar y
   declararlo** en v1. Soportarlo obliga a mandarle al motor un cuerpo que hay que
   resolver antes — es M4/M5, no M3.

---

## 8 · F1 · lo entregado (2026-08-01)

### ① `information_schema` — el SQL del usuario deja de ejecutarse

`lib/warehouse/catalog-sql/` — **el primer ladrillo de la gramática declarada**, no un
parche:

- **`tokens.ts`** — EL tokenizador: literales, comentarios (anidados) e identificadores
  citados. Es la pieza que mata la causa común de 7 de los 11 defectos de §2.1, y la que
  consumirá F2/F3. `contieneSecuencia` decide sobre **tokens**, así que un
  `SELECT 'information_schema.columns' … FROM ventas` vuelve a ser una lectura normal.
- **`information-schema.ts`** — `INFO_SCHEMA_OUTPUT` (el `output` declarado, forma
  Spark) · `reconocerInfoSchema` (ternario a propósito: `no-aplica` / `ok` /
  **`no-soportado` con su motivo**) · `evaluarInfoSchema`, evaluador puro sobre las
  filas del catálogo. **Sin red, sin BD, sin motor** — que el test sea unitario *es* el
  arreglo.
- La route pierde la rama de PG entera. **1.148 → 1.113 líneas**, y con ella se van
  `referencesInfoSchema`, `rewriteInfoSchemaRefs`, `mergeWithCtes` y una **segunda copia
  de `extractExplainPrefix`** que sólo servía al camino de Postgres.

**Lo que cambia para el usuario, declarado:** `information_schema.tables` y
`EXPLAIN … information_schema…` pasan a ser **rechazos con motivo** en vez de caer al
motor o a PG; los agregados que no sean `count(*)` y el cruce con tablas reales no están
en v1 → **vuelven en F4**, por el motor. `%` y `_` mantienen semántica **SQL LIKE**.

### ② El catálogo del motor no contesta preguntas

- **`sqlast.refs_de_catalogo`** — la regla sale de la forma que el propio motor da al
  AST, **medida**, no de una lista de palabras: un `SHOW_REF` **sin `query`** le pregunta
  a su catálogo (prohibido); **con `query`**, lo que lee es una tabla y ya la gobierna el
  recorrido de `BASE_TABLE`. Por eso `SUMMARIZE ventas` y `DESCRIBE ventas` **siguen
  funcionando** — evitar esa pérdida es la lección de `PIVOT` en M1. Se añade el
  espejo de la lista blanca de funciones de tabla (`read_parquet`, `glob`, `duckdb_*`…),
  que en Node ya existía (H5) y aquí faltaba.
- **`DuckEngine.inspeccionar_catalogo`** parsea **aparte** en vez de devolverlo desde
  `resolver()`: el resultado de un control de acceso no puede viajar en estado del objeto
  —`_ultimo_testigo` y compañía— porque dos peticiones concurrentes se lo pisan.
- `/query`: en **`enforce`** → `403 catalogo_no_autorizado` con los constructos; en
  **`shadow`** → se anota y no cambia nada.

### Los gates

| | |
|---|---|
| pytest duck-server | **206/206** (197 antes + 9 nuevos) |
| vitest `lib/warehouse` + `lib/compute` | **275/275** (31 nuevos) |
| `tsc --noEmit` | **0** |
| `grep executeReadOnlyQuery` en la route | **0** |

Los tests que importan son los dos de regresión: `information-schema.test.ts` fija la
**forma exacta** que leía el plano de control, y `test_catalogo_gate.py` fija la
**petición exacta** que devolvía las 144 tablas — las dos como se midieron.

### ⏳ Lo que falta, y hay que decirlo

- **H·B no está cerrado en producción hasta que se despliegue duck-server.** El código
  está; el servicio desplegado sigue siendo el de antes.
- **El write-path no lleva rebanada**, así que la comprobación no corre ahí. Hoy no es
  alcanzable (`DML_VERBS_PERMITIDOS` = `DELETE`/`MERGE`, sin CTAS), pero **el día que M6
  amplíe los verbos hay que mandar la rebanada también en escritura**, o un
  `CREATE TABLE … AS SELECT … FROM (SHOW ALL TABLES)` copiaría el catálogo del lago a una
  tabla propia.
- **`stripSqlComments` sigue corrompiendo literales** en toda query interna (defectos 1 y
  2). Es F2 y el tokenizador ya está puesto; no se ha tocado aquí para no mezclar un
  cambio de comportamiento con el cierre de un agujero.
- ~~Quedan **dos `executeReadOnlyQuery` fuera del SQL Editor** (`dashboards/query`,
  `model/twin`) sin auditar.~~ → **AUDITADOS Y MEDIDOS (2026-08-01). Los DOS son
  explotables, misma clase que H·A.** Ver §8-bis.

### §8-bis · Los otros dos `executeReadOnlyQuery` — medidos, los dos VIVOS

Se auditaron los dos call-sites siguiendo el dato desde el body hasta la cadena SQL, y
se **midió** con el método de H·A: copiar los guards de producción verbatim, alimentarles
un payload, comprobar que PASAN, y ejecutar la cadena exacta contra el Postgres de Index
real (`.env.local`, `current_user=postgres`, `BEGIN READ ONLY`) con sonda benigna
(`count(*)` sobre `datasets` vía función de proyección).

| | Dato del body → SQL | Guard | Resultado medido |
|---|---|---|---|
| **`dashboards/query:535`** (Path A, `body.datasetQuery`) | El SQL del usuario se **concatena verbatim**: `finalSql = WITH "<t>" AS (…) <datasetQuery>`. No se reescribe. Sin allowlist de verbo | `executeQueryDataset` extrae `FROM/JOIN <ident>` y exige que cada tabla resuelva en el catálogo. **Pero la regex escanea también dentro de literales**, y la **proyección no se mira** | `SELECT query_to_xml('SELECT count(*) FROM/**/datasets',…) AS leak FROM "my_data"` → guard **PASA** (`[my_data]`) → **200, count `106`** |
| **`model/twin:945`** (action `sql-query`, `body.query`) | El SQL del usuario se concatena verbatim; los `$name` **sí se parametrizan** (`$1…`, valores por `paramValues`). El cuerpo, no | Verbo read-only + **allowlist de 7 tablas** por `FROM/JOIN`. La regex escanea literales (bloquea el H·A ingenuo por accidente) pero **se evade**, y la **proyección no se mira** | `SELECT query_to_xml('SELECT count(*) FROM/**/datasets',…) AS leak` → guard **PASA** → **200, count `106`** |

**El vector es idéntico a H·A y no es un `FROM` ajeno: es una FUNCIÓN en la proyección**
(`query_to_xml`) que ejecuta SQL arbitrario con rol `postgres`. Las dos evasiones que
eluden ambos guards (por escanear tablas con regex, sin parsear):

- **`TABLE datasets`** — atajo de `SELECT * FROM datasets` sin la palabra `FROM`.
- **`FROM/**/datasets`** — comentario donde la regex espera `\s+`; PG lo tokeniza igual.

`106` = el MISMO número que midió H·A para `datasets`. La parametrización de `$name` en
twin **no protege**: cubre los *valores*, no el cuerpo de la consulta ni el argumento de
la función. **Ni la lista blanca de identificadores protege**, porque el filtrado por
regex sobre posiciones de tabla no ve la proyección — que es exactamente la lección de
§0 (H·A) y de Trino #14000: *un guard que enumera posiciones de tabla no gobierna una
función que lee*.

**Diferencia con H·A:** aquí el body es una petición estructurada, pero **Path A de
dashboards acepta SQL libre** (`datasetQuery`) igual que el SQL Editor lo aceptaba —
mismo perfil, no menor. Twin exige rol `write` (POST); dashboards, `view`. Los dos:
cualquier usuario autenticado del workspace. El cierre es el mismo principio rector del
§0 — **lo que se ejecuta contra el Postgres de Index no puede llevar SQL de usuario en la
proyección**; el fix estructural (contestar la metadata desde Index, no ejecutarla) hay
que extenderlo a estos dos, o al menos gobernar la proyección/verbo, no sólo las tablas.

---

## 9 · F0 · el instrumento (2026-08-01)

**El harness:** `scripts/duckdb/carbon-sql-catalog-conformance.ts` — **42 formas**, en
frío (sin red, sin BD, sin motor, <1 s), que emite
[`docs/warehouse-sql/carbon-sql-catalog-v1.md`](../warehouse-sql/carbon-sql-catalog-v1.md)
con la marca **«ESTE DOCUMENTO SE GENERA»**, igual que la matriz de M1. Trinquete:
`npm run check:catalog-sql`.

**Lo que hubo que mover para que existiera, y por qué no es cosmético.** Los 10
reconocedores eran **privados de la route**. Privado quiere decir **no medible**: la
sonda del 2026-08-01 tuvo que copiarlos, y un instrumento que mide una copia no mide el
sistema — es la lección que costó una tarde en M2a y M2c. Ahora viven en
`lib/warehouse/catalog-sql/legacy-recognizers.ts`, **movidos verbatim, sin arreglar
ninguno**, con cada defecto anotado en su propio docstring; la route los CONSUME a
través de un despachador único (`reconocerCatalogo`, donde **el orden es la gramática**)
y el harness mide **ese mismo código**. La route baja de **1.113 → 986 líneas**.

**Y no se ha arreglado nada a la vez**, a propósito: F0 sin línea base no es un
trinquete, es una foto.

**El instrumento, verificado en las dos direcciones** — porque un gate que no se prueba
es una creencia:

| Línea base | Resultado |
|---|---|
| 10 (simula una regresión) | ❌ *«11 defectos > línea base 10»* → exit 1 |
| 12 (simula arreglar sin bajar la base) | ⚠️ *«quedan 11 y la base dice 12. BÁJALA»* → exit 1 |
| 11 (la real) | ✅ exit 0 |

**El resultado: 31 conformes · 11 defectos.** Los 11 son los conocidos, ninguno nuevo —
que es exactamente lo que tenía que salir. Reparto: `SHOW` 7/11 · `DESCRIBE` 4/6 ·
`RENAME` 3/4 · `VIEW` 3/4 · **`information_schema` 7/7** (F1) · no-catálogo 5/5 ·
tokenización 1/3 · glob 1/2.

---

## 10 · F2 · el tokenizador entra (2026-08-01)

**La matriz baja de 11 defectos a 6**, y los cinco que caen —nº1, nº2, nº9, nº10 y el
`?` del glob— caen **juntos**, porque eran la misma causa: reconocedores mirando texto
crudo. No se arreglaron uno a uno; se les cambió el suelo.

| Pieza | Antes | Ahora |
|---|---|---|
| `stripSqlComments` | dos `replace` sobre el texto | **`quitarComentarios`** — literales e identificadores citados salen byte a byte |
| `parseAlterRenameBatch` | `split(';')` | **`partirSentencias`** — sólo separa el `;` que de verdad separa |
| `parseInLike` | dos regex sobre la cola | recorre **tokens** |
| `globToRegex` | `?` sin escapar (¡cuantificador!) | `?` = **un carácter**, que es lo que significa en un glob |

**Lo que más importa no es de catálogo.** `stripSqlComments` corría sobre **toda query
interna** (`route:internalQuery`), así que hasta hoy una lectura normal con `--` o `/*`
dentro de un literal llegaba **mutilada** al motor:

```
SELECT * FROM t WHERE code = 'A--B'   →   SELECT * FROM t WHERE code = 'A
SELECT '/*' AS a, x FROM t WHERE y = '*/'   →   SELECT ' '
```

Es el mismo bug que M2c encontró en la reescritura por texto («no falla, miente»), en la
otra mitad del sistema, y llevaba ahí desde siempre. Ahora el literal sale intacto.

**Una decisión declarada:** `quitarComentarios` **no lanza** ante una cadena o un
comentario sin cerrar — copia el resto y deja que el motor dé su error. Corre en el
camino de todas las queries; reventar ahí sería peor que no entender. El `tokenize`
completo sí lanza (`TokenizeError`), y cada reconocedor decide: los de catálogo tratan
«no tokeniza» como «no es mío».

**El `?` del glob merece una línea** porque no era «un comodín que falta»: era la tercera
cosa que nadie espera. `venta?` casaba `vent` y **no** `ventas` — se colaba como
cuantificador de la regex. Ni comodín ni literal.

**Gates:** matriz **36/42** (6 defectos, línea base bajada 11 → 6) · vitest
`lib/warehouse`+`lib/compute` **302/302** (27 nuevos en `tokens.test.ts`) · pytest
**206/206** · tsc **0**.

**Lo que queda para F3, y no es tokenización:** nº4 (`DESCRIBE <query>`), nº5
(multi-sentencia), nº6 (`SHOW ALL TABLES` cae al motor), nº7 (`SHOW COLUMNS` no existe),
nº8 (`IN a.b.c` descarta el 3er nivel), nº11 (lista de columnas de `CREATE VIEW`
descartada en silencio). Los seis son **decisiones de contrato** —qué se acepta, qué se
rechaza y con qué mensaje—, que es justo lo que F3 declara.

---

## 11 · F3 · la gramática, declarada (2026-08-01)

**La matriz pasa de 6 defectos a CERO**, y los seis que caen no eran de sintaxis: eran
**decisiones de contrato** que nadie había tomado. Tomarlas *es* el entregable.

### La gramática es una tabla

`lib/warehouse/catalog-sql/grammar.ts` — **10 comandos**, cada uno con su forma (piezas:
`kw`, `alt`, `opt`, `ref` con **tope de niveles**, `coord`, `like`, `limit`, `resto`), su
**`output` declarado** y su `desde: 'v1'`. Un comando nuevo es una fila y una versión
nueva del contrato; el reconocedor no se toca. Es la forma de Spark con nuestros
nombres, y es lo que convierte «SHOW devuelve unas columnas» en algo testeable.

### Las seis decisiones

| # | Antes | Ahora |
|---|---|---|
| nº4 | `DESCRIBE SELECT 1` → *«Table "SELECT 1" not found»* | **rechazo declarado**: una palabra que abre una consulta no es una tabla |
| nº5 | `DESCRIBE t; DESCRIBE u` → tabla «t; DESCRIBE u» | **rechazo declarado**: una sentencia por ejecución (salvo el lote de renames, que es un caso de uso real) |
| nº6 | `SHOW ALL TABLES` → **caía al motor** | **rechazo declarado** con las formas admitidas |
| nº7 | `SHOW COLUMNS IN t` → caía al motor | **entra en v1** — paridad Databricks, contestado desde Index |
| nº8 | `IN a.b.c` → 3er nivel descartado en silencio | **rechazo declarado**: «tiene 3 niveles y aquí caben 2» |
| nº11 | `CREATE VIEW v (a,b)` → columnas descartadas en silencio | **rechazo declarado** |

### La frontera, y por qué es ESTRECHA a propósito

Reclamamos `SHOW`, `DESCRIBE`/`DESC`, `USE`, `DROP VIEW`, `CREATE … VIEW` y
`ALTER TABLE … RENAME`. **Nada más.** `ALTER TABLE … ADD COLUMN`, `CREATE TABLE … AS
SELECT` y `DROP TABLE` **no son nuestros** y siguen su camino al path de escritura —
robarle formas al vecino sería cambiar M6 por la puerta de atrás. Hay tres sondas
adversariales fijando exactamente eso.

### El instrumento, otra vez

Cuando la matriz se puso en 42/42 la pregunta correcta no era «¿ya está?» sino **«¿no
estará el harness preguntando sólo lo fácil?»**. Se le añadieron **18 sondas
adversariales** —`SHOW` a secas, `LIKE` sin comillas, `LIMIT muchas`, un destino de
rename con 4 niveles, `CREATE VIEW` sin cuerpo, un `SHOW` dentro de un comentario y otro
dentro de un literal, una coordenada citada con puntos dentro…— y **las 18 pasan**.
Total: **60 formas, 60 conformes**. La línea base del trinquete baja a **0**: a partir
de aquí, cualquier defecto es una regresión.

### ⚠️ Corrección al plan: el «<300 líneas» de la route era irreal

El gate se escribió cuando se creía que la route eran regex de catálogo y poco más. La
route también es el **modo external** y la **orquestación HTTP**, que no son catálogo y
no se van a ningún módulo de catálogo. El número real:

| | |
|---|---|
| Al empezar M3 | **1.148** líneas |
| Hoy | **439** |
| Qué queda | docblock (25) · imports (30) · `ensureLimit` (12) · `executeExternal` (55) · el `POST` (~300, con sus comentarios) |

**−62%**, y lo que se ha ido es todo lo que no era suyo. Se corrige el gate aquí en vez
de arrastrarlo: lo que importaba no era el número, era que **ningún reconocedor ni
handler de catálogo viva fuera de su módulo** — y eso sí se cumple, medido con `grep`.

---

## 12 · F4 · una lectura, N relaciones (2026-08-01)

### F4a · el pecado que quedaba: DOS catálogos

M2 erradicó «dos parsers que deben coincidir». Quedaba el mismo pecado un piso más
arriba: **dos lecturas de `datasets`** contestando a la misma pregunta.

| | `buildWarehouseCatalog` (resolver `FROM`) | `fetchUserWarehouse` (contestar `SHOW`) |
|---|---|---|
| tope | **`.limit(500)`** | sin tope explícito |
| orden | `updated_at DESC` (desempata duplicados) | `name ASC` |
| proyección | 9 columnas | 15 columnas |

Con más de 500 objetos, **`SHOW TABLES` enseñaba tablas que `FROM` no resolvía**. No es
un bug de una de las dos: es que había dos.

`lib/warehouse/catalog-sql/relations.ts` deja **una** (`leerWarehouse`) y deriva todo de
ella: `relacionTables` · `relacionViews` · `relacionSchemata` · `relacionColumns` · y el
**catálogo de resolución** (`catalogoDesde`). `buildWarehouseCatalog` pasa a ser una
línea sobre eso. El tope, que antes eran dos y ninguno declarado, ahora es **uno y está
escrito** (`TOPE_OBJETOS = 5000`) — como Snowflake declara sus 10.000 filas de `SHOW`.

De propina, `handleDescribe` hacía **dos** lecturas (el catálogo entero y luego un
`select` por id de la misma tabla): ahora el objeto sale del mismo array que lo resolvió.

**El gate, medido dos veces:**

| | |
|---|---|
| Unitario, **600 objetos** | 0 tablas de `SHOW` sin resolver en `FROM` · 0 al revés · la regla «gana el más reciente» intacta |
| Contra la BD real | `count` directo **106** = `leerWarehouse` **106** · 105 tablas + 1 vista · 2 coordenadas · 630 columnas · catálogo 216 claves · **0 divergencias** |

Lo segundo no es redundante: `leerWarehouse` devuelve `[]` si el `select` falla, así que
un error de sintaxis en la consulta **no rompe nada, sólo vacía el Warehouse**. Es el
tipo de fallo que este pilar ya se ha comido dos veces; se mide, no se supone.

### F4b · `information_schema` joinable — DIFERIDO a M5, y por qué

Hoy cruzar `information_schema` con una tabla real es un **rechazo declarado** (F1).
Lo que haría falta para levantarlo está medido y escrito, que es lo que impide que
«diferido» signifique «olvidado»:

1. Node manda las filas como **relación inline** (`SELECT * FROM (VALUES …) t(…)`) —
   verificado: el motor la serializa.
2. duck-server la **inyecta en el AST** como una entrada de `cte_map` — verificada su
   forma exacta: `{key, value: {aliases, query, materialized, key_targets}}`.
3. La rebanada mapea `information_schema.columns` → esa CTE. Requiere admitir un destino
   **de un solo nivel** en `_split3` (hoy exige tres).

**Nada de esto puede hacerse por sustitución de texto** —anteponer un `WITH` a una query
que ya puede tener el suyo es exactamente el bug que M2c mató—, así que el mecanismo es
el AST o no es.

**Por qué no ahora, y es una decisión, no una omisión:** M5 **reconstruye
`information_schema` entero** (servido por Index, *filtrado por privilegios*). Montar
hoy el transporte al motor es construir para un contrato que cambia en la siguiente
milestone — «complejidad sin consumidor», el mismo motivo por el que Substrait está
diferido. La limitación **está declarada** al usuario, con su mensaje, que es la
diferencia entre una decisión y un resto.

---

## 13 · F5 · la superficie, publicada (2026-08-01)

**Se genera**, como todo lo demás. `carbon-sql-catalog-v1.md` deja de ser sólo una
matriz de conformidad y pasa a publicar **el contrato**, derivado de `GRAMATICA`:

- **los 11 comandos** con su sintaxis, **su esquema de salida** y su `desde:`;
- **los límites**, cada uno **con el sitio del código donde vive** — para que quien
  cambie el número encuentre este documento, y no al revés;
- **lo que NO está en v1, con su motivo** (principio Cloudflare);
- y la divergencia del motor que ya publicábamos (división por cero → `NULL`/`inf`).

**Dos correcciones que salieron al publicar**, y ésa es justo la utilidad de publicar:

1. **El número que se publica es el del código, no el que nos gustaría.** El approach
   proponía un tope de 10.000 objetos «como Snowflake». El real es `TOPE_OBJETOS`
   = **5.000**, y es el que sale — leído del propio símbolo, no copiado.
2. **`TOPE_OBJETOS` se ha mudado a `grammar.ts`.** Vivía con la lectura que lo aplica,
   pero es **contrato**, y el harness que publica la superficie tiene que poder leerlo
   **sin abrir una conexión**. Importarlo desde `relations.ts` arrastraba Supabase y el
   harness dejó de correr en frío al primer intento — se vio al ejecutarlo, no al
   pensarlo.

**Y una corrección al gate.** Decía *«lleva su fecha y versión de motor»*. La fecha sí;
la versión de motor **no**, y no por olvido: la gramática de catálogo la contesta Index
y **no toca el motor jamás**. Sellar una versión de DuckDB aquí sería declarar una
dependencia que no existe. El doc lo dice en su cabecera, junto al enlace a la matriz de
query, que sí la sella porque sí depende.

El `README` de `docs/warehouse-sql/` gana la tabla de los **dos contratos medidos** —
query (contra el motor, con versión) y catálogo (en frío, sin ella)— y la tabla de
`SHOW` escrita a mano de `01-` pasa a apuntar a la generada. Estaba **desactualizada**:
le faltaban `SHOW VIEWS` y `SHOW COLUMNS`.

---

## 14 · Cotejo de cierre — ¿hay paridad? (2026-08-01)

Contado en la documentación oficial y en nuestro propio código, no de memoria.
**El veredicto no es uniforme, y mezclarlo sería el tipo de autocomplacencia que este
plan existe para evitar.**

| Eje | Databricks / Unity Catalog | Carbon v1 | Veredicto |
|---|---|---|---|
| **Comandos de metadata** | **25 `SHOW` + 15 `DESCRIBE`** | **5 `SHOW` + 2 `DESCRIBE`** | ❌ **por debajo** |
| **Vistas de `information_schema`** | **48** | **4** (`columns` · `tables` · `views` · `schemata`) — ✅ **v1.1, brecha nº2 cerrada** | ⚠️ por debajo, pero ya no por desidia |
| **DDL de catálogo/esquema** | `CREATE/ALTER/DROP CATALOG` · `… SCHEMA` · `COMMENT ON` | **ninguno** | ❌ **hueco entero** |
| **DDL de tabla/vista** | completo | `ALTER … RENAME` · `CREATE/DROP VIEW` | ⚠️ mínimo, y declarado |
| **Esquema de salida declarado por comando** | sí (`RunnableCommand.output`) | **10/10** | ✅ **paridad** |
| **Lo contesta el catálogo, no el motor** | sí | sí, **y con frontera deny-by-default medida** | ✅ **paridad (y +)** |
| **Filtrado por privilegios** | **automático por privilegios de UC** | **por `created_by`** (dueño), no por privilegios | ❌ **la brecha grande** |
| **La salida es consultable** | `system.information_schema` · Snowflake: `RESULT_SCAN` | ✅ **sí para tablas, vistas y esquemas** (v1.1): lo que enseña `SHOW` se puede consultar con `WHERE`/`ORDER BY`/`count(*)` | ✅ **paridad en lo que existe** |
| **Superficie publicada** | sí (docs) | **sí, y GENERADA** desde el código, con límites y huecos | ✅ **por encima** |
| **Versión por comando** | no lo declaran | **`desde:` en cada uno** | ✅ **por encima** |
| **Un solo punto de reconocimiento** | sí | sí, **con trinquete de 60 formas** | ✅ **paridad (y +)** |

### El número honesto

10 contra 40 sería tramposo: más de la mitad de la superficie de Databricks es de objetos
que Carbon no tiene (shares, recipients, providers, credentials, external locations,
policies, procedures, UDFs). **Contando sólo lo que aplica a nuestro modelo de objetos**
—catálogos, esquemas, tablas, vistas, volúmenes— salen **~26 comandos aplicables, y
tenemos 10: ≈ 38 %.**

### Las tres brechas, por orden de importancia

1. **⭐ El filtrado es por DUEÑO, no por privilegios.** Es la que decide si «nuestro
   Unity Catalog» es una afirmación o una aspiración, y no es nueva:
   `warehouse-index.md` §5.2 ya lo dice — *«Index sabe quién debería poder ver qué, y no
   lo impide»*. Además es **incoherente dentro de casa**: el catálogo filtra por
   `created_by` y `runQuery` valida por **workspace**. **Es M5**, y F4a ha dejado el
   sitio exacto donde se aplica: una función, `leerWarehouse`.
2. ~~**La salida de un comando no se puede consultar.**~~ ✅ **CERRADA — v1.1, §15.**
3. **Cero DDL de catálogo/esquema.** No se puede crear un esquema desde SQL; se crea por
   la UI. Es un hueco de **producto**, no sólo de gramática, y hay que decidirlo como
   tal (¿el SQL Editor debe poder crear coordenadas?).

Y las de segundo orden, todas con el objeto ya existente detrás: `SHOW CREATE TABLE`,
`SHOW TBLPROPERTIES` (Lakekeeper guarda propiedades por tabla), `SHOW PARTITIONS`
(Iceberg tiene partition spec), **`SHOW TABLES DROPPED`** (¡tenemos soft-delete de 7
días y no hay forma de verlo!), `SHOW VOLUMES` / `DESCRIBE VOLUME` (la tabla existe e
inerte), `DESCRIBE SCHEMA` / `DESCRIBE CATALOG`.

### La conclusión, en una frase

> **En prácticas y en profundidad, paridad — y por encima en tres puntos (superficie
> generada, versión por comando, frontera con trinquete). En riqueza seguimos por
> debajo (~45 % de la superficie aplicable tras v1.1), y la brecha que de verdad
> importa no es un comando que falte, sino que el filtrado sea por dueño y no por
> privilegios.**

Lo bueno de cómo ha quedado M3 es que las tres brechas son **filas en una tabla y una
función**, no un rediseño: la gramática es datos, y todo sale de una sola lectura.

---

## 15 · v1.1 · la relación es la sustancia (2026-08-01)

**Cierra la brecha nº2 del cotejo**, y costó lo que decía el cotejo que costaría: una
fila por relación.

`information_schema` pasa de **una** relación a **cuatro**:

| Relación | Devuelve | Desde |
|---|---|---|
| `columns` | las 11 columnas del estándar | v1 |
| `tables` | `table_catalog` · `table_schema` · `table_name` · `table_type` · `table_owner` · `created` · `location` · `row_count` · `size_bytes` · `tier` | **v1.1** |
| `views` | `table_catalog` · `table_schema` · `table_name` · `view_definition` | **v1.1** |
| `schemata` | `catalog_name` · `schema_name` · `num_tables` | **v1.1** |

Nombres **estándar donde existe** (`table_type` con `'BASE TABLE'`/`'VIEW'`, las vistas
también en `tables` como manda ANSI, `catalog_name`/`schema_name` en `schemata`) y las
**extensiones nuestras al final y declaradas** — `tier` es el medallón, que ningún
catálogo de formato conoce.

**Lo que esto cambia de verdad** no es tener tres relaciones más: es que **lo que enseña
un `SHOW` ahora se puede consultar**. Es la lección de Snowflake (`RESULT_SCAN`) y de
Unity Catalog (`system.information_schema`), y ahora la cumplimos donde nos aplica:

```sql
SELECT table_name, row_count FROM information_schema.tables
WHERE row_count > 50000 ORDER BY row_count DESC LIMIT 3
```

**No costó una consulta más**: las tres relaciones son proyecciones de la MISMA lectura
que F4a dejó única (`leerWarehouse`). Y el reconocedor tampoco creció: **cada relación
valida contra SUS columnas** —`table_type` no existe en `columns`, `column_name` no
existe en `tables`— porque la relación se decide en un pre-escaneo de dos tokens antes
de parsear.

**Verificado contra datos reales**, no sólo en unitarios: `count(*)` = 106 · la vista
sale con `table_type='VIEW'` · `schemata` cuadra (91 + 15 = 106) · el filtro por
`row_count` devuelve las tres tablas grandes en orden.

**Gates:** matriz **64/64** · vitest **317/317** · tsc **0**.

Lo que queda de la brecha: `SHOW` sigue devolviendo filas a la UI y no hay `RESULT_SCAN`
para post-procesar *cualquier* comando. Pero para lo que la gente hace de verdad
—filtrar y contar el catálogo— la vía relacional ya está, que es exactamente el reparto
que hacen Snowflake y Databricks.

---

## Fuentes

- [Information schema · Databricks](https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-information-schema) · [System tables reference · Databricks](https://docs.databricks.com/aws/en/admin/system-tables)
- [`ShowTablesCommand` · spark/sql/core/…/command/tables.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/command/tables.scala) · [RunnableCommand internals](https://dataninjago.com/2022/01/14/spark-sql-query-engine-deep-dive-12-sessioncatalog-amp-runnablecommand-internal/)
- [SHOW TABLES · Snowflake](https://docs.snowflake.com/en/sql-reference/sql/show-tables) · [RESULT_SCAN · Snowflake](https://docs.snowflake.com/en/sql-reference/functions/result_scan) · [Snowflake Information Schema](https://docs.snowflake.com/en/sql-reference/info-schema)
- [System connector · Trino](https://trino.io/docs/current/connector/system.html) · [trinodb/trino#14000 — *not all tables from system.metadata are access control aware*](https://github.com/trinodb/trino/issues/14000) · [trinodb/trino#18514](https://github.com/trinodb/trino/issues/18514)
- [SQL reference · R2 SQL](https://developers.cloudflare.com/r2-sql/sql-reference/) · [changelog: window functions, DISTINCT, set ops](https://developers.cloudflare.com/changelog/post/2026-06-21-window-functions-distinct-set-operations/)
- [Apache Iceberg metadata tables](https://amdatalakehouse.substack.com/p/apache-iceberg-metadata-tables-querying)
- **Mediciones propias (2026-08-01)** — sondas en frío de los 15 reconocedores
  (verbatim); guards de producción importados (`scanTableRefs`, `buildDuckReadPlan`);
  `executeReadOnlyQuery` contra el Postgres de Index real; `/query` de duck-server con
  `resolve_mode=enforce` y rebanada de una tabla.
