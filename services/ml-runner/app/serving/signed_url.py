"""Signed-URL minting via Supabase Storage REST API.

The ml-runner intentionally held no Supabase credentials through M1–M3
because every endpoint received a pre-minted signed URL from the Node
bridge.  M4 changes this: the Python :class:`AliasResolver` resolves
the artifact URI from the registry directly, so the runner must be able
to produce its own short-lived download URL for cache-miss fetches.

This module is deliberately thin and isolated so the trust-boundary
expansion is auditable in a single file.  Only one external call shape
is ever made: a POST to Supabase Storage's ``/object/sign`` endpoint.

Usage::

    url = await mint_signed_download_url(
        supabase_url="https://<project>.supabase.co",
        service_key="eyJ...",
        bucket="ml-models",
        object_path="workspaces/abc/models/xyz/v3/model.joblib",
        ttl_seconds=300,
    )
"""

from __future__ import annotations

import logging

import httpx

logger = logging.getLogger(__name__)

# The signed URL is used for a single streaming download; 10 minutes
# is long enough for large models on slow links without becoming a
# significant revocation risk.
_DEFAULT_TTL_SECONDS = 600

# Hard timeout for the signing API call itself (not the download).
_SIGN_REQUEST_TIMEOUT_S = 10.0


class SignedUrlError(Exception):
    """Raised when the Supabase Storage signing API returns a non-2xx response."""

    def __init__(self, status: int, body: str) -> None:
        super().__init__(f"Storage sign API returned {status}: {body}")
        self.status = status
        self.body = body


async def mint_signed_download_url(
    supabase_url: str,
    service_key: str,
    bucket: str,
    object_path: str,
    ttl_seconds: int = _DEFAULT_TTL_SECONDS,
) -> str:
    """Return a time-limited signed URL for *object_path* in *bucket*.

    Parameters
    ----------
    supabase_url:
        Project base URL, e.g. ``"https://xyzcompany.supabase.co"``.
        Trailing slash is stripped automatically.
    service_key:
        ``service_role`` JWT.  Only used in the Authorization header of
        this signing request — never logged or forwarded elsewhere.
    bucket:
        Storage bucket name, e.g. ``"ml-models"``.
    object_path:
        Path within the bucket, e.g.
        ``"workspaces/abc123/models/churn/v3/model.joblib"``.
        Leading slash is stripped if present.
    ttl_seconds:
        Lifetime of the returned signed URL in seconds.  Defaults to
        :data:`_DEFAULT_TTL_SECONDS` (600 s).

    Returns
    -------
    str
        The signed download URL, ready to pass to
        :class:`app.serving.model_cache.ModelCache`.

    Raises
    ------
    :class:`SignedUrlError`
        If Supabase returns a non-2xx HTTP response.
    :class:`httpx.HTTPError`
        On network-level failures (connection refused, timeout, etc.).
    """
    base = supabase_url.rstrip("/")
    path = object_path.lstrip("/")
    endpoint = f"{base}/storage/v1/object/sign/{bucket}/{path}"

    headers = {
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }
    payload = {"expiresIn": ttl_seconds}

    logger.debug(
        "minting signed download URL",
        extra={"bucket": bucket, "object_path": path, "ttl_seconds": ttl_seconds},
    )

    async with httpx.AsyncClient(timeout=_SIGN_REQUEST_TIMEOUT_S) as client:
        resp = await client.post(endpoint, headers=headers, json=payload)

    if not resp.is_success:
        raise SignedUrlError(resp.status_code, resp.text[:500])

    data = resp.json()

    # Supabase returns { signedURL: "/storage/v1/object/sign/..." }
    # The path is relative; prepend the base URL to get an absolute URL.
    signed_path: str = data.get("signedURL") or data.get("signed_url") or ""
    if not signed_path:
        raise SignedUrlError(resp.status_code, f"missing signedURL in response: {data}")

    if signed_path.startswith("http"):
        return signed_path
    return f"{base}{signed_path}"


__all__ = ["mint_signed_download_url", "SignedUrlError"]
