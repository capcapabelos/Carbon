# _ml/publish.py — Full publish orchestrator
from __future__ import annotations

import hashlib
from typing import Any

from node._ml.http import request, _inject_external_source
from node._ml.model import Model, ModelVersion
from node.adapters.base import BaseAdapter


def publish(
    adapter: BaseAdapter,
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

    Usage:
        from node.ml import SklearnAdapter, publish

        version = publish(
            SklearnAdapter(clf),
            "churn-classifier",
            run_id=run.id,
            training_dataset="customers",
            evaluation_metrics={"auc": 0.87, "accuracy": 0.85},
        )
    """
    # 1. Serialize
    artifact_bytes = adapter.serialize()

    # 2. SHA-256 checksum
    sha256 = hashlib.sha256(artifact_bytes).hexdigest()

    # 3. Schema from adapter
    schema = adapter.schema()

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
