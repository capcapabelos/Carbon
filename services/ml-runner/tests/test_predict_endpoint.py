"""End-to-end tests for POST /predict (FastAPI routing layer).

Strategy:
  - TestClient against the real FastAPI app from ``app.main``.
  - ``app.state.model_cache`` replaced with a fresh ModelCache whose
    download_fn / load_fn are injected fakes — the cache logic itself
    is exercised, but no real Storage / joblib load.
  - Models for the 4 task families are fitted once at module level
    on tiny deterministic datasets, then handed to the cache fake.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sklearn.datasets import make_classification, make_regression

from app.main import app
from app.schemas import TrainHyperparameters
from app.serving.model_cache import ModelCache, _DownloadInfo
from app.storage import (
    DownloadRejected,
    SignedDownloadUrlExpired,
    StorageDownloadError,
)
from app.training.algorithms import (
    isolation_forest,
    kmeans,
    xgboost_classifier,
    xgboost_regressor,
)


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {os.environ['ML_RUNNER_TOKEN']}"}


# ──────────────────────────────────────────────────────────────────
# Pre-fit small models once per task family
# ──────────────────────────────────────────────────────────────────


def _hp(**extra) -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=10, max_depth=3, learning_rate=0.3,
        early_stopping_rounds=None, extra=extra,
    )


def _fit_binary_classifier():
    X, y = make_classification(
        n_samples=200, n_features=4, n_informative=3, n_redundant=0,
        n_repeated=0, random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return xgboost_classifier.fit(
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
        _hp(),
    )


def _fit_regressor():
    X, y = make_regression(
        n_samples=200, n_features=4, n_informative=3, noise=0.1, random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return xgboost_regressor.fit(
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
        _hp(),
    )


def _unsupervised_X(n: int = 200) -> pd.DataFrame:
    rng = np.random.default_rng(0)
    a = rng.normal(0, 0.5, (n // 2, 2))
    b = rng.normal(5, 0.5, (n // 2, 2))
    X = np.vstack([a, b])
    rng.shuffle(X)
    return pd.DataFrame(X, columns=["f0", "f1"])


def _fit_kmeans():
    X = _unsupervised_X()
    half = len(X) // 2
    return kmeans.fit(
        X.iloc[:half].reset_index(drop=True), None,
        X.iloc[half:].reset_index(drop=True), None,
        _hp(n_clusters=2),
    )


def _fit_isolation_forest():
    X = _unsupervised_X()
    half = len(X) // 2
    return isolation_forest.fit(
        X.iloc[:half].reset_index(drop=True), None,
        X.iloc[half:].reset_index(drop=True), None,
        _hp(),
    )


# Fitted once per session — fits are sub-second but no point repeating.
@pytest.fixture(scope="module")
def trained_models() -> dict[str, Any]:
    return {
        "xgb_clf":   _fit_binary_classifier(),
        "xgb_reg":   _fit_regressor(),
        "kmeans":    _fit_kmeans(),
        "iso_fst":   _fit_isolation_forest(),
    }


# ──────────────────────────────────────────────────────────────────
# Cache fake — real ModelCache, injected DI
# ──────────────────────────────────────────────────────────────────


def _install_cache(
    tmp_path: Path,
    *,
    model_value: Any,
    download_fn=None,
    sha: str = "sha-fake",
) -> ModelCache:
    """Replace app.state.model_cache with a fresh instance whose
    download/load are stubbed. Tests own the lifecycle."""

    async def default_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"stub")
        return _DownloadInfo(sha256=sha, bytes_downloaded=4)

    def stub_load(path: Path, *, expected_class=None) -> Any:
        # Simulate the load_model expected_class check exactly the way
        # the production loader does.
        if expected_class is not None and not isinstance(model_value, expected_class):
            from app.training.errors import PersistError
            raise PersistError(
                f"loaded artifact is {type(model_value).__name__}, "
                f"expected {expected_class.__name__}",
            )
        return model_value

    cache = ModelCache(
        cache_dir=tmp_path,
        max_entries=4,
        download_fn=download_fn or default_download,
        load_fn=stub_load,
    )
    app.state.model_cache = cache
    return cache


def _baseline_request(**override) -> dict[str, Any]:
    body = {
        "workspace_id": str(uuid4()),
        "model_id":     str(uuid4()),
        "version":      1,
        "algorithm":    "xgboost_classifier",
        "task":         "binary_classification",
        "model_download_url": "https://example.com/m.joblib?token=t",
        "expected_sha256":    None,
        "signature_inputs": [
            {"name": "f0", "type": "number"},
            {"name": "f1", "type": "number"},
            {"name": "f2", "type": "number"},
            {"name": "f3", "type": "number"},
        ],
        "instances": [
            {"f0": 0.1, "f1": 0.2, "f2": 0.3, "f3": 0.4},
            {"f0": 1.0, "f1": -1.0, "f2": 0.0, "f3": 2.0},
        ],
    }
    body.update(override)
    return body


# ──────────────────────────────────────────────────────────────────
# Auth gate
# ──────────────────────────────────────────────────────────────────


def test_predict_rejects_missing_token(tmp_path: Path, trained_models) -> None:
    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=_baseline_request())
    assert resp.status_code in (401, 403)


# ──────────────────────────────────────────────────────────────────
# Happy paths — one per task family
# ──────────────────────────────────────────────────────────────────


def test_predict_binary_classification_happy_path(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request()

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["task"] == "binary_classification"
    assert payload["n_instances"] == 2
    assert len(payload["predictions"]) == 2
    assert len(payload["probabilities"]) == 2
    assert all(len(row) == 2 for row in payload["probabilities"])
    assert payload["classes"] == [0, 1]
    assert payload["model"]["version"] == 1
    assert payload["model"]["sha256"] == "sha-fake"
    assert payload["cache"]["hit"] is False  # first request


def test_predict_regression_happy_path(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(
        algorithm="xgboost_regressor",
        task="regression",
    )

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_reg"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["task"] == "regression"
    assert payload["n_instances"] == 2
    assert len(payload["predictions"]) == 2
    assert all(isinstance(p, float) for p in payload["predictions"])


def test_predict_clustering_happy_path(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(
        algorithm="kmeans",
        task="clustering",
        signature_inputs=[
            {"name": "f0", "type": "number"},
            {"name": "f1", "type": "number"},
        ],
        instances=[{"f0": 0.0, "f1": 0.0}, {"f0": 5.0, "f1": 5.0}],
    )

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["kmeans"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["task"] == "clustering"
    assert payload["n_instances"] == 2
    assert all(isinstance(c, int) for c in payload["clusters"])


def test_predict_anomaly_detection_happy_path(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(
        algorithm="isolation_forest",
        task="anomaly_detection",
        signature_inputs=[
            {"name": "f0", "type": "number"},
            {"name": "f1", "type": "number"},
        ],
        instances=[{"f0": 0.0, "f1": 0.0}, {"f0": 100.0, "f1": -100.0}],
    )

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["iso_fst"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["task"] == "anomaly_detection"
    assert len(payload["anomaly_scores"]) == 2
    assert len(payload["is_anomaly"]) == 2
    # Outlier > inlier under our flipped convention
    assert payload["anomaly_scores"][1] > payload["anomaly_scores"][0]


# ──────────────────────────────────────────────────────────────────
# Cache hit — second request reports hit=True
# ──────────────────────────────────────────────────────────────────


def test_predict_second_request_reports_cache_hit(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request()

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        first = client.post("/predict", json=body, headers=_auth_headers())
        second = client.post("/predict", json=body, headers=_auth_headers())

    assert first.json()["cache"]["hit"] is False
    assert second.json()["cache"]["hit"] is True


# ──────────────────────────────────────────────────────────────────
# Validation: instances vs signature
# ──────────────────────────────────────────────────────────────────


def test_predict_rejects_missing_required_columns(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(
        instances=[{"f0": 0.0, "f1": 0.0}],  # missing f2, f3
    )

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 400
    payload = resp.json()
    assert payload["code"] == "INSTANCES_INVALID"
    assert "f2" in payload["message"]
    assert "f3" in payload["message"]


def test_predict_rejects_empty_instances(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(instances=[])

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    # Pydantic min_length validation runs first → 422
    assert resp.status_code == 422


# ──────────────────────────────────────────────────────────────────
# Task / algorithm mismatch
# ──────────────────────────────────────────────────────────────────


def test_predict_rejects_unknown_algorithm(
    tmp_path: Path, trained_models,
) -> None:
    body = _baseline_request(algorithm="not_a_real_algo")

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    # Literal validation rejects at Pydantic layer → 422
    assert resp.status_code == 422


def test_predict_rejects_task_classifier_mismatch(
    tmp_path: Path, trained_models,
) -> None:
    """Algorithm is a classifier but task says regression — adapter
    returns ClassificationPredictResult, _validate_task_matches_result
    raises TASK_MISMATCH."""
    body = _baseline_request(task="regression")

    with TestClient(app) as client:
        _install_cache(tmp_path, model_value=trained_models["xgb_clf"])
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 400
    assert resp.json()["code"] == "TASK_MISMATCH"


# ──────────────────────────────────────────────────────────────────
# Error mapping — download / load failures
# ──────────────────────────────────────────────────────────────────


def test_predict_maps_signed_url_expired_to_502(
    tmp_path: Path, trained_models,
) -> None:
    async def failing_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        raise SignedDownloadUrlExpired("token expired")

    with TestClient(app) as client:
        _install_cache(
            tmp_path,
            model_value=trained_models["xgb_clf"],
            download_fn=failing_download,
        )
        resp = client.post("/predict", json=_baseline_request(), headers=_auth_headers())

    assert resp.status_code == 502
    assert resp.json()["code"] == "MODEL_DOWNLOAD_FAILED"


def test_predict_maps_download_rejected_to_502(
    tmp_path: Path, trained_models,
) -> None:
    async def failing_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        raise DownloadRejected("HTTP 503")

    with TestClient(app) as client:
        _install_cache(
            tmp_path,
            model_value=trained_models["xgb_clf"],
            download_fn=failing_download,
        )
        resp = client.post("/predict", json=_baseline_request(), headers=_auth_headers())

    assert resp.status_code == 502
    assert resp.json()["code"] == "MODEL_DOWNLOAD_FAILED"


def test_predict_maps_load_failure_to_500(
    tmp_path: Path, trained_models,
) -> None:
    """Algorithm classifier expects XGBoostClassifierModel; we feed a
    KMeans model — load_fn's expected_class check raises PersistError."""
    body = _baseline_request()  # algorithm=xgboost_classifier

    with TestClient(app) as client:
        _install_cache(
            tmp_path,
            model_value=trained_models["kmeans"],  # wrong shape for xgb_classifier
        )
        resp = client.post("/predict", json=body, headers=_auth_headers())

    assert resp.status_code == 500
    assert resp.json()["code"] == "MODEL_LOAD_FAILED"
