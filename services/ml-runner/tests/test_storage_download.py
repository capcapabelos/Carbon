"""Tests for app.storage.download_file_from_signed_url (PR6.2).

Mirrors test_storage.py's pattern: ``httpx.MockTransport`` intercepts
GET requests in memory — no real Supabase Storage involved.
"""

from __future__ import annotations

import asyncio
import hashlib
from pathlib import Path

import httpx
import pytest

from app.storage import (
    DEFAULT_CHUNK_SIZE,
    DownloadIntegrityError,
    DownloadNetworkError,
    DownloadRejected,
    DownloadResult,
    DownloadTimeout,
    SignedDownloadUrlExpired,
    StorageDownloadError,
    download_file_from_signed_url,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _client_with_handler(
    handler: "callable[[httpx.Request], httpx.Response]",
) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def _ok_handler(payload: bytes):
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=payload,
            headers={"Content-Length": str(len(payload))},
        )
    return handle


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_download_writes_full_payload_and_returns_result(tmp_path: Path) -> None:
    payload = b"the quick brown fox " * 100  # 2000 bytes
    expected_sha = hashlib.sha256(payload).hexdigest()
    target = tmp_path / "out.bin"

    client = _client_with_handler(_ok_handler(payload))
    try:
        result = await download_file_from_signed_url(
            "https://example.test/blob",
            target,
            client=client,
        )
    finally:
        await client.aclose()

    assert isinstance(result, DownloadResult)
    assert result.bytes_downloaded == len(payload)
    assert result.sha256 == expected_sha
    assert target.read_bytes() == payload


async def test_download_creates_target_parent_dir(tmp_path: Path) -> None:
    payload = b"hi there"
    target = tmp_path / "deep" / "nested" / "model.joblib"

    client = _client_with_handler(_ok_handler(payload))
    try:
        await download_file_from_signed_url(
            "https://example.test/x", target, client=client,
        )
    finally:
        await client.aclose()

    assert target.exists()
    assert target.read_bytes() == payload


async def test_download_emits_progress_callbacks(tmp_path: Path) -> None:
    chunk_size = 64
    payload = b"x" * (chunk_size * 5)  # 5 chunks
    target = tmp_path / "blob.bin"

    progress: list[tuple[int, int]] = []

    async def on_progress(done: int, total: int) -> None:
        progress.append((done, total))

    client = _client_with_handler(_ok_handler(payload))
    try:
        await download_file_from_signed_url(
            "https://example.test/x",
            target,
            chunk_size=chunk_size,
            on_progress=on_progress,
            client=client,
        )
    finally:
        await client.aclose()

    assert len(progress) >= 1
    # Cumulative; final must equal total bytes
    assert progress[-1][0] == len(payload)


# ──────────────────────────────────────────────────────────────────
# Integrity
# ──────────────────────────────────────────────────────────────────


async def test_download_passes_integrity_check_when_sha_matches(tmp_path: Path) -> None:
    payload = b"hello world"
    expected = hashlib.sha256(payload).hexdigest()
    target = tmp_path / "ok.bin"

    client = _client_with_handler(_ok_handler(payload))
    try:
        result = await download_file_from_signed_url(
            "https://example.test/x", target,
            expected_sha256=expected, client=client,
        )
    finally:
        await client.aclose()

    assert result.sha256 == expected
    assert target.exists()


async def test_download_raises_integrity_error_and_removes_file_on_sha_mismatch(
    tmp_path: Path,
) -> None:
    payload = b"hello world"
    target = tmp_path / "bad.bin"

    client = _client_with_handler(_ok_handler(payload))
    try:
        with pytest.raises(DownloadIntegrityError, match="sha256 mismatch"):
            await download_file_from_signed_url(
                "https://example.test/x", target,
                expected_sha256="0" * 64, client=client,
            )
    finally:
        await client.aclose()

    assert not target.exists(), "partial file must be removed on integrity failure"


# ──────────────────────────────────────────────────────────────────
# Status code mapping
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("code", [401, 403])
async def test_download_maps_401_403_to_signed_url_expired(
    tmp_path: Path, code: int,
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(code, text="forbidden")

    client = _client_with_handler(handle)
    target = tmp_path / "x.bin"
    try:
        with pytest.raises(SignedDownloadUrlExpired):
            await download_file_from_signed_url(
                "https://example.test/x", target, client=client,
            )
    finally:
        await client.aclose()
    assert not target.exists()


@pytest.mark.parametrize("code", [404, 500, 502, 503])
async def test_download_maps_other_4xx_5xx_to_download_rejected(
    tmp_path: Path, code: int,
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(code, text="boom")

    client = _client_with_handler(handle)
    target = tmp_path / "x.bin"
    try:
        with pytest.raises(DownloadRejected):
            await download_file_from_signed_url(
                "https://example.test/x", target, client=client,
            )
    finally:
        await client.aclose()


# ──────────────────────────────────────────────────────────────────
# Network failures
# ──────────────────────────────────────────────────────────────────


async def test_download_maps_network_error(tmp_path: Path) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    client = _client_with_handler(handle)
    target = tmp_path / "x.bin"
    try:
        with pytest.raises(DownloadNetworkError):
            await download_file_from_signed_url(
                "https://example.test/x", target, client=client,
            )
    finally:
        await client.aclose()
    assert not target.exists()


async def test_download_maps_timeout(tmp_path: Path) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("too slow")

    client = _client_with_handler(handle)
    target = tmp_path / "x.bin"
    try:
        with pytest.raises(DownloadTimeout):
            await download_file_from_signed_url(
                "https://example.test/x", target, client=client,
            )
    finally:
        await client.aclose()
    assert not target.exists()


# ──────────────────────────────────────────────────────────────────
# Error hierarchy sanity
# ──────────────────────────────────────────────────────────────────


def test_download_errors_share_storage_download_error_base() -> None:
    for cls in [
        SignedDownloadUrlExpired,
        DownloadTimeout,
        DownloadNetworkError,
        DownloadRejected,
        DownloadIntegrityError,
    ]:
        assert issubclass(cls, StorageDownloadError)
