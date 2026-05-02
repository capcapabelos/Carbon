"""Tests for the algorithm-agnostic persist layer (PR6.2).

Covers:
  - Every adapter exposes a top-level ``Model`` re-export (used by
    the cache to look up the expected class for ``load_model``).
  - ``save_model`` / ``load_model`` round-trip arbitrary objects.
  - ``expected_class`` validation accepts matching, rejects mismatched.
"""

from __future__ import annotations

from pathlib import Path

import joblib
import pytest

from app.training.algorithms import ALGORITHMS
from app.training.errors import PersistError
from app.training.persist import load_model, save_model


@pytest.mark.parametrize("name", list(ALGORITHMS.keys()))
def test_every_adapter_exposes_model_class(name: str) -> None:
    mod = ALGORITHMS[name]
    assert hasattr(mod, "Model"), f"adapter {name} missing top-level Model"
    cls = mod.Model
    assert isinstance(cls, type), f"adapter {name}.Model is not a class"
    # Class name conventionally ends in 'Model' (XGBoostClassifierModel,
    # KMeansModel, etc.). Sanity check.
    assert cls.__name__.endswith("Model"), (
        f"{name}.Model has unconventional class name {cls.__name__!r}"
    )


def test_save_load_round_trips_arbitrary_dict(tmp_path: Path) -> None:
    payload = {"a": 1, "b": [2, 3], "c": "hello"}
    target = tmp_path / "blob.joblib"
    save_model(payload, target)
    loaded = load_model(target)
    assert loaded == payload


def test_load_model_no_expected_class_returns_loaded_verbatim(tmp_path: Path) -> None:
    target = tmp_path / "blob.joblib"
    joblib.dump([1, 2, 3], target)
    loaded = load_model(target)
    assert loaded == [1, 2, 3]


def test_load_model_with_matching_expected_class_returns_value(tmp_path: Path) -> None:
    target = tmp_path / "blob.joblib"
    joblib.dump({"k": "v"}, target)
    loaded = load_model(target, expected_class=dict)
    assert loaded == {"k": "v"}


def test_load_model_with_mismatched_expected_class_raises(tmp_path: Path) -> None:
    target = tmp_path / "blob.joblib"
    joblib.dump({"k": "v"}, target)
    with pytest.raises(PersistError, match="expected list"):
        load_model(target, expected_class=list)


def test_load_model_missing_file_raises(tmp_path: Path) -> None:
    with pytest.raises(PersistError):
        load_model(tmp_path / "ghost.joblib")


def test_save_model_to_missing_parent_raises(tmp_path: Path) -> None:
    target = tmp_path / "missing" / "blob.joblib"
    with pytest.raises(PersistError):
        save_model({"a": 1}, target)
