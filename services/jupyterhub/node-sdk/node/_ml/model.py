# _ml/model.py
from __future__ import annotations

from typing import Any

from node._ml.http import request, _inject_external_source


class Model:
    """Registry-side representation of an ML model."""

    def __init__(self, data: dict):
        self.id: str = data["id"]
        self.name: str = data["name"]
        self.workspace_id: str = data["workspaceId"]
        self.framework_hint: str | None = data.get("frameworkHint")
        self.status: str = data["status"]
        self.created_at: str = data["createdAt"]
        self.updated_at: str = data["updatedAt"]
        self.versions: list[ModelVersion] = [
            ModelVersion(v) for v in data.get("versions", [])
        ]
        self.aliases: list[dict[str, Any]] = data.get("aliases", [])
        self.version_count: int = data.get("versionCount", len(self.versions))

    # ── List ───────────────────────────────────────────────────

    @classmethod
    def list(
        cls,
        *,
        status: str | None = None,
        framework: str | None = None,
        search: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> list["Model"]:
        params: dict[str, Any] = {}
        if status is not None:
            params["status"] = status
        if framework is not None:
            params["framework"] = framework
        if search is not None:
            params["search"] = search
        if limit is not None:
            params["limit"] = limit
        if offset is not None:
            params["offset"] = offset

        resp = request("GET", "/api/sdk/v1/ml/models", params=params)
        return [cls(m) for m in resp["models"]]

    # ── Get / Detail ───────────────────────────────────────────

    @classmethod
    def get(cls, name_or_id: str) -> "Model":
        resp = request("GET", f"/api/sdk/v1/ml/models/{name_or_id}")
        return cls(resp)

    # ── Register version ───────────────────────────────────────

    @classmethod
    def register_version(
        cls,
        name_or_id: str,
        *,
        adapter_class: str,
        artifact: bytes,
        artifact_checksum: str,
        description: str | None = None,
        framework_hint: str | None = None,
        schema_input: dict[str, Any] | None = None,
        schema_output: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
        run_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> "ModelVersion":
        import json as _json
        from node._ml.http import request_multipart

        optional_meta: dict[str, Any] = {}
        if description is not None:
            optional_meta["description"] = description
        if framework_hint is not None:
            optional_meta["frameworkHint"] = framework_hint
        if schema_input is not None:
            optional_meta["schemaInput"] = schema_input
        if schema_output is not None:
            optional_meta["schemaOutput"] = schema_output
        if run_id is not None:
            optional_meta["runId"] = run_id
        # Inject external_source without overriding user-provided metadata fields
        optional_meta["metadata"] = _inject_external_source(metadata)

        # M1 contract: multipart/form-data with flat required fields + optional metadata JSON
        fields = {
            "adapterClass": adapter_class,
            "artifactChecksum": artifact_checksum,
            "metadata": _json.dumps(optional_meta),
        }
        files = {
            "artifact": ("model.bin", artifact, "application/octet-stream"),
        }
        resp = request_multipart(
            f"/api/sdk/v1/ml/models/{name_or_id}/versions",
            fields=fields,
            files=files,
            idempotency_key=idempotency_key,
        )
        return ModelVersion(resp["version"], model=resp.get("model"))


class ModelVersion:
    """A specific version of an ML model."""

    def __init__(self, data: dict, *, model: dict | None = None):
        self.id: str = data["id"]
        self.model_id: str = data["modelId"]
        self.version_number: int = data["versionNumber"]
        self.adapter_class: str = data["adapterClass"]
        self.status: str = data["status"]
        self.artifact_uri: str | None = data.get("artifactUri")
        self.artifact_checksum: str | None = data.get("artifactChecksum")
        self.schema_input: dict[str, Any] = data.get("schemaInput", {})
        self.schema_output: dict[str, Any] = data.get("schemaOutput", {})
        self.created_at: str = data["createdAt"]
        self.model: Model | None = Model(model) if model else None

    def __repr__(self) -> str:
        return (
            f"<ModelVersion id={self.id} "
            f"v{self.version_number} "
            f"({self.adapter_class})>"
        )


