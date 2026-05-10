"""
Ontology Python SDK (Milestone 2)

Provides a Python interface for interacting with the Ontology API.
Handles HTTP requests, authentication, and error mapping.
"""

from typing import Optional, List, Dict, Any
from urllib.parse import urljoin
from uuid import uuid4

import requests


class OntologyError(Exception):
    """Base exception for ontology SDK errors."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class InvalidPropertiesError(OntologyError):
    """Raised when object properties are invalid."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class ObjectNotFoundError(OntologyError):
    """Raised when the requested object does not exist."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class InternalError(OntologyError):
    """Raised on server-side errors."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class InvalidInputError(OntologyError):
    """Raised on invalid input payload."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class ObjectTypeNotFoundError(OntologyError):
    """Raised when the requested object type does not exist."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class WorkspaceMismatchError(OntologyError):
    """Raised on workspace tenant mismatch."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


class PropertyDeprecatedError(OntologyError):
    """Raised when using a deprecated property."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)


_ERROR_MAP: Dict[str, type[OntologyError]] = {
    "INVALID_PROPERTIES": InvalidPropertiesError,
    "OBJECT_NOT_FOUND": ObjectNotFoundError,
    "INTERNAL_ERROR": InternalError,
    "INVALID_INPUT": InvalidInputError,
    "OBJECT_TYPE_NOT_FOUND": ObjectTypeNotFoundError,
    "WORKSPACE_MISMATCH": WorkspaceMismatchError,
    "PROPERTY_DEPRECATED": PropertyDeprecatedError,
}


class OntologyClient:
    """Main entry point for ontology operations."""

    def __init__(self, base_url: str, token: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = token

    def _get_headers(self) -> Dict[str, str]:
        """Build standard headers for authenticated requests."""
        return {
            "Authorization": f"Bearer {self._token}",
            "Content-Type": "application/json",
        }

    def _request(
        self,
        method: str,
        path: str,
        params: Optional[Dict[str, Any]] = None,
        json: Optional[Dict[str, Any]] = None,
    ) -> Any:
        """Internal HTTP helper.

        Builds the full URL, attaches auth headers, performs the
        request, and returns the JSON response. Raises on error.
        """
        url = urljoin(self._base_url + "/", path.lstrip("/"))
        headers = self._get_headers()
        resp = requests.request(method=method, url=url, params=params, json=json, headers=headers)

        if not resp.ok:
            body: Dict[str, Any] = {}
            try:
                body = resp.json()
            except Exception:
                pass
            code: str = body.get("error", "") if isinstance(body, dict) else ""
            message: str = body.get("message", "") if isinstance(body, dict) else ""
            exc_cls = _ERROR_MAP.get(code, OntologyError)
            raise exc_cls(code, message or f"HTTP {resp.status_code}")

        return resp.json()

    def get(self, name_or_id: str) -> "ObjectTypeClient":
        """Retrieve ontology by name or ID."""
        return ObjectTypeClient(name_or_id, self)

    def object(self, id: str) -> "ObjectClient":
        """Get an object within a specific ontology context."""
        return ObjectClient(id, self)

    def link(self, source_object_id: str, target_object_id: str, link_type_id: str, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Create a link between two ontology objects."""
        key = idempotency_key or str(uuid4())
        payload = {
            "sourceObjectId": source_object_id,
            "targetObjectId": target_object_id,
            "linkTypeId": link_type_id,
            "idempotency_key": key,
        }
        return self._request("POST", "/api/sdk/v1/links", json=payload)

    def unlink(self, link_id: str, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Remove a link by its ID."""
        key = idempotency_key or str(uuid4())
        path = f"/api/sdk/v1/links/{link_id}"
        return self._request("DELETE", path, json={"idempotency_key": key})


class ObjectTypeClient:
    """Scoped client for a specific object type."""

    def __init__(self, name_or_id: str, client: OntologyClient) -> None:
        self.name_or_id = name_or_id
        self._client = client

    def create(self, primary_key: str, name: str, properties: Dict[str, Any], idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Create a new object of this type.

        If idempotency_key is not provided, generates one via uuid4.
        """
        key = idempotency_key or str(uuid4())
        payload = {
            "primaryKey": primary_key,
            "name": name,
            "properties": properties,
            "idempotency_key": key,
        }
        path = f"/api/sdk/v1/object-types/{self.name_or_id}/objects"
        return self._client._request("POST", path, json=payload)

    def batch(self, items: List[Dict[str, Any]], idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        items = [
            {
                **item,
                "idempotency_key": item.get("idempotency_key") or str(uuid4())
            }
            for item in items
        ]
        payload = {
            "items": items,
        }
        path = f"/api/sdk/v1/object-types/{self.name_or_id}/objects/batch"
        return self._client._request("POST", path, json=payload)

    def read(
        self,
        name: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 100,
        offset: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Read objects of this type with optional filters."""
        params: Dict[str, Any] = {}
        if name is not None:
            params["name"] = name
        if status is not None:
            params["status"] = status
        params["limit"] = limit
        if offset is not None:
            params["offset"] = offset

        path = f"/api/sdk/v1/object-types/{self.name_or_id}/objects"
        return self._client._request("GET", path, params=params)


class ObjectClient:
    """Scoped client for a single ontology object."""

    def __init__(self, object_id: str, client: OntologyClient) -> None:
        self.object_id = object_id
        self._client = client

    def get(self) -> Dict[str, Any]:
        """Retrieve the full object details."""
        path = f"/api/sdk/v1/objects/{self.object_id}"
        return self._client._request("GET", path)

    def delete(self, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Delete the object."""
        key = idempotency_key or str(uuid4())
        path = f"/api/sdk/v1/objects/{self.object_id}"
        return self._client._request("DELETE", path, json={"idempotency_key": key})

    def links(self) -> Dict[str, Any]:
        """List all links connected to this object."""
        path = f"/api/sdk/v1/objects/{self.object_id}/links"
        return self._client._request("GET", path)
