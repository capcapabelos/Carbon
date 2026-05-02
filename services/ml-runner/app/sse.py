"""Server-Sent Events helpers.

The materialize / train endpoints stream their progress as SSE so the
Node bridge can react in real time. The wire format is the standard:

.. code-block:: text

    event: progress
    data: {"phase":"stream","rows_read":100000}

    event: done
    data: {"snapshot_id":"...","row_count":1000000,...}

We always emit named events (every block has an ``event:`` line). The
data payload is JSON, single-line — never pretty-printed — to avoid
parser ambiguity.
"""

from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel


def format_event(name: str, data: BaseModel | dict[str, Any] | None = None) -> bytes:
    """Encode a single SSE event as bytes ready for the wire.

    Always returns a complete event block terminated by a blank line,
    so each call is a self-contained, parser-friendly chunk.

    :param name: SSE event name (e.g. ``"progress"``, ``"done"``).
    :param data: payload — Pydantic model (preferred), dict, or None.
        ``None`` is encoded as ``null``.
    """
    if isinstance(data, BaseModel):
        payload = data.model_dump_json()
    elif data is None:
        payload = "null"
    else:
        payload = json.dumps(data, separators=(",", ":"), default=str)

    return f"event: {name}\ndata: {payload}\n\n".encode("utf-8")


SSE_HEADERS: dict[str, str] = {
    # Browsers and proxies must not cache event streams.
    "Cache-Control": "no-cache",
    # nginx in front of us would buffer otherwise — kills real-time UX.
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}
