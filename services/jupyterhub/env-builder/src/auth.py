"""HMAC signature verification for inbound /jobs requests.

The Hub computes
    sig = hmac.sha256(shared_secret, raw_body).hexdigest()
and sends it as `X-Node-Signature: <sig>`. We recompute the same
hash over the bytes we received and reject mismatches with 401.

Why HMAC over JWT here:
  · The shared secret never leaves the Railway internal network
    (Hub <-> env-builder, both in the same project).
  · The Hub is the only legitimate caller; we don't need user-
    level identity on the env-builder side. The bearer-of-secret
    is "the Hub" full stop.
  · HMAC is also constant-time-comparable trivially via hmac.compare_digest.
"""

from __future__ import annotations

import hashlib
import hmac

from fastapi import Header, HTTPException, Request, status

from .config import get_config


SIGNATURE_HEADER = "x-node-signature"


def compute_signature(secret: str, body: bytes) -> str:
    """Return the hex-encoded HMAC-SHA256 of `body` keyed by `secret`."""
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


async def verify_request_signature(
    request: Request,
    x_node_signature: str | None = Header(default=None),
) -> bytes:
    """FastAPI dependency: read the body once, verify signature,
    return the raw bytes so the route handler can re-parse them as
    Pydantic. Calling .body() twice on a Request is a no-op after
    the first read in Starlette, so route handlers can rely on
    Pydantic auto-parsing the same payload — but we hand back the
    bytes so they don't have to re-read."""

    if not x_node_signature:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing X-Node-Signature header",
        )

    body = await request.body()
    expected = compute_signature(get_config().hub_shared_secret, body)
    if not hmac.compare_digest(expected, x_node_signature):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="signature mismatch",
        )
    return body
