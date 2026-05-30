"""Tests for POST /undeploy (H1 close-the-loop on disable).

Exercises the FastAPI route end-to-end against the real app:
  * Bearer auth gate (401 without token).
  * Idempotent unpin (returns was_pinned=false on a never-pinned key).
  * Actual unpin (pinned → unpinned, pinned_count decrements).
  * 503 when the model cache is unavailable.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.serving.model_cache import ModelCache, ModelCacheKey, _DownloadInfo


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {os.environ['ML_RUNNER_TOKEN']}"}


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _install_cache(tmp_path: Path) -> ModelCache:
    """Build a fresh cache + drop it onto the app state, replacing
    whatever lifespan set up. Each test gets a clean instance so pins
    don't leak between cases."""
    async def fake_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"weights")
        return _DownloadInfo(sha256="sha", bytes_downloaded=7)

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "MODEL"

    cache = ModelCache(
        cache_dir=tmp_path,
        max_entries=4,
        max_pinned=4,
        download_fn=fake_dl,
        load_fn=fake_load,
    )
    return cache


def _body(workspace_id: str, model_id: str, version: int) -> dict[str, Any]:
    return {
        "workspace_id": workspace_id,
        "model_id": model_id,
        "version": version,
    }


# ──────────────────────────────────────────────────────────────────
# Auth
# ──────────────────────────────────────────────────────────────────


def test_undeploy_requires_bearer(tmp_path: Path) -> None:
    with TestClient(app) as client:
        app.state.model_cache = _install_cache(tmp_path)
        resp = client.post(
            "/undeploy",
            json=_body(str(uuid4()), str(uuid4()), 1),
        )
    assert resp.status_code == 401


# ──────────────────────────────────────────────────────────────────
# Idempotency
# ──────────────────────────────────────────────────────────────────


def test_undeploy_is_idempotent_on_never_pinned_key(tmp_path: Path) -> None:
    """First call on a never-pinned key returns was_pinned=false but
    still 200 — the operator-visible disable flow must not surface a
    spurious error when the runner has never seen the deployment."""
    with TestClient(app) as client:
        app.state.model_cache = _install_cache(tmp_path)
        resp = client.post(
            "/undeploy",
            json=_body(str(uuid4()), str(uuid4()), 5),
            headers=_auth_headers(),
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["was_pinned"] is False
    assert body["pinned_count"] == 0


def test_undeploy_unpins_a_pinned_key(tmp_path: Path) -> None:
    workspace_id = str(uuid4())
    model_id = str(uuid4())
    version = 7

    with TestClient(app) as client:
        cache = _install_cache(tmp_path)
        app.state.model_cache = cache

        # Pin the key directly (simulating a successful prior deploy).
        cache.pin(ModelCacheKey(
            workspace_id=workspace_id,
            model_id=model_id,
            version=version,
        ))
        assert len(cache.pinned_keys()) == 1

        resp = client.post(
            "/undeploy",
            json=_body(workspace_id, model_id, version),
            headers=_auth_headers(),
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["was_pinned"] is True
    assert body["pinned_count"] == 0
    assert len(cache.pinned_keys()) == 0


def test_undeploy_does_not_evict_other_deployments(tmp_path: Path) -> None:
    """Unpinning one deployment must not affect siblings — the cache
    pinning is per-key, not global."""
    keep_workspace = str(uuid4())
    keep_model = str(uuid4())
    drop_workspace = str(uuid4())
    drop_model = str(uuid4())

    with TestClient(app) as client:
        cache = _install_cache(tmp_path)
        app.state.model_cache = cache

        keep_key = ModelCacheKey(
            workspace_id=keep_workspace, model_id=keep_model, version=1,
        )
        drop_key = ModelCacheKey(
            workspace_id=drop_workspace, model_id=drop_model, version=1,
        )
        cache.pin(keep_key)
        cache.pin(drop_key)
        assert len(cache.pinned_keys()) == 2

        resp = client.post(
            "/undeploy",
            json=_body(drop_workspace, drop_model, 1),
            headers=_auth_headers(),
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["was_pinned"] is True
    assert body["pinned_count"] == 1
    assert cache.is_pinned(keep_key)
    assert not cache.is_pinned(drop_key)


# ──────────────────────────────────────────────────────────────────
# Validation
# ──────────────────────────────────────────────────────────────────


def test_undeploy_rejects_invalid_uuid(tmp_path: Path) -> None:
    with TestClient(app) as client:
        app.state.model_cache = _install_cache(tmp_path)
        resp = client.post(
            "/undeploy",
            json={"workspace_id": "not-a-uuid", "model_id": str(uuid4()), "version": 1},
            headers=_auth_headers(),
        )
    assert resp.status_code == 422


def test_undeploy_rejects_zero_version(tmp_path: Path) -> None:
    with TestClient(app) as client:
        app.state.model_cache = _install_cache(tmp_path)
        resp = client.post(
            "/undeploy",
            json=_body(str(uuid4()), str(uuid4()), 0),
            headers=_auth_headers(),
        )
    assert resp.status_code == 422


def test_undeploy_returns_503_when_cache_unavailable() -> None:
    with TestClient(app) as client:
        # Drop the cache entirely — simulates a runner that's still
        # warming up or that has no model_cache configured.
        if hasattr(app.state, "model_cache"):
            delattr(app.state, "model_cache")
        resp = client.post(
            "/undeploy",
            json=_body(str(uuid4()), str(uuid4()), 1),
            headers=_auth_headers(),
        )
    assert resp.status_code == 503
