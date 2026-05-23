"""Persist training artifacts to local disk.

Three files per run:
  - ``model.joblib``         — adapter-specific Model dataclass via joblib.dump
  - ``metrics.json``         — val + test metrics + run-level counts
  - ``feature_importance.json`` — sorted importance list

The /train orchestrator (PR4.3.6) calls :func:`write_artifacts` to
produce all three files in a temp dir, then hands the paths to
:mod:`app.training.upload_artifacts`. Disk write failures surface as
:class:`PersistError` so the SSE layer can emit a tagged error.

PR6.2 made :func:`save_model` / :func:`load_model` algorithm-agnostic:
they accept any joblib-pickleable object. Optional duck-type validation
on load is driven by ``expected_class`` (the cache layer in PR6.3
resolves it from the algorithm registry).
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib

from .errors import PersistError

logger = logging.getLogger(__name__)

# joblib compression level. 3 is the same default joblib uses for
# ``compress=True``; balances size vs CPU on multi-MB models.
DEFAULT_COMPRESS = 3


@dataclass(frozen=True)
class TrainingArtifacts:
    """Local paths to the three artifacts written by :func:`write_artifacts`."""

    model_path: Path
    metrics_path: Path
    feature_importance_path: Path

    def all(self) -> list[Path]:
        return [self.model_path, self.metrics_path, self.feature_importance_path]


# ──────────────────────────────────────────────────────────────────
# Save individual artifacts
# ──────────────────────────────────────────────────────────────────


def save_model(model: Any, path: Path) -> None:
    """joblib.dump any pickleable model object. Compression=3 keeps
    multi-MB boosters small without burning CPU.

    Algorithm-agnostic since PR6.2: accepts any of the 12 adapter
    Model dataclasses (or any joblib-pickleable thing for tests).
    """
    try:
        joblib.dump(model, path, compress=DEFAULT_COMPRESS)
    except Exception as err:  # noqa: BLE001
        raise PersistError(f"failed to save model.joblib at {path}: {err}") from err


def load_model(
    path: Path,
    *,
    expected_class: type | None = None,
    adopt_fn: Any = None,
) -> Any:
    """Inverse of :func:`save_model`.

    ``expected_class`` enables duck-type validation. Without
    ``adopt_fn`` a mismatch raises :class:`PersistError` (fail-fast
    for corrupt artifacts).

    ``adopt_fn`` is called when the loaded object doesn't match
    ``expected_class`` — gives the adapter a chance to wrap a raw
    library instance (e.g. user-uploaded ``CatBoostClassifier``) into
    its expected wrapper (``CatBoostClassifierModel``). The wrapped
    result is re-checked against ``expected_class``; failure raises
    :class:`PersistError`.
    """
    try:
        loaded = joblib.load(path)
    except Exception as err:  # noqa: BLE001
        raise PersistError(f"failed to load model.joblib at {path}: {err}") from err

    if expected_class is None:
        return loaded
    if isinstance(loaded, expected_class):
        return loaded

    if adopt_fn is not None:
        try:
            adopted = adopt_fn(loaded)
        except Exception as err:  # noqa: BLE001
            raise PersistError(
                f"adopt() failed for {type(loaded).__name__} → "
                f"{expected_class.__name__}: {err}",
            ) from err
        if isinstance(adopted, expected_class):
            return adopted
        raise PersistError(
            f"adopt() returned {type(adopted).__name__}, "
            f"expected {expected_class.__name__}",
        )

    raise PersistError(
        f"loaded artifact is {type(loaded).__name__}, "
        f"expected {expected_class.__name__}",
    )


def save_metrics(payload: dict[str, Any], path: Path) -> None:
    """Write the metrics dict as canonical JSON (sort_keys, indent=2)."""
    try:
        path.write_text(
            json.dumps(payload, indent=2, sort_keys=True, default=str),
            encoding="utf-8",
        )
    except Exception as err:  # noqa: BLE001
        raise PersistError(f"failed to save metrics.json at {path}: {err}") from err


def save_feature_importance(importance: list[dict[str, Any]], path: Path) -> None:
    """Write the importance list as canonical JSON."""
    try:
        path.write_text(
            json.dumps(importance, indent=2, sort_keys=True, default=str),
            encoding="utf-8",
        )
    except Exception as err:  # noqa: BLE001
        raise PersistError(
            f"failed to save feature_importance.json at {path}: {err}",
        ) from err


# ──────────────────────────────────────────────────────────────────
# Compose
# ──────────────────────────────────────────────────────────────────


def build_metrics_payload(
    *,
    val_metrics: dict[str, float],
    test_metrics: dict[str, float],
    best_params: dict[str, Any] | None,
    n_train: int,
    n_val: int,
    n_test: int,
    n_features: int,
    duration_ms: int,
    algorithm: str,
) -> dict[str, Any]:
    """Build the canonical metrics.json payload. Centralizing the
    shape here keeps orchestrator + smoke-train + serving aligned."""
    return {
        "algorithm": algorithm,
        "n_train": n_train,
        "n_val": n_val,
        "n_test": n_test,
        "n_features": n_features,
        "duration_ms": duration_ms,
        "best_params": best_params,
        "val": val_metrics,
        "test": test_metrics,
    }


def write_artifacts(
    *,
    model: Any,
    metrics_payload: dict[str, Any],
    importance: list[dict[str, Any]],
    out_dir: Path,
) -> TrainingArtifacts:
    """Write the three artifacts into ``out_dir`` and return their paths.

    ``out_dir`` must exist; the caller (orchestrator) owns the lifecycle
    of the temp dir so it can be cleaned up regardless of upload outcome.
    """
    if not out_dir.exists() or not out_dir.is_dir():
        raise PersistError(f"out_dir does not exist or is not a directory: {out_dir}")

    paths = TrainingArtifacts(
        model_path=out_dir / "model.joblib",
        metrics_path=out_dir / "metrics.json",
        feature_importance_path=out_dir / "feature_importance.json",
    )

    save_model(model, paths.model_path)
    save_metrics(metrics_payload, paths.metrics_path)
    save_feature_importance(importance, paths.feature_importance_path)

    logger.info(
        "training artifacts written",
        extra={
            "out_dir": str(out_dir),
            "model_bytes": paths.model_path.stat().st_size,
            "metrics_bytes": paths.metrics_path.stat().st_size,
            "importance_bytes": paths.feature_importance_path.stat().st_size,
        },
    )
    return paths


__all__ = [
    "TrainingArtifacts",
    "save_model",
    "load_model",
    "save_metrics",
    "save_feature_importance",
    "build_metrics_payload",
    "write_artifacts",
]
