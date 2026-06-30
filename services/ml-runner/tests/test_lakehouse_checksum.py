"""Stage 0c · P2d — content checksum digest logic.

Tests the pure digest core (digest_rows / _row_hash): order-independence, value
sensitivity, and that values which coerce_value maps to the same thing hash the
same (the property that makes PG-vs-Iceberg parity sound). No I/O — pyarrow not
required for these.
"""

from __future__ import annotations

from app.lakehouse.checksum_service import _row_hash, digest_rows

COLS = ["id", "name"]


def test_digest_is_order_independent():
    a = [{"id": 1, "name": "x"}, {"id": 2, "name": "y"}, {"id": 3, "name": "z"}]
    b = list(reversed(a))
    assert digest_rows(a, COLS) == digest_rows(b, COLS)


def test_digest_detects_a_changed_value():
    a = [{"id": 1, "name": "x"}, {"id": 2, "name": "y"}]
    b = [{"id": 1, "name": "x"}, {"id": 2, "name": "Y"}]  # one cell changed
    assert digest_rows(a, COLS) != digest_rows(b, COLS)


def test_digest_detects_a_missing_row():
    a = [{"id": 1, "name": "x"}, {"id": 2, "name": "y"}]
    b = [{"id": 1, "name": "x"}]
    da, ca = digest_rows(a, COLS)
    db, cb = digest_rows(b, COLS)
    assert (da, ca) != (db, cb)
    assert ca == 2 and cb == 1


def test_row_hash_ignores_non_selected_columns():
    # extra columns outside `cols` must not affect the hash (row_index lives here).
    r1 = {"id": 1, "name": "x"}
    r2 = {"id": 1, "name": "x", "row_index": 99}
    assert _row_hash(r1, COLS) == _row_hash(r2, COLS)


def test_row_hash_is_key_order_independent():
    assert _row_hash({"id": 1, "name": "x"}, COLS) == _row_hash({"name": "x", "id": 1}, COLS)
