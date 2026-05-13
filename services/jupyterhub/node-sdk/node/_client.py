"""Shared HTTP client singleton for node SDK modules.

Delegates to transforms.py's internal HTTP layer so all auth,
session pooling, and error mapping logic lives in one place.
"""
from __future__ import annotations

import os
from typing import Any, Optional

from .transforms import (
    NodeNetworkError,
    _api_base,
    _build_request_headers,
    _get_http_session,
    _raise_for_status,
)

try:
    import httpx as _httpx
    _HAS_HTTPX = True
except ImportError:
    _HAS_HTTPX = False


class _NodeClient:
    """HTTP client singleton for node SDK.

    Reuses transforms.py infrastructure for auth, session pooling,
    and error mapping. Never duplicates HTTP logic.
    """

    @property
    def actor(self) -> str:
        return os.environ.get("NODE_ACTOR", "sdk")

    def request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[dict[str, Any]] = None,
        json: Optional[Any] = None,
    ) -> Any:
        if not _HAS_HTTPX:
            raise RuntimeError(
                "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
            )

        url = f"{_api_base()}{path}"
        headers, request_id = _build_request_headers()

        try:
            http = _get_http_session()
            r = http.request(method, url, params=params, json=json, headers=headers)
        except _httpx.HTTPError as exc:
            raise NodeNetworkError(
                f"{method} {path} failed: {exc}",
                request_id=request_id,
            ) from exc

        try:
            body = r.json()
        except ValueError:
            body = {"message": r.text}

        if r.status_code != 200:
            _raise_for_status(method, path, r.status_code, body, request_id)

        return body


client = _NodeClient()
