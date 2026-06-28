"""Iceberg type → PyArrow mapping + value coercion (the MECHANICAL layer).

This is the Iceberg spec mapping — it does NOT drift and carries no knowledge
of the platform's BASE_TYPES. The DOMAIN mapping (BASE_TYPE → Iceberg type)
lives in TypeScript (lib/types/iceberg-types.ts); the Node worker resolves it
and passes us already-resolved Iceberg field types. We just turn those into
Arrow and coerce JSONB values into them.

Iceberg primitive tokens handled: string, uuid, boolean, int, long, float,
double, decimal(P,S), date, time, timestamp, timestamptz, binary.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

import pyarrow as pa

_DECIMAL_RE = re.compile(r"decimal\((\d+),\s*(\d+)\)")


def arrow_type_for_iceberg(itype: str) -> pa.DataType:
    """PyArrow type for an Iceberg primitive token."""
    t = itype.strip().lower()
    if t in ("string", "uuid"):
        return pa.string()
    if t == "boolean":
        return pa.bool_()
    if t == "int":
        return pa.int32()
    if t == "long":
        return pa.int64()
    if t == "float":
        return pa.float32()
    if t == "double":
        return pa.float64()
    if t == "date":
        return pa.date32()
    if t == "time":
        return pa.time64("us")
    if t == "timestamp":
        return pa.timestamp("us")
    if t == "timestamptz":
        return pa.timestamp("us", tz="UTC")
    if t == "binary":
        return pa.large_binary()
    m = _DECIMAL_RE.fullmatch(t)
    if m:
        return pa.decimal128(int(m.group(1)), int(m.group(2)))
    if t.startswith("decimal"):
        return pa.decimal128(38, 9)
    return pa.string()


# ── value coercion ────────────────────────────────────────────────────


def _parse_timestamp(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, (int, float)):
        secs = value / 1000.0 if value > 1e11 else float(value)
        dt = datetime.fromtimestamp(secs, tz=timezone.utc)
    elif isinstance(value, str):
        s = value.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(s)
        except ValueError:
            return None
    else:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _parse_date(value: Any) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    ts = _parse_timestamp(value)
    return ts.date() if ts else None


def _parse_time(value: Any) -> time | None:
    if isinstance(value, time):
        return value
    if isinstance(value, str):
        try:
            return time.fromisoformat(value.strip())
        except ValueError:
            return None
    ts = _parse_timestamp(value)
    return ts.timetz() if ts else None


def coerce_value(value: Any, itype: str) -> Any:
    """Best-effort coercion of a JSONB value into the Iceberg type.

    Permissive (matches the platform's dirty-data tolerance): unparseable
    values become NULL rather than raising.
    """
    if value is None:
        return None
    t = itype.strip().lower()

    if t in ("string", "uuid"):
        if isinstance(value, str):
            return value
        if isinstance(value, (dict, list)):
            return json.dumps(value, default=str)
        return str(value)

    if t == "boolean":
        if isinstance(value, bool):
            return value
        s = str(value).strip().lower()
        if s in ("true", "1", "yes", "y", "t"):
            return True
        if s in ("false", "0", "no", "n", "f"):
            return False
        return None

    if t in ("int", "long"):
        try:
            return int(value)
        except (TypeError, ValueError):
            try:
                return int(float(value))
            except (TypeError, ValueError):
                return None

    if t in ("float", "double"):
        try:
            return float(value)
        except (TypeError, ValueError):
            return None

    if t.startswith("decimal"):
        try:
            return Decimal(str(value))
        except (InvalidOperation, ValueError):
            return None

    if t == "date":
        return _parse_date(value)
    if t == "time":
        return _parse_time(value)
    if t in ("timestamp", "timestamptz"):
        ts = _parse_timestamp(value)
        if ts is None:
            return None
        return ts.replace(tzinfo=None) if t == "timestamp" else ts

    if t == "binary":
        if isinstance(value, (bytes, bytearray)):
            return bytes(value)
        if isinstance(value, str):
            return value.encode("utf-8")
        return None

    # fallback → string
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str)
    return str(value)
