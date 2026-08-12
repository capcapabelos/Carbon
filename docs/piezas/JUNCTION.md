# 🚪 PIEZA · JUNCTION — la puerta

| | |
|---|---|
| **Versión** | **v0.3** — *capas 1-3 de 5* |
| **Estado** | 🏁 **Viva, y con dos entradas de alcance MUY desigual** |
| **Última medición** | **2026-08-12** |

> ⚠️ **Se traza por capas.** Van la **1 (qué es y sus entradas)**, la **2 (camino de
> lectura)** y la **3 (camino de escritura)**. Faltan el plano de control y el contrato.

---

## Qué es

> **Un COMPOSITOR PURO.** No tiene motor propio, no ve rutas ni llaves, no lleva
> lógica de datos: **orquesta piezas que ya existen** y devuelve un objeto
> auto-descrito con los métodos ya enlazados.

Lo dice su propia cabecera y es la clave para entenderla: *«composer puro sobre las
superficies que YA existen — **cero motor nuevo**»*.

```
resolveDatasetRowSource (read-router)   → modo + frescura
resolveDatasetRowSink   (write-router)  → sink + clamp de capacidad + fail-loud
read-client                             → lectura Iceberg (page / stream / aggregate)
iceberg-native-write                    → escritura nativa + plano de control
freshness                               → veredicto de consistencia
datasets.schema + project_files.metadata → descriptor + gobernanza
```

### Qué NO es

- **No es el motor.** Elige y despacha; ejecutar es de [COMPUTE](COMPUTE.md).
- **No es la cara.** La cara pregunta *«¿puede este MOTOR?»*; Junction pregunta
  *«¿puede esta PERSONA?»* y **resuelve la coordenada**.
- **No es un gateway nuevo.** Es **la facade evolucionada** — no envuelve a nadie.
- **No serializa escrituras.** El CAS es del catálogo, siempre.

---

## Capa 1 · Las dos entradas, y su alcance real

```
① loadItemForConsumption(ref, intent, principal, opts) → DatasetHandle
     la puerta ORIGINAL: leer / stream / agregar / escribir un dataset por referencia

② runQuery(sql, principal, opts) → QueryResult
     la 2ª entrada: SQL de usuario en vivo
```

**2.538 líneas · 14 exports · 510 líneas más de contrato** (`contract.ts`, donde vive
la firma y los tipos de rechazo).

### ⚠️ Y el alcance es MUY desigual — medido

| Entrada | Consumidores de producción |
|---|---|
| ⭐ **`loadItemForConsumption`** | **11** — `app/api/datasets` · `model/objects` (×2) · `graphs/explorer` (×2) · `dataspace/item/sample` · `pipelines/[id]/manual-table` · `table-export` · `pipelines/source-resolver` · `sql-source-hydration` · `kuzu-engine` |
| **`runQuery`** | **1** — sólo `app/api/sql-editor/execute` |

*(+5 scripts de gate: `facade-smoke`, `f2-canary`, `pipeline-output-canary`,
`door-write-parity`, `n1-opaque-namespace-gate`.)*

> ⭐⭐ **La facade es la puerta ANCHA —11 superficies del producto entran por ella— y
> `runQuery` es la ESTRECHA, con un solo consumidor.**
>
> Y eso reordena una intuición: todo el trabajo reciente de gobernanza —los verbos,
> el plan que manda, los grants de usuario, el auditor— vive en el camino de
> **`runQuery`**, es decir, en **la entrada que usa una sola superficie**. Las once
> que entran por la facade **no pasan por nada de eso**.

---

## ⛔ Lo que esta capa ya destapa

### El brazo PG de LECTURA sigue cableado contra una tabla que no existe

```ts
interface PgSource { table: 'dataset_rows'; branchId?: string }
const BASE_PG: PgSource = { table: 'dataset_rows' };
…
postgres: () => pgReadPage(datasetId, eff),      // ← rama viva en el dispatch de modo
```

`dataset_rows` **se borró el 2026-07-31** (migración `20261262`). El despacho por modo
conserva su rama `postgres`, y `pgReadPage` / `pgReadStream` / `pgAggregate` siguen
compilando y consultando esa tabla.

⭐ **La mitad de branches SÍ está bien retirada, y se nota la diferencia:**

```ts
// D·3 · El overlay de filas por branch se retiró con el plano: `overlay.active` es
// siempre false … la herencia deja de ser «transparente cuando no hay override»
// para ser la única forma.
const branchSrc: PgSource | null = null;
```

Ahí la retirada es **estructural** —el valor es `null` por construcción, y el
compilador lo sabe—. En el dispatch de modo, en cambio, la rama depende de lo que
devuelva el router **en tiempo de ejecución**.

⇒ **Es el mismo patrón que en [INGESTION](INGESTION.md) con el sink `pg`: el plano
legacy se demolió, y quedaron los enchufes.** Hoy no muerden porque nadie los
resuelve; el día que alguien lo haga, el error dirá *«relation does not exist»*, que
no se parece a la causa.

### Y la cabecera describe un mundo que ya no existe

Sigue anunciando *«lectura completa … con **fallback PG genérico (dataset_rows)**»* y
*«los substrings por columna se empujan a PG como `data->>col ILIKE`»*. **Eso ya no
puede pasar.** Un comentario que describe una capacidad retirada no es ruido: **es la
primera cosa que lee quien viene a entender la pieza**.

---

---

## Capa 2 · El camino de LECTURA

```
 ① clasificar        classifyForRouting(sql) → read | write
                     deny-by-default: lo que no abre con verbo de lectura es escritura
 ② exigir sujeto     principal.userId + principal.workspaceId, o se rechaza
 ③ namespace         namespaceDeLectura(workspaceId)      ← el opaco `{env}.w_{ws}`
 ④ CATÁLOGO          buildWarehouseCatalog({userId, workspaceId})
                        └─ leerWarehouse → filtroDeTenencia() → workspace_id = el tuyo
                        ⇒ sólo entran objetos de TU inquilino, antes de mirar el SQL
 ⑤ relaciones inline información de catálogo (`information_schema`) como CTE literal
 ⑥ PLAN              buildDuckReadPlan(sql, catalog, { dialect })
                        pre-cualifica FQN · expande vistas a CTEs · sensible al DIALECTO
 ⑦ TENENCIA por tabla resolveCatalogRef(catalog, token) + régimen de coordenada (ESTRICTA)
 ⑧ coherencia        una query = un workspace  ·  y ese workspace = el del principal
 ⑨ PRIVILEGIO        user-authz → TABLE_READ_DATA por dataset      ⭐ `enforce` desde hoy
 ⑩ contexto          GovernanceContext
 ⑪ motor             elegirMotorDeLectura(false) → spark
 ⑫ auditor           en `shadow`: mide el plan y no impide
```

### Las tres propiedades que lo sostienen

| | |
|---|---|
| ⭐ **El catálogo se filtra ANTES de mirar el SQL** | La tenencia no es un `WHERE` añadido al final: **es el universo con el que se resuelven los nombres**. Un nombre de otro inquilino no «se deniega»: **no existe** |
| ⭐ **La coherencia se comprueba DOS veces** | Que todas las tablas sean de un workspace, **y** que ese workspace sea el del principal. La segunda es redundante por construcción — y está ahí porque *«"por construcción" es lo que este pilar ha aprendido a no dar por bueno»* |
| ⭐ **El plan es sensible al DIALECTO** | `buildDuckReadPlan(…, { dialect })` — el mismo planificador emite para DuckDB o para Spark |

⚠️ **Y una deuda de nombre que despista:** la función se sigue llamando
**`buildDuckReadPlan`** y vive en `duck-plan.ts`, pero **planifica para Spark**, que
es el único motor elegible. El `dialect` por defecto sigue siendo `'duckdb'`. Es
inofensivo hoy y es exactamente la clase de resto que hizo falso el `engine` del
ledger (§capa 3).

---

## Capa 3 · El camino de ESCRITURA

### El `CREATE` sale por su propia puerta, y antes que todo

Un `CREATE TABLE` **no declara destino** —no existe todavía— y **no tiene `FROM`**, así
que ni podría declararlo ni saldría del plan de lectura. Camino corto: verificar
tenencia → privilegio `TABLE_CREATE` → despachar. **Quien lo materializa es la CARA**,
que es la única que tiene el esquema sin parsear el DDL.

⛔ **`CREATE OR REPLACE` se ataja ahí mismo**: *no crea, REEMPLAZA* — y sobre una tabla
con datos eso es destructivo y sin vuelta atrás. Se comprueba **arriba del todo**
porque este camino sale antes que los demás: *«sin esta línea, abrir el `CREATE`
habría abierto también el replace, en silencio»*.

### Los tres cerrojos del DML

| | Cerrojo | Estado |
|---|---|---|
| ① | **El destino se DECLARA, no se parsea** (`opts.writeTarget`) — *«la diferencia entre autorizar lo que el usuario dijo que escribe y autorizar lo que su texto resulte que escriba»* | ⚠️ su mitad de refuerzo *«duck-server lo impone server-side»* quedó atrás: **desde W2 escribe Spark**, no duck-server |
| ② | **El destino se resuelve por el MISMO catálogo del principal** y debe vivir en el mismo workspace que las tablas leídas | ✅ |
| ③ | **El interruptor es el sink del puerto `sql-editor.dml`** — mientras resuelva a `pg`, la escritura de motor está apagada. *Es el mismo canary por dataset que gobierna al resto de escritores, no un flag nuevo* | ✅ |

⭐ **Y una tercera vía que no es «parsear el texto»: preguntárselo al MOTOR.** Con
`PLAN_MANDA` encendido —y lo está en producción— el destino sale de
`destinoDelPlan()`: el plan **nombra** el destino y además **dice qué privilegio
exige**. Un `writeTarget` declarado sigue ganando; el plan lo hace *opcional*, que es
lo que permitió entrar a los verbos que ninguna regex supo leer (`ALTER TABLE … ADD
COLUMN`, `INSERT OVERWRITE`).

### La lista de verbos

```ts
const DML_VERBS_PERMITIDOS = new Set(['DELETE', 'MERGE', 'UPDATE']);
```

**Tres.** Y es una **prohibición global** que existe porque no había a quién conceder
por objeto — es el «sucedáneo» que [GRANTS](GRANTS.md) nombra. Con los grants ya
aplicando, **su condición de retirada está cumplida y la lista sigue ahí**.

### El plano de control del DML

`withDmlControlPlane` abre una `dataset_transactions` **antes** de ejecutar, con su
metadata, y la cierra después:

```ts
{ sink: 'iceberg_native',
  engine: target.engine,          // ⭐ el motor que escribió
  writer: 'sql-editor.dml',
  write_target: target.fqn,
  attributable: esVerificable(target.engine) }
```

⭐⭐ **Y el comentario de `engine` es la mejor lección de la pieza:**

> Era el literal `'duckdb'` — cierto hasta W2 y falso desde entonces: la puerta elegía
> Spark y **el ledger seguía apuntando DuckDB**. *No es un adorno: es la columna con
> la que se responde «¿qué motor produjo este dato?» en una auditoría, y **un censo
> del ledger la habría leído como verdad**.*

⚠️ **Un dato falso en el ledger no falla: MIENTE.** Y miente exactamente a quien va a
auditar.

### Lo que estas dos capas dejan ver

| | |
|---|---|
| ✅ | **La tenencia se aplica por CONSTRUCCIÓN del universo**, no por filtro posterior. Es la propiedad más fuerte del camino de lectura |
| ✅ | **El destino de escritura nunca sale del texto** — se declara o se le pregunta al plan |
| ⚠️ | **Restos de la era DuckDB en tres sitios**: el nombre `buildDuckReadPlan`, el dialecto por defecto `'duckdb'`, y la mitad del cerrojo ① que apela a duck-server |
| ⚠️ | **`DML_VERBS_PERMITIDOS` sigue en 3** con su condición de retirada ya cumplida |

---

## Capas pendientes

```
capa 4 · EL PLANO DE CONTROL   la firma del commit, el auditor en sombra y la atribución
capa 5 · EL CONTRATO           QueryRejection, estados terminales, y qué promete la puerta
```

---

## Historial

| Versión | Fecha | |
|---|---|---|
| v0.3 | 2026-08-12 | Capas 2-3: la tenencia se aplica **construyendo el universo**, el destino nunca sale del texto, y **restos de la era DuckDB en tres sitios** |
| v0.1 | 2026-08-12 | Capa 1: compositor puro con **dos entradas de alcance desigual** (11 consumidores vs 1), y **el brazo PG residual** apuntando a una tabla borrada |
