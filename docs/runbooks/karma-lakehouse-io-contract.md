# Karma ⇄ Lakehouse — I/O contract

Karma is our own compute/pipeline engine, running on Iceberg. The platform's job
in the "PG fuera" migration is NOT to build compute — it is to **remove Postgres
from the data plane and expose a clean Iceberg I/O surface** so Karma has full
bandwidth. This is that surface: what Karma reads, what it writes, and the schema.

We stop at the I/O boundary. Compute (source projection, the transform SQL, joins,
incremental delta) is Karma's. Storage + I/O is the lakehouse's (this contract).

## READ — Karma consumes dataset rows from Iceberg

Endpoint: `POST /lakehouse/read` (ml-runner). Node proxy: `lib/lakehouse/read-client.ts`
(`readDatasetFromIceberg`, `readDatasetFromIcebergStream`, `readDatasetPage`).

Request:
- `dataset_id`, `namespace` (default `datasets`)
- `columns` — project a subset (default all)
- `limit` — best-effort cap
- `filters` — pushed-down predicates `{column, op, value}`, op ∈ eq|ne|gt|gte|lt|lte|in|is_null|not_null|starts_with (ANDed). Structured column predicates only — no full-row text search.
- `after_row_index` — keyset cursor (returns `__row_index > cursor`, ordered)
- `order_by_row_index` — sort by `__row_index` (implied by keyset)
- `format` — `ndjson` (Node) | `arrow` (PyArrow)

Semantics:
- Rows come back **AS STORED**; complex/semantic columns are JSON strings the
  consumer decodes against `datasets.schema` (`iceberg-decode.ts` / `decode.py`).
- Keyset pagination: `readDatasetPage` returns `{ rows, nextCursor }`; pass
  `nextCursor` back as `after_row_index`. Ordered/keyset requires an identity-
  backfilled table (else the endpoint errors → callers fall back / gate).
- Identity columns are stripped from business rows by default; pass
  `includeIdentity: true` to receive `__row_index` / `__row_id` / `__created_at`.

## WRITE — Karma lands transform output in Iceberg

Node entry: `writeIcebergNativeSnapshot(...)` (`lib/lakehouse/iceberg-native-write.ts`)
→ `POST /lakehouse/ingest` (ml-runner). Keeps ONLY the control plane in PG
(`dataset_transactions` ledger + `iceberg_sync_log`); `dataset_rows` is never touched.

Request: `datasetId`, `workspaceId`, `columns` (business schema — identity stamped
server-side), `rows` (async iterable of business row objects), `writeMode`, `metadata`.

`writeMode` maps the pipeline write-strategies:
| Write strategy | writeMode | Iceberg primitive |
|---|---|---|
| snapshot_replace / default | `replace` | `write_overwrite` (full snapshot) |
| append_new (dedupe by PK) | `upsert` | `write_upsert(join_cols=PK)` |
| append_always (event log) | `append` | `write_append` |

Server-side the write: opens a ledger txn → streams rows to Iceberg (identity
columns prepended) → commits ledger → records `iceberg_sync_log` (`has_identity=true`)
→ updates `datasets` stats. No `dataset_rows` write.

## Schema — reserved columns (stamped server-side)

Every Fase-2+ Iceberg table leads with reserved columns (namespaced `__`,
stripped from business rows on read):
- `__row_index` (long) — monotonic; ordering + keyset cursor.
- `__row_id` (string) — stable per-row id (= PG `dataset_rows.id` for mirrored;
  `uuid5(dataset_id, PK)` for keyed native; `uuid4` for replace/append).
- `__created_at` (timestamptz) — source row creation time (mirror carries
  `dataset_rows.created_at`; native stamps ingest time).

Business columns follow, typed per `datasets.schema` (BASE_TYPE → Iceberg type via
`lib/types/iceberg-types.ts`; complex/semantic types are JSON strings).

## Incremental / delta

The PG delta (`transaction_id` + `committed_at` window) does NOT exist on Iceberg.
Karma owns incremental — use Iceberg **snapshot sequence numbers** (each write is a
snapshot) to read "changes since snapshot N". Not a platform concern.

## What stays in Postgres (control plane — correct, not a leak)

- `datasets` metadata, `dataset_transactions` ledger, `iceberg_sync_log`, flags
  (`lakehouse_read_flags` / `lakehouse_write_flags`).
- Ontology: `objects` / `object_links` / `object_types` (fed from Iceberg by
  `objects.sync`; `objects_resolved` reads `objects.base_properties`, no dataset_rows).
- File-backed / media dataset **manifests** (`dataset.manifest`) — file pointers,
  not tabular data.

## Freshness / capability gates Karma-adjacent code should honour

- `icebergFreshness(datasetId)` — EVENTUAL (has succeeded snapshot) vs STRICT
  (caught up to latest committed txn).
- `icebergIdentityReady(datasetId)` — latest snapshot has the identity columns
  (required for keyset / id resolution).
