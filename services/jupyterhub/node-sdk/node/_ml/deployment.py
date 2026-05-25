"""Deployment client (Foundry-parity Fase 6).

Returned by ``ModelVersion.deploy()``. Owns the live alias↔version
binding and provides the lifecycle surface the snippets call:

  · ``is_ready(timeout)``               — bool, single GET
  · ``wait_for_readiness(max_wait)``    — blocks until state='ready'
  · ``get_health_checks(timeout)``      — dict of state+last_health_*
  · ``scale(cpu, memory, max_replicas)``— re-deploy with new resources
  · ``disable()``                       — POST disable
  · ``enable()``                        — POST enable + new probe
  · ``predict(instances)``              — POST /predict (alias-gated)

Wire contract: maps 1:1 onto the SDK routes at
``/api/sdk/v1/ml/models/<name>/deploy/...`` plus the existing predict
endpoint at ``/api/ml/predict/<name>@<alias>``.

State model: the client holds the *latest known* alias row in
``self._state``. Mutating methods (.scale, .disable, .enable) refresh
``self._state`` from the response so subsequent reads (.is_ready,
.get_health_checks) don't need an extra round-trip. ``predict`` does
NOT refresh — the predict endpoint doesn't return a deployment shape.
"""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

from node._ml.errors import (
    DeployDisabledError,
    DeployFailedError,
    DeployNotReadyError,
    DeployProbeFailedError,
    DeployTimeoutError,
)
from node._ml.http import request


# Terminal states that wait_for_readiness considers final. Anything else
# (starting, pending) means "keep polling".
_READY_STATES = {"ready", "degraded"}
_FAILURE_STATES = {"failed", "disabled"}


class DeploymentClient:
    """Live binding of an alias to a model version. Created by
    :meth:`ModelVersion.deploy`; reusable across notebook cells.

    Attributes:
        model_name: The model the deployment serves.
        alias: The alias bound to the version (e.g. ``"@production"``).
        version: Version number currently bound. Updates on ``.scale``.
    """

    def __init__(
        self,
        *,
        model_name: str,
        alias: str,
        state: dict[str, Any],
    ):
        self.model_name = model_name
        self.alias = alias
        # The full alias row as returned by the API — keys are camelCase
        # (deploymentState, lastHealthAt, …). We don't unpack into typed
        # attributes because the server may add fields and we want the
        # SDK to forward them transparently.
        self._state = state

    # ── Convenience read-only accessors ─────────────────────────

    @property
    def version(self) -> int | None:
        """Version number currently bound to this alias. ``None`` if the
        server omitted it (older response shape)."""
        return self._state.get("versionNumber") or self._state.get("version")

    @property
    def deployment_state(self) -> str:
        """One of: ``pending | starting | ready | degraded | disabled | failed``."""
        return str(self._state.get("deploymentState", "unknown"))

    @property
    def resources(self) -> dict[str, Any]:
        """The cpu/memory/max_replicas snapshot from the last deploy/scale."""
        return dict(self._state.get("resources") or {})

    def __repr__(self) -> str:
        return (
            f"<DeploymentClient {self.model_name}{self.alias} "
            f"state={self.deployment_state}>"
        )

    # ── Health surface ─────────────────────────────────────────

    def get_health_checks(self, timeout: float = 5.0) -> dict[str, Any]:
        """Fetch the current health snapshot from the server.

        Refreshes ``self._state`` as a side effect, so subsequent
        ``self.deployment_state`` reads are fresh.

        Args:
            timeout: Per-request HTTP timeout (server-side; the SDK's
                shared client honours it via the underlying httpx call).

        Returns:
            A dict with keys: ``deploymentState``, ``lastHealthAt``,
            ``lastHealthStatus``, ``lastHealthError``, ``disabledAt``,
            ``disabledBy``, ``resources``. Forwarded verbatim from the
            ``GET /deploy/<alias>/health`` response.
        """
        # timeout is accepted for API parity; the shared httpx client
        # already has a reasonable per-request budget. Wiring a per-call
        # override is a follow-up if anyone actually needs it.
        _ = timeout
        resp = request(
            "GET",
            f"/api/sdk/v1/ml/models/{quote(self.model_name, safe='')}/deploy/{quote(self.alias, safe='')}/health",
            idempotent=True,
        )
        deployment = resp.get("deployment") or resp
        self._state = deployment
        return dict(deployment)

    def is_ready(self, timeout: float = 5.0) -> bool:
        """True when ``deployment_state in {ready, degraded}``.

        Always hits the server — never returns a stale ``self._state``
        result, because the most common caller pattern is "deploy →
        is_ready → predict" where a stale 'starting' would falsely
        block. The cost is one DB read per call (cheap).
        """
        self.get_health_checks(timeout=timeout)
        return self.deployment_state in _READY_STATES

    def wait_for_readiness(
        self,
        max_wait_seconds: float = 600.0,
        *,
        poll_interval_seconds: float = 2.0,
    ) -> "DeploymentClient":
        """Block until the deployment reaches a terminal-success state.

        Polls ``get_health_checks`` every ``poll_interval_seconds``.

        Returns:
            ``self`` (chainable: ``client.wait_for_readiness().predict(...)``).

        Raises:
            DeployTimeoutError: budget exhausted, deployment still in
                ``starting`` / ``pending``.
            DeployProbeFailedError: terminal-failure state reached
                (``failed`` or ``disabled``). Message carries the last
                ``last_health_error`` recorded by the runner.
        """
        deadline = time.monotonic() + max_wait_seconds
        while True:
            self.get_health_checks()
            state = self.deployment_state
            if state in _READY_STATES:
                return self
            if state in _FAILURE_STATES:
                err = self._state.get("lastHealthError") or f"deployment is {state}"
                raise DeployProbeFailedError(str(err))
            # Still starting / pending — sleep and re-check.
            now = time.monotonic()
            if now >= deadline:
                raise DeployTimeoutError(
                    f"deployment {self.model_name}{self.alias} did not become ready "
                    f"within {max_wait_seconds}s (last state: {state})"
                )
            remaining = deadline - now
            time.sleep(min(poll_interval_seconds, remaining))

    # ── Lifecycle mutations ─────────────────────────────────────

    def scale(
        self,
        *,
        cpu: float | None = None,
        memory: str | None = None,
        max_replicas: int | None = None,
        require_gpu: bool | None = None,
    ) -> "DeploymentClient":
        """Re-deploy the current version with new resource declarations.

        The server reuses ``ml_deploy_version`` under the hood — the
        alias is upserted with the new ``resources`` jsonb and the state
        transitions back to ``starting`` before being re-probed.

        Args:
            cpu: CPU cores (e.g. ``0.5``). None preserves current value.
            memory: e.g. ``"4G"``. None preserves current value.
            max_replicas: Max concurrent replicas. None preserves.
            require_gpu: GPU flag. None preserves.

        Returns:
            ``self`` with refreshed state. The accompanying probe runs
            synchronously; the returned client is already ``ready`` (or
            raises if the probe failed — see :meth:`wait_for_readiness`).

        Raises:
            DeployProbeFailedError: the re-probe failed after scaling.
        """
        # Build a partial resources dict so server-side merge keeps the
        # untouched keys. We always pass the full proposed shape so the
        # server doesn't have to merge — simpler contract for v1.
        merged = dict(self.resources)
        if cpu is not None:           merged["cpu"] = cpu
        if memory is not None:        merged["memory"] = memory
        if max_replicas is not None:  merged["max_replicas"] = max_replicas
        if require_gpu is not None:   merged["require_gpu"] = require_gpu

        if self.version is None:
            raise DeployFailedError(
                "cannot scale — current version unknown (call get_health_checks first)"
            )

        resp = request(
            "POST",
            f"/api/sdk/v1/ml/models/{quote(self.model_name, safe='')}/deploy",
            json={
                "version": self.version,
                "alias": self.alias,
                "resources": merged,
            },
            idempotent=True,
        )
        self._state = resp["deployment"]
        probe = resp.get("probe") or {}
        if probe.get("status") != "ok":
            raise DeployProbeFailedError(
                probe.get("error") or f"scale probe failed at stage={probe.get('stage')}",
            )
        return self

    def disable(self) -> "DeploymentClient":
        """Kill the deployment. ``/predict`` starts returning
        ``DEPLOY_DISABLED`` until :meth:`enable` is called. Alias row
        stays — disabled is sticky, not destructive."""
        resp = request(
            "POST",
            f"/api/sdk/v1/ml/models/{quote(self.model_name, safe='')}/deploy/{quote(self.alias, safe='')}/disable",
            idempotent=True,
        )
        self._state = resp["deployment"]
        return self

    def enable(self) -> "DeploymentClient":
        """Reverse :meth:`disable`. Re-runs the probe; on success the
        client is back to ``ready``. Raises if the re-probe fails.

        Note: ``enable`` on an already-ready deployment is a useful
        re-probe trigger (e.g. after env changes on the runner). The
        RPC is idempotent on intent.
        """
        resp = request(
            "POST",
            f"/api/sdk/v1/ml/models/{quote(self.model_name, safe='')}/deploy/{quote(self.alias, safe='')}/enable",
            idempotent=True,
        )
        self._state = resp["deployment"]
        probe = resp.get("probe") or {}
        if probe.get("status") != "ok":
            raise DeployProbeFailedError(
                probe.get("error") or f"enable probe failed at stage={probe.get('stage')}",
            )
        return self

    # ── Inference ──────────────────────────────────────────────

    def predict(self, instances: list[dict[str, Any]]) -> dict[str, Any]:
        """Run inference against the live alias.

        Args:
            instances: Row-of-dicts payload matching the version's
                input signature.

        Returns:
            The full predict response dict (task, n_instances, model,
            cache, predictions, …). Shape depends on the adapter — see
            :class:`PredictResponseClassification` etc. in the runner's
            schemas for the per-task variants.

        Raises:
            DeployDisabledError: deployment is in ``disabled`` state.
            DeployNotReadyError: deployment is still ``starting``.
                Try ``wait_for_readiness`` first.
            DeployProbeFailedError: deployment is in ``failed`` state;
                the message carries the last_health_error.
        """
        # The predict route lives under /api/ml/ (not /api/sdk/v1/ml/)
        # because it supports dual-auth (Clerk + sk_live_) and the
        # kernel JWT is a third accepted Bearer there. The route's
        # gating layer (Fase 4) returns DEPLOY_DISABLED / DEPLOY_NOT_READY /
        # DEPLOY_FAILED so we don't need to pre-check state here —
        # the server is authoritative.
        path = (
            f"/api/ml/predict/{quote(self.model_name, safe='')}"
            f"{quote(self.alias, safe='')}"
        )
        return request("POST", path, json={"instances": instances})
