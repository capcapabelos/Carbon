# _ml/http.py — Shared HTTP helpers for the ml subpackage
from __future__ import annotations

import os
import uuid
from typing import Any

from node._ml.errors import translate_error, NodeMLError
from node._client import client


def _inject_external_source(metadata: dict[str, Any] | None) -> dict[str, Any]:
    """Attach external source tracking metadata to every request."""
    meta = dict(metadata or {})
    meta["_node_sdk_source"] = "jupyter"
    meta["_node_sdk_version"] = "0.10.0"
    return meta


def _get_actor() -> str:
    return os.environ.get("NODE_ACTOR", "sdk")


def _get_idempotency_key() -> str:
    return str(uuid.uuid4())


def request(
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    json: dict[str, Any] | None = None,
    idempotent: bool = False,
    idempotency_key: str | None = None,
) -> Any:
    """Send an ML SDK request through the shared _client http layer."""
    headers: dict[str, str] = {}
    if idempotent:
        headers["Idempotency-Key"] = idempotency_key or _get_idempotency_key()

    return _request_with_error(method, path, params=params, json=json, headers=headers)


def request_multipart(
    method: str,
    path: str,
    *,
    fields: dict[str, str],
    files: dict[str, Any],
    idempotent: bool = False,
    idempotency_key: str | None = None,
) -> Any:
    """Send a multipart upload request through the shared _client layer."""
    headers: dict[str, str] = {}
    if idempotent:
        headers["Idempotency-Key"] = idempotency_key or _get_idempotency_key()

    return _request_multipart_with_error(method, path, fields=fields, files=files, headers=headers)


def _request_with_error(*args: Any, **kwargs: Any) -> Any:
    """Wrap _client.request with error translation."""
    try:
        return client.request(*args, **kwargs)
    except NodeMLError:
        raise
    except Exception as exc:
        err_args = getattr(exc, "args", ())
        if err_args and isinstance(err_args[0], dict) and "error" in err_args[0]:
            body = err_args[0]
            raise translate_error(
                body["error"],
                body.get("message", ""),
                request_id=body.get("requestId"),
            ) from exc
        raise


def _request_multipart_with_error(*args: Any, **kwargs: Any) -> Any:
    """Wrap _client.request_multipart with error translation."""
    try:
        return client.request_multipart(*args, **kwargs)
    except NodeMLError:
        raise
    except Exception as exc:
        err_args = getattr(exc, "args", ())
        if err_args and isinstance(err_args[0], dict) and "error" in err_args[0]:
            body = err_args[0]
            raise translate_error(
                body["error"],
                body.get("message", ""),
                request_id=body.get("requestId"),
            ) from exc
        raise
