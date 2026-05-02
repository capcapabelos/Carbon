"""Tests for app.training.upload_artifacts.upload_artifacts."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from app.schemas import (
    TrainArtifactKind,
    TrainArtifactTarget,
    TrainArtifactUploads,
)
from app.storage import RemoteRejected, SignedUrlExpired, UploadResult
from app.training.errors import UploadError
from app.training.persist import TrainingArtifacts
from app.training.upload_artifacts import (
    UploadedArtifacts,
    upload_artifacts,
)


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _make_artifacts(tmp_path: Path) -> TrainingArtifacts:
    model = tmp_path / "model.joblib"
    metrics = tmp_path / "metrics.json"
    importance = tmp_path / "importance.json"
    model.write_bytes(b"\x00fake-joblib-bytes\x00" * 100)
    metrics.write_text('{"val":{"f1":0.9}}', encoding="utf-8")
    importance.write_text('[{"feature":"f0","importance":0.5,"rank":1}]', encoding="utf-8")
    return TrainingArtifacts(
        model_path=model,
        metrics_path=metrics,
        feature_importance_path=importance,
    )


def _make_targets() -> TrainArtifactUploads:
    def _t(kind: str) -> TrainArtifactTarget:
        return TrainArtifactTarget(
            signed_url=f"https://example.com/upload/{kind}?token=abc",
            object_path=f"ml-artifacts/run/{kind}",
            public_url=f"https://example.com/public/run/{kind}",
        )

    return TrainArtifactUploads(
        model=_t("model.joblib"),
        metrics=_t("metrics.json"),
        feature_importance=_t("importance.json"),
    )


def _fake_uploader_factory(record: list[dict[str, Any]]):
    """Returns an uploader that records each call and succeeds."""

    async def fake(local_path: Path, signed_url: str, **kwargs: Any) -> UploadResult:
        size = local_path.stat().st_size
        on_progress = kwargs.get("on_progress")
        if on_progress is not None:
            await on_progress(size, size)
        record.append(
            {
                "path": local_path,
                "signed_url": signed_url,
                "content_type": kwargs.get("content_type"),
                "size": size,
            }
        )
        return UploadResult(bytes_uploaded=size, sha256="x" * 64, duration_ms=1)

    return fake


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_uploads_three_artifacts_in_order(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    targets = _make_targets()
    record: list[dict[str, Any]] = []

    result = await upload_artifacts(
        artifacts,
        targets,
        storage_uploader=_fake_uploader_factory(record),
    )

    assert isinstance(result, UploadedArtifacts)
    assert result.model_uri == targets.model.public_url
    assert result.metrics_uri == targets.metrics.public_url
    assert result.feature_importance_uri == targets.feature_importance.public_url
    assert result.model_sha256 == "x" * 64
    assert result.total_bytes == sum(p.stat().st_size for p in artifacts.all())

    assert [r["path"] for r in record] == [
        artifacts.model_path,
        artifacts.metrics_path,
        artifacts.feature_importance_path,
    ]
    assert [r["content_type"] for r in record] == [
        "application/octet-stream",
        "application/json",
        "application/json",
    ]


async def test_progress_callback_receives_artifact_kind(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    targets = _make_targets()
    seen: list[tuple[TrainArtifactKind, int, int]] = []

    async def on_progress(kind: TrainArtifactKind, done: int, total: int) -> None:
        seen.append((kind, done, total))

    await upload_artifacts(
        artifacts,
        targets,
        storage_uploader=_fake_uploader_factory([]),
        on_progress=on_progress,
    )

    kinds = [k for k, _, _ in seen]
    assert kinds == ["model", "metrics", "feature_importance"]


# ──────────────────────────────────────────────────────────────────
# Error mapping
# ──────────────────────────────────────────────────────────────────


def _failing_uploader(exc: Exception, after: int = 0):
    """Uploader that succeeds ``after`` calls then raises ``exc``."""
    state = {"calls": 0}

    async def fake(local_path: Path, signed_url: str, **kwargs: Any) -> UploadResult:
        state["calls"] += 1
        if state["calls"] > after:
            raise exc
        size = local_path.stat().st_size
        return UploadResult(bytes_uploaded=size, sha256="0" * 64, duration_ms=1)

    return fake, state


async def test_first_upload_failure_aborts_remainder(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    targets = _make_targets()
    uploader, state = _failing_uploader(SignedUrlExpired("token expired"), after=0)

    with pytest.raises(UploadError) as exc:
        await upload_artifacts(
            artifacts,
            targets,
            storage_uploader=uploader,
        )

    assert exc.value.code == "ARTIFACT_UPLOAD_FAILED"
    assert "model" in str(exc.value)
    assert state["calls"] == 1  # metrics + importance never attempted


async def test_second_upload_failure_does_not_attempt_third(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    targets = _make_targets()
    uploader, state = _failing_uploader(RemoteRejected("HTTP 500"), after=1)

    with pytest.raises(UploadError) as exc:
        await upload_artifacts(
            artifacts,
            targets,
            storage_uploader=uploader,
        )

    assert "metrics" in str(exc.value)
    assert state["calls"] == 2  # importance never attempted


async def test_missing_artifact_file_raises_uploaderror(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    artifacts.model_path.unlink()  # simulate disk eviction
    targets = _make_targets()

    async def uploader(local_path: Path, *_a: Any, **_kw: Any) -> UploadResult:
        size = local_path.stat().st_size
        return UploadResult(bytes_uploaded=size, sha256="0" * 64, duration_ms=1)

    with pytest.raises(UploadError, match="model"):
        await upload_artifacts(
            artifacts,
            targets,
            storage_uploader=uploader,
        )


async def test_unexpected_storage_error_propagates_as_uploaderror(tmp_path: Path) -> None:
    artifacts = _make_artifacts(tmp_path)
    targets = _make_targets()

    class CustomStorageError(Exception):
        pass

    async def uploader(*_a: Any, **_kw: Any) -> UploadResult:
        raise CustomStorageError("kaboom")

    # Non-StorageUploadError exceptions from the storage layer should
    # NOT be silently swallowed — they propagate untyped (caller's
    # outer try/except in /train will mark the run failed). We assert
    # that behavior by checking the raw exception bubbles up.
    with pytest.raises(CustomStorageError):
        await upload_artifacts(
            artifacts,
            targets,
            storage_uploader=uploader,
        )
