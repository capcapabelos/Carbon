"""node.transforms — workspace dataset access from a notebook kernel.

Public surface:

    Dataset.get(name_or_id)       → Dataset           (no IO)
    Dataset.id, .name, .workspace_id  (cached props; trigger a fetch
                                       on first access)
    Dataset.schema()              → list[Column]      (1 HTTP call,
                                       cached per-instance)
    Dataset.read_table(format=)   → pandas / polars DataFrame
    Dataset.write_table(df)       → str (transactionId)
    Dataset.transaction()         → Transaction (context manager)
    Dataset.versions()            → list[dict]                  [reserved]

Auth + endpoints come from environment, set by the Hub spawner:

    NODE_API_BASE   the platform URL
    NODE_API_TOKEN  the kernel JWT

Errors form a hierarchy rooted at ``NodeError`` so callers can ``except``
narrowly or broadly. Network-layer failures are wrapped in
``NodeNetworkError`` after retries; the SDK is conservative about
retries (idempotent GET only — no automatic retry of writes).
"""
from __future__ import annotations

import atexit
import os
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Literal, Optional, Union, cast
from urllib.parse import quote


# ─────────────────────────────────────────────────────────────────
# Public types
# ─────────────────────────────────────────────────────────────────

DatasetFormat = Literal["pandas", "polars"]
"""Materialisation format for ``read_table``. Adding a new format is a
MINOR-version bump; removing one is a MAJOR (breaks existing snippets)."""


ValidationMode = Literal["strict", "evolve"]
"""Per-write schema policy (Phase 4 of schema enforcement).

    ``strict`` (default)
        Commit fails with ``SchemaMismatchError`` if the staged rows'
        inferred column shape doesn't fit the dataset's declared
        schema (within compatGroup tolerance — Integer↔Long is OK,
        String→Integer is not). The dataset's data stays untouched
        on rejection. Bootstrap: an empty/null declared schema is
        seeded by the first write.

    ``evolve``
        Commit accepts whatever shape the staged rows infer, and the
        dataset's ``schema`` advances to match. A new
        ``dataset_schema_versions`` row is emitted with origin=sdk;
        consumers (object types, dashboards, graphs, ML runs) are
        flagged via the impact-analysis pipeline.
"""


ColumnType = Literal[
    "text",
    "number",
    "integer",
    "boolean",
    "timestamp",
    "json",
]
"""Canonical wire type. See §8 of docs/sdk-v1-contract.md for the
mapping to pandas / polars dtypes."""


@dataclass(frozen=True)
class Column:
    """Column metadata as returned by ``Dataset.schema()``.

    Frozen + slots-friendly so a list of these is cheap to keep around
    and safe to put in sets / use as dict keys.
    """

    name: str
    type: ColumnType
    nullable: bool


# ─────────────────────────────────────────────────────────────────
# Wire-shape parsing helpers (Frente D del hardening plan)
# ─────────────────────────────────────────────────────────────────
#
# Defensive parsers for server response bodies. Replace ad-hoc
# `body.get("field", default)` patterns so a renamed/dropped field
# fails fast with a clear ``WIRE_SHAPE_INVALID`` error instead of
# silently returning 0/None and producing surprising downstream
# behavior (e.g. row_count=0 after a successful write because the
# server renamed `rowCount` → `total_rows`).
#
# Lenient on optionals (missing → None / 0 / ""). Strict on required
# fields (missing → NodeError). Validates types at parse time.
#
# Forward-compat: server adding a new optional field is a no-op
# (we just don't read it). Forward-incompat: rename/remove of any
# field these helpers mark as required surfaces immediately.


def _require_dict(body: Any, endpoint: str) -> dict[str, Any]:
    """Coerce a network response body to a dict or raise WIRE_SHAPE_INVALID."""
    if not isinstance(body, dict):
        raise NodeError(
            f"server returned non-dict body for {endpoint}: "
            f"got {type(body).__name__}",
            code="WIRE_SHAPE_INVALID",
        )
    return body


def _wire_str(
    body: dict[str, Any],
    key: str,
    *,
    required: bool = True,
) -> str:
    v = body.get(key)
    if v is None:
        if required:
            raise NodeError(
                f"missing required field '{key}' in server response",
                code="WIRE_SHAPE_INVALID",
            )
        return ""
    return str(v)


def _wire_optional_str(body: dict[str, Any], key: str) -> Optional[str]:
    v = body.get(key)
    if v is None or v == "":
        return None
    return str(v)


def _wire_int(
    body: dict[str, Any],
    key: str,
    *,
    default: int = 0,
) -> int:
    v = body.get(key)
    if v is None:
        return default
    try:
        return int(v)
    except (TypeError, ValueError) as e:
        raise NodeError(
            f"field '{key}' has wrong type in server response (expected int): {e}",
            code="WIRE_SHAPE_INVALID",
        ) from e


def _wire_bool(
    body: dict[str, Any],
    key: str,
    *,
    default: bool = False,
) -> bool:
    v = body.get(key)
    if v is None:
        return default
    return bool(v)


def _wire_list(body: dict[str, Any], key: str) -> list[Any]:
    v = body.get(key)
    if v is None:
        return []
    if not isinstance(v, list):
        raise NodeError(
            f"field '{key}' has wrong type in server response (expected list)",
            code="WIRE_SHAPE_INVALID",
        )
    return v


# ─────────────────────────────────────────────────────────────────
# Error hierarchy
# ─────────────────────────────────────────────────────────────────


class NodeError(Exception):
    """Base for every SDK-raised exception.

    Catching this is the broad way to swallow any SDK failure. Prefer
    the narrower subclasses below in production code.

    Attributes:
        code:        The server-side ``SdkErrorCode`` that triggered
                     this exception (e.g. ``"DATASET_NOT_FOUND"``), or
                     ``None`` for client-side / network errors.
        status_code: The HTTP status code, when the error came from
                     the server. ``None`` for client-side errors.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code


class NodeAuthError(NodeError):
    """The kernel JWT was missing, malformed, or expired (HTTP 401)."""


class NodeWorkspaceError(NodeError):
    """The kernel is bound to a workspace that does not own the
    dataset being addressed (HTTP 403). Typically a sign that the
    user's notebook references a dataset they shouldn't see."""


class DatasetNotFoundError(NodeError):
    """No dataset matches the given name/id in the kernel's workspace
    (HTTP 404)."""


class SchemaMismatchError(NodeError):
    """``write_table`` rows do not match ``datasets.schema`` columns
    (HTTP 409 SCHEMA_MISMATCH). Inspect the structured attributes
    on the raised instance for column-level diagnostics:

        e.extra_columns      list[str] — columns in your DataFrame
                                          that the dataset doesn't
                                          declare.
        e.missing_required   list[str] — declared non-nullable
                                          columns the DataFrame omits.
        e.type_mismatches    list[dict] — per-column type drift, each
                                          {column, declared, received}.

    Pass ``validation='evolve'`` to ``write_table`` / ``transaction``
    when you intend to reshape the dataset's schema instead of
    matching it.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        expected: Optional[list[str]] = None,
        received: Optional[list[str]] = None,
        extra_columns: Optional[list[str]] = None,
        missing_required: Optional[list[str]] = None,
        type_mismatches: Optional[list[dict[str, Any]]] = None,
    ) -> None:
        super().__init__(message, code=code, status_code=status_code)
        self.expected = expected
        self.received = received
        self.extra_columns = extra_columns or []
        self.missing_required = missing_required or []
        self.type_mismatches = type_mismatches or []


class TransactionConflictError(NodeError):
    """Operation against a transaction that has already been committed
    or aborted (HTTP 409 TRANSACTION_CLOSED)."""


class NotAFileDatasetError(NodeError):
    """Raised by ``Dataset.files()`` / ``Files.download()`` when the
    target dataset is tabular (``content_type='table'`` or ``'page'``).
    The files-API only applies to non-tabular datasets uploaded via
    the notebook's "From computer" flow (HTTP 400 NOT_A_FILE_DATASET)."""


class NodeNetworkError(NodeError):
    """Transport-layer failure after the SDK's retry budget was
    exhausted. Wraps the underlying ``httpx`` exception in ``__cause__``."""


class NodeDeploymentError(NodeError):
    """Raised by the kernel-side pre-flight check
    (``_ensure_deployment_ready``) when the platform is missing
    components the SDK depends on — a column, an RPC, a Storage
    bucket, or carrying a legacy FK that breaks SDK writes.

    Surfaced once per kernel session, BEFORE the user's actual
    operation. The intent is fail-fast with an actionable message
    listing the missing components, instead of letting the user wade
    through cryptic 500s when a migration didn't apply.

    Attributes:
        missing: list of component names from the healthz response
                 that returned ``ok=false``. Suitable for direct
                 print() in a notebook cell to triage the deployment.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        missing: Optional[list[str]] = None,
    ) -> None:
        super().__init__(message, code=code, status_code=status_code)
        self.missing: list[str] = missing or []


# ─────────────────────────────────────────────────────────────────
# Internal HTTP layer
# ─────────────────────────────────────────────────────────────────


def _api_base() -> str:
    v = os.environ.get("NODE_API_BASE")
    if not v:
        raise NodeAuthError(
            "NODE_API_BASE is not set. The SDK only works inside a kernel "
            "spawned by a Node-managed JupyterHub."
        )
    return v.rstrip("/")


def _api_token() -> str:
    v = os.environ.get("NODE_API_TOKEN")
    if not v:
        raise NodeAuthError(
            "NODE_API_TOKEN is not set. Pause and resume the named server "
            "to mint a fresh kernel token."
        )
    return v


def _raise_for_status(method: str, path: str, status: int, body: Any) -> None:
    code = body.get("error") if isinstance(body, dict) else None
    message = (
        body.get("message")
        if isinstance(body, dict) and isinstance(body.get("message"), str)
        else f"HTTP {status}"
    )

    if status == 401:
        raise NodeAuthError(
            f"{code or 'AUTH_TOKEN_INVALID'}: {message}",
            code=code or "AUTH_TOKEN_INVALID",
            status_code=status,
        )
    if status == 403:
        raise NodeWorkspaceError(
            f"{code or 'WORKSPACE_MISMATCH'}: {message}",
            code=code or "WORKSPACE_MISMATCH",
            status_code=status,
        )
    if status == 404:
        raise DatasetNotFoundError(
            f"{code or 'DATASET_NOT_FOUND'}: {message}",
            code=code or "DATASET_NOT_FOUND",
            status_code=status,
        )
    if status == 400 and code == "NOT_A_FILE_DATASET":
        raise NotAFileDatasetError(
            message, code=code, status_code=status,
        )
    if status == 409:
        if code == "SCHEMA_MISMATCH":
            # Extract Phase 4 column-level details from the wire body
            # so the user can inspect specifically what didn't fit.
            details_body = body if isinstance(body, dict) else {}
            extra_columns = details_body.get("extraColumns")
            missing_required = details_body.get("missingRequired")
            type_mismatches = details_body.get("typeMismatches")
            inferred = details_body.get("inferred")
            declared = details_body.get("declared")
            raise SchemaMismatchError(
                message, code=code, status_code=status,
                extra_columns=extra_columns if isinstance(extra_columns, list) else None,
                missing_required=missing_required if isinstance(missing_required, list) else None,
                type_mismatches=type_mismatches if isinstance(type_mismatches, list) else None,
                expected=[c.get("name") for c in declared] if isinstance(declared, list) else None,
                received=[c.get("name") for c in inferred] if isinstance(inferred, list) else None,
            )
        if code == "TRANSACTION_CLOSED":
            raise TransactionConflictError(
                message, code=code, status_code=status,
            )
        raise NodeError(
            f"{code or 'CONFLICT'}: {message}",
            code=code or "CONFLICT",
            status_code=status,
        )
    raise NodeError(
        f"{method} {path} → HTTP {status}: {message}",
        code=code,
        status_code=status,
    )


# Retry-on-transient codes for idempotent GET requests. Anything
# else (4xx, 200) returns immediately. Writes never retry — the
# server doesn't dedupe by Idempotency-Key in v1, so a retried
# append would double-write rows.
_RETRYABLE_STATUS = {502, 503, 504}
_MAX_GET_ATTEMPTS = 3
_INITIAL_BACKOFF_S = 0.2


# ─────────────────────────────────────────────────────────────────
# Pre-flight self-check (Frente A del hardening plan)
# ─────────────────────────────────────────────────────────────────
#
# Before the first real SDK operation in a kernel session, we hit
# /api/sdk/v1/healthz/strict to verify the platform's deployment is
# self-consistent: required columns, RPCs, Storage buckets, absence
# of legacy FKs. If anything's missing, raise NodeDeploymentError
# with the exact list — much friendlier than the user discovering
# the gap via a series of cryptic 500s during write_table.
#
# Cached after the first successful pass; re-runs are no-ops. A
# transient network blip (NodeNetworkError) doesn't latch the cache
# closed — the next call retries naturally.
#
# To avoid recursion, _request itself skips the check when the path
# starts with /api/sdk/v1/healthz/.

_DEPLOYMENT_CHECKED: bool = False
_HEALTHZ_PATH_PREFIX = "/api/sdk/v1/healthz/"


def _ensure_deployment_ready() -> None:
    """Run the strict healthz once per kernel session, cache success.

    On first failure → NodeDeploymentError with the missing components.
    On network failure → silently skip (the actual operation that
    follows will surface its own error).
    """
    global _DEPLOYMENT_CHECKED
    if _DEPLOYMENT_CHECKED:
        return
    try:
        body = _request_once(
            "GET", "/api/sdk/v1/healthz/strict",
        )
    except NodeNetworkError:
        # Don't latch closed on a transient blip; let the upcoming
        # operation try its luck and report its own error.
        return
    except NodeError:
        # 4xx-ish from the healthz itself (auth, permissions). Same
        # rationale: the upcoming operation's error path is more
        # informative than a generic "healthz failed".
        return

    if isinstance(body, dict) and not _wire_bool(body, "ok", default=True):
        raw_missing = _wire_list(body, "missing")
        missing_strs: list[str] = [str(m) for m in raw_missing if m]
        raise NodeDeploymentError(
            "Deployment incomplete — the Node platform is missing or "
            "misconfigured the following components: "
            + (", ".join(missing_strs) if missing_strs else "(unknown)")
            + ". Apply pending migrations or contact your platform admin.",
            missing=missing_strs,
            status_code=503,
        )

    _DEPLOYMENT_CHECKED = True


# ─────────────────────────────────────────────────────────────────
# HTTP session pool (Frente E del hardening plan)
# ─────────────────────────────────────────────────────────────────
#
# Every SDK call used to open + close its own httpx.Client. For
# upload_directory("/dir") with 50 files that meant 50 fresh TLS
# handshakes. We now keep a module-level singleton with built-in
# connection pooling. Per-request timeouts override the client's
# default (60s) so writes/uploads can claim a longer ceiling without
# affecting reads.
#
# Thread-safe by construction: httpx.Client.request() is reentrant
# and the client manages its own connection pool. The double-checked
# lock guards initialization only.
#
# Cleanup on interpreter exit via atexit. Kernel restart → module
# reloaded → fresh session. Old session's atexit fires at teardown.

_HTTP_SESSION: Any = None  # set to httpx.Client lazily
_HTTP_SESSION_LOCK = threading.Lock()


def _get_http_session() -> Any:
    global _HTTP_SESSION
    if _HTTP_SESSION is not None:
        return _HTTP_SESSION
    with _HTTP_SESSION_LOCK:
        if _HTTP_SESSION is not None:
            return _HTTP_SESSION
        try:
            import httpx
        except ImportError as e:  # pragma: no cover — install metadata covers this
            raise NodeError(
                "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
            ) from e
        _HTTP_SESSION = httpx.Client(timeout=httpx.Timeout(60.0))
        atexit.register(_close_http_session)
    return _HTTP_SESSION


def _close_http_session() -> None:
    global _HTTP_SESSION
    if _HTTP_SESSION is None:
        return
    try:
        _HTTP_SESSION.close()
    except Exception:
        pass
    _HTTP_SESSION = None


def _request_once(
    method: str,
    path: str,
    *,
    params: Optional[dict[str, Any]] = None,
    json: Any = None,
) -> Any:
    """Single-shot HTTP call. Internal — callers should use ``_request``."""
    try:
        import httpx  # local import: needed for HTTPError exception type
    except ImportError as e:  # pragma: no cover — install metadata covers this
        raise NodeError(
            "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
        ) from e

    url = f"{_api_base()}{path}"
    headers = {"Authorization": f"Bearer {_api_token()}"}

    # 60s default — write commits over millions of rows can exceed the
    # 30s read default once the server-side swap kicks in. The session
    # carries this default; this call inherits it.
    try:
        client = _get_http_session()
        r = client.request(
            method,
            url,
            params=params,
            json=json,
            headers=headers,
        )
    except httpx.HTTPError as e:
        raise NodeNetworkError(f"{method} {path} failed: {e}") from e

    try:
        body = r.json()
    except ValueError:
        body = {"message": r.text}

    if r.status_code != 200:
        _raise_for_status(method, path, r.status_code, body)

    return body


def _request_multipart(
    path: str,
    *,
    files: dict[str, Any],
    data: Optional[dict[str, str]] = None,
) -> Any:
    """POST a multipart/form-data body to the platform.

    Used by the upload path (``Files.upload``); standard JSON requests
    go through ``_request``. POST is non-idempotent so retries are
    deliberately not applied — a half-uploaded file shouldn't double-
    insert if the network blips.

    ``files`` follows httpx's contract:
        {"file": (name, fh, mime)}      — file-like object, will be streamed
        {"file": (name, b"bytes", mime)} — in-memory bytes
    ``data`` is sent as additional form fields (e.g. {"filename": "..."}).
    """
    if not path.startswith(_HEALTHZ_PATH_PREFIX):
        _ensure_deployment_ready()

    try:
        import httpx
    except ImportError as e:  # pragma: no cover — install metadata covers this
        raise NodeError(
            "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
        ) from e

    url = f"{_api_base()}{path}"
    headers = {"Authorization": f"Bearer {_api_token()}"}

    # Uploads override the session default (60s) with 300s — a 100MB
    # file over a saturated link can legitimately need that.
    try:
        client = _get_http_session()
        r = client.post(
            url,
            files=files,
            data=data,
            headers=headers,
            timeout=300.0,
        )
    except httpx.HTTPError as e:
        raise NodeNetworkError(f"POST {path} failed: {e}") from e

    try:
        body = r.json()
    except ValueError:
        body = {"message": r.text}

    if r.status_code != 200:
        _raise_for_status("POST", path, r.status_code, body)

    return body


def _guess_mime(p: "Path") -> Optional[str]:
    """Guess a MIME type from a path's extension via the stdlib.

    Returns ``None`` for unknown extensions; the server treats that
    as ``application/octet-stream`` for storage metadata.
    """
    import mimetypes
    return mimetypes.guess_type(str(p))[0]


def _request(
    method: str,
    path: str,
    *,
    params: Optional[dict[str, Any]] = None,
    json: Any = None,
) -> Any:
    """Issue an authenticated request to /api/sdk/v1/* and return parsed JSON.

    GETs retry up to ``_MAX_GET_ATTEMPTS`` times with exponential
    backoff on transport errors and on 502/503/504 — those are
    almost always transient deploys / cold starts on the platform
    side. All other methods (POST/PUT/DELETE) execute exactly once;
    retrying a write without idempotency support would double-apply
    its effects.

    Errors raise the appropriate ``NodeError`` subclass; the caller
    never sees an httpx response object.

    Before the first real call in a kernel session, this also fires
    the deployment self-check (Frente A). The check skips itself for
    healthz paths to avoid recursion.
    """
    if not path.startswith(_HEALTHZ_PATH_PREFIX):
        _ensure_deployment_ready()

    is_idempotent = method.upper() == "GET"
    if not is_idempotent:
        return _request_once(method, path, params=params, json=json)

    backoff = _INITIAL_BACKOFF_S
    last_err: Optional[NodeError] = None
    for attempt in range(_MAX_GET_ATTEMPTS):
        try:
            return _request_once(method, path, params=params, json=json)
        except NodeNetworkError as e:
            last_err = e
        except NodeError as e:
            # Only 5xx transient codes are worth retrying. 4xx errors
            # (auth, not-found, validation) are caller bugs and a retry
            # would just double the latency.
            if e.status_code not in _RETRYABLE_STATUS:
                raise
            last_err = e
        if attempt + 1 < _MAX_GET_ATTEMPTS:
            time.sleep(backoff)
            backoff *= 2
    assert last_err is not None
    raise last_err


def _columns_from_wire(payload: list[dict[str, Any]]) -> list[Column]:
    out: list[Column] = []
    for c in payload:
        out.append(
            Column(
                name=str(c.get("name", "")),
                type=cast(ColumnType, c.get("type", "text")),
                nullable=bool(c.get("nullable", True)),
            )
        )
    return out


def _coerce_pandas_dtypes(df: Any, columns: list[Column]) -> Any:
    """Best-effort dtype coercion using the declared schema.

    pandas infers dtypes from a JSON-records sample, which is lossy
    in two common cases: (1) integer columns collapse to ``float64``
    once any null appears, and (2) timestamp columns stay as
    ``object`` (string). The SDK fixes both by leaning on the
    declared types — ``Int64`` (nullable) for integers,
    ``datetime64[ns, UTC]`` for timestamps, ``boolean`` (nullable)
    for booleans, ``float64`` for general numbers.

    Coercion errors are swallowed per-column so a single malformed
    cell doesn't take the whole DataFrame down — the column stays in
    its original (object) dtype and the user can inspect raw values.
    """
    if df is None or len(df.columns) == 0 or len(df) == 0:
        return df
    try:
        import pandas as pd
    except ImportError:
        return df

    for col in columns:
        if col.name not in df.columns:
            continue
        try:
            if col.type == "integer":
                df[col.name] = pd.to_numeric(df[col.name], errors="coerce").astype("Int64")
            elif col.type == "number":
                df[col.name] = pd.to_numeric(df[col.name], errors="coerce")
            elif col.type == "boolean":
                df[col.name] = df[col.name].astype("boolean")
            elif col.type == "timestamp":
                df[col.name] = pd.to_datetime(df[col.name], utc=True, errors="coerce")
            # text / json: leave as object
        except Exception:
            # Per-column failure is non-fatal.
            pass
    return df


def _coerce_polars_dtypes(df: Any, columns: list[Column]) -> Any:
    """Polars equivalent of ``_coerce_pandas_dtypes``.

    Polars infers types from JSON records reasonably well, so this
    only steers the cases where it can't help: timestamp strings
    (which arrive as ``Utf8`` and need explicit parsing) and integer
    columns with nulls (downcasted to ``Float64`` by inference).
    """
    if df is None:
        return df
    try:
        import polars as pl
    except ImportError:
        return df

    casts: dict[str, Any] = {}
    for col in columns:
        if col.name not in df.columns:
            continue
        if col.type == "integer":
            casts[col.name] = pl.Int64
        elif col.type == "number":
            casts[col.name] = pl.Float64
        elif col.type == "boolean":
            casts[col.name] = pl.Boolean
        elif col.type == "timestamp":
            try:
                df = df.with_columns(
                    pl.col(col.name).str.to_datetime(time_zone="UTC", strict=False)
                )
            except Exception:
                pass
        # text / json: leave as inferred

    if casts:
        try:
            df = df.cast(casts, strict=False)
        except Exception:
            pass
    return df


def _iter_records_in_chunks(rows: Any, chunk_size: int) -> Iterator[list[dict[str, Any]]]:
    """Yield JSON-serialisable record chunks of ``chunk_size`` rows.

    Detects DataFrame libraries dynamically so a user without pandas
    installed can still pass a polars frame (and vice versa) without
    paying an import cost they didn't ask for. For DataFrames, slices
    are serialised one chunk at a time — peak memory stays bounded
    even on million-row writes.

    Falls through to ``list[dict]`` and ``Iterable[dict]`` so the SDK
    accepts hand-rolled record streams without forcing the user
    through pandas.
    """
    import json as _json

    # Pandas DataFrame? Detect lazily — don't import pandas if it
    # isn't installed; let `isinstance` only run when it is.
    pd = None
    try:
        import pandas as _pd  # type: ignore
        pd = _pd
    except ImportError:
        pass
    if pd is not None and isinstance(rows, pd.DataFrame):  # type: ignore[union-attr]
        n = len(rows)
        for start in range(0, n, chunk_size):
            slice_ = rows.iloc[start : start + chunk_size]  # type: ignore[union-attr]
            # ``to_json(orient='records', date_format='iso')`` handles
            # NaN→null, datetime→ISO, and big integers correctly. We
            # parse it back so the body posts as JSON the SDK fully
            # owns (httpx will re-serialise).
            yield _json.loads(slice_.to_json(orient="records", date_format="iso"))
        return

    # Polars DataFrame?
    pl = None
    try:
        import polars as _pl  # type: ignore
        pl = _pl
    except ImportError:
        pass
    if pl is not None and isinstance(rows, pl.DataFrame):  # type: ignore[union-attr]
        n = rows.height  # type: ignore[union-attr]
        for start in range(0, n, chunk_size):
            slice_ = rows.slice(start, chunk_size)  # type: ignore[union-attr]
            # polars 1.x: write_json defaults to row-oriented.
            yield _json.loads(slice_.write_json())
        return

    # Generic iterable of dicts (covers list[dict], generator, etc.).
    buf: list[dict[str, Any]] = []
    try:
        iterator = iter(rows)
    except TypeError as e:
        raise TypeError(
            f"Cannot convert {type(rows).__name__} to rows. "
            f"Pass a pandas.DataFrame, polars.DataFrame, or iterable of dicts."
        ) from e
    for r in iterator:
        if not isinstance(r, dict):
            raise ValueError(
                f"Each row must be a dict, got {type(r).__name__}"
            )
        buf.append(r)
        if len(buf) >= chunk_size:
            yield buf
            buf = []
    if buf:
        yield buf


# ─────────────────────────────────────────────────────────────────
# Transaction
# ─────────────────────────────────────────────────────────────────


class Transaction:
    """In-flight write transaction.

    Acquired via ``ds.transaction()``; preferred shape is the context
    manager:

        with ds.transaction() as tx:
            tx.append(df_chunk_1)
            tx.append(df_chunk_2)
        # commit on exit; abort on exception

    Direct ``commit()`` / ``abort()`` are exposed for advanced use
    (long-running pipelines that span multiple cells), but the
    context-manager form is what most user code should reach for.

    Construct via ``Dataset.transaction()``; calling the constructor
    directly is supported but discouraged (you'd have to mint your
    own txn id, which only the server may legitimately do).
    """

    def __init__(
        self,
        *,
        dataset_ref: str,
        txn_id: str,
        mode: str = "replace",
        validation: ValidationMode = "strict",
    ) -> None:
        # `dataset_ref` is the URL-segment used to build endpoint
        # paths — same string the user passed to Dataset.get(). It
        # may be a name or a UUID; the server resolves both.
        self._ref = dataset_ref
        self._id = txn_id
        self._mode = mode
        self._validation = validation
        self._is_open = True
        # Captured from the commit response so a Dataset that owns
        # this transaction can absorb post-commit fields (totalRows,
        # committedAt, etc.) without an extra round-trip. None until
        # commit() succeeds; stays None on abort.
        self._commit_result: Optional[dict[str, Any]] = None

    @property
    def id(self) -> str:
        """The server-assigned transaction UUID."""
        return self._id

    @property
    def is_open(self) -> bool:
        """``True`` until ``commit()`` or ``abort()`` is called."""
        return self._is_open

    @property
    def validation(self) -> ValidationMode:
        """The schema policy this transaction was opened with."""
        return self._validation

    def _path(self, suffix: str = "") -> str:
        return (
            f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}"
            f"/transactions/{self._id}{suffix}"
        )

    def append(self, rows: Any) -> "Transaction":
        """Send a batch of rows to the open transaction.

        ``rows`` may be a pandas DataFrame, a polars DataFrame, or any
        iterable of dicts. Internally the SDK chunks into _PAGE_SIZE
        batches so a single ``append(huge_df)`` doesn't blow up on
        either side. Returns ``self`` so calls can chain.

        Raises:
            TransactionConflictError: if the transaction is closed.
            SchemaMismatchError: if the rows shape diverges from the
                dataset's declared schema.
        """
        if not self._is_open:
            raise TransactionConflictError(
                f"Transaction {self._id} is closed; cannot append more rows."
            )
        for chunk in _iter_records_in_chunks(rows, _PAGE_SIZE):
            if not chunk:
                continue
            _request("POST", self._path("/rows"), json={"rows": chunk})
        return self

    def commit(self) -> str:
        """Atomically replace the dataset's contents with everything
        appended to this transaction. Returns the transaction id.

        After commit, further operations on this Transaction raise
        ``TransactionConflictError``. The full commit response body
        is cached on ``self._commit_result`` so the owning Dataset
        can absorb post-commit fields without an extra round-trip.
        """
        if not self._is_open:
            raise TransactionConflictError(
                f"Transaction {self._id} is already closed."
            )
        try:
            result = _request("POST", self._path("/commit"))
            if isinstance(result, dict):
                self._commit_result = result
        finally:
            # Whether the commit succeeds or raises, the txn is no
            # longer usable for new appends. The server's state will
            # decide whether the rows landed; the client just stops
            # sending more.
            self._is_open = False
        return self._id

    def abort(self) -> None:
        """Discard the in-flight transaction. Idempotent: aborting an
        already-closed transaction is a no-op (no network call)."""
        if not self._is_open:
            return
        try:
            _request("POST", self._path("/abort"))
        except (NodeNetworkError, NodeError):
            # Best-effort: if the abort endpoint is unreachable, mark
            # the txn closed locally so downstream code stops trying
            # to use it. Server-side the txn will time out via the
            # cleanup worker.
            pass
        finally:
            self._is_open = False

    def __enter__(self) -> "Transaction":
        return self

    def __exit__(
        self,
        exc_type: Optional[type[BaseException]],
        exc_val: Optional[BaseException],
        exc_tb: Optional[Any],
    ) -> Literal[False]:
        if exc_type is not None:
            self.abort()
        elif self._is_open:
            self.commit()
        # Never swallow exceptions — re-raising is up to the caller.
        return False

    def __repr__(self) -> str:
        state = "open" if self._is_open else "closed"
        return f"Transaction(id={self._id!r}, dataset={self._ref!r}, {state})"


# ─────────────────────────────────────────────────────────────────
# Files (non-tabular datasets)
# ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class FileEntry:
    """Manifest entry of a non-tabular (``content_type='file'``) dataset.

    Returned by ``Dataset.files().list()``. The download URL is a
    short-lived (~10 min) signed URL minted server-side; persist
    file paths from ``download()`` instead of these URLs.
    """

    filename: str
    size_bytes: int
    mime_type: Optional[str]
    download_url: str
    expires_in: int
    uploaded_at: str


class Files:
    """Bytes-side handle for a non-tabular dataset.

    Acquired via ``Dataset.files()``; the typical shape is::

        local_paths = ds.files().download()
        with open(local_paths[0]) as f:
            ...

    ``list()`` returns the manifest (filenames + metadata) without
    fetching any bytes. ``download()`` fetches every file in the
    dataset to a destination directory (a fresh temp dir by default)
    and returns the local paths in the same order.

    Tabular datasets raise ``NotAFileDatasetError`` on the first
    ``list()`` / ``download()`` call — by design, the files-API does
    not silently degrade to "empty manifest".
    """

    def __init__(
        self,
        *,
        dataset_ref: str,
        dataset: Optional["Dataset"] = None,
    ) -> None:
        self._ref = dataset_ref
        # Optional back-reference so manifest reads/writes can keep
        # the parent Dataset's cached row_count in sync without a
        # separate /schema round-trip. Constructed via Dataset.files()
        # the back-ref is set; constructed directly (advanced use), it
        # may be None — the manifest still works, just no auto-sync.
        self._dataset = dataset

    def list(self) -> "list[FileEntry]":
        """Return manifest entries without downloading bytes.

        Each call mints fresh signed URLs server-side; do not cache
        the returned ``FileEntry`` instances across long delays.
        """
        body = _require_dict(
            _request(
                "GET",
                f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/files",
            ),
            "/api/sdk/v1/datasets/{ref}/files",
        )
        out: list[FileEntry] = []
        for f in _wire_list(body, "files"):
            if not isinstance(f, dict):
                continue
            out.append(
                FileEntry(
                    filename=_wire_str(f, "filename"),
                    size_bytes=_wire_int(f, "sizeBytes", default=0),
                    mime_type=_wire_optional_str(f, "mimeType"),
                    download_url=_wire_str(f, "downloadUrl"),
                    expires_in=_wire_int(f, "expiresIn", default=0),
                    uploaded_at=_wire_str(f, "uploadedAt", required=False),
                )
            )
        # Sync the parent Dataset's row_count if we know who owns us.
        # The manifest length is the authoritative file count; the
        # /files endpoint is reachable only on content_type='file'
        # datasets so it's also a strong hint that the dataset is a
        # files-dataset (relevant after a pristine-table conversion).
        if self._dataset is not None:
            self._dataset._row_count = len(out)
        return out

    def download(
        self,
        dest: Optional[Union[str, Path]] = None,
    ) -> "list[Path]":
        """Download every file in the dataset to ``dest`` (or a fresh
        temp dir) and return their local paths.

        Args:
            dest: Optional directory to download into. Created if it
                does not exist. When ``None``, a unique temp directory
                is allocated under the OS default (cleaned up by the
                kernel's process exit, not by the SDK).

        Returns:
            A list of ``pathlib.Path`` instances, one per manifest
            entry, in the same order as ``list()``.

        Raises:
            NotAFileDatasetError: dataset is tabular.
            NodeNetworkError: a file's signed URL fetch failed.
        """
        try:
            import httpx
        except ImportError as e:  # pragma: no cover — install metadata covers this
            raise NodeError(
                "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
            ) from e

        if dest is None:
            dest_dir = Path(tempfile.mkdtemp(prefix="node-files-"))
        else:
            dest_dir = Path(dest)
            dest_dir.mkdir(parents=True, exist_ok=True)

        entries = self.list()
        out: list[Path] = []

        # Sequential downloads — the v1 cap is 1 file per upload, so
        # parallelism would just add complexity. Streamed in 64 KB
        # chunks so a 100 MB file doesn't balloon RAM. The shared
        # session keeps the TLS handshake amortized across N files.
        client = _get_http_session()
        for entry in entries:
            local = dest_dir / entry.filename
            try:
                with client.stream(
                    "GET",
                    entry.download_url,
                    timeout=300.0,
                    follow_redirects=True,
                ) as r:
                    if r.status_code != 200:
                        raise NodeNetworkError(
                            f"download {entry.filename!r} failed: HTTP {r.status_code}",
                        )
                    with open(local, "wb") as fh:
                        for chunk in r.iter_bytes(chunk_size=64 * 1024):
                            fh.write(chunk)
            except httpx.HTTPError as e:
                raise NodeNetworkError(
                    f"download {entry.filename!r} failed: {e}",
                ) from e
            out.append(local)
        return out

    def upload(
        self,
        path: Union[str, "Path"],
        *,
        recursive: bool = True,
    ) -> "list[FileEntry]":
        """Upload a file or directory of files to this dataset.

        Args:
            path: Local file or directory inside the kernel filesystem.
                A file uploads exactly one entry. A directory uploads
                every regular file inside (subdirectories follow ``recursive``).
            recursive: When ``path`` is a directory, descend into
                subdirectories. Defaults to ``True``. Files keep only
                their basename in the dataset manifest — directory
                structure is flattened, since the manifest is a flat
                list keyed by filename.

        Behavior:
            · Idempotent on filename: re-uploading ``report.pdf``
              overwrites the previous entry's bytes and metadata.
            · Pristine tabular conversion: if this dataset is still
              ``content_type='table'`` with zero rows (created via
              "Write to dataset" but never written), the first upload
              promotes it to ``content_type='file'`` server-side and
              seeds the manifest schema. The conversion is logged in
              ``dataset_schema_versions`` with ``origin='sdk'``.
            · Tabular with rows raises ``NotAFileDatasetError`` to
              prevent silent data loss; create a fresh dataset for
              files instead.

        Returns:
            The dataset's manifest after the upload, in catalog order.
            Useful for chaining with ``download(dest)`` or for asserting
            on file count in tests.

        Raises:
            FileNotFoundError: ``path`` doesn't exist.
            ValueError:        ``path`` is empty or no regular files.
            NotAFileDatasetError: dataset has tabular rows that the
                upload would discard.
            NodeNetworkError:  an upload failed mid-flight; partial
                state may remain (each file is its own commit, no
                cross-file rollback in v1).
        """
        p = Path(path).expanduser()
        if not p.exists():
            raise FileNotFoundError(f"path does not exist: {p}")

        if p.is_file():
            files_to_upload: list[Path] = [p]
        elif p.is_dir():
            iterator = p.rglob("*") if recursive else p.iterdir()
            files_to_upload = sorted(f for f in iterator if f.is_file())
        else:
            raise ValueError(
                f"path is neither a regular file nor a directory: {p}",
            )

        if not files_to_upload:
            raise ValueError(f"no regular files under {p}")

        endpoint = f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/files/upload"

        for f in files_to_upload:
            mime = _guess_mime(f) or "application/octet-stream"
            with open(f, "rb") as fh:
                _request_multipart(
                    endpoint,
                    files={"file": (f.name, fh, mime)},
                    data={"filename": f.name},
                )

        # Refresh the manifest from the server. /files mints fresh
        # signed URLs; the local list() call returns canonical state.
        return self.list()

    def upload_directory(
        self,
        path: Union[str, "Path"],
        *,
        recursive: bool = True,
    ) -> "list[FileEntry]":
        """Foundry-style alias for :meth:`upload`.

        Identical semantics; preferred when the surrounding code reads
        more naturally with the directory framing
        (``ds.upload_directory("/work/outputs")``).
        """
        return self.upload(path, recursive=recursive)

    def __repr__(self) -> str:
        return f"Files(dataset={self._ref!r})"


# ─────────────────────────────────────────────────────────────────
# Dataset
# ─────────────────────────────────────────────────────────────────


# Server caps row-page size; kernel matches it so a worst-case fetch
# (100k rows) is one round-trip, and large datasets stream in 100k
# chunks via ``read_table``.
_PAGE_SIZE = 10_000


class Dataset:
    """A workspace dataset, addressable by name or UUID.

    Dataset handles are lightweight references. ``Dataset.get(name)``
    does not perform any IO; the network call happens on the first
    ``.schema()``, ``.read_table()``, or property access.

    Resolution rules:
      • UUID-shaped strings are treated as ``datasets.id`` directly.
      • Anything else is looked up by ``datasets.name`` within the
        workspace bound to the kernel's JWT. Names are case-sensitive.

    The kernel's workspace context is implicit — there is no way to
    address a dataset from a different workspace, by design. Cross-
    workspace access goes through the UI, not the SDK.
    """

    def __init__(self, *, ref: str) -> None:
        # Internal — user code should always go through Dataset.get(...).
        self._ref = ref
        self._id: Optional[str] = None
        self._name: Optional[str] = None
        self._workspace_id: Optional[str] = None
        self._schema_cache: Optional[list[Column]] = None
        self._row_count: Optional[int] = None
        self._current_transaction_id: Optional[str] = None
        self._last_committed_at: Optional[str] = None

    # ── Constructors ────────────────────────────────────────────────

    @classmethod
    def get(cls, name_or_id: str) -> "Dataset":
        """Resolve a dataset by name (within the kernel's workspace)
        or by UUID.

        Returns:
            A ``Dataset`` handle. No HTTP call is made yet.

        Raises:
            ValueError: if ``name_or_id`` is not a non-empty string.
        """
        if not isinstance(name_or_id, str) or not name_or_id.strip():
            raise ValueError("Dataset.get requires a non-empty string")
        return cls(ref=name_or_id.strip())

    # ── Internal hydration ──────────────────────────────────────────

    def _hydrate_from_schema(self, *, force: bool = False) -> None:
        """Fetch the schema endpoint and populate cached metadata.

        Idempotent — bails out fast if already hydrated, unless ``force``
        is set. ``force=True`` is how ``Dataset.refresh()`` and the
        post-write absorbers reach in to invalidate stale state after a
        server-side mutation that the local handle wouldn't otherwise
        observe (e.g. a write_table that bumped the row count, an
        upload_directory that flipped content_type from 'table' to
        'file', a concurrent commit from another kernel).
        """
        if not force and self._id is not None and self._schema_cache is not None:
            return
        body = _require_dict(
            _request("GET", f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/schema"),
            "/api/sdk/v1/datasets/{ref}/schema",
        )
        self._id                     = _wire_str(body, "id")
        self._name                   = _wire_str(body, "name")
        self._workspace_id           = _wire_str(body, "workspaceId")
        self._row_count              = _wire_int(body, "rowCount", default=0)
        self._schema_cache           = _columns_from_wire(_wire_list(body, "columns"))
        self._current_transaction_id = _wire_optional_str(body, "currentTransactionId")
        self._last_committed_at      = _wire_optional_str(body, "lastCommittedAt")

    def refresh(self) -> "Dataset":
        """Re-fetch ``/schema`` and overwrite every cached field on
        this handle. Useful when the dataset was mutated by another
        actor (a different kernel, a polling sync, the UI) and you
        want this Python handle to reflect the latest state without
        constructing a new ``Dataset.get(...)`` instance.

        Writes initiated through this handle (``write_table``,
        ``upload_directory``, ``read_table``) already refresh
        themselves automatically; you only need ``refresh()`` for
        external mutations.

        Returns ``self`` so calls can chain: ``ds.refresh().row_count``.
        """
        self._hydrate_from_schema(force=True)
        return self

    def _absorb_commit_response(self, body: dict[str, Any]) -> None:
        """Internal — pulls post-commit fields from a commit response
        body into the local cache. Called by ``write_table`` after the
        transaction context exits cleanly."""
        if not isinstance(body, dict):
            return
        # Use lenient parsing here (default-on-missing) — the commit
        # already happened server-side, refusing to absorb because
        # one field is malformed would punish the caller for a wire
        # quirk. The schema endpoint will reconcile on next refresh.
        if "totalRows" in body:
            try:
                self._row_count = _wire_int(body, "totalRows", default=self._row_count or 0)
            except NodeError:
                pass
        ctid = _wire_optional_str(body, "transactionId")
        if ctid:
            self._current_transaction_id = ctid
        committed_at = _wire_optional_str(body, "committedAt")
        if committed_at:
            self._last_committed_at = committed_at

    # ── Cheap-ish properties ────────────────────────────────────────

    @property
    def id(self) -> str:
        """The ``datasets.id`` UUID."""
        self._hydrate_from_schema()
        assert self._id is not None
        return self._id

    @property
    def name(self) -> str:
        """The ``datasets.name``."""
        self._hydrate_from_schema()
        assert self._name is not None
        return self._name

    @property
    def workspace_id(self) -> str:
        """Workspace UUID; matches the kernel's ``ws`` claim."""
        self._hydrate_from_schema()
        assert self._workspace_id is not None
        return self._workspace_id

    @property
    def row_count(self) -> int:
        """Total rows in the dataset's current committed transaction.

        Cheap — populated alongside the schema fetch, never triggers
        a row scan. ``0`` for datasets that have never been written.
        """
        self._hydrate_from_schema()
        return self._row_count or 0

    @property
    def current_transaction_id(self) -> Optional[str]:
        """ID of the most-recent commit (SDK or migration-backfilled
        polling sync). ``None`` for never-written datasets."""
        self._hydrate_from_schema()
        return self._current_transaction_id

    @property
    def last_committed_at(self) -> Optional[str]:
        """ISO 8601 timestamp of the most-recent SDK commit. ``None``
        if no SDK commit has happened (datasets backfilled at
        migration time keep their pre-SDK txn id but no commit time)."""
        self._hydrate_from_schema()
        return self._last_committed_at

    # ── Read path ───────────────────────────────────────────────────

    def schema(self) -> list[Column]:
        """Return column metadata without fetching rows.

        One HTTP roundtrip on first call; cached per-Dataset-instance
        thereafter. Returns a fresh list so callers can mutate without
        affecting the cache.
        """
        self._hydrate_from_schema()
        assert self._schema_cache is not None
        return list(self._schema_cache)

    def _iter_pages(self) -> Iterator[dict[str, Any]]:
        """Yield decoded ``/rows`` response bodies, one per page."""
        offset = 0
        while True:
            body = _require_dict(
                _request(
                    "GET",
                    f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/rows",
                    params={"limit": _PAGE_SIZE, "offset": offset},
                ),
                "/api/sdk/v1/datasets/{ref}/rows",
            )
            # Cache identity from the first page so subsequent property
            # access doesn't trigger another schema call.
            if self._id is None:
                self._id           = _wire_str(body, "id")
                self._name         = _wire_str(body, "name")
                self._schema_cache = _columns_from_wire(_wire_list(body, "schema"))
            # /rows response carries the dataset's authoritative row
            # count — refresh it on every page so `row_count` stays
            # accurate after a write_table that bumped the total.
            self._row_count = _wire_int(body, "rowCount", default=self._row_count or 0)
            yield body
            if not _wire_bool(body, "hasMore", default=False):
                return
            offset += _PAGE_SIZE

    def read_table(self, format: DatasetFormat = "pandas") -> Any:
        """Materialise every row of the dataset's current committed
        transaction as a DataFrame.

        Args:
            format: ``"pandas"`` (default) returns ``pd.DataFrame``;
                ``"polars"`` returns ``pl.DataFrame``. The relevant
                optional dependency must be installed —
                ``pip install node-sdk[pandas]`` or
                ``pip install node-sdk[polars]`` — otherwise
                ``ImportError``.

        Returns:
            A DataFrame containing every row of the dataset's current
            committed transaction. Schema is preserved on the
            DataFrame's columns.

        Raises:
            DatasetNotFoundError: dataset does not exist in the
                kernel's workspace.
            ImportError: the format's optional dependency isn't installed.
        """
        if format not in ("pandas", "polars"):
            raise ValueError("format must be 'pandas' or 'polars'")

        all_rows: list[dict[str, Any]] = []
        for page in self._iter_pages():
            page_rows = page.get("rows", [])
            if isinstance(page_rows, list):
                all_rows.extend(page_rows)

        # Hydration may already have run via `_iter_pages`. Either
        # way we have the schema cached now; coercion below uses it
        # to apply declared dtypes instead of letting pandas/polars
        # guess from a JSON-records sample (which collapses ints to
        # floats whenever any value is null, etc.).
        schema = self._schema_cache or []

        if format == "pandas":
            try:
                import pandas as pd
            except ImportError as e:
                raise ImportError(
                    "pandas is required for read_table(format='pandas'). "
                    "Install with `pip install node-sdk[pandas]`."
                ) from e
            df = pd.DataFrame.from_records(all_rows)
            return _coerce_pandas_dtypes(df, schema)

        try:
            import polars as pl
        except ImportError as e:
            raise ImportError(
                "polars is required for read_table(format='polars'). "
                "Install with `pip install node-sdk[polars]`."
            ) from e
        return _coerce_polars_dtypes(pl.DataFrame(all_rows), schema)

    # ── Write path ──────────────────────────────────────────────────

    def write_table(
        self,
        df: Any,
        *,
        format: Optional[DatasetFormat] = None,  # noqa: ARG002 — auto-detected
        validation: ValidationMode = "strict",
    ) -> str:
        """Atomically replace this dataset's contents with the rows of ``df``.

        The full DataFrame becomes a single new committed transaction.
        Either every row lands or none do — if any append or the
        commit raises, the transaction is aborted before the
        exception propagates and the previous contents stay current.

        Args:
            df: ``pd.DataFrame``, ``pl.DataFrame``, or any iterable
                of dicts. Format is auto-detected.
            format: ignored; kept for forward-compat with future
                modes that need an explicit hint.
            validation: schema policy at commit (default ``'strict'``).
                ``'strict'`` rejects DataFrames whose inferred shape
                doesn't fit the dataset's declared schema (within
                compatGroup tolerance — Integer↔Long is OK, String→
                Integer is not). Pass ``'evolve'`` to advance the
                dataset's schema to match your DataFrame; consumers
                downstream (object types, dashboards, graphs, ML)
                are flagged via the impact-analysis pipeline.

        Returns:
            The committed transaction id (UUID string). Useful for
            logging / auditing in the calling notebook.

        Raises:
            DatasetNotFoundError: the dataset doesn't exist in the
                kernel's workspace.
            SchemaMismatchError: ``df`` columns don't match the dataset's
                declared schema (only raised under
                ``validation='strict'``). Inspect the structured
                attributes ``e.extra_columns``, ``e.missing_required``,
                ``e.type_mismatches`` for column-level diagnostics.
            NodeWorkspaceError: the kernel cannot write to this dataset.
        """
        with self.transaction(validation=validation) as tx:
            tx.append(df)
        # Absorb the commit response so subsequent property reads
        # (row_count, current_transaction_id, last_committed_at)
        # reflect the post-commit state without forcing a /schema
        # round-trip. tx.id is just a string; stays accessible after
        # close.
        if tx._commit_result is not None:
            self._absorb_commit_response(tx._commit_result)
        return tx.id

    def transaction(
        self,
        *,
        validation: ValidationMode = "strict",
    ) -> Transaction:
        """Open a multi-batch write transaction.

        Use this for very large writes that don't fit comfortably in
        memory at once, or when the pipeline needs to interleave
        appends with other work. v1 supports ``mode="replace"`` only
        (the eventual commit replaces the dataset atomically).

        Args:
            validation: schema policy at commit time. ``'strict'``
                (default) requires the inferred shape to fit the
                dataset's declared schema; ``'evolve'`` updates the
                schema to match what's been written.
        """
        if validation not in ("strict", "evolve"):
            raise ValueError(
                f"validation must be 'strict' or 'evolve', got {validation!r}"
            )
        body = _request(
            "POST",
            f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/transactions",
            json={"mode": "replace", "validation": validation},
        )
        return Transaction(
            dataset_ref=self._ref,
            txn_id=str(body["transactionId"]),
            mode=str(body.get("mode", "replace")),
            validation=cast(ValidationMode, body.get("validation", validation)),
        )

    # ── Files (non-tabular datasets) ────────────────────────────────

    def files(self) -> Files:
        """Return a ``Files`` handle for non-tabular datasets.

        For datasets uploaded via the notebook side-panel's "From
        computer" flow, ``ds.files().download()`` materialises the
        bytes locally and returns the paths::

            ds = Dataset.get("my_upload")
            paths = ds.files().download()
            with open(paths[0]) as f:
                ...

        Calling on a tabular dataset raises ``NotAFileDatasetError``
        on the first network call (``list()`` / ``download()``).
        Construction itself is local — no HTTP yet.
        """
        return Files(dataset_ref=self._ref, dataset=self)

    def upload_directory(
        self,
        path: Union[str, Path],
        *,
        recursive: bool = True,
    ) -> "list[FileEntry]":
        """Upload one or more local files to this dataset.

        Convenience wrapper for ``self.files().upload(path)`` so the
        common case reads as a single statement::

            Dataset.get("yu").upload_directory("/work/outputs")

        Behavior, errors, and idempotency match :meth:`Files.upload`.
        See its docstring for details on the pristine-tabular
        promotion path and the per-filename UPSERT semantics.
        """
        return self.files().upload(path, recursive=recursive)

    # ── History / introspection ─────────────────────────────────────

    def versions(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        """List committed transactions, newest first.

        Each entry is a dict with::

            {
              "transactionId":  str,
              "createdAt":      str (ISO 8601, when txn was opened),
              "committedAt":    str (ISO 8601, when txn was committed),
              "createdBy":      str | None (clerk user_id),
              "rowCount":       int,
              "mode":           "replace",
            }

        Only commits opened by the SDK are listed — datasets backfilled
        at migration time keep a ``current_transaction_id`` from a
        polling sync but no row in ``dataset_transactions``, so they
        return an empty list here even though they have data.

        Args:
            limit:  page size (1..500). Defaults to 50.
            offset: starting index for pagination. Defaults to 0.
        """
        if not isinstance(limit, int) or limit <= 0 or limit > 500:
            raise ValueError("limit must be an integer in [1, 500]")
        if not isinstance(offset, int) or offset < 0:
            raise ValueError("offset must be a non-negative integer")

        body = _request(
            "GET",
            f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/versions",
            params={"limit": limit, "offset": offset},
        )
        versions = body.get("versions", [])
        if not isinstance(versions, list):
            return []
        return [v for v in versions if isinstance(v, dict)]

    # ── Iteration ───────────────────────────────────────────────────

    def __iter__(self) -> Iterator[dict[str, Any]]:
        """Iterate dataset rows as plain dicts.

        Streams pages — large datasets do not have to fit in memory at
        once. Convenient for exploratory use; structured analysis
        should reach for ``read_table()`` and pandas/polars idioms.
        """
        for page in self._iter_pages():
            page_rows = page.get("rows", [])
            if not isinstance(page_rows, list):
                continue
            for row in page_rows:
                if isinstance(row, dict):
                    yield row

    def __repr__(self) -> str:
        if self._id is not None and self._name is not None:
            return f"Dataset(name={self._name!r}, id={self._id!r})"
        return f"Dataset(ref={self._ref!r}, unloaded)"
