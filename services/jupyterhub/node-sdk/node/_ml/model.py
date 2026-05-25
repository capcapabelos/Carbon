# _ml/model.py
from __future__ import annotations

import hashlib
import io
from pathlib import Path
from typing import Any

from node._ml.http import request, request_multipart, _inject_external_source
from node._ml.errors import ChecksumMismatchError, NodeMLError


class ModelVersion:
    """A single version of a registered model."""

    def __init__(self, data: dict):
        self.id: str = data["id"]
        self.model_id: str = data["modelId"]
        self.model_name: str | None = data.get("modelName") or data.get("name")
        self.version: int = data.get("versionNumber", data.get("version"))
        self.adapter_class: str | None = data.get("adapterClass")
        self.status: str = data.get("status", "created")
        self.artifact_type: str | None = data.get("artifactType")
        self.schema_input: dict | None = data.get("schemaInput")
        self.schema_output: dict | None = data.get("schemaOutput")
        self.checksum_sha256: str | None = data.get("checksumSha256")
        self.created_at: str | None = data.get("createdAt")

    def predict(self, input_data: Any, *, alias: str | None = None) -> Any:
        """Convenience: forward to the serving endpoint."""
        target = f"{self.model_name}@{alias}" if alias else f"{self.model_name}/v{self.version}"
        return request("POST", f"/api/ml/predict/{target}", json={"input": input_data})

    def deploy(
        self,
        *,
        alias: str = "@production",
        cpu: float = 0.5,
        memory: str = "4G",
        max_replicas: int = 1,
        require_gpu: bool = False,
    ) -> "DeploymentClient":
        """Bind this version to ``alias`` and run the readiness probe.

        Returns a :class:`DeploymentClient` already at ``ready`` if the
        probe succeeded. The probe runs synchronously on the server side
        — load the adapter + (when signature non-empty) execute predict
        with a synth row. Failures raise :class:`DeployProbeFailedError`
        so users see the actual broken-adapter message instead of a
        silent ``failed`` state they'd discover later via ``predict``.

        Args:
            alias: Where to bind the version. Defaults to ``"@production"``;
                must start with ``@``.
            cpu: CPU cores. Stored declaratively today; future Fase wires
                to actual schedulers.
            memory: Memory limit (e.g. ``"4G"``). Same caveat as ``cpu``.
            max_replicas: Replica ceiling. Same caveat.
            require_gpu: GPU flag. Same caveat.

        Returns:
            A :class:`DeploymentClient` for further lifecycle ops
            (is_ready, scale, disable, predict, …).

        Raises:
            DeployFailedError: the deploy RPC rejected the call (version
                not ready, archived, model not found, etc.).
            DeployProbeFailedError: the probe ran but reported failure.

        Example:
            >>> y = Model.get("churn-classifier")
            >>> y_client = y.deploy(cpu=0.5, memory="4G", max_replicas=3)
            >>> y_client.is_ready()
            True
            >>> y_client.predict([{"feature_1": 0.1, "feature_2": 0.3}])
        """
        # Local import to avoid a circular reference (deployment.py
        # imports errors which we already pulled in at module load).
        from node._ml.deployment import DeploymentClient
        from node._ml.errors import DeployProbeFailedError

        if not self.model_name:
            raise NodeMLError(
                "deploy requires a model_name on the ModelVersion (was this row built "
                "from a raw dict missing 'modelName'?)",
                code="INVALID_INPUT",
            )

        resp = request(
            "POST",
            f"/api/sdk/v1/ml/models/{self.model_name}/deploy",
            json={
                "version": self.version,
                "alias": alias,
                "resources": {
                    "cpu": cpu,
                    "memory": memory,
                    "max_replicas": max_replicas,
                    "require_gpu": require_gpu,
                },
            },
            idempotent=True,
        )

        probe = resp.get("probe") or {}
        if probe.get("status") != "ok":
            raise DeployProbeFailedError(
                probe.get("error")
                or f"deploy probe failed at stage={probe.get('stage', 'unknown')}",
            )

        return DeploymentClient(
            model_name=self.model_name,
            alias=alias,
            state=resp["deployment"],
        )

    def download_artifact(
        self,
        target_path: str | Path | None = None,
        *,
        verify_checksum: bool = True,
        chunk_size: int = 64 * 1024,
        timeout_seconds: float = 300.0,
    ) -> bytes:
        """Download the serialised model bytes for this version.

        Args:
            target_path: If provided, the bytes are also written
                atomically (via ``.tmp`` rename) to this path before
                being returned. The parent directory is created on
                demand. The returned ``bytes`` are unchanged either way.
            verify_checksum: When True (default), the streamed bytes'
                sha256 is compared against the registry's stored
                ``artifact_hash``; a mismatch raises
                :class:`ChecksumMismatchError` and any partial file is
                unlinked. Set to False only when you accept the
                integrity risk (e.g. test fixtures, debugging).
            chunk_size: Streaming read chunk size — 64KB by default.
            timeout_seconds: httpx GET timeout — 5 min by default,
                generous for multi-hundred-MB artifacts on slow links.

        Returns:
            The raw artifact bytes — typically a joblib blob you'd feed
            into ``<Adapter>.deserialize(...)`` to reconstruct the
            wrapped model.

        Raises:
            VersionNotFoundError: this version no longer exists in
                the registry (archived hard-delete, or never persisted).
            WorkspaceMismatchError: this SDK session is scoped to a
                different workspace than the one owning the version.
            ChecksumMismatchError: bytes downloaded successfully but
                their sha256 doesn't match the registry's stored hash.
            NodeNetworkError: HTTP-level failure during the download
                (timeout, DNS, transport error). Already-written
                ``.tmp`` files are cleaned up before re-raising.

        Example:
            >>> n = Model.get("churn-classifier", alias="production")
            >>> bytes_data = n.download_artifact()
            >>> from churn_classifier_adapter import ChurnClassifierAdapter
            >>> adapter = ChurnClassifierAdapter.deserialize(bytes_data)
            >>> # Or pull straight to disk:
            >>> n.download_artifact("./local-model.joblib")
        """
        resp = request(
            "POST",
            f"/api/sdk/v1/ml/versions/{self.id}/download-url",
            json={"kind": "artifact"},
            idempotent=True,
        )
        signed_url = resp["signedUrl"]
        expected_sha = resp.get("sha256") if verify_checksum else None
        return _stream_download(
            signed_url,
            target_path=Path(target_path) if target_path else None,
            expected_sha256=expected_sha,
            chunk_size=chunk_size,
            timeout_seconds=timeout_seconds,
        )

    def download_adapter_source(
        self,
        target_path: str | Path,
        *,
        timeout_seconds: float = 60.0,
    ) -> Path:
        """Download the user-defined adapter ``.py`` shipped via
        :func:`publish` for this version.

        Returns the :class:`Path` written. Unlike :meth:`download_artifact`
        this method requires ``target_path`` — the adapter source is
        almost always wanted on disk (the user re-imports it as a
        module in their notebook), not as in-memory bytes.

        Raises:
            AdapterSourceNotFoundError: this version was published from
                a built-in algorithm (no user-defined ``.py`` was
                uploaded). The runner serves built-in versions natively
                — there's no source file to download.
            VersionNotFoundError, WorkspaceMismatchError, NodeNetworkError:
                same semantics as :meth:`download_artifact`.

        Example:
            >>> n = Model.get("churn-classifier")
            >>> n.download_adapter_source("./churn_classifier_adapter.py")
            >>> from churn_classifier_adapter import ChurnClassifierAdapter
        """
        target = Path(target_path)
        resp = request(
            "POST",
            f"/api/sdk/v1/ml/versions/{self.id}/download-url",
            json={"kind": "adapter_source"},
            idempotent=True,
        )
        signed_url = resp["signedUrl"]
        # No checksum stored for adapter sources — they're small text
        # files and the server-side path mapping already guarantees
        # we're fetching the right object.
        _stream_download(
            signed_url,
            target_path=target,
            expected_sha256=None,
            timeout_seconds=timeout_seconds,
        )
        return target

    def __repr__(self) -> str:
        name = self.model_name or self.model_id
        return f"<ModelVersion {name}:v{self.version} ({self.adapter_class})>"


class Model:
    """Registered model in the workspace registry."""

    def __init__(self, data: dict):
        self.id: str = data["id"]
        self.name: str = data["name"]
        self.status: str = data.get("status", "active")
        self.description: str | None = data.get("description")
        self.framework_hint: str | None = data.get("frameworkHint")
        self.created_at: str | None = data.get("createdAt")

    def __repr__(self) -> str:
        return f"<Model id={self.id} name={self.name} status={self.status}>"

    # ── Class methods ──────────────────────────────────────────

    @classmethod
    def list(cls) -> list[Model]:
        """List all models in the workspace."""
        resp = request("GET", "/api/sdk/v1/ml/models")
        return [cls(m) for m in resp.get("models", [])]

    @classmethod
    def get(cls, name_or_id: str, *, version: int | None = None, alias: str | None = None) -> ModelVersion:
        """Fetch a specific version of a model.
        
        Resolution order: alias > version > latest published.
        """
        if version is not None and alias is not None:
            raise ValueError("specify version OR alias, not both")
            
        resp = request("GET", f"/api/sdk/v1/ml/models/{name_or_id}")
        model_data = resp.get("model", resp)
        versions = model_data.get("versions", [])
        aliases = model_data.get("aliases", [])
        
        resolved_version = None
        
        from node._ml.errors import VersionNotFoundError

        if alias is not None:
            target_version_id = None
            for a in aliases:
                if a["alias"] == alias:
                    target_version_id = a["versionId"]
                    break
            if target_version_id is None:
                raise VersionNotFoundError(f"Alias '{alias}' not found")
            for v in versions:
                if v["id"] == target_version_id:
                    resolved_version = v
                    break
        elif version is not None:
            for v in versions:
                if v.get("versionNumber") == version or v.get("version") == version:
                    resolved_version = v
                    break
            if resolved_version is None:
                raise VersionNotFoundError(f"Version {version} not found")
        else:
            # Upload-lifecycle status from 20260822: uploading | validating
            # | ready | failed. 'ready' is the terminal-success state and
            # the only one safe to serve. ('published' was a parallel-design
            # vocabulary from the parked ml_models migration; never landed
            # on the legacy schema we actually run.)
            ready = [v for v in versions if v.get("status") == "ready"]
            if ready:
                resolved_version = max(ready, key=lambda x: x.get("versionNumber", x.get("version", 0)))
            elif versions:
                resolved_version = max(versions, key=lambda x: x.get("versionNumber", x.get("version", 0)))

        if resolved_version is None:
            raise VersionNotFoundError(f"No versions found for model {name_or_id}")
            
        resolved_version["modelName"] = model_data["name"]
        return ModelVersion(resolved_version)

    @classmethod
    def register(
        cls,
        name: str,
        *,
        description: str | None = None,
        framework_hint: str | None = None,
        metadata: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> Model:
        body: dict[str, Any] = {"name": name}
        if description is not None:
            body["description"] = description
        if framework_hint is not None:
            body["frameworkHint"] = framework_hint
        body["metadata"] = _inject_external_source(metadata)

        resp = request(
            "POST",
            "/api/sdk/v1/ml/models",
            json=body,
            idempotent=True,
            idempotency_key=idempotency_key,
        )
        return cls(resp.get("model", resp))

    @classmethod
    def register_version(
        cls,
        model_name: str,
        *,
        adapter_class: str,
        artifact: bytes,
        artifact_checksum: str | None = None,
        description: str | None = None,
        framework_hint: str | None = None,
        schema_input: dict[str, Any] | None = None,
        schema_output: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
        run_id: str | None = None,
        adapter_source_bytes: bytes | None = None,
        idempotency_key: str | None = None,
    ) -> ModelVersion:
        """Register a new version for an existing model (multipart upload).

        When ``adapter_source_bytes`` is provided it's attached as a
        sibling multipart field (``adapter_source``) and the server
        persists the path on the version row alongside
        ``metadata.adapterClass``. The runner exec()s the file on load
        and resolves ``adapter_class`` as the symbol to instantiate.
        Both must be set together or both omitted — the server enforces
        this and the DB has a matching CHECK constraint.
        """
        import json

        meta: dict[str, Any] = {
            "adapterClass": adapter_class,
        }
        if artifact_checksum:
            meta["artifactChecksum"] = artifact_checksum
        if description:
            meta["description"] = description
        if framework_hint:
            meta["frameworkHint"] = framework_hint
        if schema_input:
            meta["schemaInput"] = schema_input
        if schema_output:
            meta["schemaOutput"] = schema_output
        if run_id:
            meta["runId"] = run_id
        if metadata:
            meta["metadata"] = metadata

        fields: dict[str, str] = {
            "metadata": json.dumps(meta),
        }

        files: dict[str, Any] = {
            "artifact": ("model.pkl", artifact, "application/octet-stream"),
        }
        if adapter_source_bytes is not None:
            files["adapter_source"] = (
                "adapter.py",
                adapter_source_bytes,
                "text/x-python",
            )

        resp = request_multipart(
            "POST",
            f"/api/sdk/v1/ml/models/{model_name}/versions",
            fields=fields,
            files=files,
            idempotent=True,
            idempotency_key=idempotency_key,
        )
        return ModelVersion(resp.get("version", resp))

    @classmethod
    def list_versions(
        cls,
        model_name_or_id: str,
        *,
        status: str | None = None,
    ) -> list[ModelVersion]:
        params = {}
        if status:
            params["status"] = status
        resp = request(
            "GET",
            f"/api/sdk/v1/ml/models/{model_name_or_id}/versions",
            params=params,
        )
        return [ModelVersion(v) for v in resp.get("versions", [])]


# ──────────────────────────────────────────────────────────────────
# Streaming download helper — shared between download_artifact and
# download_adapter_source. Lives at module level (not as a method) so
# the failure modes are easy to test in isolation and the import is
# self-contained.
# ──────────────────────────────────────────────────────────────────


def _stream_download(
    signed_url: str,
    *,
    target_path: Path | None,
    expected_sha256: str | None,
    chunk_size: int = 64 * 1024,
    timeout_seconds: float = 300.0,
) -> bytes:
    """GET ``signed_url`` chunk-by-chunk, returning the full bytes.

    Mechanics:
      * Buffers all chunks in memory AND streams to ``target_path``
        (when given) via a sibling ``<target>.tmp`` file that's
        atomically renamed on success.
      * Computes sha256 incrementally when ``expected_sha256`` is set
        and raises :class:`ChecksumMismatchError` on mismatch — the
        ``.tmp`` file is unlinked first so partial corruption can't
        leak.
      * HTTP-level errors (timeout, DNS, transport, non-2xx) are
        translated to :class:`NodeNetworkError` after cleanup.

    The buffered-in-memory return value is fine for typical ML models
    (sub-GB). Callers worried about RAM should pass a ``target_path``
    and immediately re-read from disk in their own chunked loop —
    holding the returned ``bytes`` is optional.
    """
    # Lazy import — keeps node-sdk import cost low for users who never
    # call download_*. Mirrors the pattern in _client.py.
    try:
        import httpx
    except ImportError as exc:
        raise RuntimeError(
            "node-sdk requires httpx for downloads. "
            "Reinstall with `pip install node-sdk`."
        ) from exc

    # Avoid `NodeNetworkError` import at module top; it lives in the
    # `transforms` package and dragging it in unconditionally would
    # bloat the _ml namespace.
    from node.transforms import NodeNetworkError

    sha = hashlib.sha256() if expected_sha256 else None
    chunks: list[bytes] = []
    tmp_path: Path | None = None
    out_handle = None

    if target_path is not None:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        # `.with_suffix(target.suffix + ".tmp")` would collapse on
        # paths without a suffix; concatenate at the string level
        # so adapter.py → adapter.py.tmp regardless.
        tmp_path = target_path.parent / (target_path.name + ".tmp")

    try:
        with httpx.stream(
            "GET",
            signed_url,
            timeout=timeout_seconds,
            follow_redirects=True,
        ) as r:
            r.raise_for_status()
            if tmp_path is not None:
                out_handle = tmp_path.open("wb")
            for chunk in r.iter_bytes(chunk_size):
                chunks.append(chunk)
                if sha is not None:
                    sha.update(chunk)
                if out_handle is not None:
                    out_handle.write(chunk)
    except (httpx.HTTPError, OSError) as exc:
        if out_handle is not None:
            out_handle.close()
            out_handle = None
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise NodeNetworkError(f"download failed: {exc}") from exc
    finally:
        if out_handle is not None:
            out_handle.close()

    if sha is not None and expected_sha256 is not None:
        actual = sha.hexdigest()
        if actual != expected_sha256:
            if tmp_path is not None and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            raise ChecksumMismatchError(
                f"sha256 mismatch: expected {expected_sha256}, got {actual}",
                code="ARTIFACT_CHECKSUM_MISMATCH",
            )

    # Promote tmp → final only after integrity check has passed.
    if target_path is not None and tmp_path is not None:
        tmp_path.replace(target_path)

    return b"".join(chunks)
