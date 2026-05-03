"""Download + load + validate the snapshot Parquet for /train.

Three responsibilities:
  - :func:`download_parquet`  — stream a signed-GET URL to disk.
  - :func:`load_dataframe`    — read the local Parquet into pandas.
  - :func:`validate_schema`   — assert target + features are present.

All errors leak as :class:`DownloadError` or :class:`DataLoadError`
so the /train router can map them to SSE ``error`` events without
parsing strings.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable

import httpx
import pandas as pd
import pyarrow.parquet as pq

from ..schemas import TrainColumn, TrainTarget
from .errors import DataLoadError, DownloadError

logger = logging.getLogger(__name__)

# Match storage.py for symmetry — downloads tend to be larger than
# uploads (Parquet on disk + workspace metadata) so we keep the same
# 4 MB chunk for memory boundedness.
DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024

# 30 minutes. /train wraps this; PR4.3.6 enforces a tighter budget.
DEFAULT_TIMEOUT_SECONDS = 30 * 60

ProgressCallback = Callable[[int, int], Awaitable[None]]
"""``async (bytes_downloaded_so_far, total_bytes_or_zero) -> None``.

``total_bytes`` is 0 when the server omits ``Content-Length``.
"""


@dataclass(frozen=True)
class DownloadResult:
    bytes_downloaded: int
    sha256: str
    duration_ms: int


# ──────────────────────────────────────────────────────────────────
# Download
# ──────────────────────────────────────────────────────────────────


async def download_parquet(
    signed_url: str,
    dest_path: Path,
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    on_progress: ProgressCallback | None = None,
    client: httpx.AsyncClient | None = None,
) -> DownloadResult:
    """GET a signed URL and stream the body to ``dest_path``.

    SHA-256 is computed during the read; the file is bounded by
    ``chunk_size`` regardless of object size. Tests inject a client
    backed by :class:`httpx.MockTransport`; production callers leave
    ``client=None`` so we own the lifecycle.
    """
    started = time.monotonic()
    sha = hashlib.sha256()
    bytes_downloaded = 0

    owns_client = client is None
    actual_client = client or httpx.AsyncClient(timeout=timeout_seconds)

    try:
        try:
            async with actual_client.stream("GET", signed_url) as response:
                _raise_for_download_status(response, signed_url)

                total = int(response.headers.get("content-length", "0") or 0)

                # Sync file I/O off the event loop so the loop stays responsive.
                # asyncio.to_thread for write keeps memory at chunk_size + sha state.
                with dest_path.open("wb") as f:
                    async for chunk in response.aiter_bytes(chunk_size):
                        if not chunk:
                            continue
                        sha.update(chunk)
                        bytes_downloaded += len(chunk)
                        await asyncio.to_thread(f.write, chunk)
                        if on_progress is not None:
                            await on_progress(bytes_downloaded, total)
        except httpx.TimeoutException as err:
            _cleanup_partial(dest_path)
            raise DownloadError(f"download timed out after {timeout_seconds}s: {err}") from err
        except httpx.NetworkError as err:
            _cleanup_partial(dest_path)
            raise DownloadError(f"network error during download: {err}") from err
        except DownloadError:
            _cleanup_partial(dest_path)
            raise
        except Exception as err:  # noqa: BLE001
            _cleanup_partial(dest_path)
            raise DownloadError(f"unexpected download failure: {err}") from err
    finally:
        if owns_client:
            await actual_client.aclose()

    if bytes_downloaded == 0:
        _cleanup_partial(dest_path)
        raise DownloadError("download returned 0 bytes")

    duration_ms = int((time.monotonic() - started) * 1000)
    logger.info(
        "download completed",
        extra={
            "url": _redact_signed_url(signed_url),
            "bytes": bytes_downloaded,
            "duration_ms": duration_ms,
        },
    )
    return DownloadResult(
        bytes_downloaded=bytes_downloaded,
        sha256=sha.hexdigest(),
        duration_ms=duration_ms,
    )


def _raise_for_download_status(response: httpx.Response, signed_url: str) -> None:
    code = response.status_code
    if code < 400:
        return

    # Body might be unread at this point on streaming responses.
    body_preview = ""
    try:
        body_preview = response.read().decode("utf-8", errors="replace")[:200]
    except Exception:  # noqa: BLE001
        pass

    if code in (401, 403):
        raise DownloadError(
            f"signed URL rejected with {code}; URL may be expired. body={body_preview!r}",
        )
    if code == 404:
        raise DownloadError(f"object not found at signed URL (404). body={body_preview!r}")
    raise DownloadError(f"download failed: HTTP {code}. body={body_preview!r}")


def _cleanup_partial(path: Path) -> None:
    if not path.exists():
        return
    try:
        path.unlink()
    except OSError as err:
        logger.warning(
            "failed to delete partial download",
            extra={"path": str(path), "err": str(err)},
        )


def _redact_signed_url(url: str) -> str:
    if "?" in url:
        return url.split("?", 1)[0] + "?[redacted]"
    return url


# ──────────────────────────────────────────────────────────────────
# Load
# ──────────────────────────────────────────────────────────────────


async def load_dataframe(parquet_path: Path) -> pd.DataFrame:
    """Read a local Parquet file into a pandas DataFrame.

    Runs the (sync) pyarrow read on a thread so the event loop stays
    responsive during the 100MB-1GB reads we expect for 10M-row data.
    Dtype coercion is left to pyarrow → pandas default mapping; the
    materialize pipeline writes columns with explicit types so this
    is faithful in practice.
    """
    if not parquet_path.exists():
        raise DataLoadError(f"parquet file not found: {parquet_path}")

    try:
        df = await asyncio.to_thread(_read_parquet_sync, parquet_path)
    except DataLoadError:
        raise
    except Exception as err:  # noqa: BLE001
        raise DataLoadError(f"failed to read parquet at {parquet_path}: {err}") from err

    if df.empty:
        raise DataLoadError(f"parquet at {parquet_path} contains 0 rows")

    return df


def _read_parquet_sync(path: Path) -> pd.DataFrame:
    table = pq.read_table(path)
    # to_pandas zero-copies most numeric types; strings/objects copy.
    # types_mapper=pd.ArrowDtype would keep arrow extension dtypes,
    # but XGBoost prefers numpy-backed dtypes — stay with default.
    return table.to_pandas(use_threads=True)


# ──────────────────────────────────────────────────────────────────
# Validate
# ──────────────────────────────────────────────────────────────────


SUPERVISED_TASKS = frozenset({
    "binary_classification",
    "multiclass_classification",
    "regression",
})


def validate_schema(
    df: pd.DataFrame,
    feature_columns: list[TrainColumn],
    target: TrainTarget,
) -> None:
    """Assert the DataFrame has the requested target + features.

    Per-task contract:
      - ``binary_classification``: target present + exactly 2 classes.
      - ``multiclass_classification``: target present + ≥ 3 classes.
      - ``regression``: target present + numeric dtype.
      - ``clustering`` / ``anomaly_detection``: features present;
        ``target.column`` is ignored if provided (no labels needed).

    Type compatibility for feature columns is left to pandas/sklearn —
    they raise informative errors at fit time. Here we only enforce
    presence + per-task target invariants.
    """
    available = set(df.columns)
    missing_features = [c.name for c in feature_columns if c.name not in available]
    if missing_features:
        raise DataLoadError(
            f"feature columns missing from dataframe: {sorted(missing_features)}",
        )

    if target.task not in SUPERVISED_TASKS:
        # Unsupervised — we don't need a target column at all.
        return

    if not target.column or target.column not in available:
        raise DataLoadError(
            f"target column {target.column!r} missing from dataframe",
        )

    target_series = df[target.column]

    if target.task == "binary_classification":
        unique_classes = target_series.dropna().unique().tolist()
        if len(unique_classes) != 2:
            raise DataLoadError(
                f"target column {target.column!r} has {len(unique_classes)} class(es); "
                f"binary_classification expects exactly 2 (got {unique_classes!r})",
            )
        return

    if target.task == "multiclass_classification":
        unique_classes = target_series.dropna().unique().tolist()
        if len(unique_classes) < 3:
            raise DataLoadError(
                f"target column {target.column!r} has {len(unique_classes)} class(es); "
                f"multiclass_classification expects ≥ 3 (got {unique_classes!r})",
            )
        return

    if target.task == "regression":
        if not pd.api.types.is_numeric_dtype(target_series):
            raise DataLoadError(
                f"target column {target.column!r} must be numeric for regression "
                f"(got dtype={target_series.dtype})",
            )
        return


__all__ = [
    "ProgressCallback",
    "DownloadResult",
    "download_parquet",
    "load_dataframe",
    "validate_schema",
]
