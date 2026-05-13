# _ml/model.py
from __future__ import annotations

import io
from typing import Any

from node._ml.http import request, request_multipart, _inject_external_source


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
        
        if alias is not None:
            target_version_id = None
            for a in aliases:
                if a["alias"] == alias:
                    target_version_id = a["versionId"]
                    break
            if target_version_id is None:
                from node._ml.errors import NodeMLError
                raise NodeMLError("VERSION_NOT_FOUND", f"Alias '{alias}' not found")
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
                from node._ml.errors import NodeMLError
                raise NodeMLError("VERSION_NOT_FOUND", f"Version {version} not found")
        else:
            published = [v for v in versions if v.get("status") == "published"]
            if published:
                resolved_version = max(published, key=lambda x: x.get("versionNumber", 0))
            elif versions:
                resolved_version = max(versions, key=lambda x: x.get("versionNumber", 0))
                
        if resolved_version is None:
            from node._ml.errors import NodeMLError
            raise NodeMLError("VERSION_NOT_FOUND", f"No versions found for model {name_or_id}")
            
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
        idempotency_key: str | None = None,
    ) -> ModelVersion:
        """Register a new version for an existing model (multipart upload)."""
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
