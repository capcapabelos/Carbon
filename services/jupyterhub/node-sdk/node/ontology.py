"""
Ontology Python SDK (Milestone 2)

Parallel Python module to node.transforms that the data scientist uses from the notebook
with the same ergonomics.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, Generator, List, Optional
from uuid import uuid4

from ._client import client

__version__ = "0.10.0"

_idempotency_cache: dict[str, str] = {}


def _get_idempotency_key(explicit_key: Optional[str], scope: str) -> str:
    """Return an idempotency key for the given scope.

    If an explicit key is given, store it and return it.
    If the scope is already cached, return the cached key (retry-safe).
    Otherwise mint a new UUID4, cache it, and return it.
    """
    if explicit_key:
        _idempotency_cache[scope] = explicit_key
        return explicit_key
    if scope in _idempotency_cache:
        return _idempotency_cache[scope]
    new_key = str(uuid4())
    _idempotency_cache[scope] = new_key
    return new_key


def _build_audit_meta(user_meta: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Build the mandatory audit metadata block for all mutations."""
    audit = {
        "external_source": {
            "source": "sdk",
            "sdk_version": __version__,
            "sdk_module": "node.ontology",
            "actor": getattr(client, "actor", "sdk"),
            "recorded_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
    }
    if user_meta:
        return {**user_meta, **audit}
    return audit


class _ArchiveDescriptor:
    """Descriptor enabling Object.archive('id') and obj.archive() without isinstance hacks."""

    def __get__(self, obj: Any, objtype: Any = None) -> Any:
        if obj is None:
            # Class-level call: Object.archive("some_id")
            return objtype._archive_static
        # Instance-level call: obj.archive()
        return lambda idempotency_key=None: objtype._archive_static(
            obj.id, idempotency_key=idempotency_key
        )


@dataclass(frozen=True)
class Object:
    """A resolved ontology object."""
    id: str
    object_type_id: str
    primary_key: str
    name: Optional[str]
    status: str
    properties: Dict[str, Any]
    workspace_id: str
    created_at: str
    _raw: Dict[str, Any] = field(default_factory=dict, repr=False, compare=False, hash=False)

    @classmethod
    def _from_response(cls, data: Dict[str, Any]) -> "Object":
        return cls(
            id=data.get("id") or "",
            object_type_id=data.get("objectTypeId") or "",
            primary_key=data.get("primaryKey") or "",
            name=data.get("name"),
            status=data.get("status") or "",
            properties=data.get("properties") or {},
            workspace_id=data.get("workspaceId") or "",
            created_at=data.get("createdAt") or "",
            _raw=data,
        )

    @staticmethod
    def get(id: str) -> "Object":
        """Retrieve the full object details."""
        path = f"/api/sdk/v1/objects/{id}"
        data = client.request("GET", path)
        return Object._from_response(data.get("object") or data)

    # Enables both Object.archive("id") and obj.archive() — see _ArchiveDescriptor above.
    archive = _ArchiveDescriptor()

    @staticmethod
    def _archive_static(
        id: str,
        idempotency_key: Optional[str] = None,
    ) -> None:
        """Internal archive implementation used by both call styles."""
        key = _get_idempotency_key(idempotency_key, scope=f"archive:{id}")
        path = f"/api/sdk/v1/objects/{id}"
        payload = {
            "idempotency_key": key,
            "metadata": _build_audit_meta(),
        }
        client.request("DELETE", path, json=payload)

    def links(self) -> List["Link"]:
        """List all links connected to this object."""
        path = f"/api/sdk/v1/objects/{self.id}/links"
        data = client.request("GET", path)
        return [Link._from_response(x) for x in (data.get("links") or [])]

    def link_to(
        self,
        target_id: str,
        link_type_id: str,
        properties: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> "Link":
        """Create a link from this object to a target object."""
        return Link.create(
            source_object_id=self.id,
            target_object_id=target_id,
            link_type_id=link_type_id,
            properties=properties,
            idempotency_key=idempotency_key,
        )


@dataclass(frozen=True)
class ObjectPage:
    """A paginated page of ontology objects."""
    objects: list[Object]
    next_cursor: str | None
    has_more: bool

    @classmethod
    def _from_response(cls, data: Dict[str, Any]) -> "ObjectPage":
        return cls(
            objects=[Object._from_response(x) for x in (data.get("objects") or [])],
            next_cursor=data.get("next_cursor"),
            has_more=data.get("hasMore") or False,
        )


@dataclass(frozen=True)
class ObjectType:
    """A resolved ontology object type."""
    id: str
    name: str
    status: str
    workspace_id: str
    description: Optional[str]
    _raw: Dict[str, Any] = field(default_factory=dict, repr=False, compare=False, hash=False)

    @classmethod
    def _from_response(cls, data: Dict[str, Any]) -> "ObjectType":
        return cls(
            id=data.get("id") or "",
            name=data.get("name") or "",
            status=data.get("status") or "",
            workspace_id=data.get("workspaceId") or "",
            description=data.get("description"),
            _raw=data,
        )

    @staticmethod
    def get(name_or_id: str) -> "ObjectType":
        """Discovery for a specific object type."""
        path = f"/api/sdk/v1/object-types/{name_or_id}"
        data = client.request("GET", path)
        return ObjectType._from_response(data.get("objectType") or data)

    def upsert(
        self,
        primary_key: str,
        name: str,
        properties: Dict[str, Any],
        idempotency_key: Optional[str] = None,
    ) -> "Object":
        """Single upsert for an object of this type."""
        key = _get_idempotency_key(idempotency_key, scope=f"upsert:{self.id}:{primary_key}")
        payload = {
            "primaryKey": primary_key,
            "name": name,
            "properties": properties or {},
            "idempotency_key": key,
            "metadata": _build_audit_meta(),
        }
        path = f"/api/sdk/v1/object-types/{self.id}/objects"
        data = client.request("POST", path, json=payload)
        return Object._from_response(data.get("object") or data)

    def upsert_batch(
        self,
        items: List[Dict[str, Any]],
        idempotency_key: Optional[str] = None,
    ) -> List["Object"]:
        """Bulk upsert for objects of this type."""
        key = _get_idempotency_key(idempotency_key, scope=f"upsert_batch:{self.id}")
        normalized = [
            {
                **item,
                "idempotency_key": _get_idempotency_key(
                    item.get("idempotency_key"),
                    scope=f"upsert_batch_item:{self.id}:{item.get('primaryKey', idx)}",
                ),
            }
            for idx, item in enumerate(items)
        ]
        payload = {
            "items": normalized,
            "idempotency_key": key,
            "metadata": _build_audit_meta(),
        }
        path = f"/api/sdk/v1/object-types/{self.id}/objects/batch"
        data = client.request("POST", path, json=payload)
        return [Object._from_response(x) for x in (data.get("objects") or [])]

    def read(
        self,
        filters: Optional[Dict[str, Any]] = None,
        limit: int = 100,
        cursor: Optional[str] = None,
    ) -> "ObjectPage":
        """Query objects with pagination and filters."""
        params: Dict[str, Any] = {"limit": limit}
        if cursor is not None:
            params["cursor"] = cursor
        if filters:
            params["filters"] = json.dumps(filters)
        path = f"/api/sdk/v1/object-types/{self.id}/objects"
        data = client.request("GET", path, params=params)
        return ObjectPage._from_response(data)

    def iter_all(self, filters: Optional[Dict[str, Any]] = None, batch_size: int = 100) -> Generator["Object", None, None]:
        """Iterate over all objects, handling cursor pagination automatically."""
        cursor: Optional[str] = None
        while True:
            page = self.read(filters=filters, limit=batch_size, cursor=cursor)
            yield from page.objects
            if not page.has_more:
                break
            cursor = page.next_cursor


@dataclass(frozen=True)
class Link:
    """A resolved ontology link."""
    id: str
    link_type_id: str
    source_object_id: str
    target_object_id: str
    workspace_id: str
    _raw: Dict[str, Any] = field(default_factory=dict, repr=False, compare=False, hash=False)

    @classmethod
    def _from_response(cls, data: Dict[str, Any]) -> "Link":
        return cls(
            id=data.get("id") or "",
            link_type_id=data.get("linkTypeId") or "",
            source_object_id=data.get("sourceObjectId") or "",
            target_object_id=data.get("targetObjectId") or "",
            workspace_id=data.get("workspaceId") or "",
            _raw=data,
        )

    @staticmethod
    def create(
        source_object_id: str,
        target_object_id: str,
        link_type_id: str,
        properties: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> "Link":
        """Create a link between two ontology objects."""
        key = _get_idempotency_key(
            idempotency_key,
            scope=f"link:{source_object_id}:{target_object_id}:{link_type_id}",
        )
        payload = {
            "sourceObjectId": source_object_id,
            "targetObjectId": target_object_id,
            "linkTypeId": link_type_id,
            "properties": properties or {},
            "idempotency_key": key,
            "metadata": _build_audit_meta(),
        }
        data = client.request("POST", "/api/sdk/v1/links", json=payload)
        return Link._from_response(data.get("link") or data)

    @staticmethod
    def delete(id: str, idempotency_key: Optional[str] = None) -> None:
        """Remove a link by its ID."""
        key = _get_idempotency_key(idempotency_key, scope=f"unlink:{id}")
        path = f"/api/sdk/v1/links/{id}"
        payload = {
            "idempotency_key": key,
            "metadata": _build_audit_meta(),
        }
        client.request("DELETE", path, json=payload)
