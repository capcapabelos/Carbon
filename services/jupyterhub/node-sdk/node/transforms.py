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
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Literal, Optional, Union, cast
from urllib.parse import quote


# ─────────────────────────────────────────────────────────────────
# SDK identity headers (Phase 0 hardening — wire instrumentation)
# ─────────────────────────────────────────────────────────────────
#
# Every request carries:
#
#   X-Node-SDK     — the SDK version string. The server logs this so
#                    deprecations and incident analysis can pivot on
#                    "which SDK version did this kernel ship with".
#
#   X-Request-ID   — opaque trace identifier minted per request.
#                    The server echoes it back in the response and
#                    attaches it to logs / metrics. NodeError lifts
#                    it onto exceptions so a user reporting a bug
#                    has a pointer the platform team can grep.
#
# The server is forward-tolerant of missing headers (legacy SDKs
# still work), but every kernel running this SDK build emits both.

_SDK_VERSION = "0.5.0"
_HEADER_SDK_VERSION = "X-Node-SDK"
_HEADER_REQUEST_ID = "X-Request-ID"
_HEADER_API_VERSION = "X-Node-API"
_HEADER_SDK_STATUS = "X-Node-SDK-Status"

# Phase 2.1 — idempotency-key contract (RFC-style). Server caches by
# (scope, scope_id, key) for 24h; SDK mints per-request keys so a
# retry of an interrupted POST replays instead of double-applying.
_HEADER_IDEMPOTENCY_KEY = "Idempotency-Key"
_HEADER_IDEMPOTENCY_STATUS = "Idempotency-Key-Status"


# ─────────────────────────────────────────────────────────────────
# Public types
# ─────────────────────────────────────────────────────────────────

DatasetFormat = Literal["pandas", "polars"]
"""Materialisation format for ``read_table``. Adding a new format is a
MINOR-version bump; removing one is a MAJOR (breaks existing snippets)."""


ValidationMode = Literal["strict", "strict-full", "evolve"]
"""Per-write schema policy.

    ``strict`` (default)
        Commit fails with ``SchemaMismatchError`` if the staged rows'
        inferred column shape (sampled from the first 200 rows) doesn't
        fit the dataset's declared schema (within compatGroup tolerance
        — Integer↔Long is OK, String→Integer is not). Fast.

    ``strict-full`` (Phase 3.1 hardening)
        Same as ``strict`` AND additionally every staged row is
        verified server-side against the inferred shape via
        ``sdk_validate_staged_full``. Catches mid-write type drift
        the 200-row sample misses. Slower but exhaustive — opt in
        for high-stakes pipelines (financial data, downstream ML).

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
# Notebook display helpers (Phase 7 hardening — _repr_html_)
# ─────────────────────────────────────────────────────────────────
#
# Jupyter calls ``_repr_html_`` on the last expression of a cell when
# present; the result is rendered inline. We use it to surface
# dataset metadata (name, schema, row count, last commit, file
# manifest, workspace health) as compact cards instead of the bare
# ``Dataset(name='orders', id='...')`` repr that used to print.
#
# Constraints we live under:
#
#   1. Self-contained HTML — no external CSS, no JS. The Lab's
#      sanitiser allows inline ``<style>`` scoped to data
#      attributes; we lean on that.
#   2. Theme-neutral — the kernel doesn't know if Lab is in light or
#      dark mode. We pick a palette that sits OK in both: dark text
#      on translucent neutral surfaces, accent colour from the green
#      end of the spectrum (matches the Node brand), no hard
#      backgrounds.
#   3. Bounded — schema with 5000 columns or a manifest with 50000
#      files would lock Lab. Caps below; overflow shows a "+N more"
#      footer.
#   4. Idempotent — calling _repr_html_ twice doesn't issue extra
#      HTTP. Hydration goes through the same cached path the rest
#      of the SDK uses.

import html as _html_stdlib


# Hard cap on rows rendered in any inline table. Beyond this the
# table is truncated with a footer; the canonical accessor (e.g.
# ``ds.schema()`` or ``ds.files().list()``) returns the full set.
_REPR_HTML_MAX_ROWS = 100


def _esc(s: Any) -> str:
    """HTML-escape a value's str() form. Returns ``""`` for None."""
    if s is None:
        return ""
    return _html_stdlib.escape(str(s), quote=True)


def _humanize_bytes(n: int) -> str:
    """Render a byte count compactly: 0 B, 32 KB, 1.4 MB, 2.1 GB."""
    if n is None:
        return "—"
    try:
        size = float(n)
    except (TypeError, ValueError):
        return "—"
    if size < 1024:
        return f"{int(size)} B"
    for unit in ("KB", "MB", "GB", "TB"):
        size /= 1024
        if size < 1024:
            # 1 decimal for KB+ keeps the column narrow.
            return f"{size:.1f} {unit}"
    return f"{size:.1f} PB"


def _format_iso_timestamp(s: Optional[str]) -> str:
    """Render an ISO 8601 timestamp as ``YYYY-MM-DD HH:MM UTC``.

    Falls back to the raw string if parsing fails — better to show
    something the user can paste than a misleading reformat.
    """
    if not s:
        return "—"
    try:
        from datetime import datetime
        # Strip the trailing Z that some payloads emit and that
        # fromisoformat rejects on Python < 3.11.
        cleaned = s.replace("Z", "+00:00") if isinstance(s, str) else str(s)
        dt = datetime.fromisoformat(cleaned)
        return dt.strftime("%Y-%m-%d %H:%M UTC")
    except Exception:
        return _esc(s)


# Common scoped style block. Emitted once per _repr_html_ call so
# the rendered card is self-contained. ``data-node-card`` scopes the
# rules to the SDK's own elements; nothing leaks into the surrounding
# notebook DOM.
_REPR_HTML_STYLE = """\
<style>
  [data-node-card] {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 13px;
    line-height: 1.4;
    color: var(--jp-content-font-color1, #1f2937);
    border: 1px solid var(--jp-border-color2, rgba(127,127,127,0.18));
    border-radius: 6px;
    padding: 10px 12px;
    margin: 4px 0;
    background: var(--jp-layout-color1, transparent);
    max-width: 920px;
  }
  [data-node-card] h4 {
    margin: 0 0 4px 0;
    font-size: 13px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  [data-node-card] .node-badge {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 3px;
    background: rgba(34,197,94,0.12);
    color: #16a34a;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  [data-node-card] .node-mono {
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    font-size: 11px;
    color: var(--jp-content-font-color2, #6b7280);
  }
  [data-node-card] .node-meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 4px 16px;
    margin: 6px 0;
    font-size: 12px;
  }
  [data-node-card] .node-meta div {
    display: flex;
    flex-direction: column;
  }
  [data-node-card] .node-meta dt {
    color: var(--jp-content-font-color2, #6b7280);
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin: 0;
  }
  [data-node-card] .node-meta dd {
    margin: 0;
    font-weight: 500;
  }
  [data-node-card] table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 6px;
    font-size: 12px;
  }
  [data-node-card] th, [data-node-card] td {
    text-align: left;
    padding: 4px 8px;
    border-bottom: 1px solid var(--jp-border-color3, rgba(127,127,127,0.10));
  }
  [data-node-card] th {
    font-weight: 600;
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--jp-content-font-color2, #6b7280);
  }
  [data-node-card] .node-pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 3px;
    background: rgba(127,127,127,0.10);
    font-family: ui-monospace, monospace;
    font-size: 11px;
  }
  [data-node-card] .node-ok    { color: #16a34a; }
  [data-node-card] .node-warn  { color: #d97706; }
  [data-node-card] .node-fail  { color: #dc2626; }
  [data-node-card] .node-foot {
    margin-top: 6px;
    font-size: 11px;
    color: var(--jp-content-font-color2, #6b7280);
  }
</style>"""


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
        request_id:  Trace identifier the SDK sent on the request and
                     the server echoed back in the response. ``None``
                     for client-side errors raised before any HTTP
                     call. Print this value when filing a bug so the
                     platform team can join logs across services.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        request_id: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.request_id = request_id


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
        request_id: Optional[str] = None,
        expected: Optional[list[str]] = None,
        received: Optional[list[str]] = None,
        extra_columns: Optional[list[str]] = None,
        missing_required: Optional[list[str]] = None,
        type_mismatches: Optional[list[dict[str, Any]]] = None,
    ) -> None:
        super().__init__(
            message,
            code=code,
            status_code=status_code,
            request_id=request_id,
        )
        self.expected = expected
        self.received = received
        self.extra_columns = extra_columns or []
        self.missing_required = missing_required or []
        self.type_mismatches = type_mismatches or []


class TransactionConflictError(NodeError):
    """Operation against a transaction that has already been committed
    or aborted (HTTP 409 TRANSACTION_CLOSED)."""


class NodeStaleBaseError(NodeError):
    """The transaction was opened with ``expecting=`` pinning a
    specific ``current_transaction_id``, and another commit moved
    the dataset before this one's commit ran (HTTP 409 STALE_BASE).

    The transaction stays ``open`` server-side — call ``tx.abort()``
    and reopen against the new base if the kernel decides the write
    is still safe to apply, or surface the conflict to the user.

    Attributes:
        observed_current_transaction_id:
            The ``current_transaction_id`` the dataset has now. Use
            it as the new ``expecting=`` pin on the retry.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        request_id: Optional[str] = None,
        observed_current_transaction_id: Optional[str] = None,
    ) -> None:
        super().__init__(
            message,
            code=code,
            status_code=status_code,
            request_id=request_id,
        )
        self.observed_current_transaction_id = observed_current_transaction_id


class NotAFileDatasetError(NodeError):
    """Raised by ``Dataset.files()`` / ``Files.download()`` when the
    target dataset is tabular (``content_type='table'`` or ``'page'``).
    The files-API only applies to non-tabular datasets uploaded via
    the notebook's "From computer" flow (HTTP 400 NOT_A_FILE_DATASET)."""


class NodeIdempotencyConflictError(NodeError):
    """The same Idempotency-Key was reused with a different request
    body (HTTP 409 IDEMPOTENCY_CONFLICT). This is a caller bug — the
    cached response cannot be safely replayed for a payload that
    differs from the one that produced it.

    The SDK mints fresh UUIDs per call internally so user code rarely
    sees this. It surfaces if the user passes their own
    ``idempotency_key=`` and reuses it across distinct payloads.
    """


class NodeUpgradeRequiredError(NodeError):
    """The SDK version is below the server's minimum supported floor
    (HTTP 426 UPGRADE_REQUIRED). The kernel needs to be respawned
    against a newer notebook environment that ships a fresh SDK.

    Until the upgrade, NO requests succeed against this server. Tag:
    Phase 2.3 wire-versioning enforcement.
    """


class NodeWorkspaceHealthError(NodeError):
    """Raised by ``Dataset.workspace_health()`` when one or more
    workspace-level invariants are failing (HTTP 503).

    Attributes:
        failed_checks: list of check names that returned ok=false.
                       Suitable for direct print() in a notebook to
                       triage which subsystem regressed.
        checks:        full list of {check, ok, detail, count} dicts
                       from the server response — for advanced
                       diagnostics.
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        request_id: Optional[str] = None,
        failed_checks: Optional[list[str]] = None,
        checks: Optional[list[dict[str, Any]]] = None,
    ) -> None:
        super().__init__(
            message,
            code=code,
            status_code=status_code,
            request_id=request_id,
        )
        self.failed_checks: list[str] = failed_checks or []
        self.checks: list[dict[str, Any]] = checks or []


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
        request_id: Optional[str] = None,
        missing: Optional[list[str]] = None,
    ) -> None:
        super().__init__(
            message,
            code=code,
            status_code=status_code,
            request_id=request_id,
        )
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


def _raise_for_status(
    method: str,
    path: str,
    status: int,
    body: Any,
    request_id: Optional[str] = None,
) -> None:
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
            request_id=request_id,
        )
    if status == 403:
        raise NodeWorkspaceError(
            f"{code or 'WORKSPACE_MISMATCH'}: {message}",
            code=code or "WORKSPACE_MISMATCH",
            status_code=status,
            request_id=request_id,
        )
    if status == 404:
        raise DatasetNotFoundError(
            f"{code or 'DATASET_NOT_FOUND'}: {message}",
            code=code or "DATASET_NOT_FOUND",
            status_code=status,
            request_id=request_id,
        )
    if status == 400 and code == "NOT_A_FILE_DATASET":
        raise NotAFileDatasetError(
            message, code=code, status_code=status, request_id=request_id,
        )
    if status == 426:
        # Phase 2.3: server-side wire-version enforcement. The kernel
        # is using an SDK below the minimum supported floor.
        raise NodeUpgradeRequiredError(
            f"{code or 'UPGRADE_REQUIRED'}: {message}",
            code=code or "UPGRADE_REQUIRED",
            status_code=status,
            request_id=request_id,
        )
    if status == 409:
        if code == "IDEMPOTENCY_CONFLICT":
            raise NodeIdempotencyConflictError(
                message,
                code=code,
                status_code=status,
                request_id=request_id,
            )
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
                request_id=request_id,
                extra_columns=extra_columns if isinstance(extra_columns, list) else None,
                missing_required=missing_required if isinstance(missing_required, list) else None,
                type_mismatches=type_mismatches if isinstance(type_mismatches, list) else None,
                expected=[c.get("name") for c in declared] if isinstance(declared, list) else None,
                received=[c.get("name") for c in inferred] if isinstance(inferred, list) else None,
            )
        if code == "TRANSACTION_CLOSED":
            raise TransactionConflictError(
                message, code=code, status_code=status,
                request_id=request_id,
            )
        if code == "STALE_BASE":
            # Optimistic-lock failure (Phase 1.2). Lifts the observed
            # current_transaction_id from the response so the caller
            # can pin the retry against it without an extra fetch.
            details_body = body if isinstance(body, dict) else {}
            observed = details_body.get("observedCurrentTransactionId")
            raise NodeStaleBaseError(
                message, code=code, status_code=status,
                request_id=request_id,
                observed_current_transaction_id=(
                    str(observed) if isinstance(observed, str) else None
                ),
            )
        raise NodeError(
            f"{code or 'CONFLICT'}: {message}",
            code=code or "CONFLICT",
            status_code=status,
            request_id=request_id,
        )
    raise NodeError(
        f"{method} {path} → HTTP {status}: {message}",
        code=code,
        status_code=status,
        request_id=request_id,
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
        # Phase 3.3 hardening: explicit pool tuning. Defaults are
        # OK for one-shot reads but a directory upload of 50 files
        # exhausts the keepalive cache and incurs a fresh TLS
        # handshake per request. Tuning here:
        #
        #   max_connections=20         — bound concurrency. The SDK
        #                                doesn't fan-out parallel
        #                                requests today; the cap is
        #                                belt-and-suspenders against
        #                                a future caller bug.
        #   max_keepalive_connections=10 — keep up to 10 idle
        #                                connections in the pool so
        #                                back-to-back requests reuse
        #                                them.
        #   keepalive_expiry=60s       — match the API session TTL;
        #                                an idle pool longer than
        #                                that is a leak waiting.
        _HTTP_SESSION = httpx.Client(
            timeout=httpx.Timeout(60.0),
            limits=httpx.Limits(
                max_connections=20,
                max_keepalive_connections=10,
                keepalive_expiry=60.0,
            ),
        )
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


def _build_request_headers(
    *,
    idempotency_key: Optional[str] = None,
) -> tuple[dict[str, str], str]:
    """Assemble the auth + identity headers for an SDK request and
    return them alongside the freshly-minted request id.

    Mints a UUIDv4 for ``X-Request-ID`` per call so the server can
    join logs across the full lifecycle of one HTTP request. The id
    is also returned to the caller so it can be attached to NodeError
    when the request fails.

    ``idempotency_key`` (Phase 2.1) is set ONLY when the caller wants
    server-side dedup for non-idempotent endpoints (POST .../rows,
    POST .../files/upload, POST .../files/batches/.../upload).
    Helper functions ``_mint_idempotency_key`` provide the canonical
    UUID source.
    """
    request_id = str(uuid.uuid4())
    headers = {
        "Authorization": f"Bearer {_api_token()}",
        _HEADER_SDK_VERSION: _SDK_VERSION,
        _HEADER_REQUEST_ID: request_id,
    }
    if idempotency_key:
        headers[_HEADER_IDEMPOTENCY_KEY] = idempotency_key
    return headers, request_id


def _mint_idempotency_key() -> str:
    """Mint a fresh idempotency key. Pure UUID4; the server expects
    8-128 chars matching ``[A-Za-z0-9_.-]`` and a UUID is the safest
    minimal choice.

    Centralised so a future caller-supplied prefix (e.g.
    ``ingestor-{stream}-{uuid}``) plugs in here without touching the
    request layer.
    """
    return str(uuid.uuid4())


def _request_once(
    method: str,
    path: str,
    *,
    params: Optional[dict[str, Any]] = None,
    json: Any = None,
    idempotency_key: Optional[str] = None,
) -> Any:
    """Single-shot HTTP call. Internal — callers should use ``_request``."""
    try:
        import httpx  # local import: needed for HTTPError exception type
    except ImportError as e:  # pragma: no cover — install metadata covers this
        raise NodeError(
            "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
        ) from e

    url = f"{_api_base()}{path}"
    headers, request_id = _build_request_headers(idempotency_key=idempotency_key)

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
        raise NodeNetworkError(
            f"{method} {path} failed: {e}",
            request_id=request_id,
        ) from e

    # Prefer the request id the server echoed back — wrappers may
    # rewrite it (e.g. CDN/proxy layers). Fall back to what we sent.
    server_request_id = r.headers.get(_HEADER_REQUEST_ID) or request_id

    try:
        body = r.json()
    except ValueError:
        body = {"message": r.text}

    if r.status_code != 200:
        _raise_for_status(method, path, r.status_code, body, server_request_id)

    return body


def _request_multipart(
    path: str,
    *,
    files: dict[str, Any],
    data: Optional[dict[str, str]] = None,
    idempotency_key: Optional[str] = None,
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
    headers, request_id = _build_request_headers(idempotency_key=idempotency_key)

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
        raise NodeNetworkError(
            f"POST {path} failed: {e}",
            request_id=request_id,
        ) from e

    server_request_id = r.headers.get(_HEADER_REQUEST_ID) or request_id

    try:
        body = r.json()
    except ValueError:
        body = {"message": r.text}

    if r.status_code != 200:
        _raise_for_status("POST", path, r.status_code, body, server_request_id)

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
    idempotency_key: Optional[str] = None,
) -> Any:
    """Issue an authenticated request to /api/sdk/v1/* and return parsed JSON.

    Retry budget:
      · GETs (idempotent by HTTP semantics) retry up to
        ``_MAX_GET_ATTEMPTS`` times with exponential backoff on
        transport errors and on 502/503/504.
      · POSTs WITH ``idempotency_key`` set retry on the same
        conditions — the server-side cache makes them safe (replay
        returns the cached response, no double-apply). Phase 2.1.
      · POSTs WITHOUT ``idempotency_key`` execute exactly once. The
        legacy SDK path stays unchanged.

    Errors raise the appropriate ``NodeError`` subclass; the caller
    never sees an httpx response object.

    Before the first real call in a kernel session, this also fires
    the deployment self-check (Frente A). The check skips itself for
    healthz paths to avoid recursion.
    """
    if not path.startswith(_HEALTHZ_PATH_PREFIX):
        _ensure_deployment_ready()

    method_upper = method.upper()
    safe_to_retry = method_upper == "GET" or idempotency_key is not None

    if not safe_to_retry:
        return _request_once(
            method, path, params=params, json=json,
            idempotency_key=idempotency_key,
        )

    backoff = _INITIAL_BACKOFF_S
    last_err: Optional[NodeError] = None
    for attempt in range(_MAX_GET_ATTEMPTS):
        try:
            return _request_once(
                method, path, params=params, json=json,
                idempotency_key=idempotency_key,
            )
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

    Phase 3.4 hardening: collapse the per-column loop into a single
    multi-column ``astype`` pass for the simple cases, with a
    separate datetime pass. Wide frames (50+ columns) used to pay
    one full DataFrame copy per column under the original
    implementation; the consolidated path produces one copy total.
    Datetime columns still need ``pd.to_datetime`` because that's
    the only path that handles ISO strings + nulls correctly.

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

    cast_map: dict[str, str] = {}
    datetime_cols: list[str] = []
    numeric_cols: list[str] = []  # need pd.to_numeric pre-pass

    for col in columns:
        if col.name not in df.columns:
            continue
        if col.type == "integer":
            numeric_cols.append(col.name)
            cast_map[col.name] = "Int64"
        elif col.type == "number":
            numeric_cols.append(col.name)
            cast_map[col.name] = "float64"
        elif col.type == "boolean":
            cast_map[col.name] = "boolean"
        elif col.type == "timestamp":
            datetime_cols.append(col.name)
        # text / json: leave as object

    # to_numeric pass — required because JSON-records may carry
    # numeric values as strings (esp. for big ints) and astype('Int64')
    # cannot coerce strings directly.
    for name in numeric_cols:
        try:
            df[name] = pd.to_numeric(df[name], errors="coerce")
        except Exception:
            # Per-column failure is non-fatal; downstream cast may still try.
            pass

    # Single multi-column astype call. errors='ignore' so a column
    # that won't cast (e.g. mid-frame surprise) keeps its dtype
    # rather than failing the whole pass.
    if cast_map:
        try:
            df = df.astype(cast_map, errors="ignore")
        except Exception:
            pass

    # Datetime: pd.to_datetime is the only path that handles ISO
    # strings + nulls + UTC normalisation correctly.
    for name in datetime_cols:
        try:
            df[name] = pd.to_datetime(df[name], utc=True, errors="coerce")
        except Exception:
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
        expected_current_transaction_id: Optional[str] = None,
    ) -> None:
        # `dataset_ref` is the URL-segment used to build endpoint
        # paths — same string the user passed to Dataset.get(). It
        # may be a name or a UUID; the server resolves both.
        self._ref = dataset_ref
        self._id = txn_id
        self._mode = mode
        self._validation = validation
        self._expected_current_transaction_id = expected_current_transaction_id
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

    @property
    def expected_current_transaction_id(self) -> Optional[str]:
        """The optimistic-lock pin this transaction was opened with.

        ``None`` when the txn was opened without ``expecting=``;
        otherwise the UUID of the ``current_transaction_id`` the
        kernel pinned at open time. The commit RPC enforces it under
        ``FOR UPDATE`` and refuses to swap on mismatch
        (``NodeStaleBaseError``).
        """
        return self._expected_current_transaction_id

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
            # Phase 2.1: per-chunk idempotency key. A retry of an
            # interrupted append against the same (txn, key) replays
            # the cached response — server-side dedup guarantees no
            # double-write. The key is fresh per chunk so two
            # different chunks keep their own dedup namespaces.
            _request(
                "POST",
                self._path("/rows"),
                json={"rows": chunk},
                idempotency_key=_mint_idempotency_key(),
            )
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

    # ── Notebook display ─────────────────────────────────────────
    def _repr_html_(self) -> str:
        state = "open" if self._is_open else "closed"
        state_class = "node-ok" if self._is_open else ""
        validation = _esc(self._validation)
        expected = self._expected_current_transaction_id
        expected_html = (
            f'<span class="node-pill">{_esc(expected[:8])}…</span>'
            if isinstance(expected, str) and expected else "—"
        )
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>Transaction'
            f'<span class="node-badge {state_class}">{state}</span>'
            f'</h4>'
            f'<div class="node-mono">{_esc(self._id)}</div>'
            f'<div class="node-meta">'
            f'  <div><dt>Dataset</dt><dd>{_esc(self._ref)}</dd></div>'
            f'  <div><dt>Mode</dt><dd>{_esc(self._mode)}</dd></div>'
            f'  <div><dt>Validation</dt><dd>{validation}</dd></div>'
            f'  <div><dt>Expected base</dt><dd>{expected_html}</dd></div>'
            f'</div>'
            f'</div>'
        )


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

    def _repr_html_(self) -> str:
        """Compact one-line card for inline display (Phase 7)."""
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>'
            f'<span class="node-mono">{_esc(self.filename)}</span>'
            f'<span class="node-badge">file</span>'
            f'</h4>'
            f'<div class="node-meta">'
            f'  <div><dt>Size</dt><dd>{_humanize_bytes(self.size_bytes)}</dd></div>'
            f'  <div><dt>Mime</dt><dd>{_esc(self.mime_type) if self.mime_type else "—"}</dd></div>'
            f'  <div><dt>Uploaded</dt><dd>{_format_iso_timestamp(self.uploaded_at)}</dd></div>'
            f'</div>'
            f'</div>'
        )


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

    def batch(
        self,
        *,
        intent_convert_pristine: bool = False,
    ) -> "FileBatch":
        """Open a cross-file atomic upload batch (Phase 2.2).

        Use as a context manager — ``with ds.files().batch() as b:`` —
        to upload a directory of files where partial failure must roll
        back instead of leaving half-written manifests.

        Args:
            intent_convert_pristine: when ``True``, committing the
                batch over a pristine tabular dataset (content_type=
                'table', row_count=0) flips it to ``'file'`` and seeds
                the manifest schema. Mirrors the legacy upload's
                pristine-conversion path; opt-in here so the kernel
                states intent up-front.

        Behavior:
            · ``b.upload(path)`` stages a single file. Bytes go to the
              dataset's canonical Storage path immediately; manifest
              stays unchanged until commit.
            · ``b.commit()`` atomically promotes every staged file
              into the manifest in one SQL transaction. Either every
              entry lands or none do.
            · ``b.abort()`` (or any exception in the with-block)
              discards the batch — server deletes staged blobs from
              Storage and clears the staging table.

        Raises:
            DatasetNotFoundError: at open time, if the ref is unknown.
            NotAFileDatasetError: at open time if the dataset can't
                accept files (and pristine conversion isn't requested
                / not eligible).
        """
        body = _require_dict(
            _request(
                "POST",
                f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/files/batches",
                json={"intentConvertPristine": bool(intent_convert_pristine)},
            ),
            "/api/sdk/v1/datasets/{ref}/files/batches",
        )
        return FileBatch(
            dataset_ref=self._ref,
            batch_id=_wire_str(body, "batchId"),
            dataset=self._dataset,
        )

    def upload(
        self,
        path: Union[str, "Path"],
        *,
        recursive: bool = True,
        atomic: bool = True,
        intent_convert_pristine: bool = False,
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
            atomic: When ``True`` (default; Phase 2.2 hardening) and
                the path resolves to multiple files, the upload runs
                inside a server-side ``FileBatch`` so partial failure
                rolls back. Single-file uploads stay on the legacy
                per-file path regardless. Pass ``atomic=False`` to
                force the legacy per-file upload even for directories
                — useful when interactivity matters more than
                cross-file atomicity (e.g. progress reporting in a
                notebook cell).
            intent_convert_pristine: opts in to converting a pristine
                tabular dataset (content_type='table', row_count=0)
                to ``'file'`` at commit time. Forwarded to the batch;
                ignored for single-file uploads (the legacy path
                converts unconditionally on a pristine target).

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
            NodeNetworkError:  an upload failed mid-flight. With
                ``atomic=True`` (default), the failure aborts the
                batch — no partial state in the manifest. With
                ``atomic=False``, files uploaded before the failure
                are committed individually.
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

        # Phase 2.2: multi-file uploads default to atomic via FileBatch.
        # Single-file uploads stay on the legacy /files/upload path —
        # there's nothing to make atomic across, and the legacy path
        # has its own idempotency-key wiring.
        if atomic and len(files_to_upload) > 1:
            with self.batch(intent_convert_pristine=intent_convert_pristine) as b:
                for f in files_to_upload:
                    b.upload(f)
            return self.list()

        endpoint = f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/files/upload"

        for f in files_to_upload:
            mime = _guess_mime(f) or "application/octet-stream"
            with open(f, "rb") as fh:
                # Phase 2.1: per-file idempotency key. A retried upload
                # of the same bytes returns the cached manifest entry
                # without double-write to Storage.
                _request_multipart(
                    endpoint,
                    files={"file": (f.name, fh, mime)},
                    data={"filename": f.name},
                    idempotency_key=_mint_idempotency_key(),
                )

        # Refresh the manifest from the server. /files mints fresh
        # signed URLs; the local list() call returns canonical state.
        return self.list()

    def upload_directory(
        self,
        path: Union[str, "Path"],
        *,
        recursive: bool = True,
        atomic: bool = True,
        intent_convert_pristine: bool = False,
    ) -> "list[FileEntry]":
        """Foundry-style alias for :meth:`upload`.

        Identical semantics; preferred when the surrounding code reads
        more naturally with the directory framing
        (``ds.upload_directory("/work/outputs")``).

        Defaults to atomic (Phase 2.2) — partial-failure rollback for
        multi-file uploads. Pass ``atomic=False`` for the legacy
        per-file commit pattern.
        """
        return self.upload(
            path,
            recursive=recursive,
            atomic=atomic,
            intent_convert_pristine=intent_convert_pristine,
        )

    def __repr__(self) -> str:
        return f"Files(dataset={self._ref!r})"

    # ── Notebook display ─────────────────────────────────────────
    def _repr_html_(self) -> str:
        """Render the manifest as an inline table (Phase 7).

        Hits ``/files`` to fetch the live manifest (same call as
        ``self.list()``). On non-file datasets — ``NotAFileDatasetError`` —
        we fall back to a one-line warning card. Other failures
        return a minimal placeholder; never raise from _repr_html_.
        """
        try:
            entries = self.list()
        except NotAFileDatasetError:
            return self._not_a_file_html()
        except NodeError as e:
            return self._files_error_html(reason=str(e))

        nfiles = len(entries)
        total_bytes = sum(int(e.size_bytes or 0) for e in entries)
        for_table = entries[:_REPR_HTML_MAX_ROWS]

        if for_table:
            cells = []
            for e in for_table:
                cells.append(
                    "<tr>"
                    f"<td><span class=\"node-mono\">{_esc(e.filename)}</span></td>"
                    f"<td>{_esc(_humanize_bytes(e.size_bytes))}</td>"
                    f"<td>{_esc(e.mime_type) if e.mime_type else '—'}</td>"
                    f"<td>{_format_iso_timestamp(e.uploaded_at)}</td>"
                    "</tr>"
                )
            table = (
                "<table>"
                "<thead><tr><th>Filename</th><th>Size</th>"
                "<th>Mime</th><th>Uploaded</th></tr></thead>"
                f"<tbody>{''.join(cells)}</tbody>"
                "</table>"
            )
            if nfiles > _REPR_HTML_MAX_ROWS:
                table += (
                    f'<div class="node-foot">+ {nfiles - _REPR_HTML_MAX_ROWS} '
                    f'more — call <code>ds.files().list()</code> for the full manifest.</div>'
                )
        else:
            table = (
                '<div class="node-foot">Manifest is empty. Upload via '
                '<code>ds.upload_directory(path)</code>.</div>'
            )

        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>{_esc(self._ref)}<span class="node-badge">files</span></h4>'
            f'<div class="node-meta">'
            f'  <div><dt>Files</dt><dd>{nfiles:,}</dd></div>'
            f'  <div><dt>Total size</dt><dd>{_humanize_bytes(total_bytes)}</dd></div>'
            f'</div>'
            f'{table}'
            f'</div>'
        )

    def _not_a_file_html(self) -> str:
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>{_esc(self._ref)}<span class="node-badge">files</span></h4>'
            f'<div class="node-foot node-warn">'
            f'This dataset is tabular — files API is only available '
            f'for non-tabular (file-typed) datasets.'
            f'</div>'
            f'</div>'
        )

    def _files_error_html(self, *, reason: str) -> str:
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>{_esc(self._ref)}<span class="node-badge">files</span></h4>'
            f'<div class="node-foot node-warn">'
            f'Could not load manifest: {_esc(reason)[:200]}'
            f'</div>'
            f'</div>'
        )


# ─────────────────────────────────────────────────────────────────
# FileBatch (Phase 2.2 — cross-file atomicity)
# ─────────────────────────────────────────────────────────────────


class FileBatch:
    """Cross-file atomic upload context.

    Acquired via ``ds.files().batch()``; the canonical shape is the
    context manager:

        with ds.files().batch() as b:
            b.upload("/work/report.pdf")
            b.upload("/work/data.csv")
        # commit on exit; abort on exception → no partial manifest

    Storage strategy: each ``upload()`` writes bytes to the dataset's
    canonical Storage path immediately and stages the manifest
    metadata server-side. The manifest is updated only on commit;
    abort deletes the staged blobs.

    Direct ``commit()`` / ``abort()`` are exposed for advanced use
    (long-running pipelines that span multiple cells), but the
    context-manager form is what most user code should reach for.

    Construct via ``Files.batch()``; calling the constructor directly
    requires you to mint a server-side batch first (which only the
    ``POST /files/batches`` endpoint can do).
    """

    def __init__(
        self,
        *,
        dataset_ref: str,
        batch_id: str,
        dataset: Optional["Dataset"] = None,
    ) -> None:
        self._ref = dataset_ref
        self._id = batch_id
        self._dataset = dataset
        self._is_open = True
        # File entries staged in this batch. Pre-populated as we go
        # so a caller can inspect mid-batch progress; cleared on
        # commit/abort. ``commit_result`` mirrors the server's
        # response so a Dataset that owns this batch can absorb
        # post-commit fields.
        self._staged: list[FileEntry] = []
        self._commit_result: Optional[dict[str, Any]] = None

    @property
    def id(self) -> str:
        """The server-assigned batch UUID."""
        return self._id

    @property
    def is_open(self) -> bool:
        """``True`` until ``commit()`` or ``abort()`` is called."""
        return self._is_open

    @property
    def staged(self) -> "list[FileEntry]":
        """Snapshot of files staged so far (a fresh list copy)."""
        return list(self._staged)

    def _path(self, suffix: str = "") -> str:
        return (
            f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}"
            f"/files/batches/{self._id}{suffix}"
        )

    def upload(self, path: Union[str, Path]) -> "FileEntry":
        """Stage a single file under this batch.

        Bytes upload to Storage immediately; the manifest stays
        unchanged until :meth:`commit`. A retried upload of the same
        filename overwrites the staged entry (idempotent within the
        batch).

        Returns:
            A ``FileEntry`` describing the staged file. The
            ``download_url`` field is empty until the batch commits
            and the manifest issues fresh signed URLs.

        Raises:
            TransactionConflictError: batch is closed.
            FileNotFoundError:        ``path`` doesn't exist.
            ValueError:               ``path`` is not a regular file.
        """
        if not self._is_open:
            raise TransactionConflictError(
                f"FileBatch {self._id} is closed; cannot upload more files."
            )
        p = Path(path).expanduser()
        if not p.exists():
            raise FileNotFoundError(f"path does not exist: {p}")
        if not p.is_file():
            raise ValueError(f"path is not a regular file: {p}")

        mime = _guess_mime(p) or "application/octet-stream"
        with open(p, "rb") as fh:
            body = _require_dict(
                _request_multipart(
                    self._path("/upload"),
                    files={"file": (p.name, fh, mime)},
                    data={"filename": p.name},
                    idempotency_key=_mint_idempotency_key(),
                ),
                "/api/sdk/v1/datasets/{ref}/files/batches/{id}/upload",
            )

        file_body = body.get("file") if isinstance(body.get("file"), dict) else {}
        entry = FileEntry(
            filename=_wire_str(file_body, "filename"),
            size_bytes=_wire_int(file_body, "sizeBytes", default=0),
            mime_type=_wire_optional_str(file_body, "mimeType"),
            # No download URL while the batch is staged — only the
            # post-commit /files manifest has fresh signed URLs.
            download_url="",
            expires_in=0,
            uploaded_at=_wire_str(file_body, "uploadedAt", required=False),
        )
        # Replace any prior staged entry with the same filename
        # (mirrors the server's UPSERT-by-filename behaviour).
        self._staged = [e for e in self._staged if e.filename != entry.filename]
        self._staged.append(entry)
        return entry

    def commit(self) -> "list[FileEntry]":
        """Atomically promote every staged file into the manifest.

        Returns the dataset's full manifest after commit (with fresh
        signed URLs).

        Raises:
            TransactionConflictError: batch already closed.
            NotAFileDatasetError: the dataset rejected the batch
                because it can't accept files (and pristine
                conversion wasn't requested / not eligible). The
                batch stays ``open`` server-side until the SDK's
                exit handler aborts it; bytes are cleaned up then.
        """
        if not self._is_open:
            raise TransactionConflictError(
                f"FileBatch {self._id} is already closed."
            )
        try:
            result = _request("POST", self._path("/commit"))
            if isinstance(result, dict):
                self._commit_result = result
        except NotAFileDatasetError:
            # Server-side the batch stays open so the caller can
            # abort cleanly. Re-raise; __exit__ will run abort().
            raise
        else:
            self._is_open = False
            # Refresh manifest from canonical /files endpoint, which
            # mints fresh signed URLs.
            return Files(
                dataset_ref=self._ref,
                dataset=self._dataset,
            ).list()
        return []

    def abort(self) -> None:
        """Discard the in-flight batch. Idempotent: aborting an
        already-closed batch is a no-op (no network call)."""
        if not self._is_open:
            return
        try:
            _request("POST", self._path("/abort"))
        except (NodeNetworkError, NodeError):
            # Best-effort: if the abort endpoint is unreachable, mark
            # the batch closed locally so downstream code stops
            # trying to use it. Server-side reaper will clean up.
            pass
        finally:
            self._is_open = False
            self._staged = []

    def __enter__(self) -> "FileBatch":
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
            try:
                self.commit()
            except NotAFileDatasetError:
                # The server rejected the batch on commit. Abort to
                # release staged bytes — the caller's NotAFileDataset
                # exception still propagates upward.
                self.abort()
                raise
        return False

    def __repr__(self) -> str:
        state = "open" if self._is_open else "closed"
        return f"FileBatch(id={self._id!r}, dataset={self._ref!r}, {state}, files={len(self._staged)})"

    # ── Notebook display ─────────────────────────────────────────
    def _repr_html_(self) -> str:
        state = "open" if self._is_open else "closed"
        state_class = "node-ok" if self._is_open else ""
        total_bytes = sum(int(e.size_bytes or 0) for e in self._staged)

        if self._staged:
            cells = []
            for e in self._staged[:_REPR_HTML_MAX_ROWS]:
                cells.append(
                    "<tr>"
                    f"<td><span class=\"node-mono\">{_esc(e.filename)}</span></td>"
                    f"<td>{_humanize_bytes(e.size_bytes)}</td>"
                    "</tr>"
                )
            n = len(self._staged)
            staged_table = (
                "<table>"
                "<thead><tr><th>Staged file</th><th>Size</th></tr></thead>"
                f"<tbody>{''.join(cells)}</tbody>"
                "</table>"
            )
            if n > _REPR_HTML_MAX_ROWS:
                staged_table += (
                    f'<div class="node-foot">+ {n - _REPR_HTML_MAX_ROWS} '
                    f'more staged files.</div>'
                )
        else:
            staged_table = (
                '<div class="node-foot">No files staged yet — call '
                '<code>b.upload(path)</code>.</div>'
            )

        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>File batch'
            f'<span class="node-badge {state_class}">{state}</span>'
            f'</h4>'
            f'<div class="node-mono">{_esc(self._id)}</div>'
            f'<div class="node-meta">'
            f'  <div><dt>Dataset</dt><dd>{_esc(self._ref)}</dd></div>'
            f'  <div><dt>Staged</dt><dd>{len(self._staged):,}</dd></div>'
            f'  <div><dt>Total size</dt><dd>{_humanize_bytes(total_bytes)}</dd></div>'
            f'</div>'
            f'{staged_table}'
            f'</div>'
        )


# ─────────────────────────────────────────────────────────────────
# Workspace health (Phase 2.4)
# ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class WorkspaceHealthCheck:
    """One row of ``WorkspaceHealthReport.checks``.

    ``count`` is the underlying integer the check reports on (e.g.
    number of orphan transactions, percentage of error rate * 100).
    Useful for trend-watching when the same check is polled over
    time. ``detail`` is a human-readable string suitable for direct
    print() in a notebook cell.
    """

    name: str
    ok: bool
    detail: str
    count: int


@dataclass(frozen=True)
class WorkspaceHealthReport:
    """Result of ``Dataset.workspace_health()`` / ``workspace_health()``.

    Two viewing surfaces:
      · ``ok`` (bool) — single-line yes/no. ``False`` if any check
        in ``checks`` returned ``ok=False``.
      · ``failed_checks`` (list[str]) — names of the failing checks,
        suitable for direct print() in a triage cell.
      · ``checks`` (list[WorkspaceHealthCheck]) — full per-check
        details for advanced introspection.

    The report is immutable; call ``workspace_health()`` again to
    refresh.
    """

    ok: bool
    workspace_id: str
    failed_checks: tuple[str, ...]
    checks: tuple[WorkspaceHealthCheck, ...]

    @classmethod
    def from_wire(cls, body: dict[str, Any]) -> "WorkspaceHealthReport":
        raw_checks = _wire_list(body, "checks")
        checks: list[WorkspaceHealthCheck] = []
        for c in raw_checks:
            if not isinstance(c, dict):
                continue
            checks.append(
                WorkspaceHealthCheck(
                    name=_wire_str(c, "check"),
                    ok=_wire_bool(c, "ok", default=False),
                    detail=_wire_str(c, "detail", required=False),
                    count=_wire_int(c, "count", default=0),
                )
            )
        failed_raw = _wire_list(body, "failed")
        failed = tuple(str(f) for f in failed_raw if isinstance(f, str))
        return cls(
            ok=_wire_bool(body, "ok", default=False),
            workspace_id=_wire_str(body, "workspaceId", required=False),
            failed_checks=failed,
            checks=tuple(checks),
        )

    def __str__(self) -> str:
        if self.ok:
            return f"WorkspaceHealthReport(workspace={self.workspace_id!r}, ok=True, {len(self.checks)} checks)"
        return (
            f"WorkspaceHealthReport(workspace={self.workspace_id!r}, ok=False, "
            f"failed={list(self.failed_checks)})"
        )

    def _repr_html_(self) -> str:
        """Render as a green/red checks table for inline diagnostics
        (Phase 7).

        Each check is one row with a status pill, the canonical name,
        and the server-supplied detail. Sorted ok-last so failures
        surface at the top of the table where the user notices.
        """
        ok_overall = self.ok
        status_badge = (
            '<span class="node-badge node-ok">healthy</span>'
            if ok_overall
            else '<span class="node-badge node-fail">degraded</span>'
        )
        rows = []
        # Sort failures first.
        for c in sorted(self.checks, key=lambda x: (x.ok, x.name)):
            mark = '✓' if c.ok else '✗'
            mark_class = 'node-ok' if c.ok else 'node-fail'
            rows.append(
                "<tr>"
                f'<td><span class="{mark_class}" style="font-weight:600">{mark}</span></td>'
                f'<td><span class="node-mono">{_esc(c.name)}</span></td>'
                f'<td>{_esc(c.detail)}</td>'
                "</tr>"
            )
        table = (
            "<table>"
            "<thead><tr><th></th><th>Check</th><th>Detail</th></tr></thead>"
            f"<tbody>{''.join(rows) or '<tr><td colspan=\"3\">No checks ran.</td></tr>'}</tbody>"
            "</table>"
        )
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>Workspace health{status_badge}</h4>'
            f'<div class="node-mono">{_esc(self.workspace_id)}</div>'
            f'{table}'
            f'</div>'
        )


def workspace_health() -> WorkspaceHealthReport:
    """Module-level convenience for ``Dataset.workspace_health()``.

    Useful when the kernel hasn't pinned a specific dataset yet but
    wants to verify its workspace is healthy::

        from node.transforms import workspace_health
        report = workspace_health()
        if not report.ok:
            print(report)
    """
    body = _require_dict(
        _request("GET", "/api/sdk/v1/healthz/workspace"),
        "/api/sdk/v1/healthz/workspace",
    )
    return WorkspaceHealthReport.from_wire(body)


# ─────────────────────────────────────────────────────────────────
# Dataset
# ─────────────────────────────────────────────────────────────────


# Server caps row-page size; kernel matches it so a worst-case fetch
# (100k rows) is one round-trip, and large datasets stream in 100k
# chunks via ``read_table``.
_PAGE_SIZE = 10_000

# Streaming-read chunk size (Phase 3.2 hardening). The NDJSON
# read accumulates rows into a per-chunk DataFrame slice and concats
# at the end. 50k rows × ~50 cols × ~100 bytes/cell ≈ 250 MB peak
# per chunk in Python before the C-level pandas frame; well within
# a 2 GB kernel even with 4-5 chunks in flight before concat.
_STREAM_CHUNK_ROWS = 50_000


def _build_chunk_dataframe(rows: list[dict[str, Any]], format: DatasetFormat) -> Any:
    """Build a per-chunk DataFrame for the streaming read path.

    Imported on-demand so a kernel that has only one of pandas/polars
    installed can still stream the other format if asked (it'll fail
    at the optional-dep check inside ``_read_table_stream`` rather
    than here).
    """
    if format == "pandas":
        import pandas as pd  # local import; presence checked at caller
        return pd.DataFrame.from_records(rows)
    import polars as pl
    return pl.DataFrame(rows)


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

    def read_table(
        self,
        format: DatasetFormat = "pandas",
        *,
        stream: bool = False,
    ) -> Any:
        """Materialise every row of the dataset's current committed
        transaction as a DataFrame.

        Args:
            format: ``"pandas"`` (default) returns ``pd.DataFrame``;
                ``"polars"`` returns ``pl.DataFrame``. The relevant
                optional dependency must be installed —
                ``pip install node-sdk[pandas]`` or
                ``pip install node-sdk[polars]`` — otherwise
                ``ImportError``.
            stream: ``False`` (default) materialises the dataset via
                paginated JSON, accumulating all rows in memory
                before building the DataFrame. ``True`` (Phase 3.2
                hardening) requests an NDJSON stream from the server
                and builds the DataFrame in chunks — peak memory
                stays bounded regardless of dataset size, suitable
                for million-row reads inside 2 GB kernels. The
                returned object is the same DataFrame type either
                way; ``stream=True`` differs only in how it's built.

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

        if stream:
            return self._read_table_stream(format)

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

    def _read_table_stream(self, format: DatasetFormat) -> Any:
        """Streaming variant of ``read_table`` (Phase 3.2 hardening).

        Pulls NDJSON from ``GET /rows`` with ``Accept:
        application/x-ndjson``, parses lines incrementally, and
        builds the DataFrame in chunks of ``_STREAM_CHUNK_ROWS``
        rows. Peak memory ≈ chunk size + final concat overhead;
        bounded regardless of dataset size.

        For pandas: accumulate chunks of records → build per-chunk
        DataFrames → ``pd.concat(chunks)`` at the end.
        For polars: same pattern with ``pl.concat``.
        """
        try:
            import httpx
        except ImportError as e:  # pragma: no cover
            raise NodeError(
                "node-sdk requires httpx. Reinstall with `pip install node-sdk`."
            ) from e
        import json as _json
        import base64

        if not (self._ref or "").strip():
            raise ValueError("Dataset.get requires a non-empty string")

        headers, request_id = _build_request_headers()
        headers["Accept"] = "application/x-ndjson"
        url = (
            f"{_api_base()}/api/sdk/v1/datasets/"
            f"{quote(self._ref, safe='')}/rows"
        )

        # Pre-flight self-check (Frente A) — same as _request would do.
        _ensure_deployment_ready()

        chunk_buf: list[dict[str, Any]] = []
        chunks: list[Any] = []
        schema_from_header: Optional[list[Column]] = None

        client = _get_http_session()

        try:
            with client.stream(
                "GET",
                url,
                headers=headers,
                # Streaming reads can run for minutes on huge datasets;
                # raise the read-timeout floor accordingly.
                timeout=httpx.Timeout(connect=30.0, read=600.0, write=60.0, pool=30.0),
            ) as r:
                # Server returns 200 even on streamed errors (the
                # per-chunk pull encodes failures inline). Real
                # status-level errors (4xx auth, 404) come back here.
                if r.status_code != 200:
                    server_request_id = (
                        r.headers.get(_HEADER_REQUEST_ID) or request_id
                    )
                    body: Any
                    try:
                        body = r.json()
                    except ValueError:
                        body = {"message": r.text}
                    _raise_for_status("GET", "/rows[stream]", r.status_code, body, server_request_id)
                    return None  # unreachable

                # Lift the schema header so we can typecast even when
                # the local cache is empty (lazy Dataset that never
                # called .schema()).
                schema_b64 = r.headers.get("X-Node-Schema")
                if schema_b64:
                    try:
                        schema_json = base64.b64decode(schema_b64).decode("utf-8")
                        raw = _json.loads(schema_json)
                        if isinstance(raw, list):
                            schema_from_header = _columns_from_wire(raw)
                    except Exception:
                        schema_from_header = None

                # Iterate NDJSON lines. iter_lines() already strips
                # the terminator. Buffer to chunk_buf then flush per
                # _STREAM_CHUNK_ROWS to bound peak memory.
                for line in r.iter_lines():
                    if not line:
                        continue
                    try:
                        row = _json.loads(line)
                    except ValueError:
                        # Skip malformed line. Real protocol errors
                        # come through the __node_stream_error__
                        # sentinel below.
                        continue
                    if isinstance(row, dict):
                        # Streaming error sentinel — emitted by the
                        # server when the chunk loop hits a DB error
                        # mid-stream. Surface as NodeError.
                        if row.get("__node_stream_error__") is True:
                            raise NodeError(
                                f"{row.get('error', 'INTERNAL_ERROR')}: "
                                f"{row.get('message', 'streamed error')}",
                                code=str(row.get("error") or "INTERNAL_ERROR"),
                                request_id=r.headers.get(_HEADER_REQUEST_ID) or request_id,
                            )
                        chunk_buf.append(row)
                        if len(chunk_buf) >= _STREAM_CHUNK_ROWS:
                            chunks.append(_build_chunk_dataframe(chunk_buf, format))
                            chunk_buf = []
        except httpx.HTTPError as e:
            raise NodeNetworkError(
                f"GET /rows[stream] failed: {e}",
                request_id=request_id,
            ) from e

        if chunk_buf:
            chunks.append(_build_chunk_dataframe(chunk_buf, format))
            chunk_buf = []

        # Pick the schema source: header > local cache > empty.
        schema = schema_from_header or self._schema_cache or []

        if format == "pandas":
            try:
                import pandas as pd
            except ImportError as e:  # pragma: no cover — checked at chunk-build time
                raise ImportError(
                    "pandas is required for read_table(format='pandas'). "
                    "Install with `pip install node-sdk[pandas]`."
                ) from e
            if not chunks:
                return pd.DataFrame()
            df = pd.concat(chunks, ignore_index=True)
            return _coerce_pandas_dtypes(df, schema)

        try:
            import polars as pl
        except ImportError as e:  # pragma: no cover
            raise ImportError(
                "polars is required for read_table(format='polars'). "
                "Install with `pip install node-sdk[polars]`."
            ) from e
        if not chunks:
            return pl.DataFrame()
        df = pl.concat(chunks, how="vertical")
        return _coerce_polars_dtypes(df, schema)

    # ── Write path ──────────────────────────────────────────────────

    def write_table(
        self,
        df: Any,
        *,
        format: Optional[DatasetFormat] = None,  # noqa: ARG002 — auto-detected
        validation: ValidationMode = "strict",
        expecting: Optional[str] = None,
        if_unchanged: bool = False,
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
            expecting: optimistic-lock pin. When set, the commit
                refuses to swap if the dataset's
                ``current_transaction_id`` no longer equals this
                value (another commit slipped in). Raises
                ``NodeStaleBaseError`` on mismatch. ``None`` (default)
                = "clobber whatever is there" — legacy behaviour.
            if_unchanged: convenience over ``expecting``. ``True``
                triggers a schema fetch right before opening the
                transaction so the current ``current_transaction_id``
                is captured and pinned. Cheaper than the manual
                ``expecting=ds.current_transaction_id`` only by one
                attribute access; semantically identical.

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
            NodeStaleBaseError: ``expecting=`` (or ``if_unchanged=True``)
                was set and another commit moved the dataset between
                open and commit. The pinned base no longer matches.
            NodeWorkspaceError: the kernel cannot write to this dataset.
        """
        if expecting is not None and if_unchanged:
            raise ValueError(
                "Pass either expecting= or if_unchanged=, not both."
            )
        if if_unchanged:
            # Force a hydrate so current_transaction_id is fresh; for
            # never-committed datasets this is None and the pin stays
            # absent (write proceeds unconditionally — bootstrap case).
            self._hydrate_from_schema(force=True)
            expecting = self._current_transaction_id

        with self.transaction(validation=validation, expecting=expecting) as tx:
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
        expecting: Optional[str] = None,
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
            expecting: optimistic-lock pin (UUID string of the
                ``current_transaction_id`` the kernel observed when
                deciding to write). Stored on the txn row and checked
                under FOR UPDATE at commit time; mismatch raises
                ``NodeStaleBaseError`` and the txn stays open so the
                caller can ``abort()`` and retry. ``None`` (default)
                opts out — the commit clobbers whatever is there.
        """
        if validation not in ("strict", "evolve"):
            raise ValueError(
                f"validation must be 'strict' or 'evolve', got {validation!r}"
            )
        if expecting is not None and not isinstance(expecting, str):
            raise TypeError(
                "expecting must be a UUID string or None, "
                f"got {type(expecting).__name__}"
            )

        request_body: dict[str, Any] = {
            "mode": "replace",
            "validation": validation,
        }
        if expecting is not None:
            request_body["expectedCurrentTransactionId"] = expecting

        body = _request(
            "POST",
            f"/api/sdk/v1/datasets/{quote(self._ref, safe='')}/transactions",
            json=request_body,
        )
        return Transaction(
            dataset_ref=self._ref,
            txn_id=str(body["transactionId"]),
            mode=str(body.get("mode", "replace")),
            validation=cast(ValidationMode, body.get("validation", validation)),
            expected_current_transaction_id=(
                str(body["expectedCurrentTransactionId"])
                if isinstance(body.get("expectedCurrentTransactionId"), str)
                else None
            ),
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
        atomic: bool = True,
        intent_convert_pristine: bool = False,
    ) -> "list[FileEntry]":
        """Upload one or more local files to this dataset.

        Convenience wrapper for ``self.files().upload(path)`` so the
        common case reads as a single statement::

            Dataset.get("yu").upload_directory("/work/outputs")

        Behavior, errors, and idempotency match :meth:`Files.upload`.
        See its docstring for details on the pristine-tabular
        promotion path, the atomic-by-default batch behaviour
        (Phase 2.2), and the per-filename UPSERT semantics.
        """
        return self.files().upload(
            path,
            recursive=recursive,
            atomic=atomic,
            intent_convert_pristine=intent_convert_pristine,
        )

    def workspace_health(self) -> "WorkspaceHealthReport":
        """Run the workspace-scoped health check (Phase 2.4).

        Probes invariants that are specific to this kernel's
        workspace:

          · no orphan SDK transactions older than 24h;
          · no staging rows attached to closed transactions;
          · no orphan file batches older than 24h;
          · every dataset's ``current_schema_version_id`` resolves;
          · recent SDK error rate (last 60 min) below 50% — only
            flagged when there's enough sample to be meaningful.

        Returns:
            ``WorkspaceHealthReport`` — a snapshot dataclass with
            ``ok`` (bool), ``failed_checks`` (list of names) and
            ``checks`` (full per-check details). Suitable for
            direct print() in a notebook cell to triage which
            subsystem regressed.

        Raises:
            NodeError: if the kernel JWT is invalid or the platform
                can't run the check at all (transport / 5xx).
        """
        body = _require_dict(
            _request("GET", "/api/sdk/v1/healthz/workspace"),
            "/api/sdk/v1/healthz/workspace",
        )
        return WorkspaceHealthReport.from_wire(body)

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

    # ── Notebook display ─────────────────────────────────────────
    def _repr_html_(self) -> str:
        """Rich HTML rendering for Jupyter cell output (Phase 7).

        Forces hydration so the card shows real metadata (schema,
        row count, last commit). On hydration failure — unauth,
        not-found, network blip — falls back to a minimal placeholder
        card with the raw ref so the user still sees *something*
        instead of a stack trace.
        """
        try:
            self._hydrate_from_schema()
        except NodeError as e:
            return self._unhydrated_html(reason=str(e))

        name = _esc(self._name)
        dataset_id = _esc(self._id)
        rows = self._row_count or 0
        committed = _format_iso_timestamp(self._last_committed_at)
        ctxn = self._current_transaction_id
        ctxn_html = (
            f'<span class="node-pill">{_esc(ctxn[:8])}…</span>'
            if isinstance(ctxn, str) and ctxn else "—"
        )

        schema = self._schema_cache or []
        ncols = len(schema)
        cols_for_table = schema[:_REPR_HTML_MAX_ROWS]

        # Render columns table.
        if cols_for_table:
            cells = []
            for c in cols_for_table:
                cells.append(
                    "<tr>"
                    f"<td><span class=\"node-mono\">{_esc(c.name)}</span></td>"
                    f"<td><span class=\"node-pill\">{_esc(c.type)}</span></td>"
                    f"<td>{'yes' if c.nullable else '<span class=\"node-warn\">no</span>'}</td>"
                    "</tr>"
                )
            schema_table = (
                "<table>"
                "<thead><tr><th>Column</th><th>Type</th><th>Nullable</th></tr></thead>"
                f"<tbody>{''.join(cells)}</tbody>"
                "</table>"
            )
            if ncols > _REPR_HTML_MAX_ROWS:
                schema_table += (
                    f'<div class="node-foot">+ {ncols - _REPR_HTML_MAX_ROWS} '
                    f'more columns — call <code>ds.schema()</code> for the full list.</div>'
                )
        else:
            schema_table = (
                '<div class="node-foot">No declared schema yet — first '
                '<code>write_table</code> will seed it.</div>'
            )

        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>{name}<span class="node-badge">dataset</span></h4>'
            f'<div class="node-mono">{dataset_id}</div>'
            f'<div class="node-meta">'
            f'  <div><dt>Rows</dt><dd>{rows:,}</dd></div>'
            f'  <div><dt>Columns</dt><dd>{ncols}</dd></div>'
            f'  <div><dt>Last commit</dt><dd>{committed}</dd></div>'
            f'  <div><dt>Current txn</dt><dd>{ctxn_html}</dd></div>'
            f'</div>'
            f'{schema_table}'
            f'</div>'
        )

    def _unhydrated_html(self, *, reason: str) -> str:
        """Minimal card when the schema fetch failed — never raises
        from inside _repr_html_.
        """
        ref = _esc(self._ref)
        why = _esc(reason)[:200]
        return (
            f'{_REPR_HTML_STYLE}'
            f'<div data-node-card>'
            f'<h4>{ref}<span class="node-badge">dataset</span></h4>'
            f'<div class="node-foot node-warn">'
            f'Could not load metadata: {why}'
            f'</div>'
            f'</div>'
        )
