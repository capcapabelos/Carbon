# Fase 4 prep — flipping the STRICT interactive readers to Iceberg

Fase 3 laid the seam + one clean executor; this is the exact remaining work per
STRICT reader before it can flip. All STRICT reads share one hard gate:

**Read-your-writes gate (blocks ALL STRICT flips until Fase 4):** writes still land
in Postgres (`maxMode='pg'`). A STRICT reader served from Iceberg could miss a
just-committed PG write. Safe to flip only once (a) the corresponding writes are
Iceberg-native too, OR (b) every PG write emits a `dataset_transactions_all`
committed txn so the STRICT freshness oracle (`caughtUp`) falls back to PG until
the mirror catches up. Verify this per surface before flipping.

Executors are passed to the read seam UNCONDITIONALLY (no per-request
`icebergIdentityReady` pre-check) so a dormant reader (mode=off) adds zero hot-path
overhead; the executor only runs once flipped, and read_service fail-loud + the
router's PG fallback cover an identity-less table.

## Per-reader status

### `datasets.rows.lookup` — READY (executor built, dormant)
Single row id by `__row_index` (`app/api/datasets/rows/route.ts` `icebergRowIdLookup`).
Only needs the read-your-writes gate (Fase 4 writes) before flipping.

### `datasets.browse` — EXECUTOR BUILT (dormant); needs read-your-writes gate to flip
`__created_at` landed (Fase 4 W1), so the Iceberg executor is built
(`app/api/datasets/route.ts`): cursor + offset via keyset on `__row_index`, mapping
`__row_index`→row_index and `__created_at`→created_at. The substring `filter`
(`data::text ILIKE`) can't push down, so **filtered** browse stays on Postgres (the
iceberg executor is only offered when there is no filter). Offset over Iceberg is a
keyset from `page*pageSize-1` (exact for dense row_index, approximate if sparse).
Only the read-your-writes gate (writes on Iceberg) remains before flipping.

<details><summary>original blockers (now resolved)</summary>

### `datasets.browse` — needs 2 things before an executor is faithful
`app/api/datasets/route.ts` selects `row_index, data, created_at` with cursor +
offset + an optional `data::text ILIKE '%q%'` substring filter.
1. **`created_at` not in the Iceberg schema.** Either add a reserved `__created_at`
   column (WS1-style, carried by the mirror/native writes) or accept `created_at:
   null` on the Iceberg path (document the UI impact first).
2. **Substring filter doesn't push down** (no full-row `data::text` on Iceberg,
   columnar). Options: keep FILTERED browse on PG (flip only the unfiltered
   keyset/offset path), or app-side filter over the page, or Stage-1 compute.
Keyset (`readDatasetPage`) + offset (`order + slice`) map cleanly once (1) is
resolved.
</details>

### `graph.explorer.data` — EXECUTOR BUILT (dormant); `search`/`values` need Stage-1
`app/api/graphs/explorer/data/route.ts`: node + edge reads are bounded ordered
scans (no complex filters) → Iceberg executors built (nodes via `readDatasetPage`,
edges via `readDatasetFromIceberg`; scalar graph keys, no decode needed). Only the
read-your-writes gate remains. `search`/`values` are FACETED (distinct values +
counts = aggregations, not row reads) → wait for Stage-1 compute (a distinct-
values/agg endpoint on ml-runner, or Karma).

### `model.objects.grid` / `objects.links` — DONE via Track A (no Iceberg read)
They read `objects_resolved`, which no longer joins `dataset_rows` (base_properties
denormalisation). No Iceberg executor needed; they serve from the PG control-plane
`objects` table, fed from Iceberg by `objects.sync`.

## Flip order (Fase 4, after writes are Iceberg-native)
1. `datasets.rows.lookup` (executor ready).
2. `datasets.browse` unfiltered (after `created_at` decision).
3. `graph.explorer.data` (structured filters).
4. `graph.explorer.search`/`values` (needs Stage-1 agg) — likely last / separate.
Each: canary parity → flag `iceberg` per dataset→workspace→global → monitor.
