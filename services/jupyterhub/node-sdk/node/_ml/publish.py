# _ml/publish.py — Full publish orchestrator
from __future__ import annotations

import hashlib
import inspect
from pathlib import Path
from typing import Any

from node._ml.http import request, _inject_external_source
from node._ml.errors import NodeMLError
from node._ml.model import Model, ModelVersion
from node.adapters import wrap_model
from node.adapters.base import AdapterKind, ModelAdapter


def publish(
    model: Any,
    name: str,
    *,
    description: str | None = None,
    framework_hint: str | None = None,
    metadata: dict[str, Any] | None = None,
    run_id: str | None = None,
    training_dataset: str | None = None,
    training_dataset_txn_id: str | None = None,
    training_role: str = "training",
    evaluation_metrics: dict[str, float] | None = None,
    idempotency_key: str | None = None,
) -> ModelVersion:
    """Serialize a model, checksum it, register a new version, and
    attach lineage + evaluation metadata.

    ``model`` may be either a raw fitted model (scikit-learn, XGBoost,
    PyTorch — anything ``wrap_model`` knows about) or an explicit
    BaseAdapter subclass for advanced cases. Raw models get
    auto-wrapped in the matching built-in adapter so the common path
    is a one-liner:

        from sklearn.linear_model import LogisticRegression
        from node._ml import publish

        clf = LogisticRegression().fit(X, y)
        version = publish(clf, "churn-classifier")

    Power-user form with custom adapter + lineage:

        from node.adapters import BaseAdapter
        class MyAdapter(BaseAdapter): ...

        version = publish(
            MyAdapter(thing),
            "churn-classifier",
            run_id=run.id,
            training_dataset="customers",
            evaluation_metrics={"auc": 0.87, "accuracy": 0.85},
        )
    """
    # 0. Resolve to a BaseAdapter. Raises UnsupportedModelError with a
    #    clear pointer at the BaseAdapter escape hatch for unknown
    #    framework types — we never silently pickle.
    adapter: ModelAdapter = wrap_model(model)

    if adapter.kind == AdapterKind.EXTERNAL:
        raise NodeMLError(
            "External (hosted) adapters are registered through Studio's "
            "Import flow, not publish(): publish() serializes a local "
            "artifact, and an ExternalAdapter has none.",
            code="INVALID_INPUT",
        )

    # 1. Serialize
    artifact_bytes = adapter.serialize()

    # 2. SHA-256 checksum
    sha256 = hashlib.sha256(artifact_bytes).hexdigest()

    # 3. Schema from adapter
    schema = adapter.schema()

    # 3b. (Approach A) Try to capture the adapter source so the runner
    # can exec the user-defined class on load instead of needing it
    # baked-in. We skip uploading source for SDK built-in adapters
    # (sklearn/pytorch/xgboost/custom) since the runner already has
    # equivalent classes in its algorithm registry — uploading them
    # would just shadow built-ins and shift the runner onto the exec
    # path unnecessarily.
    adapter_source_bytes = _capture_user_adapter_source(adapter)

    # 4. Register version via multipart endpoint
    version = Model.register_version(
        name,
        adapter_class=adapter.adapter_class,
        artifact=artifact_bytes,
        artifact_checksum=sha256,
        description=description,
        framework_hint=framework_hint or adapter.framework_hint,
        schema_input=schema.get("input", {}),
        schema_output=schema.get("output", {}),
        metadata=metadata,
        run_id=run_id,
        adapter_source_bytes=adapter_source_bytes,
        idempotency_key=idempotency_key,
    )

    # 5. Attach lineage (training dataset)
    if training_dataset or training_dataset_txn_id:
        if isinstance(training_dataset, str):
            from node.transforms import Dataset
            dataset = Dataset.get(training_dataset)
            training_dataset = dataset.id
            if not training_dataset_txn_id:
                training_dataset_txn_id = dataset._current_transaction_id

        lineage_body: dict[str, Any] = {
            "datasetId": training_dataset or "",
            "datasetTxnId": training_dataset_txn_id,
            "role": training_role,
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/versions/{version.id}/lineage",
            json=lineage_body,
            idempotent=True,
        )

    # 6. Attach evaluation metrics
    if evaluation_metrics:
        for metric_name, metric_value in evaluation_metrics.items():
            request(
                "POST",
                f"/api/sdk/v1/ml/versions/{version.id}/evaluations",
                json={
                    "metricName": metric_name,
                    "metricValue": metric_value,
                },
                idempotent=True,
            )

    return version


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────

# Built-in adapter modules — when the adapter's class lives under one
# of these prefixes we skip the source-upload path. The runner already
# knows how to load these via its algorithm registry, and shipping
# source for them would just bloat storage + shadow built-ins.
_BUILTIN_ADAPTER_MODULE_PREFIXES = (
    "node.adapters.",
    "node._ml.adapters.",
)


def _capture_user_adapter_source(adapter: ModelAdapter) -> bytes | None:
    """Read the .py source for a user-defined BaseAdapter subclass.

    Returns ``None`` when:
      * the adapter is one of the SDK built-ins (sklearn/pytorch/xgboost/
        custom) — the runner ships those itself,
      * ``inspect`` can't locate the source (interactive REPL, exec'd
        string, frozen module, etc.).

    The runner will execute whatever bytes we send here in a fresh
    module namespace at predict-time, so the file must be self-contained
    (imports OK, but globals from the notebook are not in scope).
    """
    cls = adapter.__class__
    module_name = getattr(cls, "__module__", "")

    # Built-in adapter — fall through to the algorithm-registry path
    # in the runner.
    if module_name.startswith(_BUILTIN_ADAPTER_MODULE_PREFIXES):
        return None

    try:
        source_file = inspect.getsourcefile(cls)
    except (TypeError, OSError):
        return None

    if not source_file:
        return None

    try:
        return Path(source_file).read_bytes()
    except OSError:
        return None
