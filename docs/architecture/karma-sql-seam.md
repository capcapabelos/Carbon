# Build 5 — the Karma SQL seam swap (SQL Editor → native engine)

> The SQL Editor route calls the **Karma engine** at the `translateQuery → execute`
> seam when the query can be served natively from Iceberg, and falls back to the
> Postgres shim otherwise. Karma-side spec: `C:\Karma\docs\NEXT-sql-front.md`
> (Build 4 = the engine `KarmaSession::run`). This doc is the **Carbon side**.

## Where it plugs in

`app/api/sql-editor/execute/route.ts`, internal mode. After the catalog is built and
the referenced tables are detected, **before** the PG translator:

```
detect tables ─▶ 4a. tryKarmaSql(...)  ──eligible & ok──▶ return { engine:'karma', columns, data }
                      │
                      └─ null (ineligible / disabled / error) ─▶ 4. translateQuery → executeReadOnlyQuery (PG shim, as today)
```

The seam is `lib/lakehouse/karma-sql.ts` (`tryKarmaSql`) + `lib/lakehouse/karma-client.ts`
(the HTTP transport). The route change is ~20 lines; all logic is in those two testable
modules.

## The gate — Karma and PG never diverge on freshness

Karma reads **Iceberg**; it cannot read `dataset_rows`. So a query is Karma-eligible iff
**every** referenced table is:

- a **base table** (not a view — view expansion is deferred; the PG path expands views
  to CTEs today), and
- resolved to an **Iceberg-native source** under the *same* freshness oracle + reader-
  flags that decide the PG hydrate path — checked via `isIcebergSource(datasetId,
  'sql-editor.query', workspaceId)` (`lib/lakehouse/sql-source-hydration.ts`), a
  no-hydrate sibling of `resolveSqlSource`. Reusing the same verdict means Karma and PG
  can never disagree about what's fresh; Karma just reads Iceberg natively instead of
  hydrating it to jsonb.

A mixed PG/Iceberg query, a view, an unknown table, `EXPLAIN`, a disabled engine, or any
Karma error → `tryKarmaSql` returns `null` → the PG shim runs. **`tryKarmaSql` never
throws.**

## Inert by default

Gated on `KARMA_SQL_URL`. Unset → `karmaSqlEnabled()` is false → `tryKarmaSql` returns
`null` immediately → **behaviour identical to today** (PG shim). This is the codebase's
standard canary-gated, inert-but-ready rollout (cf. `sql-source-hydration.ts`).

| Env | Meaning |
|---|---|
| `KARMA_SQL_URL` | Base URL of the Karma SQL service. Unset ⇒ Karma disabled (PG only). |
| `KARMA_SQL_TIMEOUT_MS` | Request timeout (default 30000, matches the read-only pool). |

## The wire contract (`POST {KARMA_SQL_URL}/sql`)

The Karma engine service (to be built in the Karma repo, wrapping `KarmaSession::run`)
must speak:

```jsonc
// request
{
  "sql": "SELECT especie, COUNT(*) FROM main.default.flujos GROUP BY especie",
  "tables": {                          // lower(tableName) → Iceberg coordinate
    "flujos": { "datasetId": "…", "namespace": "datasets", "table": "ds_<uuid-no-dashes>" }
  },
  "limit": 100,                        // default cap (Karma also auto-LIMITs)
  "user": "<userId>"                   // tenancy scope
}
// 200
{
  "columns": [ { "name": "especie", "type": "Utf8" }, { "name": "count", "type": "Int64" } ],
  "rows":    [ { "especie": "…", "count": 42 }, … ]   // row objects keyed by column
}
// 4xx / 5xx → { "error": "…" }  (any non-2xx ⇒ Carbon falls back to PG)
```

Notes:
- **`sql` is the raw user SQL** — NOT run through the PG dialect shim. Karma speaks the
  Spark/Databricks dialect and FQN `catalog.schema.table` natively (Build 4), so the shim
  rewrites (`rewriteDialect`, `rewriteDottedFromRefs`) are *not* applied on this path.
- **`tables`** keys are the bare table names the query uses; Karma's resolver resolves any
  FQN by its leaf name (Build 4 behaviour). The Iceberg coordinate is
  `datasets.ds_<uuid-no-dashes>` (proposal 0002 §2), built by `icebergTableRef(datasetId)`.
- **`rows`** are objects (column→value), matching what the SQL Editor UI already renders
  from the PG path. `columns` is the bonus explicit contract (Build 4) — the UI may use it
  instead of client-side inference.

## Deferred (follow-ons)

- **The Karma service itself** — this build ships the Carbon caller + contract; standing
  up the Rust HTTP server (wrapping `KarmaSession::run` with a Lakekeeper-backed
  `SnapshotResolver` + R2) is the paired Karma-repo build, and needs the Lakekeeper/R2
  infra live to be exercised end-to-end.
- **Views** on the Karma path (send definitions / native views).
- **`EXPLAIN`** on Karma (native plan; today's EXPLAIN reflects the PG shim).
- **Deleting the shim** — Build 6: shadow-diff PG↔Karma read-only, flip per-dataset via
  reader-flags, then retire `translateQuery` / `lib/warehouse/query/dialect.ts`. Until
  then the shim is the fallback, not dead code.

## Tests

`lib/lakehouse/karma-client.test.ts` (transport: POST shape, non-2xx/malformed/disabled)
and `lib/lakehouse/karma-sql.test.ts` (gate: disabled / view / unknown / PG-sourced →
null; all-Iceberg → calls Karma with the coordinate map; Karma error → null fallback).
No infra, no running Karma — the facade and client are mocked.
