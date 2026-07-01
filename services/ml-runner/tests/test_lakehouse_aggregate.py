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


def _catalog_with_rows(tmp_path, rows):
    """Scratch SqlCatalog holding datasets.ds_x with (__row_index, city)."""
    schema = pa.schema([("__row_index", pa.int64()), ("city", pa.string())])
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
        {"__row_index": 0, "city": "Madrid"},
        {"__row_index": 1, "city": "Madrid"},
        {"__row_index": 2, "city": "Oviedo"},
        {"__row_index": 3, "city": "Madrid"},
        {"__row_index": 4, "city": None},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    out = read_service._aggregate_distinct_values("datasets", "x", "city", None, 10)
    assert out == [
        {"value": "Madrid", "count": 3},
        {"value": "Oviedo", "count": 1},
    ]


@iceberg
def test_aggregate_limit_and_value_tiebreak(tmp_path, monkeypatch):
    rows = [{"__row_index": i, "city": c} for i, c in enumerate(["b", "a", "c"])]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    out = read_service._aggregate_distinct_values("datasets", "x", "city", None, 2)
    # all count 1 → stable value-asc tie-break, then top-2
    assert out == [{"value": "a", "count": 1}, {"value": "b", "count": 1}]


@iceberg
def test_aggregate_contains_narrows_case_insensitive(tmp_path, monkeypatch):
    rows = [
        {"__row_index": i, "city": c}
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
        monkeypatch, _catalog_with_rows(tmp_path, [{"__row_index": 0, "city": "X"}])
    )
    with pytest.raises(ValueError, match="has no column"):
        read_service._aggregate_distinct_values("datasets", "x", "nope", None, 10)


@iceberg
def test_contains_search_orders_by_row_index_and_limits(tmp_path, monkeypatch):
    rows = [
        {"__row_index": 0, "city": "Madrid"},
        {"__row_index": 1, "city": "Barcelona"},
        {"__row_index": 2, "city": "madrid capital"},
        {"__row_index": 3, "city": "Valladolid"},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    table = read_service._read_arrow(
        "datasets",
        "x",
        None,
        10,
        filters=[{"column": "city", "op": "contains", "value": "mad"}],
        after_row_index=-1,  # keyset from start → ordered path
    )
    got = table.to_pylist()
    assert [r["city"] for r in got] == ["Madrid", "madrid capital"]
    assert [r["__row_index"] for r in got] == [0, 2]


@iceberg
def test_contains_search_limit_counts_matches_not_scanned(tmp_path, monkeypatch):
    # 4 rows match "a"; limit=2 must return the FIRST TWO matches by row_index,
    # proving the limit is applied AFTER the substring refine (not to the scan).
    rows = [
        {"__row_index": 0, "city": "alpha"},
        {"__row_index": 1, "city": "zzz"},
        {"__row_index": 2, "city": "beta"},
        {"__row_index": 3, "city": "gamma"},
        {"__row_index": 4, "city": "delta"},
    ]
    _use_scratch(monkeypatch, _catalog_with_rows(tmp_path, rows))
    table = read_service._read_arrow(
        "datasets",
        "x",
        None,
        2,
        filters=[{"column": "city", "op": "contains", "value": "a"}],
        after_row_index=-1,
    )
    got = table.to_pylist()
    # alpha(0), beta(2), gamma(3), delta(4) contain "a"; zzz(1) does not → first 2
    assert [r["city"] for r in got] == ["alpha", "beta"]
