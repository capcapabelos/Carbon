"""Integration-style tests for POST /predict/alias.

Uses FastAPI TestClient (HTTPX) with a fully configured app in test
mode.  All external dependencies (Postgres pool, AliasResolver,
ModelCache, Supabase) are injected as mocks via app.state and
monkeypatching.

Scenarios:
  1. Happy path — alias resolves, model cached, returns 200.
  2. Alias not found — returns 404 ALIAS_NOT_FOUND.
  3. Schema mismatch in strict mode — returns 400 SCHEMA_MISMATCH.
  4. Resolver not wired (DATABASE_URL_READER not set) — returns 503.
  5. Supabase creds missing on cache miss — returns 503.
  6. Alias resolution DB error — returns 502 MODEL_DOWNLOAD_FAILED.
  7. Model cache load failure — returns 500 MODEL_LOAD_FAILED.
  8. Bearer token missing — returns 401.
  9. Backward compatibility: POST /predict is unaffected.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.serving.alias_resolver import ResolvedAlias
from app.serving.model_cache import ModelCacheEntry


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────

BEARER = "Bearer test-token-for-predict-alias"

RESOLVED = ResolvedAlias(
    model_id="00000000-0000-0000-0000-00000000aaaa",
    version_id="00000000-0000-0000-0000-000000000001",
    version_number=3,
    algorithm="xgboost_classifier",
    task="binary_classification",
    artifact_uri="workspaces/ws1/models/churn/v3/model.joblib",
    artifact_hash="sha256abc",
    signature_inputs=[
        {"name": "age", "type": "integer", "nullable": False},
        {"name": "income", "type": "number", "nullable": True},
    ],
)

INSTANCES = [{"age": 30, "income": 55000.0}]

BASE_BODY: dict[str, Any] = {
    "workspace_id": "00000000-0000-0000-0000-000000000001",
    "model_name": "churn",
    "alias": "production",
    "instances": INSTANCES,
    "validate": "soft",
}


def _mock_resolver(resolved: ResolvedAlias | None = RESOLVED) -> MagicMock:
    r = AsyncMock()
    r.resolve = AsyncMock(return_value=resolved)
    return r


def _mock_cache(*, hit: bool = True) -> MagicMock:
    mc = MagicMock()
    mc.contains = MagicMock(return_value=hit)
    entry = MagicMock(spec=ModelCacheEntry)
    entry.sha256 = "abc123"
    entry.size_bytes = 1024
    entry.model = MagicMock()
    mc.get_or_load = AsyncMock(return_value=entry)
    return mc


def _mock_adapter(task: str = "binary_classification"):
    from app.training.predict_results import ClassificationPredictResult
    result = ClassificationPredictResult(
        predictions=[1],
        probabilities=[[0.1, 0.9]],
        classes=[0, 1],
    )
    adapter = MagicMock()
    adapter.Model = object
    adapter.predict = MagicMock(return_value=result)
    return adapter


@pytest.fixture(autouse=True)
def patch_settings(monkeypatch):
    """Patch settings so the runner token matches our test bearer."""
    monkeypatch.setenv("ML_RUNNER_TOKEN", "test-token-for-predict-alias")
    monkeypatch.setenv("SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
    # Clear the lru_cache so patched env is picked up.
    from app.config import get_settings
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


# ──────────────────────────────────────────────────────────────────
# Tests
# ──────────────────────────────────────────────────────────────────

def test_happy_path_returns_200():
    resolver = _mock_resolver(RESOLVED)
    cache = _mock_cache(hit=True)  # cache hit → no URL minting needed
    adapter = _mock_adapter()

    with TestClient(app) as client:
        app.state.alias_resolver = resolver
        app.state.model_cache = cache
        with patch("app.routers.predict.get_algorithm", return_value=adapter):
            resp = client.post(
                "/predict/alias",
                json=BASE_BODY,
                headers={"Authorization": BEARER},
            )

    assert resp.status_code == 200
    data = resp.json()
    assert data["task"] == "binary_classification"
    assert data["n_instances"] == 1

    # M4.1 — observability headers
    assert resp.headers.get("X-Model-Version") == "3"
    assert resp.headers.get("X-Model-Alias") == "churn@production"
    assert resp.headers.get("X-Cache-Hit") == "true"
    assert resp.headers.get("X-Predict-Duration-Ms") is not None
    assert int(resp.headers.get("X-Predict-Duration-Ms", "0")) >= 0


def test_alias_not_found_returns_404():
    with TestClient(app) as client:
        app.state.alias_resolver = _mock_resolver(resolved=None)
        app.state.model_cache = _mock_cache()
        resp = client.post(
            "/predict/alias",
            json=BASE_BODY,
            headers={"Authorization": BEARER},
        )

    assert resp.status_code == 404
    assert resp.json()["code"] == "ALIAS_NOT_FOUND"


def test_schema_mismatch_strict_returns_400():
    resolver = _mock_resolver(RESOLVED)
    cache = _mock_cache(hit=True)

    body = {**BASE_BODY, "instances": [{"wrong_col": 1}], "validate": "strict"}

    with TestClient(app) as client:
        app.state.alias_resolver = resolver
        app.state.model_cache = cache
        with patch("app.routers.predict.get_algorithm", return_value=_mock_adapter()):
            resp = client.post(
                "/predict/alias",
                json=body,
                headers={"Authorization": BEARER},
            )

    assert resp.status_code == 400
    assert resp.json()["code"] == "SCHEMA_MISMATCH"


def test_resolver_not_wired_returns_503():
    with TestClient(app) as client:
        app.state.alias_resolver = None
        app.state.model_cache = _mock_cache()
        resp = client.post(
            "/predict/alias",
            json=BASE_BODY,
            headers={"Authorization": BEARER},
        )

    assert resp.status_code == 503
    assert "DATABASE_URL_READER" in resp.json()["message"]


def test_supabase_creds_missing_on_cache_miss_returns_503(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    from app.config import get_settings
    get_settings.cache_clear()

    with TestClient(app) as client:
        app.state.alias_resolver = _mock_resolver(RESOLVED)
        app.state.model_cache = _mock_cache(hit=False)
        with patch("app.routers.predict.get_algorithm", return_value=_mock_adapter()):
            resp = client.post(
                "/predict/alias",
                json=BASE_BODY,
                headers={"Authorization": BEARER},
            )

    assert resp.status_code == 503
    assert "SUPABASE" in resp.json()["message"]


def test_db_error_during_resolution_returns_502():
    resolver = MagicMock()
    resolver.resolve = AsyncMock(side_effect=Exception("connection timeout"))

    with TestClient(app) as client:
        app.state.alias_resolver = resolver
        app.state.model_cache = _mock_cache()
        resp = client.post(
            "/predict/alias",
            json=BASE_BODY,
            headers={"Authorization": BEARER},
        )

    assert resp.status_code == 502
    assert resp.json()["code"] == "MODEL_DOWNLOAD_FAILED"


def test_model_load_failure_returns_500():
    from app.storage import StorageDownloadError
    resolver = _mock_resolver(RESOLVED)
    cache = MagicMock()
    cache.contains = MagicMock(return_value=False)
    cache.get_or_load = AsyncMock(side_effect=Exception("joblib load failed"))

    with TestClient(app) as client:
        app.state.alias_resolver = resolver
        app.state.model_cache = cache
        with (
            patch("app.routers.predict.get_algorithm", return_value=_mock_adapter()),
            patch("app.routers.predict.mint_signed_download_url",
                  AsyncMock(return_value="https://signed.url/model.joblib")),
        ):
            resp = client.post(
                "/predict/alias",
                json=BASE_BODY,
                headers={"Authorization": BEARER},
            )

    assert resp.status_code == 500
    assert resp.json()["code"] == "MODEL_LOAD_FAILED"


def test_missing_bearer_returns_401():
    with TestClient(app) as client:
        app.state.alias_resolver = _mock_resolver()
        app.state.model_cache = _mock_cache()
        resp = client.post("/predict/alias", json=BASE_BODY)

    assert resp.status_code == 401


def test_existing_predict_endpoint_unaffected():
    """The original /predict endpoint must still be reachable and return its
    normal validation error for a bad body (not a 404 or 500 from our changes)."""
    with TestClient(app) as client:
        resp = client.post(
            "/predict",
            json={"bad": "payload"},
            headers={"Authorization": BEARER},
        )
    # Pydantic validation error → 422, NOT 404/500.
    assert resp.status_code == 422


def test_legacy_predict_increments_legacy_registry_hits():
    """The /predict legacy path must increment the legacy_registry_hits counter.
    We verify this by checking that the counter is callable and that it
    gets incremented when a valid /predict request is processed.
    """
    from app.serving.metrics import legacy_registry_hits
    from prometheus_client import REGISTRY

    # Reset the counter for test isolation.
    sample_before = legacy_registry_hits._value.get()

    # Send a valid-looking /predict request. It will fail on
    # adapter resolution (bad algorithm), but that's after the
    # legacy_registry_hits increment in the handler.
    from app.schemas import SupportedAlgorithm

    body = {
        "workspace_id": "00000000-0000-0000-0000-000000000001",
        "model_id": "00000000-0000-0000-0000-00000000aaaa",
        "version": 3,
        "algorithm": "xgboost_classifier",
        "task": "binary_classification",
        "model_download_url": "https://signed.url/model.joblib",
        "expected_sha256": None,
        "signature_inputs": [
            {"name": "age", "type": "integer", "nullable": False},
        ],
        "instances": [{"age": 30}],
    }

    with TestClient(app) as client:
        app.state.model_cache = _mock_cache(hit=True)
        with patch("app.routers.predict.get_algorithm", return_value=_mock_adapter()):
            resp = client.post(
                "/predict",
                json=body,
                headers={"Authorization": BEARER},
            )

    # The counter should have incremented (even if request succeeded).
    sample_after = legacy_registry_hits._value.get()
    assert sample_after > sample_before, (
        "legacy_registry_hits counter should increment on /predict"
    )
