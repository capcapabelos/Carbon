"""Tests for ModelVersion.download_artifact / download_adapter_source.

Covers the full surface added in Approach A — Phase 2:

  * `_stream_download` — the private streaming helper
      - in-memory happy path (no target_path)
      - on-disk happy path (target_path, atomic rename)
      - multi-chunk write integrity
      - sha256 mismatch → ChecksumMismatchError + tmp cleanup
      - HTTP error → NodeNetworkError + tmp cleanup
      - target_path with no suffix doesn't trip the tmp naming

  * `ModelVersion.download_artifact` — public method
      - posts to the right endpoint with kind="artifact"
      - forwards target_path / verify_checksum / chunk_size / timeout
      - returns bytes from the helper

  * `ModelVersion.download_adapter_source` — public method
      - posts with kind="adapter_source"
      - writes file + returns Path
      - propagates AdapterSourceNotFoundError raised by the SDK error
        translator when the API returns 404 ADAPTER_SOURCE_NOT_FOUND

httpx is mocked via patch (no real network calls). The `request`
function from `_ml.http` is patched directly so tests don't depend on
the auth + session machinery in `node._client`.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from node._ml.errors import (
    AdapterSourceNotFoundError,
    ChecksumMismatchError,
    InternalError,
)
from node._ml.model import ModelVersion, _stream_download


# ──────────────────────────────────────────────────────────────────
# Test doubles
# ──────────────────────────────────────────────────────────────────


class _MockStream:
    """Context manager that mimics ``httpx.stream(...)``'s shape: a
    `with`-block yielding a response with ``raise_for_status()`` and
    ``iter_bytes(chunk_size)``. Per-instance configurable so each test
    can dial up its own chunks / status / error behaviour."""

    def __init__(
        self,
        chunks: list[bytes],
        *,
        status: int = 200,
        raise_on_status: Exception | None = None,
        raise_on_iter: Exception | None = None,
    ) -> None:
        self._chunks = chunks
        self._status = status
        self._raise_on_status = raise_on_status
        self._raise_on_iter = raise_on_iter

    def __enter__(self) -> MagicMock:
        r = MagicMock()
        r.status_code = self._status
        if self._raise_on_status is not None:
            r.raise_for_status.side_effect = self._raise_on_status
        else:
            r.raise_for_status = MagicMock(return_value=None)

        def _iter(chunk_size: int):  # noqa: ARG001
            if self._raise_on_iter is not None:
                raise self._raise_on_iter
            for c in self._chunks:
                yield c

        r.iter_bytes = _iter
        return r

    def __exit__(self, *exc_info: object) -> bool:
        return False  # never suppress


def _patch_httpx_stream(mock_stream: _MockStream):
    """Patch the lazy `import httpx` inside _stream_download so its
    `stream()` call returns our mock. The function imports httpx at
    call time but the module is already cached, so patching the
    attribute on the cached module works."""
    return patch("httpx.stream", return_value=mock_stream)


# ──────────────────────────────────────────────────────────────────
# _stream_download — direct unit tests
# ──────────────────────────────────────────────────────────────────


class TestStreamDownload:

    def test_in_memory_happy_path(self):
        chunks = [b"hello", b" ", b"world"]
        full = b"hello world"
        sha = hashlib.sha256(full).hexdigest()

        with _patch_httpx_stream(_MockStream(chunks)):
            result = _stream_download(
                "https://example/u",
                target_path=None,
                expected_sha256=sha,
            )

        assert result == full

    def test_on_disk_happy_path(self, tmp_path: Path):
        chunks = [b"hello", b" ", b"world"]
        full = b"hello world"
        sha = hashlib.sha256(full).hexdigest()
        target = tmp_path / "model.joblib"

        with _patch_httpx_stream(_MockStream(chunks)):
            result = _stream_download(
                "https://example/u",
                target_path=target,
                expected_sha256=sha,
            )

        assert result == full
        assert target.read_bytes() == full
        # Atomic rename: .tmp should not linger.
        assert not (tmp_path / "model.joblib.tmp").exists()

    def test_multi_chunk_streaming_integrity(self, tmp_path: Path):
        # Many chunks of varying sizes — verifies the sha256 runs
        # incrementally and the file is reassembled correctly.
        chunks = [b"a" * 100, b"b" * 50, b"c" * 200, b"d" * 1]
        full = b"".join(chunks)
        sha = hashlib.sha256(full).hexdigest()
        target = tmp_path / "big.bin"

        with _patch_httpx_stream(_MockStream(chunks)):
            result = _stream_download(
                "https://example/u",
                target_path=target,
                expected_sha256=sha,
            )

        assert result == full
        assert target.read_bytes() == full

    def test_sha256_mismatch_raises_and_unlinks_tmp(self, tmp_path: Path):
        chunks = [b"actual bytes"]
        target = tmp_path / "model.joblib"
        wrong_sha = "f" * 64

        with _patch_httpx_stream(_MockStream(chunks)):
            with pytest.raises(ChecksumMismatchError, match="sha256 mismatch"):
                _stream_download(
                    "https://example/u",
                    target_path=target,
                    expected_sha256=wrong_sha,
                )

        # Crucial: tmp file must be cleaned up so corrupted bytes
        # don't masquerade as a finished download.
        assert not (tmp_path / "model.joblib.tmp").exists()
        # And the final file was never created (atomic).
        assert not target.exists()

    def test_sha256_mismatch_in_memory_still_raises(self):
        # No target_path means no tmp file, but the integrity check
        # still has to fire.
        chunks = [b"actual"]

        with _patch_httpx_stream(_MockStream(chunks)):
            with pytest.raises(ChecksumMismatchError):
                _stream_download(
                    "https://example/u",
                    target_path=None,
                    expected_sha256="0" * 64,
                )

    def test_no_verify_skips_sha_check(self, tmp_path: Path):
        chunks = [b"whatever"]
        target = tmp_path / "f"

        # expected_sha256=None → SHA never computed, integrity skipped.
        with _patch_httpx_stream(_MockStream(chunks)):
            result = _stream_download(
                "https://example/u",
                target_path=target,
                expected_sha256=None,
            )

        assert result == b"whatever"
        assert target.read_bytes() == b"whatever"

    def test_http_error_raises_network_error_and_unlinks(self, tmp_path: Path):
        from node.transforms import NodeNetworkError
        import httpx

        target = tmp_path / "model.joblib"
        # raise_for_status fails — simulates a 5xx after stream opened.
        mock_stream = _MockStream(
            chunks=[],
            raise_on_status=httpx.HTTPStatusError(
                "500 Server Error",
                request=MagicMock(),
                response=MagicMock(status_code=500),
            ),
        )

        with _patch_httpx_stream(mock_stream):
            with pytest.raises(NodeNetworkError, match="download failed"):
                _stream_download(
                    "https://example/u",
                    target_path=target,
                    expected_sha256=None,
                )

        # Tmp file may have been opened but should not survive.
        assert not (tmp_path / "model.joblib.tmp").exists()
        assert not target.exists()

    def test_mid_stream_error_cleans_partial_file(self, tmp_path: Path):
        from node.transforms import NodeNetworkError
        import httpx

        target = tmp_path / "model.joblib"
        # First chunk written, then iter_bytes raises — simulates the
        # connection dropping after partial transfer.
        mock_stream = _MockStream(
            chunks=[b"partial..."],
            raise_on_iter=httpx.ReadError("connection lost"),
        )

        with _patch_httpx_stream(mock_stream):
            with pytest.raises(NodeNetworkError):
                _stream_download(
                    "https://example/u",
                    target_path=target,
                    expected_sha256=None,
                )

        # No partial tmp left behind.
        assert not (tmp_path / "model.joblib.tmp").exists()

    def test_target_without_suffix_uses_tmp_concatenation(self, tmp_path: Path):
        # Bug guard: Path.with_suffix on a no-suffix file used to
        # produce surprising names. Our impl does string concat
        # (`name + ".tmp"`) so a no-suffix target works cleanly.
        chunks = [b"bytes"]
        target = tmp_path / "no_extension_here"

        with _patch_httpx_stream(_MockStream(chunks)):
            _stream_download(
                "https://example/u",
                target_path=target,
                expected_sha256=hashlib.sha256(b"bytes").hexdigest(),
            )

        assert target.read_bytes() == b"bytes"
        assert not (tmp_path / "no_extension_here.tmp").exists()

    def test_creates_target_parent_dirs(self, tmp_path: Path):
        # Caller should be able to point at a deep path without
        # pre-creating directories.
        chunks = [b"x"]
        target = tmp_path / "a" / "b" / "c" / "model.bin"

        with _patch_httpx_stream(_MockStream(chunks)):
            _stream_download(
                "https://example/u",
                target_path=target,
                expected_sha256=None,
            )

        assert target.read_bytes() == b"x"


# ──────────────────────────────────────────────────────────────────
# ModelVersion.download_artifact — integration with request()
# ──────────────────────────────────────────────────────────────────


def _mv() -> ModelVersion:
    """A ModelVersion with the minimal fields the methods read."""
    return ModelVersion({
        "id": "v-1",
        "modelId": "m-1",
        "modelName": "churn",
        "versionNumber": 3,
        "adapterClass": "ChurnAdapter",
    })


class TestDownloadArtifact:

    def test_posts_to_correct_endpoint_with_kind_artifact(self):
        mv = _mv()
        data = b"the model bytes"
        sha = hashlib.sha256(data).hexdigest()

        captured: dict[str, Any] = {}

        def fake_request(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
            captured["method"] = method
            captured["path"] = path
            captured["kwargs"] = kwargs
            return {
                "signedUrl": "https://supabase/signed/abc",
                "kind": "artifact",
                "expiresAt": "2026-01-01T00:00:00Z",
                "sha256": sha,
                "sizeBytes": len(data),
            }

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([data])):
            result = mv.download_artifact()

        assert result == data
        assert captured["method"] == "POST"
        assert captured["path"] == "/api/sdk/v1/ml/versions/v-1/download-url"
        assert captured["kwargs"]["json"] == {"kind": "artifact"}
        assert captured["kwargs"]["idempotent"] is True

    def test_verify_checksum_false_skips_sha(self):
        mv = _mv()

        # Returns a sha that WON'T match the actual bytes. With
        # verify_checksum=False the SDK should pass expected_sha256=None
        # to _stream_download so the mismatch is never checked.
        def fake_request(*a: Any, **k: Any) -> dict[str, Any]:
            return {
                "signedUrl": "https://x",
                "sha256": "0" * 64,
                "sizeBytes": 5,
            }

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([b"bytes"])):
            # No raise — checksum skipped.
            result = mv.download_artifact(verify_checksum=False)

        assert result == b"bytes"

    def test_target_path_writes_file(self, tmp_path: Path):
        mv = _mv()
        data = b"persisted bytes"
        target = tmp_path / "model.joblib"

        def fake_request(*a: Any, **k: Any) -> dict[str, Any]:
            return {
                "signedUrl": "https://x",
                "sha256": hashlib.sha256(data).hexdigest(),
                "sizeBytes": len(data),
            }

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([data])):
            result = mv.download_artifact(target_path=target)

        assert result == data
        assert target.read_bytes() == data

    def test_target_path_as_string_is_normalised(self, tmp_path: Path):
        # API accepts str | Path. Make sure str works.
        mv = _mv()
        data = b"x"
        target_str = str(tmp_path / "f.bin")

        def fake_request(*a: Any, **k: Any) -> dict[str, Any]:
            return {"signedUrl": "https://x", "sha256": hashlib.sha256(data).hexdigest()}

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([data])):
            mv.download_artifact(target_path=target_str)

        assert Path(target_str).read_bytes() == data


# ──────────────────────────────────────────────────────────────────
# ModelVersion.download_adapter_source
# ──────────────────────────────────────────────────────────────────


class TestDownloadAdapterSource:

    def test_posts_with_kind_adapter_source_and_writes_file(self, tmp_path: Path):
        mv = _mv()
        source = b"from node.adapters.base import BaseAdapter\n"
        target = tmp_path / "churn_adapter.py"

        captured: dict[str, Any] = {}

        def fake_request(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
            captured["path"] = path
            captured["json"] = kwargs.get("json")
            return {
                "signedUrl": "https://x",
                "kind": "adapter_source",
                "expiresAt": "2026-01-01T00:00:00Z",
                "sha256": None,
                "sizeBytes": None,
            }

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([source])):
            returned = mv.download_adapter_source(target)

        assert returned == target
        assert target.read_bytes() == source
        assert captured["path"] == "/api/sdk/v1/ml/versions/v-1/download-url"
        assert captured["json"] == {"kind": "adapter_source"}

    def test_propagates_adapter_source_not_found(self, tmp_path: Path):
        # When the API returns 404 ADAPTER_SOURCE_NOT_FOUND the
        # _client.request raises NodeMLError via translate_error → the
        # typed AdapterSourceNotFoundError class. We simulate that
        # directly here since the round-trip is tested elsewhere.
        mv = _mv()
        target = tmp_path / "x.py"

        def fake_request(*a: Any, **k: Any):
            raise AdapterSourceNotFoundError(
                "version v-1 was published without a user-defined adapter source",
                code="ADAPTER_SOURCE_NOT_FOUND",
            )

        with patch("node._ml.model.request", side_effect=fake_request):
            with pytest.raises(AdapterSourceNotFoundError):
                mv.download_adapter_source(target)

        assert not target.exists()

    def test_accepts_string_path(self, tmp_path: Path):
        mv = _mv()
        source = b"class X: pass\n"
        target_str = str(tmp_path / "x.py")

        def fake_request(*a: Any, **k: Any) -> dict[str, Any]:
            return {"signedUrl": "https://x", "sha256": None}

        with patch("node._ml.model.request", side_effect=fake_request), \
             _patch_httpx_stream(_MockStream([source])):
            returned = mv.download_adapter_source(target_str)

        assert returned == Path(target_str)
        assert Path(target_str).read_bytes() == source
