"""Per-task result dataclasses for adapter ``predict()`` calls.

PR6.1 introduces a uniform predict contract across all 12 adapters:

    predict(model, X) -> PredictResult

Each adapter returns one of these task-specific dataclasses. The
serving router (PR6.4) discriminates on the dataclass type to assemble
the JSON response; the algorithm ``evaluate()`` functions consume the
same result types so there's a single code path for inference.

All fields are plain Python lists / floats so the dataclasses are
trivially serialisable to JSON (no NumPy scalars leaking into the
wire shape).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Union


@dataclass(frozen=True)
class ClassificationPredictResult:
    """Output of every classifier adapter (binary + multiclass).

    ``predictions`` carries the decoded class labels — i.e. the original
    label values seen at fit time, not the LabelEncoder's integer codes.
    ``probabilities`` is row-major: outer list = rows, inner = classes
    in the same order as ``classes``.
    """

    predictions: list[Any]
    probabilities: list[list[float]]
    classes: list[Any]


@dataclass(frozen=True)
class RegressionPredictResult:
    """Output of every regressor adapter."""

    predictions: list[float]


@dataclass(frozen=True)
class ClusteringPredictResult:
    """Output of clustering adapters (KMeans).

    ``clusters`` are the integer cluster ids assigned by the model.
    """

    clusters: list[int]


@dataclass(frozen=True)
class AnomalyPredictResult:
    """Output of anomaly detection adapters (IsolationForest).

    ``anomaly_scores`` follows the convention ``higher = more anomalous``
    so the serving consumer doesn't need to know about sklearn's
    ``score_samples`` sign convention. ``is_anomaly`` is the model's own
    binary call (True = outlier).
    """

    anomaly_scores: list[float]
    is_anomaly: list[bool]


PredictResult = Union[
    ClassificationPredictResult,
    RegressionPredictResult,
    ClusteringPredictResult,
    AnomalyPredictResult,
]


__all__ = [
    "ClassificationPredictResult",
    "RegressionPredictResult",
    "ClusteringPredictResult",
    "AnomalyPredictResult",
    "PredictResult",
]
