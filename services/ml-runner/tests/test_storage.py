"""Tests for app.storage.upload_file_to_signed_url.

All tests use ``httpx.MockTransport`` to intercept PUT requests in
memory — no real Supabase Storage involved. Production code path is
identical; only the transport differs.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import httpx
import pytest

from app.storage import (
    PayloadTooLarge,
    RemoteRejected,
    SignedUrlExpired,
    UploadNetworkError,
    UploadResult,
    upload_file_to_signed_url,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _write_temp_file(tmp_path: Path, payload: bytes, name: str = "blob.bin") -> Path:
    p = tmp_path / name
    p.write_bytes(payload)
    return p


def _client_with_handler(
    handler: "callable[[httpx.Request], httpx.Response]",
) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_upload_streams_full_file_and_returns_result(tmp_path: Path) -> None:
    payload = b"the quick brown fox " * 100  # 2000 bytes
    src = _write_temp_file(tmp_path, payload)

    received: list[bytes] = []
    received_headers: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        received.append(request.content)
        received_headers.update(request.headers)
        return httpx.Response(200)

    async with _client_with_handler(handler) as client:
        result = await upload_file_to_signed_url(
            src,
            "https://example.com/upload?token=abc",
            content_type="application/vnd.apache.parquet",
            chunk_size=128,
            client=client,
        )

    assert isinstance(result, UploadResult)
    assert result.bytes_uploaded == len(payload)
    assert result.sha256 == hashlib.sha256(payload).hexdigest()
    assert result.duration_ms >= 0
    assert received == [payload]
    assert received_headers["content-type"] == "application/vnd.apache.parquet"
    assert received_headers["content-length"] == str(len(payload))


async def test_progress_callback_fires_per_chunk(tmp_path: Path) -> None:
    payload = b"x" * 1024
    src = _write_temp_file(tmp_path, payload)

    progress_calls: list[tuple[int, int]] = []

    async def on_progress(done: int, total: int) -> None:
        progress_calls.append((done, total))

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200)

    async with _client_with_handler(handler) as client:
        await upload_file_to_signed_url(
            src,
            "https://example.com/upload?token=abc",
            chunk_size=256,
            on_progress=on_progress,
            client=client,
        )

    # 1024 bytes / 256 chunk = 4 callbacks, each with cumulative bytes_sent
    assert progress_calls == [(256, 1024), (512, 1024), (768, 1024), (1024, 1024)]


# ──────────────────────────────────────────────────────────────────
# Error mapping
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("status_code", [401, 403])
async def test_signed_url_expired_on_401_403(tmp_path: Path, status_code: int) -> None:
    src = _write_temp_file(tmp_path, b"hello")

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, text="expired")

    async with _client_with_handler(handler) as client:
        with pytest.raises(SignedUrlExpired):
            await upload_file_to_signed_url(
                src,
                "https://example.com/upload?token=abc",
                client=client,
            )


async def test_payload_too_large_on_413(tmp_path: Path) -> None:
    src = _write_temp_file(tmp_path, b"hello")

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(413, text="too big")

    async with _client_with_handler(handler) as client:
        with pytest.raises(PayloadTooLarge):
            await upload_file_to_signed_url(
                src,
                "https://example.com/upload?token=abc",
                client=client,
            )


async def test_remote_rejected_on_500(tmp_path: Path) -> None:
    src = _write_temp_file(tmp_path, b"hello")

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="oops")

    async with _client_with_handler(handler) as client:
        with pytest.raises(RemoteRejected):
            await upload_file_to_signed_url(
                src,
                "https://example.com/upload?token=abc",
                client=client,
            )


async def test_network_error_is_mapped(tmp_path: Path) -> None:
    src = _write_temp_file(tmp_path, b"hello")

    def handler(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    async with _client_with_handler(handler) as client:
        with pytest.raises(UploadNetworkError):
            await upload_file_to_signed_url(
                src,
                "https://example.com/upload?token=abc",
                client=client,
            )


# ──────────────────────────────────────────────────────────────────
# Input validation
# ──────────────────────────────────────────────────────────────────


async def test_missing_file_raises_filenotfound(tmp_path: Path) -> None:
    nonexistent = tmp_path / "does_not_exist.bin"
    with pytest.raises(FileNotFoundError):
        await upload_file_to_signed_url(nonexistent, "https://example.com/upload?token=abc")


async def test_empty_file_raises_valueerror(tmp_path: Path) -> None:
    src = _write_temp_file(tmp_path, b"")
    with pytest.raises(ValueError, match="empty"):
        await upload_file_to_signed_url(src, "https://example.com/upload?token=abc")
