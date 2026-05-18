# _ml/run.py
from __future__ import annotations

from typing import Any

from node._ml.http import request, _inject_external_source


class Run:
    """Context manager for a training run.

    Usage:
        with Run.start(experiment="churn-q4") as run:
            run.log_param("n_estimators", "200")
            run.log_metric("auc", 0.87)
            run.log_tag("framework", "sklearn")
    """

    METRIC_BUFFER_MAX = 100

    def __init__(self, data: dict):
        self.id: str = data["id"]
        self.workspace_id: str = data["workspaceId"]
        self.status: str = data.get("status", "running")
        self.experiment_name: str | None = data.get("experimentName")
        self.name: str | None = data.get("name")
        self._metrics_buffer: list[dict[str, Any]] = []
        self._closed: bool = False

    # ── Lifecycle ──────────────────────────────────────────────

    @classmethod
    def start(
        cls,
        *,
        experiment: str | None = None,
        name: str | None = None,
        description: str | None = None,
        tags: dict[str, str | None] | None = None,
        idempotency_key: str | None = None,
    ) -> "Run":
        body: dict[str, Any] = {}
        if experiment is not None:
            body["experimentName"] = experiment
        if name is not None:
            body["name"] = name
        if description is not None:
            body["description"] = description
        if tags is not None:
            body["tags"] = tags

        resp = request(
            "POST",
            "/api/sdk/v1/ml/runs",
            json=body,
            idempotent=True,
            idempotency_key=idempotency_key,
        )
        return cls(resp["run"])

    # ── Params ─────────────────────────────────────────────────

    def log_param(self, key: str, value: str | int | float) -> None:
        """Log a single hyperparameter for this run."""
        payload = {
            "params": {str(key): str(value)},
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/params",
            json=payload,
            idempotent=True,
        )

    def log_params(self, mapping: dict[str, str | int | float]) -> None:
        """Log multiple hyperparameters at once."""
        if not mapping:
            return
        payload = {
            "params": {str(k): str(v) for k, v in mapping.items()},
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/params",
            json=payload,
            idempotent=True,
        )

    # ── Tags ───────────────────────────────────────────────────

    def log_tag(self, key: str, value: str | None = None) -> None:
        """Log a single tag for this run."""
        payload = {
            "tags": {str(key): str(value) if value is not None else None},
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/tags",
            json=payload,
            idempotent=True,
        )

    # ── Metrics ────────────────────────────────────────────────

    def log_metric(
        self,
        key: str,
        value: float,
        step: int | None = None,
    ) -> None:
        """Log a single metric, buffering up to METRIC_BUFFER_MAX points."""
        metric: dict[str, Any] = {
            "key": str(key),
            "value": float(value),
        }
        if step is not None:
            metric["step"] = step

        self._metrics_buffer.append(metric)
        if len(self._metrics_buffer) >= self.METRIC_BUFFER_MAX:
            self._flush_metrics()

    def _flush_metrics(self) -> None:
        if not self._metrics_buffer:
            return
        
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/metrics/batch",
            json={"metrics": self._metrics_buffer},
            idempotent=True,
        )
        self._metrics_buffer = []

    # ── Finalize ───────────────────────────────────────────────

    def finalize(self, status: str = "succeeded", idempotency_key: str | None = None) -> None:
        if self._closed:
            return
            
        self._flush_metrics()

        payload = {
            "status": status,
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/finalize",
            json=payload,
            idempotent=True,
            idempotency_key=idempotency_key,
        )
        self._closed = True

    # ── Context manager ────────────────────────────────────────

    def __enter__(self) -> "Run":
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> bool:
        status = "failed" if exc_type else "succeeded"
        try:
            self.finalize(status=status)
        except Exception:
            pass  # Don't shadow the original exception
        return False  # Don't swallow exceptions


