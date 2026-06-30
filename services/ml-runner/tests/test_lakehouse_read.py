"""Stage 1 · Fase 2 WS3 — read endpoint predicate translation.

Pure unit tests for build_row_filter / _predicate: the JSON filter spec → PyIceberg
expression translation + the keyset cursor. The actual scan is mocked elsewhere;
this pins the translation contract. Skipped where pyiceberg isn't built locally.
"""

from __future__ import annotations

import pytest

try:
    from pyiceberg.expressions import (
        And,
        AlwaysTrue,
        EqualTo,
        GreaterThan,
        In,
        IsNull,
        NotNull,
        StartsWith,
    )

    from app.lakehouse.read_service import ROW_INDEX_COL, _predicate, build_row_filter

    _HAVE = True
except Exception:  # noqa: BLE001 — pyiceberg not built locally
    _HAVE = False

pytestmark = pytest.mark.skipif(not _HAVE, reason="pyiceberg not built locally")


def test_empty_filter_is_always_true():
    assert isinstance(build_row_filter(None, None), AlwaysTrue)
    assert isinstance(build_row_filter([], None), AlwaysTrue)


def test_each_op_maps_to_expression():
    assert isinstance(_predicate({"column": "c", "op": "eq", "value": 1}), EqualTo)
    assert isinstance(_predicate({"column": "c", "op": "gt", "value": 1}), GreaterThan)
    assert isinstance(_predicate({"column": "c", "op": "in", "value": [1, 2]}), In)
    assert isinstance(_predicate({"column": "c", "op": "is_null"}), IsNull)
    assert isinstance(_predicate({"column": "c", "op": "not_null"}), NotNull)
    assert isinstance(_predicate({"column": "c", "op": "starts_with", "value": "x"}), StartsWith)


def test_unsupported_op_raises():
    with pytest.raises(ValueError, match="unsupported filter op"):
        _predicate({"column": "c", "op": "regex", "value": ".*"})


def test_keyset_cursor_adds_row_index_predicate():
    # cursor alone → GreaterThan(__row_index, cursor)
    expr = build_row_filter(None, 42)
    assert isinstance(expr, GreaterThan)
    assert expr.term.name == ROW_INDEX_COL

    # filters + cursor → AND composition (the keyset bound is on the right)
    combo = build_row_filter([{"column": "status", "op": "eq", "value": "active"}], 42)
    assert isinstance(combo, And)
    assert isinstance(combo.right, GreaterThan)
    assert combo.right.term.name == ROW_INDEX_COL
