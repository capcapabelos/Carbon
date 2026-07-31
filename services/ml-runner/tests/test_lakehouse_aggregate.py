"""Fase 4 — faceted distinct-values aggregation + `contains` substring search.

Two tiers, granularly gated:
  · pyarrow-only  — the filter partition (`_split_contains`) + the post-scan
    substring refine (`_apply_contains`). read_service imports pyarrow eagerly but
    pyiceberg lazily, so these run even where pyiceberg isn't built.
  · pyiceberg     — REAL behaviour against a scratch SqlCatalog (sqlite + file://
    warehouse), same pattern as test_lakehouse_writer_layout: exercises the actual
    PyIceberg scan + PyArrow value_counts / substring refine, not a mock. The
    aggregate/read functions build their catalog from env, so we monkeypatch
    build_catalog to hand them the scratch catalog. Skipped without pyiceberg
    (CI/Docker has it).
"""

from __future__ import annotations

import pytest

try:
    import pyarrow as pa

    from app.lakehouse import read_service

    _HAVE_PA = True
except Exception:  # noqa: BLE001 — pyarrow not installed
    _HAVE_PA = False

try:
    import pyiceberg  # noqa: F401 — presence gate
    from pyiceberg.catalog.sql import SqlCatalog

    _HAVE_ICE = True
except Exception:  # noqa: BLE001 — pyiceberg not built locally
    _HAVE_ICE = False

pa_only = pytest.mark.skipif(not _HAVE_PA, reason="pyarrow not installed")
iceberg = pytest.mark.skipif(
    not (_HAVE_PA and _HAVE_ICE), reason="pyiceberg not built locally"
)


# ── pyarrow-only: filter partition + substring refine ──────────────────


@pa_only
def test_split_contains_partitions_ops():
    pushable, contains = read_service._split_contains(
        [
            {"column": "a", "op": "eq", "value": 1},
            {"column": "b", "op": "contains", "value": "x"},
            {"column": "c", "op": "gt", "value": 2},
        ]
    )
    assert [f["op"] for f in pushable] == ["eq", "gt"]
    assert [f["op"] for f in contains] == ["contains"]


@pa_only
def test_split_contains_empty():
    assert read_service._split_contains(None) == ([], [])
    assert read_service._split_contains([]) == ([], [])


@pa_only
def test_apply_contains_case_insensitive_and_casts_non_string():
    tbl = pa.table({"city": ["Madrid", "madrid capital", "Oviedo"], "n": [1, 2, 3]})

    # case-insensitive substring on a string column
    out = read_service._apply_contains(
        tbl, [{"column": "city", "op": "contains", "value": "mad"}]
    )
    assert out.column("city").to_pylist() == ["Madrid", "madrid capital"]

    # non-string column is cast to string so it still matches by text form
    out2 = read_service._apply_contains(
        tbl, [{"column": "n", "op": "contains", "value": "2"}]
    )
    assert out2.column("n").to_pylist() == [2]


@pa_only
def test_apply_contains_null_value_is_noop():
    tbl = pa.table({"city": ["A", "B"]})
    out = read_service._apply_contains(
        tbl, [{"column": "city", "op": "contains", "value": None}]
    )
    assert out.num_rows == 2


# ── pyiceberg integration: aggregate + contains search over a real table ──


def _catalog_with_rows(tmp_path, rows, schema=None):
    """Scratch SqlCatalog holding datasets.ds_x with (orden, city) — or any
    schema the caller hands in (P·1 exercises identity-FREE tables)."""
    schema = schema or pa.schema([("orden", pa.int64()), ("city", pa.string())])
    catalog = SqlCatalog(
        "t",
        uri=f"sqlite:///{tmp_path}/c.db",
        warehouse=f"file://{tmp_path}/wh",
    )
    catalog.create_namespace("datasets")
    tbl = catalog.create_table("datasets.ds_x", schema=schema)
    tbl.append(pa.Table.from_pylist(rows, schema=schema))
    return catalog


def _use_scratch(monkeypatch, catalog):
    """Point read_service's catalog build at the scratch catalog."""
    monkeypatch.setattr(read_service, "build_catalog", lambda cfg: catalog)
    monkeypatch.setattr(read_service, "catalog_config_from_env", lambda: {})


@iceberg
def test_aggregate_counts_globally_ordered_desc_skips_null(tmp_path, monkeypatch):
    rows = [
        {"orden": 0, "city": "Madrid"},
        {"orden": 1, "city": "Madrid"},
        {"orden": 2, "city": "Oviedo"},
        {"orden": 3, "city": "Madrid"},
        {"orden": 4, "city": None},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    out = read_service._aggregate_distinct_values("datasets", "x", "city", None, 10)
    assert out == [
        {"value": "Madrid", "count": 3},
        {"value": "Oviedo", "count": 1},
    ]


@iceberg
def test_aggregate_limit_and_value_tiebreak(tmp_path, monkeypatch):
    rows = [{"orden": i, "city": c} for i, c in enumerate(["b", "a", "c"])]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    out = read_service._aggregate_distinct_values("datasets", "x", "city", None, 2)
    # all count 1 → stable value-asc tie-break, then top-2
    assert out == [{"value": "a", "count": 1}, {"value": "b", "count": 1}]


@iceberg
def test_aggregate_contains_narrows_case_insensitive(tmp_path, monkeypatch):
    rows = [
        {"orden": i, "city": c}
        for i, c in enumerate(["Madrid", "madrid", "Oviedo"])
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    out = read_service._aggregate_distinct_values("datasets", "x", "city", "mad", 10)
    assert out == [
        {"value": "Madrid", "count": 1},
        {"value": "madrid", "count": 1},
    ]


@iceberg
def test_aggregate_missing_column_raises(tmp_path, monkeypatch):
    _use_scratch(
        monkeypatch, _catalog_with_rows(tmp_path, [{"orden": 0, "city": "X"}])
    )
    with pytest.raises(ValueError, match="has no column"):
        read_service._aggregate_distinct_values("datasets", "x", "nope", None, 10)


@iceberg
def test_contains_search_orders_by_declared_key_and_limits(tmp_path, monkeypatch):
    rows = [
        {"orden": 0, "city": "Madrid"},
        {"orden": 1, "city": "Barcelona"},
        {"orden": 2, "city": "madrid capital"},
        {"orden": 3, "city": "Valladolid"},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    table, _snap = read_service._read_arrow(
        "datasets",
        "x",
        None,
        10,
        filters=[{"column": "city", "op": "contains", "value": "mad"}],
        order_by=[{"column": "orden"}],  # an ordinary column, declared by the caller
    )
    got = table.to_pylist()
    assert [r["city"] for r in got] == ["Madrid", "madrid capital"]
    assert [r["orden"] for r in got] == [0, 2]


@iceberg
def test_contains_search_limit_counts_matches_not_scanned(tmp_path, monkeypatch):
    # 4 rows match "a"; limit=2 must return the FIRST TWO matches in the declared
    # order, proving the limit is applied AFTER the substring refine (not to the scan).
    rows = [
        {"orden": 0, "city": "alpha"},
        {"orden": 1, "city": "zzz"},
        {"orden": 2, "city": "beta"},
        {"orden": 3, "city": "gamma"},
        {"orden": 4, "city": "delta"},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    table, _snap = read_service._read_arrow(
        "datasets",
        "x",
        None,
        2,
        filters=[{"column": "city", "op": "contains", "value": "a"}],
        order_by=[{"column": "orden"}],
    )
    got = table.to_pylist()
    # alpha(0), beta(2), gamma(3), delta(4) contain "a"; zzz(1) does not → first 2
    assert [r["city"] for r in got] == ["alpha", "beta"]


# ── P·1 · the window is a property of the RESULT ──────────────────────────


def _plain(tmp_path, monkeypatch, cities):
    """A table with NO reserved identity column — the shape that used to be
    rejected outright for any ordered/paged read."""
    schema = pa.schema([("city", pa.string())])
    rows = [{"city": c} for c in cities]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows, schema=schema))


@iceberg
def test_paged_read_needs_no_identity_column(tmp_path, monkeypatch):
    """The keystone regression: before P·1 this raised
    "has no orden (not Fase-2 backfilled)". A window over a declared order is
    now just a query — the table carries nothing for it."""
    _plain(tmp_path, monkeypatch, ["d", "a", "c", "b"])
    table, _snap = read_service._read_arrow(
        "datasets", "x", None, 2, order_by=[{"column": "city"}]
    )
    assert [r["city"] for r in table.to_pylist()] == ["a", "b"]


@iceberg
def test_offset_walks_the_ordered_result(tmp_path, monkeypatch):
    _plain(tmp_path, monkeypatch, ["d", "a", "c", "b"])
    order = [{"column": "city"}]
    page1, _ = read_service._read_arrow("datasets", "x", None, 2, offset=0, order_by=order)
    page2, _ = read_service._read_arrow("datasets", "x", None, 2, offset=2, order_by=order)
    page3, _ = read_service._read_arrow("datasets", "x", None, 2, offset=4, order_by=order)
    assert [r["city"] for r in page1.to_pylist()] == ["a", "b"]
    assert [r["city"] for r in page2.to_pylist()] == ["c", "d"]
    assert page3.num_rows == 0  # short page ⇒ the caller stops


@iceberg
def test_order_by_desc_and_unknown_column_is_dropped(tmp_path, monkeypatch):
    _plain(tmp_path, monkeypatch, ["a", "b", "c"])
    table, _ = read_service._read_arrow(
        "datasets", "x", None, None, order_by=[{"column": "city", "desc": True}]
    )
    assert [r["city"] for r in table.to_pylist()] == ["c", "b", "a"]

    # A sort key the table doesn't have is ignored rather than blowing up — the
    # door derives orderBy from the schema, and a stale schema must not 500.
    table2, _ = read_service._read_arrow(
        "datasets", "x", None, None, order_by=[{"column": "orden"}]
    )
    assert table2.num_rows == 3


@iceberg
def test_read_reports_the_snapshot_it_served(tmp_path, monkeypatch):
    _plain(tmp_path, monkeypatch, ["a", "b"])
    _table, snap = read_service._read_arrow("datasets", "x", None, None)
    assert isinstance(snap, int)
    # Pinning that snapshot reads the same result back.
    pinned, snap2 = read_service._read_arrow(
        "datasets", "x", None, None, snapshot_id=snap
    )
    assert snap2 == snap
    assert pinned.num_rows == 2
