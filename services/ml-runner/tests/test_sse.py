"""Tests for app.sse helpers."""

from __future__ import annotations

import json

from app.schemas import MaterializeProgressEvent
from app.sse import SSE_HEADERS, format_event


def test_format_event_with_dict_payload() -> None:
    out = format_event("progress", {"phase": "stream", "rows_read": 42})
    text = out.decode("utf-8")
    lines = text.split("\n")

    assert lines[0] == "event: progress"
    assert lines[1].startswith("data: ")
    payload = json.loads(lines[1][len("data: "):])
    assert payload == {"phase": "stream", "rows_read": 42}
    # Block must end with a blank line per SSE spec.
    assert text.endswith("\n\n")


def test_format_event_with_pydantic_model_payload() -> None:
    event = MaterializeProgressEvent(phase="stream", rows_read=100)
    out = format_event("progress", event).decode("utf-8")

    assert "event: progress" in out
    payload = json.loads(out.split("\ndata: ", 1)[1].split("\n\n", 1)[0])
    assert payload["phase"] == "stream"
    assert payload["rows_read"] == 100


def test_format_event_with_none_payload() -> None:
    out = format_event("ping", None).decode("utf-8")
    assert "data: null" in out
    assert out.endswith("\n\n")


def test_format_event_payload_is_single_line_json() -> None:
    """SSE clients break if the data: line contains an embedded newline.
    The pretty-print must never sneak in."""
    out = format_event("done", {"a": 1, "b": [1, 2, 3], "c": {"nested": True}}).decode("utf-8")
    data_line = next(line for line in out.split("\n") if line.startswith("data: "))
    json.loads(data_line[len("data: "):])  # parses cleanly = single line


def test_sse_headers_disable_caching_and_buffering() -> None:
    assert SSE_HEADERS["Cache-Control"] == "no-cache"
    assert SSE_HEADERS["X-Accel-Buffering"] == "no"
