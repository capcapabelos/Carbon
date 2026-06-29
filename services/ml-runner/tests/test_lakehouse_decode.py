"""Round-trip codec test (Stage 0b · P1): coerce_value (write) ↔ decode_value (read).

The decode-only assertions run anywhere (decode.py is pure-stdlib). The
coerce_value round-trip is skipped where pyarrow is unavailable (local Python
without the ML wheels) and runs in CI on python:3.12.
"""

from __future__ import annotations

import json
from datetime import datetime

import pytest

from app.lakehouse.decode import JSON_ENCODED_BASE_TYPES, decode_row, decode_value

try:
    from app.lakehouse.types import coerce_value  # imports pyarrow

    _HAVE_PYARROW = True
except Exception:  # noqa: BLE001 — pyarrow not built locally
    _HAVE_PYARROW = False


COMPLEX_SAMPLES: dict[str, object] = {
    "Object": {"a": 1, "nested": {"b": [1, 2, 3]}},
    "Map": {"k1": "v1", "k2": "v2"},
    "Array": [1, 2, 3, "four"],
    "Vector": [0.1, 0.2, 0.3],
    "TimeSeries": [{"t": "2026-01-01", "v": 1.5}],
    "GeoPoint": {"lat": 40.4, "lon": -3.7},
    "Geohash": {"hash": "ezjmgtwm"},
    "Geometry": {"type": "Point", "coordinates": [1, 2]},
    "Geoshape": {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1]]]},
    "Attachment": {"id": "att_1", "url": "https://x/y"},
    "Media": {"id": "m_1", "mime": "image/png"},
    "MediaReference": {"ref": "m_1"},
}


def test_complex_set_has_twelve() -> None:
    assert len(JSON_ENCODED_BASE_TYPES) == 12
    assert set(COMPLEX_SAMPLES) == set(JSON_ENCODED_BASE_TYPES)


@pytest.mark.parametrize(("base_type", "value"), list(COMPLEX_SAMPLES.items()))
def test_decode_of_jsonstring_complex(base_type: str, value: object) -> None:
    # decode(json.dumps(x)) == x — the write side serializes complex via JSON.
    assert decode_value(json.dumps(value), base_type) == value


def test_primitives_are_identity() -> None:
    assert decode_value(5, "Integer") == 5
    assert decode_value(3.14, "Double") == 3.14
    assert decode_value(True, "Boolean") is True
    assert decode_value("hello", "String") == "hello"


def test_permissive_on_plain_pointer_string() -> None:
    assert decode_value("https://cdn/x.png", "Media") == "https://cdn/x.png"
    assert decode_value("not json {", "Object") == "not json {"


def test_none_passthrough() -> None:
    assert decode_value(None, "Object") is None


def test_decode_row_skew_tolerance() -> None:
    schema = [
        {"name": "a", "type": "Object"},
        {"name": "tags", "type": "Array"},
        {"name": "missing", "type": "Array"},
    ]
    row = {"a": '{"x":1}', "tags": '["p","q"]', "n": 5, "extra": "untouched"}
    out = decode_row(row, schema)
    assert out["a"] == {"x": 1}
    assert out["tags"] == ["p", "q"]
    assert out["n"] == 5  # primitive in row, absent from schema → untouched
    assert out["extra"] == "untouched"
    assert "missing" not in out


@pytest.mark.skipif(not _HAVE_PYARROW, reason="pyarrow not available locally")
@pytest.mark.parametrize(("base_type", "value"), list(COMPLEX_SAMPLES.items()))
def test_roundtrip_against_coerce_value(base_type: str, value: object) -> None:
    # The real write encoder is coerce_value(value, 'string') → JSON string.
    encoded = coerce_value(value, "string")
    assert isinstance(encoded, str)
    assert decode_value(encoded, base_type) == value  # decode(coerce(x)) == x


@pytest.mark.skipif(not _HAVE_PYARROW, reason="pyarrow not available locally")
def test_timestamp_decode_is_identity_on_coerced() -> None:
    dt = coerce_value("2026-01-01T00:00:00Z", "timestamptz")
    assert isinstance(dt, datetime)
    assert decode_value(dt, "Timestamp") == dt  # primitives pass through unchanged
