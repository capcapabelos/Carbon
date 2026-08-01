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

> ## ✅ F1 · CERRADO (2026-08-01) — leer §8
>
> Los dos agujeros de §0 están cerrados **en código, con test de regresión cada uno**.
> · **H·A** — el SQL del usuario **ya no se ejecuta**: la route no importa
> `executeReadOnlyQuery` (grep = 0). · **H·B** — el motor delata los constructos de
> catálogo y `enforce` responde **403**.
> **Gates:** pytest **206/206** · vitest `lib/warehouse`+`lib/compute` **275/275** ·
> tsc **0** · 31 tests nuevos en Node, 9 en Python.
> ⏳ **H·B necesita DESPLIEGUE de duck-server para surtir efecto en producción.**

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
| **F0** · el instrumento | El harness de conformidad de **catálogo**, hermano del de M1: N formas × verdad conocida → `docs/warehouse-sql/carbon-sql-catalog-v1.md` **generado** | el harness reproduce **los 11 defectos de §2.1 antes de arreglar nada** — un instrumento que no ve el fallo conocido no sirve (lección M2a/M2c) | — |
| **F1** ✅ | ① `information_schema` fuera de PG (§3.3) · ② el recorrido del AST delata los nodos de catálogo (§3.4-②) | **verde** — ver §8 | `referencesInfoSchema` · `rewriteInfoSchemaRefs` · `mergeWithCtes` · la 2ª copia de `extractExplainPrefix` · la llamada a `executeReadOnlyQuery` |
| **F2** · el tokenizador | `maskNoise` promovido; los reconocedores dejan de mirar texto crudo | los 7 defectos de literal/comilla, verdes en el harness | `stripSqlComments` · el `split(';')` ingenuo |
| **F3** · gramática + reconocedor | ②③ vivos; los 6+ comandos declarados con su `output` | **un test por forma y por `output`** (hoy: 0) · la route **< 300 líneas** · `grep` de reconocedores de catálogo fuera del módulo = **0** | las 15 funciones de §1 del plan |
| **F4** · relaciones + capacidad | ④ como única fuente; `information_schema` **joinable** en el motor | `SHOW TABLES` y `FROM` **no pueden divergir** (una sola lectura) — test con >500 datasets · el join contra tabla real, verde | `fetchUserWarehouse` · `buildInfoSchemaRows` · el rechazo «Joining information_schema…» |
| **F5** · publicar | La superficie de catálogo en `docs/warehouse-sql/`, **generada**, con topes y huecos | el doc es salida del harness y lleva su fecha y versión de motor | los estados escritos a mano de `01-`/`02-` |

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
- Quedan **dos `executeReadOnlyQuery` fuera del SQL Editor** (`dashboards/query`,
  `model/twin`). Construyen el SQL a partir de una petición estructurada —perfil de
  riesgo distinto— pero **no se han auditado**.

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
