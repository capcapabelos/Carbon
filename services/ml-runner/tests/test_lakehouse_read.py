"""Stage 1 · Fase 2 WS3 — read endpoint predicate translation.

Pure unit tests for build_row_filter / _predicate: the JSON filter spec → PyIceberg
expression translation. The actual scan is mocked elsewhere; this pins the
translation contract. Skipped where pyiceberg isn't built locally.

P·1 removed the keyset cursor from the row_filter: pagination is a window of the
RESULT (offset/limit over a declared order), so nothing about it is a predicate on
a reserved column any more.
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

    from app.lakehouse.read_service import _predicate, build_row_filter

    _HAVE = True
except Exception:  # noqa: BLE001 — pyiceberg not built locally
    _HAVE = False

pytestmark = pytest.mark.skipif(not _HAVE, reason="pyiceberg not built locally")


def test_empty_filter_is_always_true():
    assert isinstance(build_row_filter(None), AlwaysTrue)
    assert isinstance(build_row_filter([]), AlwaysTrue)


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


def test_filters_compose_with_and():
    combo = build_row_filter(
        [
            {"column": "status", "op": "eq", "value": "active"},
            {"column": "age", "op": "gt", "value": 18},
        ]
    )
    assert isinstance(combo, And)
    assert isinstance(combo.right, GreaterThan)
    assert combo.right.term.name == "age"


def test_row_filter_carries_no_reserved_column():
    """P·1 · the row_filter is made of the CALLER's predicates and nothing else —
    no `__`-prefixed bound sneaks in from pagination."""
    expr = build_row_filter([{"column": "status", "op": "eq", "value": "active"}])
    assert isinstance(expr, EqualTo)
    assert not expr.term.name.startswith("__")
