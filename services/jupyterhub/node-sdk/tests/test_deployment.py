"""Tests for DeploymentClient + ModelVersion.deploy (Fase 6).

Covers the full SDK surface added by PR3:

  * ModelVersion.deploy()
      - calls POST /api/sdk/v1/ml/models/<name>/deploy with the right body
      - returns a DeploymentClient whose state matches the response
      - raises DeployProbeFailedError when the probe outcome is 'failed'

  * DeploymentClient.is_ready / get_health_checks
      - hits GET /deploy/<alias>/health and updates self._state
      - is_ready returns True for ready+degraded, False otherwise

  * DeploymentClient.wait_for_readiness
      - polls until state='ready'
      - raises DeployTimeoutError on budget exhaustion
      - raises DeployProbeFailedError on terminal-failure state

  * DeploymentClient.scale / disable / enable
      - call the right routes
      - refresh self._state from the response
      - enable raises if the re-probe failed

  * DeploymentClient.predict
      - calls POST /api/ml/predict/<name>@<alias>
      - propagates DeployDisabledError when the gate returns 503

The Python ``request`` helper from `_ml.http` is mocked via patch so no
network or auth state is needed.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import patch, MagicMock

import pytest

from node._ml.errors import (
    DeployDisabledError,
    DeployProbeFailedError,
    DeployTimeoutError,
)
from node._ml.deployment import DeploymentClient
from node._ml.model import ModelVersion


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _alias_row(
    *,
    state: str = "ready",
    last_error: str | None = None,
    version: int = 3,
    resources: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a fake alias-row dict matching the server's camelCase shape."""
    return {
        "id": "alias-uuid",
        "modelId": "model-uuid",
        "versionId": "version-uuid",
        "versionNumber": version,
        "deploymentState": state,
        "resources": resources or {"cpu": 0.5, "memory": "4G", "max_replicas": 1},
        "lastHealthAt": "2026-05-25T10:00:00Z",
        "lastHealthStatus": "ok" if state == "ready" else "failed",
        "lastHealthError": last_error,
        "disabledAt": None,
        "disabledBy": None,
    }


def _model_version(model_name: str = "churn") -> ModelVersion:
    return ModelVersion(
        {
            "id": "version-uuid",
            "modelId": "model-uuid",
            "modelName": model_name,
            "version": 3,
            "status": "ready",
        }
    )


# ──────────────────────────────────────────────────────────────────
# ModelVersion.deploy
# ──────────────────────────────────────────────────────────────────


class TestModelVersionDeploy:
    def test_happy_path_returns_client_with_ready_state(self) -> None:
        v = _model_version()
        with patch("node._ml.model.request") as req:
            req.return_value = {
                "deployment": _alias_row(state="ready"),
                "probe": {"status": "ok", "error": None, "stage": "complete",
                          "latency_ms": 12, "cache_hit": False},
            }
            client = v.deploy(cpu=0.5, memory="4G", max_replicas=3)

        assert isinstance(client, DeploymentClient)
        assert client.alias == "@production"
        assert client.model_name == "churn"
        assert client.deployment_state == "ready"
        assert client.version == 3

        # Verify the wire shape sent to the server.
        method, path = req.call_args.args[0], req.call_args.args[1]
        assert method == "POST"
        assert path == "/api/sdk/v1/ml/models/churn/deploy"
        body = req.call_args.kwargs["json"]
        assert body["version"] == 3
        assert body["alias"] == "@production"
        assert body["resources"]["cpu"] == 0.5
        assert body["resources"]["memory"] == "4G"
        assert body["resources"]["max_replicas"] == 3
        assert req.call_args.kwargs["idempotent"] is True

    def test_custom_alias_is_forwarded(self) -> None:
        v = _model_version()
        with patch("node._ml.model.request") as req:
            req.return_value = {
                "deployment": _alias_row(state="ready"),
                "probe": {"status": "ok", "stage": "complete", "error": None,
                          "latency_ms": 1, "cache_hit": True},
            }
            v.deploy(alias="@canary")
        assert req.call_args.kwargs["json"]["alias"] == "@canary"

    def test_failed_probe_raises_deploy_probe_failed(self) -> None:
        v = _model_version()
        with patch("node._ml.model.request") as req:
            req.return_value = {
                "deployment": _alias_row(state="failed", last_error="no module 'xgboost'"),
                "probe": {"status": "failed", "stage": "load",
                          "error": "no module 'xgboost'", "latency_ms": 50, "cache_hit": False},
            }
            with pytest.raises(DeployProbeFailedError) as exc_info:
                v.deploy()
            assert "xgboost" in str(exc_info.value)
            assert exc_info.value.code == "DEPLOY_FAILED_PROBE"

    def test_missing_model_name_raises(self) -> None:
        v = ModelVersion({"id": "v", "modelId": "m", "version": 1})
        # modelName missing → self.model_name is None
        with pytest.raises(Exception) as exc_info:
            v.deploy()
        assert "model_name" in str(exc_info.value).lower()


# ──────────────────────────────────────────────────────────────────
# DeploymentClient.get_health_checks / is_ready
# ──────────────────────────────────────────────────────────────────


class TestHealthSurface:
    def test_get_health_checks_hits_health_endpoint_and_updates_state(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row(state="starting"))
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="ready")}
            result = c.get_health_checks()
        assert req.call_args.args == ("GET", "/api/sdk/v1/ml/models/churn/deploy/%40production/health")
        assert req.call_args.kwargs["idempotent"] is True
        assert c.deployment_state == "ready"
        assert result["deploymentState"] == "ready"

    def test_is_ready_true_for_ready(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="ready")}
            assert c.is_ready() is True

    def test_is_ready_true_for_degraded(self) -> None:
        """degraded counts as ready — the deployment is still serving,
        just had a recent failed re-probe."""
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="degraded")}
            assert c.is_ready() is True

    def test_is_ready_false_for_starting(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="starting")}
            assert c.is_ready() is False

    def test_is_ready_false_for_disabled(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="disabled")}
            assert c.is_ready() is False


# ──────────────────────────────────────────────────────────────────
# DeploymentClient.wait_for_readiness
# ──────────────────────────────────────────────────────────────────


class TestWaitForReadiness:
    def test_returns_immediately_when_already_ready(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="ready")}
            with patch("node._ml.deployment.time.sleep") as sleep:
                result = c.wait_for_readiness(max_wait_seconds=10)
        assert result is c
        sleep.assert_not_called()

    def test_polls_until_ready(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        side_effects = [
            {"deployment": _alias_row(state="starting")},
            {"deployment": _alias_row(state="starting")},
            {"deployment": _alias_row(state="ready")},
        ]
        with patch("node._ml.deployment.request", side_effect=side_effects):
            with patch("node._ml.deployment.time.sleep") as sleep:
                result = c.wait_for_readiness(max_wait_seconds=60, poll_interval_seconds=0.1)
        assert result is c
        assert sleep.call_count == 2  # two starting → sleep, then ready

    def test_raises_on_failed_state(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch(
            "node._ml.deployment.request",
            return_value={"deployment": _alias_row(state="failed", last_error="adapter crashed")},
        ):
            with patch("node._ml.deployment.time.sleep"):
                with pytest.raises(DeployProbeFailedError) as exc_info:
                    c.wait_for_readiness(max_wait_seconds=10)
        assert "adapter crashed" in str(exc_info.value)

    def test_raises_on_disabled_state(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch(
            "node._ml.deployment.request",
            return_value={"deployment": _alias_row(state="disabled")},
        ):
            with patch("node._ml.deployment.time.sleep"):
                with pytest.raises(DeployProbeFailedError):
                    c.wait_for_readiness(max_wait_seconds=10)

    def test_timeout_raises_deploy_timeout(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        # All responses keep state='starting' → wait should exhaust budget.
        with patch(
            "node._ml.deployment.request",
            return_value={"deployment": _alias_row(state="starting")},
        ):
            # Fake time so we don't actually wait.
            now = [0.0]
            def fake_monotonic() -> float:
                return now[0]
            def fake_sleep(s: float) -> None:
                now[0] += s
            with patch("node._ml.deployment.time.monotonic", side_effect=fake_monotonic):
                with patch("node._ml.deployment.time.sleep", side_effect=fake_sleep):
                    with pytest.raises(DeployTimeoutError) as exc_info:
                        c.wait_for_readiness(max_wait_seconds=5, poll_interval_seconds=1)
        assert "did not become ready" in str(exc_info.value)
        assert exc_info.value.code == "DEPLOY_TIMEOUT"


# ──────────────────────────────────────────────────────────────────
# DeploymentClient.scale / disable / enable
# ──────────────────────────────────────────────────────────────────


class TestLifecycleMutations:
    def test_scale_merges_with_existing_resources(self) -> None:
        c = DeploymentClient(
            model_name="churn",
            alias="@production",
            state=_alias_row(resources={"cpu": 0.5, "memory": "1G", "max_replicas": 1}),
        )
        with patch("node._ml.deployment.request") as req:
            req.return_value = {
                "deployment": _alias_row(
                    state="ready",
                    resources={"cpu": 1.0, "memory": "1G", "max_replicas": 1},
                ),
                "probe": {"status": "ok", "stage": "complete", "error": None,
                          "latency_ms": 5, "cache_hit": True},
            }
            c.scale(cpu=1.0)
        # cpu overridden; memory + max_replicas preserved from previous state.
        body = req.call_args.kwargs["json"]
        assert body["resources"]["cpu"] == 1.0
        assert body["resources"]["memory"] == "1G"
        assert body["resources"]["max_replicas"] == 1
        # POSTs to the same deploy endpoint (re-deploy under the hood).
        assert req.call_args.args[1] == "/api/sdk/v1/ml/models/churn/deploy"
        assert c.deployment_state == "ready"
        assert c.resources["cpu"] == 1.0

    def test_scale_raises_when_probe_fails(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch(
            "node._ml.deployment.request",
            return_value={
                "deployment": _alias_row(state="failed"),
                "probe": {"status": "failed", "stage": "load", "error": "OOM",
                          "latency_ms": 200, "cache_hit": False},
            },
        ):
            with pytest.raises(DeployProbeFailedError) as exc_info:
                c.scale(memory="32G")
        assert "OOM" in str(exc_info.value)

    def test_disable_hits_disable_endpoint(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {"deployment": _alias_row(state="disabled")}
            c.disable()
        assert req.call_args.args == (
            "POST",
            "/api/sdk/v1/ml/models/churn/deploy/%40production/disable",
        )
        assert c.deployment_state == "disabled"

    def test_enable_re_probes_and_succeeds(self) -> None:
        c = DeploymentClient(
            model_name="churn",
            alias="@production",
            state=_alias_row(state="disabled"),
        )
        with patch("node._ml.deployment.request") as req:
            req.return_value = {
                "deployment": _alias_row(state="ready"),
                "probe": {"status": "ok", "stage": "complete", "error": None,
                          "latency_ms": 10, "cache_hit": True},
            }
            c.enable()
        assert req.call_args.args[1] == "/api/sdk/v1/ml/models/churn/deploy/%40production/enable"
        assert c.deployment_state == "ready"

    def test_enable_raises_when_reprobe_fails(self) -> None:
        c = DeploymentClient(
            model_name="churn",
            alias="@production",
            state=_alias_row(state="disabled"),
        )
        with patch(
            "node._ml.deployment.request",
            return_value={
                "deployment": _alias_row(state="failed"),
                "probe": {"status": "failed", "stage": "load", "error": "bad adapter",
                          "latency_ms": 5, "cache_hit": False},
            },
        ):
            with pytest.raises(DeployProbeFailedError):
                c.enable()


# ──────────────────────────────────────────────────────────────────
# DeploymentClient.predict
# ──────────────────────────────────────────────────────────────────


class TestPredict:
    def test_predict_hits_predict_route_with_instances(self) -> None:
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch("node._ml.deployment.request") as req:
            req.return_value = {
                "task": "multiclass_classification",
                "n_instances": 1,
                "predictions": [0],
                "probabilities": [[0.6, 0.4]],
                "classes": [0, 1],
                "model": {}, "cache": {"hit": True},
            }
            result = c.predict([{"x": 1, "y": 2}])
        assert req.call_args.args == (
            "POST",
            "/api/ml/predict/churn%40production",
        )
        assert req.call_args.kwargs["json"] == {"instances": [{"x": 1, "y": 2}]}
        assert result["predictions"] == [0]

    def test_predict_propagates_deploy_disabled(self) -> None:
        """The /predict gate returns 503 + DEPLOY_DISABLED when the
        alias is disabled. translate_error maps it to DeployDisabledError;
        we just verify the SDK doesn't swallow it."""
        c = DeploymentClient(model_name="churn", alias="@production", state=_alias_row())
        with patch(
            "node._ml.deployment.request",
            side_effect=DeployDisabledError("deployment was disabled by an operator"),
        ):
            with pytest.raises(DeployDisabledError):
                c.predict([{"x": 1}])
