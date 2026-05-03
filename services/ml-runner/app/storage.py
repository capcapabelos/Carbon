"""Storage transfer primitives for the ml-runner.

The Node side mints Supabase Storage signed URLs (one-shot, ~2h TTL)
and hands them to this service in request bodies. We never hold
Supabase credentials directly; we just PUT/GET bytes against whatever
URL we're given.

Two streaming primitives:

  * :func:`upload_file_to_signed_url`   — disk → signed PUT (training)
  * :func:`download_file_from_signed_url` — signed GET → disk (serving)

Both stream in chunks so a 1GB file never lands in RAM. Progress
callbacks fire after each chunk so the SSE layer can flush events in
real time.

Errors are mapped to typed hierarchies so callers can branch without
parsing strings:

Upload-only:
  * :class:`SignedUrlExpired`  — 401/403 from Supabase Storage
  * :class:`PayloadTooLarge`   — 413
  * :class:`UploadTimeout`     — request exceeded ``timeout_seconds``
  * :class:`UploadNetworkError`— DNS/TCP/TLS failure
  * :class:`RemoteRejected`    — any other 4xx/5xx

Download-only (PR6.2):
  * :class:`SignedDownloadUrlExpired` — 401/403
  * :class:`DownloadTimeout`          — request exceeded timeout
  * :class:`DownloadNetworkError`     — DNS/TCP/TLS failure
  * :class:`DownloadRejected`         — any other 4xx/5xx
  * :class:`DownloadIntegrityError`   — sha256 mismatch with expected_sha256
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import AsyncIterator, Awaitable, Callable

import httpx

logger = logging.getLogger(__name__)

# 4 MB chunk balances syscall overhead vs progress granularity. At 1 GB
# files we get ~256 progress callbacks, which is plenty for SSE without
# spamming. Tune via ``chunk_size`` per call if needed.
DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024

# 30 minutes is generous for the largest cases we plan to support
# (10M-row Parquet at modest connectivity). PR4.2.5 caps end-to-end
# materialization at 60 min, so this leaves room for the rest.
DEFAULT_TIMEOUT_SECONDS = 30 * 60

ProgressCallback = Callable[[int, int], Awaitable[None]]
"""``async (bytes_uploaded_so_far, total_bytes) -> None``."""


# ──────────────────────────────────────────────────────────────────
# Errors
# ──────────────────────────────────────────────────────────────────


class StorageUploadError(Exception):
    """Base for every upload failure mode."""


class SignedUrlExpired(StorageUploadError):
    """The signed URL was rejected (401/403). The caller should treat
    this as recoverable: PR4.4 will mint a fresh URL and retry."""


class PayloadTooLarge(StorageUploadError):
    """The remote refused the body (413). Indicates the bucket
    file_size_limit was exceeded — escalate, don't retry."""


class UploadTimeout(StorageUploadError):
    """The request exceeded ``timeout_seconds``."""


class UploadNetworkError(StorageUploadError):
    """DNS, TCP or TLS failure before/during the request."""


class RemoteRejected(StorageUploadError):
    """Any other 4xx/5xx the remote returned."""


class StorageDownloadError(Exception):
    """Base for every download failure mode (PR6.2)."""


class SignedDownloadUrlExpired(StorageDownloadError):
    """The signed download URL was rejected (401/403). The caller
    should mint a fresh one and retry."""


class DownloadTimeout(StorageDownloadError):
    """The request exceeded ``timeout_seconds``."""


class DownloadNetworkError(StorageDownloadError):
    """DNS, TCP or TLS failure before/during the request."""


class DownloadRejected(StorageDownloadError):
    """Any other 4xx/5xx the remote returned."""


class DownloadIntegrityError(StorageDownloadError):
    """The downloaded file's sha256 didn't match ``expected_sha256``.
    Indicates corruption mid-flight or registry/storage drift."""


# ──────────────────────────────────────────────────────────────────
# Result type
# ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class UploadResult:
    bytes_uploaded: int
    sha256: str
    duration_ms: int


@dataclass(frozen=True)
class DownloadResult:
    bytes_downloaded: int
    sha256: str
    duration_ms: int


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


async def upload_file_to_signed_url(
    local_path: Path,
    signed_url: str,
    *,
    content_type: str = "application/octet-stream",
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    on_progress: ProgressCallback | None = None,
    client: httpx.AsyncClient | None = None,
) -> UploadResult:
    """PUT a local file to a one-shot signed upload URL.

    Streams the body so memory usage is bounded by ``chunk_size``,
    regardless of file size. SHA-256 is computed during the read.

    :param client: optional pre-configured httpx client. Tests inject
        a client with :class:`httpx.MockTransport` here. Production
        callers leave it ``None`` so we own the lifecycle.
    """
    if not local_path.exists():
        raise FileNotFoundError(f"upload: source file does not exist: {local_path}")

    file_size = local_path.stat().st_size
    if file_size == 0:
        raise ValueError(f"upload: source file is empty: {local_path}")

    headers = {
        "Content-Type": content_type,
        "Content-Length": str(file_size),
    }

    sha = hashlib.sha256()
    bytes_sent = 0
    started = time.monotonic()

    async def stream_chunks() -> AsyncIterator[bytes]:
        nonlocal bytes_sent
        # Sync file I/O off the event loop via a thread executor.
        # Keeps the loop responsive while a chunk is read from disk.
        with local_path.open("rb") as f:
            while True:
                chunk = await asyncio.to_thread(f.read, chunk_size)
                if not chunk:
                    break
                sha.update(chunk)
                bytes_sent += len(chunk)
                if on_progress is not None:
                    await on_progress(bytes_sent, file_size)
                yield chunk

    owns_client = client is None
    actual_client = client or httpx.AsyncClient(timeout=timeout_seconds)

    try:
        try:
            response = await actual_client.put(
                signed_url,
                content=stream_chunks(),
                headers=headers,
            )
        except httpx.TimeoutException as err:
            raise UploadTimeout(f"upload timed out after {timeout_seconds}s: {err}") from err
        except httpx.NetworkError as err:
            raise UploadNetworkError(f"network error during upload: {err}") from err
    finally:
        if owns_client:
            await actual_client.aclose()

    _raise_for_status(response, file_size)

    duration_ms = int((time.monotonic() - started) * 1000)
    logger.info(
        "upload completed",
        extra={
            "url": _redact_signed_url(signed_url),
            "bytes": bytes_sent,
            "duration_ms": duration_ms,
            "status": response.status_code,
        },
    )

    return UploadResult(
        bytes_uploaded=bytes_sent,
        sha256=sha.hexdigest(),
        duration_ms=duration_ms,
    )


# ──────────────────────────────────────────────────────────────────
# Download — signed GET → disk, streaming + sha256
# ──────────────────────────────────────────────────────────────────


async def download_file_from_signed_url(
    signed_url: str,
    target_path: Path,
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    on_progress: ProgressCallback | None = None,
    expected_sha256: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> DownloadResult:
    """GET bytes from a signed URL and write them to disk.

    Streams the response body so memory usage is bounded by ``chunk_size``,
    regardless of file size. SHA-256 is computed during the read; when
    ``expected_sha256`` is supplied, mismatch raises
    :class:`DownloadIntegrityError` AFTER the file has been removed.

    The serving model cache (PR6.3) uses this with the registry
    artifact's ``hash`` to fail fast on storage drift.

    :param client: optional pre-configured httpx client. Tests inject
        a client with :class:`httpx.MockTransport` here.
    """
    target_path.parent.mkdir(parents=True, exist_ok=True)

    sha = hashlib.sha256()
    bytes_received = 0
    started = time.monotonic()

    owns_client = client is None
    actual_client = client or httpx.AsyncClient(timeout=timeout_seconds)

    try:
        try:
            async with actual_client.stream("GET", signed_url) as response:
                _raise_for_download_status(response)

                # Content-Length is informational; some signed URLs omit it.
                total_hint = int(response.headers.get("Content-Length", 0)) or None

                with target_path.open("wb") as out:
                    async for chunk in response.aiter_bytes(chunk_size=chunk_size):
                        if not chunk:
                            continue
                        out.write(chunk)
                        sha.update(chunk)
                        bytes_received += len(chunk)
                        if on_progress is not None:
                            await on_progress(bytes_received, total_hint or bytes_received)
        except httpx.TimeoutException as err:
            _safe_unlink(target_path)
            raise DownloadTimeout(
                f"download timed out after {timeout_seconds}s: {err}",
            ) from err
        except httpx.NetworkError as err:
            _safe_unlink(target_path)
            raise DownloadNetworkError(f"network error during download: {err}") from err
    finally:
        if owns_client:
            await actual_client.aclose()

    digest = sha.hexdigest()
    if expected_sha256 is not None and digest != expected_sha256:
        _safe_unlink(target_path)
        raise DownloadIntegrityError(
            f"sha256 mismatch: got {digest}, expected {expected_sha256}",
        )

    duration_ms = int((time.monotonic() - started) * 1000)
    logger.info(
        "download completed",
        extra={
            "url": _redact_signed_url(signed_url),
            "bytes": bytes_received,
            "duration_ms": duration_ms,
            "target": str(target_path),
        },
    )

    return DownloadResult(
        bytes_downloaded=bytes_received,
        sha256=digest,
        duration_ms=duration_ms,
    )


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _raise_for_status(response: httpx.Response, file_size: int) -> None:
    code = response.status_code
    if code < 400:
        return

    body_preview = response.text[:200] if response.content else ""
    if code in (401, 403):
        raise SignedUrlExpired(
            f"signed URL rejected with {code}; mint a fresh one and retry. body={body_preview!r}",
        )
    if code == 413:
        raise PayloadTooLarge(
            f"remote refused {file_size}-byte body (413). Check bucket file_size_limit.",
        )
    raise RemoteRejected(f"upload failed: HTTP {code}. body={body_preview!r}")


def _raise_for_download_status(response: httpx.Response) -> None:
    code = response.status_code
    if code < 400:
        return

    if code in (401, 403):
        raise SignedDownloadUrlExpired(
            f"signed download URL rejected with {code}; mint a fresh one and retry.",
        )
    raise DownloadRejected(f"download failed: HTTP {code}.")


def _safe_unlink(path: Path) -> None:
    """Best-effort cleanup. Used when a download fails partway and we
    don't want a half-written file to look like a complete artifact."""
    try:
        if path.exists():
            path.unlink()
    except OSError as err:
        logger.warning("failed to remove partial download", extra={"path": str(path), "err": str(err)})


def _redact_signed_url(url: str) -> str:
    """Strip the query string from a signed URL for logging — the token
    is sensitive and there's no value in leaking it to logs/Sentry."""
    if "?" in url:
        return url.split("?", 1)[0] + "?[redacted]"
    return url
