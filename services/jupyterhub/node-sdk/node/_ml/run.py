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

    Metrics are buffered and flushed every METRIC_BUFFER_MAX calls
    or on context exit / finalize. Params and tags flush immediately.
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
        metadata: dict[str, Any] | None = None,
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
        body["metadata"] = _inject_external_source(metadata)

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
            "metadata": _inject_external_source(None),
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
            "metadata": _inject_external_source(None),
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
            "metadata": _inject_external_source(None),
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/params",
            json=payload,
            idempotent=True,
        )

    # ── Metrics ────────────────────────────────────────────────

    def log_metric(
        self,
        key: str,
        value: float,
        step: int | None = None,
        idempotency_key: str | None = None,
    ) -> None:
        """Log a metric value.

        Buffers in-memory; flushes to the server when the buffer
        reaches METRIC_BUFFER_MAX items or on finalize / context exit.
        """
        self._metrics_buffer.append({
            "key": str(key),
            "value": float(value),
            "step": step,
        })
        if len(self._metrics_buffer) >= self.METRIC_BUFFER_MAX:
            self._flush_metrics()

    # ── Finalize ───────────────────────────────────────────────

    def finalize(self, status: str = "finished", idempotency_key: str | None = None) -> None:
        if self._closed:
            return
        self._flush_metrics()

        payload = {
            "status": status,
            "metadata": _inject_external_source(None),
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
        status = "failed" if exc_type else "finished"
        try:
            self.finalize(status=status)
        except Exception:
            pass  # Don't shadow the original exception
        return False  # Don't swallow exceptions

    # ── Internal ───────────────────────────────────────────────

    def _flush_metrics(self) -> None:
        if not self._metrics_buffer:
            return
        payload = {
            "metrics": self._metrics_buffer,
            "metadata": _inject_external_source(None),
        }
        request(
            "POST",
            f"/api/sdk/v1/ml/runs/{self.id}/metrics/batch",
            json=payload,
            idempotent=True,
        )
        self._metrics_buffer.clear()
