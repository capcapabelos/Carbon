# M4 · Vistas con dialecto — **approach**

> **Entregable de planificación (2026-08-01).** Convierte el milestone M4 de
> [carbon-sql-milestones.md](carbon-sql-milestones.md) en un plan ejecutable. Mismo
> método que M3: **medir primero, cotejar con quien ya lo resolvió, y declarar lo que
> queda fuera**. Cruza con [warehouse-sql-dialect-spec.md](warehouse-sql-dialect-spec.md)
> §C1 · [carbon-sql-m3-approach.md](carbon-sql-m3-approach.md) (la gramática que ya
> posee `CREATE VIEW`) · [warehouse-index.md](warehouse-index.md).

---

## 0 · Lo medido — y hay una sorpresa de tamaño

Contra la BD real, el 2026-08-01:

| | |
|---|---|
| Campos del Iceberg View Spec presentes en `datasets` | **0 de 5** — sólo `view_definition`, la cadena desnuda |
| `dialect` · `default_catalog` · `default_namespace` · `schema_id` de la vista · `version_id` | **ninguno existe** |
| **Vistas en TODO el sistema** | **1** · `gold_order_risk_episodes` · 1 dueño · 1 workspace · 2.150 chars · 2026-07-10 |
| ¿el cuerpo está cualificado? | **no**: `… from bronze_order_items group by order_id …` |
| `iceberg_namespace` de esa vista | **NULL** |
| `CREATE OR REPLACE` | hace `UPDATE`: **machaca, sin versión ni rastro** |
| Percha para versionar | `dataset_schema_versions` existe, **70 filas** |

> ⭐ **El backfill es UNA fila.** El plan trataba M4 como caro *por el backfill*; medido,
> es **el milestone más barato que queda**. Y la ventana se cierra sola: cada vista que
> nazca a partir de hoy encarece el movimiento.

### Los dos peligros están vivos

1. **El cuerpo se resuelve en el contexto de QUIEN CONSULTA, no de quien creó la vista.**
   Se persiste con nombres pelados, se expande a CTE y lo resuelve el AST del motor
   contra la **rebanada del lector**. Hoy no explota porque sólo hay un dueño; el día que
   dos principales tengan cada uno un `bronze_order_items`, **la misma vista significa
   dos cosas**. Es exactamente lo que `default-namespace` existe para impedir.
2. **No hay versión inmutable.** Un `CREATE OR REPLACE` pisa el cuerpo: ni auditoría, ni
   vuelta atrás, ni forma de saber qué significaba la vista ayer.

---

## 1 · El estado del arte

### 1.1 · Iceberg View Spec — los campos EXACTOS

Leídos del spec, no de memoria (`format/view-spec.md`):

| Nivel | Requeridos | Opcionales |
|---|---|---|
| **Metadata de la vista** | `view-uuid` · `format-version` · `location` · `schemas` · `current-version-id` · `versions` · `version-log` | `properties` |
| **Versión** | `version-id` · `schema-id` · `timestamp-ms` · `summary` · `representations` · **`default-namespace`** | **`default-catalog`** |
| **Representación SQL** | `type` · `sql` · **`dialect`** | — |

Y las tres reglas que importan:

- **«View versions are immutable. Once a version is created, it cannot be changed.»**
- La retención se gobierna con la propiedad **`version.history.num-entries`** — el
  historial no es infinito, es una decisión declarada.
- El `summary` puede llevar `engine-name` / `engine-version`: **quién escribió esto**.

**Varias representaciones por versión, una por dialecto** — es la razón de que `dialect`
sea requerido: el spec asume **varios motores sobre la misma vista**. Nosotros compramos
el motor y ya tenemos dos en el horizonte (DuckDB hoy, Karma detrás de la puerta), así
que el campo no es ceremonia.

### 1.2 · Lo que el spec NO decide, y los motores SÍ: **¿quién ejecuta la vista?**

Éste es el hallazgo que más nos toca, y no estaba en el plan:

| | |
|---|---|
| **Trino** | `SECURITY DEFINER \| INVOKER` en `CREATE VIEW`. **El defecto es DEFINER**: las tablas de dentro se leen con los permisos **del dueño de la vista**, no de quien la consulta |
| **Databricks / UC** | *«Views … set the authorized user to their owner for all statements in the body»* — **DEFINER**, y es lo que hace que una vista sirva para GOBERNAR (enseñar un subconjunto sin dar acceso a la tabla) |
| **PostgreSQL** | DEFINER por defecto; `security_invoker = true` desde la 15 para lo contrario |
| **Carbon hoy** | **INVOKER — por accidente.** La vista se expande a CTE y se resuelve contra la rebanada del lector. Nadie lo decidió |

> Una vista `DEFINER` es una **herramienta de gobernanza**; una `INVOKER` es azúcar
> sintáctica. Tenemos la segunda sin haberlo elegido, y con la tenencia por dueño de M3
> ni siquiera se nota. Al llegar M5 —filtrado por privilegios— la diferencia deja de ser
> teórica en el mismo commit.

### 1.3 · El destino ya existe: **Lakekeeper implementa vistas**

El plan decía *«cuando las vistas migren a objetos-vista de Iceberg de verdad»*, en
futuro. Medido: **Lakekeeper implementa la spec REST completa, incluidos los endpoints
de vistas**, y además les da soft-delete con undrop. O sea que la migración no espera a
que exista nada: es una decisión nuestra, y la de §5 la separa en dos pasos.

---

## 2 · El diseño

### 2.1 · Adoptar la FORMA del spec, en Index — no inventar un esquema

Cinco columnas nuevas (o un JSONB `view_contract`, §5), **con los nombres del spec** para
que la migración futura sea un movimiento de sitio y no una traducción:

| Campo | Origen | Por qué |
|---|---|---|
| `sql` | el cuerpo, **ya cualificado** | ver 2.2 |
| `dialect` | **requerido** — `"duckdb"` | sin esto, cambiar de motor invalida el corpus en silencio |
| `default_catalog` | opcional | resuelve las referencias sin catálogo |
| `default_namespace` | **requerido, LISTA de niveles** (`["main","default"]`) | nuestro namespace es multi-nivel de nacimiento |
| `schema_id` | el esquema con el que se creó | detectar deriva |
| `version_id` | entero **inmutable** | un `CREATE OR REPLACE` **crea versión, no machaca** |
| `summary` | `engine-name`/`engine-version` + quién | es lo que el spec pone ahí |

### 2.2 · Cualificar el cuerpo AL GUARDAR — y con el AST, no con regex

El spec lo pide (*«referencias totalmente cualificadas»*) y M3 dejó la maquinaria: el
`CREATE VIEW` ya es una fila de la gramática, y **el motor sabe reescribir un AST**
(`json_serialize_sql` → `reescribir_refs` → `json_deserialize_sql`). Cualificar por
sustitución de texto sería repetir el bug que M2c mató.

**Consecuencia:** persistir una vista pasa a necesitar un salto a duck-server. Es
aceptable —crear una vista no es una operación caliente— y **es lo que la hace correcta**.

### 2.3 · El backfill: **marcar, no adivinar**

Una fila. Se re-cualifica con el `default_namespace` que tuviera al crearse
(`main.default`, derivable de su coordenada) y **si no resuelve, se MARCA** — una vista
sin resolver es un fallo visible, no una vista que revienta el día que alguien la lee.

---

## 3 · Fases

| | Entregable | Gate | Borra |
|---|---|---|---|
| **G1** · el contrato en Index | migración con los campos del spec + `version_id` inmutable | **cero vistas sin `dialect`** · un `CREATE OR REPLACE` **crea versión** y la anterior sigue consultable | `view_definition` como cadena desnuda |
| **G2** · cualificar al guardar | `handleCreateView` cualifica por AST antes de persistir | una vista creada con nombres pelados se guarda **cualificada**, y lo demuestra un test que la lee **desde otro principal** | la resolución en contexto del lector |
| **G3** · backfill | la única vista, re-cualificada y versionada | 1/1 · si no resuelve, **marcada** | — |
| **G4** · decidir DEFINER/INVOKER | lo elegido, **escrito y aplicado** | un test que fije la semántica elegida | la ambigüedad actual |

---

## 4 · Riesgos

| Riesgo | Mitigación |
|---|---|
| Cualificar exige llamar al motor al crear una vista | crear no es caliente; y si el motor no está, **se rechaza la creación** en vez de guardar una vista sin cualificar (fail-closed) |
| El histórico de versiones crece sin fin | `version.history.num-entries`, como el spec — declarado en la superficie publicada |
| M4 se convierte en «un dialecto por acumulación» | la gramática está **congelada** desde M3; esto añade metadata, no sintaxis |
| DEFINER exige saber ejecutar como otro principal | hoy la rebanada se construye por `userId`: es **un parámetro**, no una reescritura |

---

## 5 · Decisiones del owner

1. **¿Columnas o un JSONB `view_contract`?** Recomiendo **columnas** para `dialect` y
   `version_id` (se filtran y se indexan) y JSONB para el resto. Un JSONB entero repetiría
   el error del carrier de procedencia: *«el bloque más importante vive en un JSONB de la
   otra mitad del producto»* (`warehouse-index.md` §4).
2. **⭐ ¿DEFINER o INVOKER?** Recomiendo **DEFINER**, que es el defecto de Trino, de
   Databricks y de Postgres, y lo que convierte una vista en gobernanza. Es la decisión
   con más consecuencias del milestone y hay que tomarla **antes** de M5.
3. **¿Alcance del contrato de dialecto: sólo vistas, o todo SQL persistido?** (§7.3 de la
   spec, sigue abierta). Para vistas el backfill es **1 fila**; para pasos de pipeline y
   expectativas, hay que censarlo antes de prometerlo.
4. **¿Vistas de verdad en Lakekeeper, ya?** Recomiendo **no todavía**: una vista nuestra
   lleva `tier`, procedencia y linaje —cosas de Index—, y sacarla del `datasets` la
   borraría del árbol, de `SHOW VIEWS` y de la gobernanza. **Adoptar la forma ahora**
   hace que ese movimiento sea, más adelante, un cambio de sitio.

---

## Fuentes

- [Iceberg View Spec](https://iceberg.apache.org/view-spec/) · [`format/view-spec.md`](https://github.com/apache/iceberg/blob/main/format/view-spec.md) — campos exactos, inmutabilidad, `version.history.num-entries`
- [CREATE VIEW · Trino](https://trino.io/docs/current/sql/create-view.html) · [trinodb/trino#30 — *current user security mode for views*](https://github.com/trinodb/trino/pull/30)
- [Authorized user and session user · Databricks](https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-authorized-user)
- [Lakekeeper](https://github.com/lakekeeper/lakekeeper) · [API del catálogo](https://docs.lakekeeper.io/docs/0.9.x/api/catalog/) — implementa la spec REST completa, vistas incluidas
- **Medición propia (2026-08-01)** — censo de vistas y de columnas contra la BD real de Index.
