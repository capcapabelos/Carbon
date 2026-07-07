# ⚙️ El motor de query — cómo funciona (y su costura con Karma)

> Referencia técnica del endpoint `POST /api/sql-editor/execute`
> (`app/api/sql-editor/execute/route.ts`). Para las capacidades de cara al
> usuario ve los docs de bloque; esto es el "bajo el capó".

---

## 1. Clasificación de la sentencia

El modo interno (`mode: 'internal'`) primero **quita comentarios** (`--`, `/* */`)
y luego clasifica, en orden:

1. `ALTER TABLE … RENAME TO …` (batch) → rename + estampado de tier medallón.
2. `DESCRIBE …` → plano de metadatos.
3. `SHOW …` → plano de metadatos.
4. `information_schema.columns` en un SELECT → tabla virtual (CTE `jsonb_to_recordset`).
5. Cualquier otra cosa → gate **read-only** (solo `SELECT`/`WITH`/`EXPLAIN`) → motor de query.

Todo lo que no sea uno de estos comandos curados y no sea SELECT se **rechaza**
(no se ejecuta SQL arbitrario de escritura en modo interno).

---

## 2. El plano de metadatos (los 3 pilares)

`DESCRIBE` y `SHOW` **no tocan datos** — leen de:

- **Postgres** (`datasets`): schema, tier, row_count, size, service, owner, coordenada.
- **Lakekeeper** (`iceberg_namespace`): ubicación/punteros.
- **Ledger** (`dataset_transactions`): historial (`DESCRIBE HISTORY`).

Alcance por usuario (`created_by`) — igual que el resto de la consola.

---

## 3. El motor de query (SELECT / WITH)

Un SELECT del usuario se traduce a una CTE por cada dataset referenciado:

```sql
-- Usuario:  SELECT producto, SUM(cantidad) FROM ventas GROUP BY producto
-- Motor:
WITH "ventas" AS (
  SELECT row_index, data->>'producto' AS "producto",
         NULLIF(data->>'cantidad','')::bigint AS "cantidad"
  FROM dataset_rows WHERE dataset_id = $1        -- ó jsonb_to_recordset(...) si Iceberg
)
SELECT producto, SUM(cantidad) FROM ventas GROUP BY producto LIMIT 100
```

**Fuente por dataset — la facade del tridente** (`resolveSqlSource` →
`loadItemForConsumption`): PG `dataset_rows` (hoy, por defecto) o **Iceberg
hidratado** (bytes R2 vía punteros Lakekeeper → `jsonb_to_recordset`, memory-
bounded). La rama Iceberg está **cableada pero inerte** hasta que el flag del
reader flipea por dataset (canary). La misma query lee de una u otra fuente sin
cambiar.

### Preprocesado (paridad Databricks)

| Paso | Qué hace | Función |
|---|---|---|
| FQN → bare | `FROM workspace.public.ventas` → `FROM ventas` (PG no parsea el 3-part sin comillas) | `rewriteDottedFromRefs` |
| CTEs de usuario | excluye los `WITH x AS(…)` de la detección de tablas y los **fusiona** en un solo `WITH` (motor primero) | `extractCteNames` + `mergeWithCtes` |
| Shim de dialecto | Spark→PG: `RLIKE`→`~`, `DATEDIFF`, `DATE_ADD`, `APPROX_COUNT_DISTINCT`… | `rewriteDialect` |

Ejecución: `executeReadOnlyQuery` sobre un pool PG en `BEGIN READ ONLY`.

---

## 4. Costura con Karma

**Karma reemplaza UN solo componente: el ejecutor de queries** (§3). Todo lo demás
—la clasificación (§1), el plano de metadatos (§2: DESCRIBE/SHOW), el DDL/rename,
el tiering medallón, la UI— es **independiente de Karma**.

La frontera es **el endpoint + la facade**. Cuando Karma (motor nativo sobre
Iceberg) esté vivo:

- La rama "query" pasa a ejecutar en Karma en vez de traducir a CTE Postgres.
- **Los shims de dialecto se borran** (un motor real habla Spark/SQL nativo:
  `DATEDIFF`, `RLIKE`, `APPROX_COUNT_DISTINCT`, `PIVOT`, `SAMPLE`… nativos).
- El FQN `catalog.schema.tabla` es nativo (nuestro namespacing ES ese).

**Regla de disciplina:** shims delgados para desbloquear casos comunes, **nunca**
un parser/motor SQL completo en regex. Eso último es trabajo de Karma. Mantener
esa línea es lo que hace que Karma llegue como un upgrade limpio, no un borrón.
