# adapters/base.py
#
# The model-adapter contract. Stdlib-only (abc/dataclasses/enum/typing)
# so the ml-runner can vendor this file verbatim as its import shim —
# one source of truth, no hand-written mirror to drift.
#
# Two sealed kinds hang off a shared root:
#   ModelAdapter  — predict() + schema() + a frozen `kind` discriminant
#   ├─ BaseAdapter    (kind=UPLOAD)   wraps local model bytes
#   └─ ExternalAdapter (kind=EXTERNAL) consumes a hosted endpoint
# An adapter is exactly one kind; mixing the bases raises at definition.

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Any, ClassVar, Mapping, Optional, Protocol, runtime_checkable

CONTRACT_VERSION = 2


class AdapterKind(str, Enum):
    UPLOAD = "upload"
    EXTERNAL = "external"


@dataclass(frozen=True)
class ExternalConnection:
    """How to reach a hosted model. Injected into an ExternalAdapter at
    serve time; built by explicit field projection so config-schema
    growth can never break construction."""

    url: str
    method: str = "POST"
    headers: Optional[dict[str, str]] = None
    auth_type: str = "none"
    auth_token: Optional[str] = None

    @classmethod
    def from_config(cls, cfg: dict[str, Any]) -> "ExternalConnection":
        return cls(
            url=cfg["url"],
            method=cfg.get("method", "POST"),
            headers=cfg.get("headers"),
            auth_type=cfg.get("authType", cfg.get("auth_type", "none")),
            auth_token=cfg.get("authToken", cfg.get("auth_token")),
        )


class EgressError(Exception):
    """A guarded-egress failure: a guard rejected the call, or the upstream
    errored when surfaced via raise_for_status(). `code` carries the wire
    reason so adapters may branch on it."""

    def __init__(
        self,
        code: str,
        message: str = "",
        status_code: Optional[int] = None,
        retry_after_ms: Optional[int] = None,
    ) -> None:
        super().__init__(f"[egress] {code}: {message}" if message else f"[egress] {code}")
        self.code = code
        self.status_code = status_code
        self.retry_after_ms = retry_after_ms


@runtime_checkable
class EgressResponse(Protocol):
    """One guarded upstream response — the requests/httpx slice a REST
    adapter actually touches, so a notebook fake is a few lines."""

    status_code: int

    def json(self) -> Any: ...

    @property
    def text(self) -> str: ...

    @property
    def headers(self) -> Mapping[str, str]: ...

    def raise_for_status(self) -> "EgressResponse": ...


@runtime_checkable
class EgressClient(Protocol):
    """Request-scoped guarded HTTP egress. Every call is mediated by the
    platform (SSRF guard, circuit breaker, origin-pinned auth injection,
    size/timeout/deadline clamps); the adapter never holds a token and
    never opens its own socket through this surface. A non-2xx upstream is
    returned as an EgressResponse; a guard block raises EgressError."""

    def request(
        self,
        method: str,
        url: str,
        *,
        json: Any = None,
        params: Optional[Mapping[str, str]] = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> EgressResponse: ...

    def post(
        self,
        url: str,
        *,
        json: Any = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> EgressResponse: ...

    def get(
        self,
        url: str,
        *,
        params: Optional[Mapping[str, str]] = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> EgressResponse: ...


@dataclass(frozen=True)
class RedactedConnection:
    """Non-secret projection of external_config handed to an ExternalAdapter
    at serve time. No auth_token field exists — the adapter cannot read a
    credential it never receives; the platform attaches auth on the outbound
    hop the adapter cannot observe."""

    url: str
    method: str = "POST"
    headers: Optional[dict[str, str]] = None
    auth_type: str = "none"

    @classmethod
    def from_projection(cls, p: dict[str, Any]) -> "RedactedConnection":
        return cls(
            url=p["url"],
            method=p.get("method", "POST"),
            headers=p.get("headers"),
            auth_type=p.get("authType", p.get("auth_type", "none")),
        )


class ModelAdapter(ABC):
    """Root contract. predict() + schema() are the only shared surface.
    Every concrete adapter subclasses exactly one sealed base below and
    inherits its `kind`."""

    kind: ClassVar[AdapterKind]
    adapter_class: str = ""
    framework_hint: str = "custom"

    def __init_subclass__(cls, **kwargs: Any) -> None:
        super().__init_subclass__(**kwargs)
        # MRO membership, not issubclass: a failed mixed-class creation
        # corrupts ABCMeta's subclass cache process-wide, so issubclass
        # is unsafe for sibling detection. __mro__ is a plain tuple.
        mro = cls.__mro__
        mixed = [
            b
            for b in (globals().get("BaseAdapter"), globals().get("ExternalAdapter"))
            if isinstance(b, type) and b in mro
        ]
        if len(mixed) > 1:
            names = ", ".join(b.__name__ for b in mixed)
            raise TypeError(
                f"{cls.__name__} mixes adapter kinds ({names}); "
                "an adapter must be exactly one kind."
            )

    @abstractmethod
    def predict(self, input: Any) -> Any: ...

    @abstractmethod
    def schema(self) -> dict[str, Any]: ...


class BaseAdapter(ModelAdapter):
    """Uploaded-artifact adapter. Unchanged four-method contract."""

    kind: ClassVar[AdapterKind] = AdapterKind.UPLOAD

    @abstractmethod
    def serialize(self) -> bytes: ...

    @classmethod
    @abstractmethod
    def deserialize(cls, data: bytes) -> "BaseAdapter": ...

    @classmethod
    def load(cls) -> "BaseAdapter":
        raise NotImplementedError(
            f"{cls.__name__}.load() is not implemented. Studio's Import "
            "flow calls this classmethod to build the adapter without the "
            "model being live in any kernel namespace. Override it to read "
            "your trained model from disk and return cls(model)."
        )


class ExternalAdapter(ModelAdapter):
    """Hosted-endpoint adapter. predict() translates input to a call
    against `connection` and parses the response. No bytes to serialize."""

    kind: ClassVar[AdapterKind] = AdapterKind.EXTERNAL
    framework_hint: str = "external"

    connection: "Optional[RedactedConnection | ExternalConnection]"
    _http: Optional[EgressClient]

    def __init__(
        self,
        connection: "Optional[RedactedConnection | ExternalConnection]" = None,
        http: Optional[EgressClient] = None,
    ) -> None:
        self.connection = connection
        self._http = http

    @property
    def http(self) -> EgressClient:
        if self._http is None:
            raise NotImplementedError(
                "EgressClient not injected. An ExternalAdapter reaches the "
                "network only through the platform-injected guarded client; "
                "this is a non-serving context (import/probe) or a mis-wired "
                "serve path. Use cls.configure(connection, http) at serve time."
            )
        return self._http

    @classmethod
    def configure(
        cls,
        connection: "Optional[RedactedConnection | ExternalConnection]" = None,
        http: Optional[EgressClient] = None,
    ) -> "ExternalAdapter":
        return cls(connection, http)

    @classmethod
    def extract_config(cls) -> ExternalConnection:
        raise NotImplementedError(
            f"{cls.__name__}.extract_config() is not implemented. Studio's "
            "Import flow calls this classmethod to capture the hosted-model "
            "connection without kernel state. Override it to return an "
            "ExternalConnection describing the endpoint."
        )

    def schema(self) -> dict[str, Any]:
        return {"input": {}, "output": {}}
