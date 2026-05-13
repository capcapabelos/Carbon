# _ml/http.py — HTTP layer for node.ml
# Reuses _client.py. Do NOT reinvent.
from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from node._client import client as _client
from node._ml.errors import translate_error


_SDK_VERSION = "v0.7.0"


def _get_actor() -> str:
    return os.environ.get("NODE_ACTOR", os.environ.get("NODE_USER_SUB", "sdk"))


def _get_idempotency_key() -> str:
    return str(uuid.uuid4())


def _inject_external_source(metadata: Optional[dict[str, Any]]) -> dict[str, Any]:
    """Merge external_source metadata without overriding user-provided fields."""
    meta = dict(metadata) if metadata else {}
    source = meta.setdefault("external_source", {})
    source.setdefault("source", "sdk")
    source.setdefault("sdk_version", _SDK_VERSION)
    source.setdefault("actor", _get_actor())
    source["timestamp"] = datetime.now(timezone.utc).isoformat()
    return meta


def request(
    method: str,
    path: str,
    *,
    params: Optional[dict[str, Any]] = None,
    json: Optional[Any] = None,
    idempotent: bool = False,
    idempotency_key: Optional[str] = None,
) -> Any:
    """Make an ML API request.

    - Injects Authorization (already done by _client).
    - Injects Idempotency-Key when idempotent=True.
    - Translates server error codes into node.ml exceptions.
    """
    headers: dict[str, str] = {}
    if idempotent or idempotency_key:
        headers["Idempotency-Key"] = idempotency_key or _get_idempotency_key()

    try:
        return _client.request(method, path, params=params, json=json, headers=headers or None)
    except Exception as exc:
        body = getattr(exc, "body", None)
        if body and isinstance(body, dict):
            code = body.get("error", "")
            msg = body.get("message", str(exc))
            raise translate_error(code, msg) from exc
        raise


def request_multipart(
    path: str,
    *,
    fields: dict[str, str],
    files: dict[str, tuple[str, bytes, str]],
    idempotency_key: Optional[str] = None,
) -> Any:
    """POST multipart/form-data. Used exclusively for artifact upload.

    Injects Idempotency-Key header. No Content-Type override — httpx sets
    the multipart boundary automatically.
    """
    headers: dict[str, str] = {
        "Idempotency-Key": idempotency_key or _get_idempotency_key(),
    }
    try:
        return _client.request_multipart(path, fields=fields, files=files, headers=headers)
    except Exception as exc:
        body = getattr(exc, "body", None)
        if body and isinstance(body, dict):
            code = body.get("error", "")
            msg = body.get("message", str(exc))
            raise translate_error(code, msg) from exc
        raise
