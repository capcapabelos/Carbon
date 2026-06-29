"""Read-side decode codec (Stage 0b · P1) — the inverse of types.coerce_value.

Stage 0a wrote the 12 complex/semantic BASE_TYPES as Iceberg JSON strings
(lib/types/iceberg-types.ts). This decodes them back for in-process Python
consumers (training, materialize-from-Iceberg in later phases), driven by the
BASE_TYPE from datasets.schema — NOT the lossy Iceberg type. Permissive: a
malformed / plain-pointer string decodes to itself, never raises (mirrors
coerce_value's NULL-on-unparseable posture).

Lives here rather than in types.py because, unlike coerce_value (a mechanical
Iceberg-token → value map), decoding is DOMAIN-aware: only the original BASE_TYPE
distinguishes a real String from a flattened Object. Mirrors
lib/types/iceberg-decode.ts.

NOTE: this expects CANONICAL BASE_TYPEs in `base_type` (the names datasets.schema
normally uses). Unlike the TS side, it does not run normalizeDbType, so a column
typed with a raw SQL alias (e.g. 'jsonb') that resolves to a complex type would
NOT be decoded here — it passes through as the stored string (safe, never wrong,
just un-decoded). In-process consumers should pass canonical schema.
"""

from __future__ import annotations

import json
from typing import Any

# The 12 complex/semantic BASE_TYPES serialized to Iceberg `string` in Stage 0a.
# MUST mirror JSON_ENCODED_BASE_TYPES in lib/types/iceberg-types.ts.
JSON_ENCODED_BASE_TYPES: frozenset[str] = frozenset(
    {
        "Object",
        "Map",
        "Array",
        "Vector",
        "TimeSeries",
        "GeoPoint",
        "Geohash",
        "Geometry",
        "Geoshape",
        "Attachment",
        "Media",
        "MediaReference",
    }
)


def decode_value(raw: Any, base_type: str) -> Any:
    """Decode one Iceberg cell back to its logical value given the column's
    BASE_TYPE. Complex types → json.loads (permissive); everything else (and any
    non-string value) → identity."""
    if raw is None:
        return None
    if base_type in JSON_ENCODED_BASE_TYPES and isinstance(raw, str):
        try:
            return json.loads(raw)
        except (ValueError, TypeError):
            return raw  # pointer / plain string / dirty 0a write — never raise
    return raw


def decode_row(row: dict[str, Any], schema: list[dict[str, Any]]) -> dict[str, Any]:
    """Decode a whole Iceberg row against datasets.schema. Tolerates schema/data
    skew: column-in-schema-absent-in-row is skipped; column-in-row-absent-from-
    schema passes through untouched."""
    out = dict(row)
    for col in schema:
        name = col.get("name")
        if name is None or name not in out:
            continue
        out[name] = decode_value(out[name], col.get("type", ""))
    return out
