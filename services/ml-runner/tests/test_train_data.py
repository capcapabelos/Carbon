"""Tests for app.training.data — download / load / validate."""

from __future__ import annotations

import hashlib
from pathlib import Path

import httpx
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from app.schemas import TrainColumn, TrainTarget
from app.training.data import (
    DownloadResult,
    download_parquet,
    load_dataframe,
    validate_schema,
)
from app.training.errors import DataLoadError, DownloadError


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _client_with_handler(
    handler: "callable[[httpx.Request], httpx.Response]",
) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def _write_parquet(path: Path, frame: pd.DataFrame) -> None:
    table = pa.Table.from_pandas(frame, preserve_index=False)
    pq.write_table(table, path, compression="zstd")


# ──────────────────────────────────────────────────────────────────
# download_parquet — happy paths
# ──────────────────────────────────────────────────────────────────


async def test_download_streams_to_disk_and_returns_result(tmp_path: Path) -> None:
    payload = b"parquet-bytes-" * 100  # 1400 bytes
    dest = tmp_path / "snapshot.parquet"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=payload,
            headers={"content-length": str(len(payload))},
        )

    async with _client_with_handler(handler) as client:
        result = await download_parquet(
            "https://example.com/get?token=abc",
            dest,
            chunk_size=128,
            client=client,
        )

    assert isinstance(result, DownloadResult)
    assert result.bytes_downloaded == len(payload)
    assert result.sha256 == hashlib.sha256(payload).hexdigest()
    assert dest.read_bytes() == payload


async def test_download_progress_callback_fires(tmp_path: Path) -> None:
    payload = b"x" * 1024
    dest = tmp_path / "snap.parquet"

    progress_calls: list[tuple[int, int]] = []

    async def on_progress(done: int, total: int) -> None:
        progress_calls.append((done, total))

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=payload,
            headers={"content-length": str(len(payload))},
        )

    async with _client_with_handler(handler) as client:
        await download_parquet(
            "https://example.com/get?token=abc",
            dest,
            chunk_size=256,
            on_progress=on_progress,
            client=client,
        )

    # The MockTransport returns one buffer; we read it in 256-byte chunks.
    assert progress_calls
    assert progress_calls[-1][0] == 1024
    assert all(total == 1024 for _, total in progress_calls)


async def test_download_handles_missing_content_length(tmp_path: Path) -> None:
    # When the server omits Content-Length the progress callback receives
    # total=0 — covered by the unit-tested branch in data.py. The MockTransport
    # auto-fills Content-Length, so here we just sanity-check the
    # no-content-length scenario by stripping the header before download.
    payload = b"y" * 500
    dest = tmp_path / "snap.parquet"

    progress_calls: list[tuple[int, int]] = []

    async def on_progress(done: int, total: int) -> None:
        progress_calls.append((done, total))

    def handler(_req: httpx.Request) -> httpx.Response:
        resp = httpx.Response(200, content=payload)
        resp.headers.pop("content-length", None)
        return resp

    async with _client_with_handler(handler) as client:
        result = await download_parquet(
            "https://example.com/get?token=abc",
            dest,
            chunk_size=128,
            on_progress=on_progress,
            client=client,
        )

    assert result.bytes_downloaded == len(payload)
    assert progress_calls
    assert progress_calls[-1][0] == len(payload)


# ──────────────────────────────────────────────────────────────────
# download_parquet — error mapping
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("status_code", [401, 403])
async def test_download_signed_url_expired_maps_to_download_error(
    tmp_path: Path, status_code: int,
) -> None:
    dest = tmp_path / "snap.parquet"

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, text="expired")

    async with _client_with_handler(handler) as client:
        with pytest.raises(DownloadError) as exc:
            await download_parquet(
                "https://example.com/get?token=abc",
                dest,
                client=client,
            )
    assert exc.value.code == "SNAPSHOT_DOWNLOAD_FAILED"
    assert not dest.exists()  # partial cleanup


async def test_download_404_maps_to_download_error(tmp_path: Path) -> None:
    dest = tmp_path / "snap.parquet"

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(404, text="not found")

    async with _client_with_handler(handler) as client:
        with pytest.raises(DownloadError):
            await download_parquet(
                "https://example.com/get?token=abc",
                dest,
                client=client,
            )


async def test_download_500_maps_to_download_error(tmp_path: Path) -> None:
    dest = tmp_path / "snap.parquet"

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="oops")

    async with _client_with_handler(handler) as client:
        with pytest.raises(DownloadError):
            await download_parquet(
                "https://example.com/get?token=abc",
                dest,
                client=client,
            )


async def test_download_network_error_maps_to_download_error(tmp_path: Path) -> None:
    dest = tmp_path / "snap.parquet"

    def handler(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    async with _client_with_handler(handler) as client:
        with pytest.raises(DownloadError):
            await download_parquet(
                "https://example.com/get?token=abc",
                dest,
                client=client,
            )


async def test_download_rejects_zero_byte_response(tmp_path: Path) -> None:
    dest = tmp_path / "snap.parquet"

    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"")

    async with _client_with_handler(handler) as client:
        with pytest.raises(DownloadError, match="0 bytes"):
            await download_parquet(
                "https://example.com/get?token=abc",
                dest,
                client=client,
            )
    assert not dest.exists()


# ──────────────────────────────────────────────────────────────────
# load_dataframe
# ──────────────────────────────────────────────────────────────────


async def test_load_dataframe_round_trips(tmp_path: Path) -> None:
    src = pd.DataFrame(
        {
            "age": [21, 35, 47, 52, 18],
            "label": [0, 1, 1, 0, 1],
            "country": ["US", "ES", "ES", "FR", "US"],
        }
    )
    parquet_path = tmp_path / "data.parquet"
    _write_parquet(parquet_path, src)

    loaded = await load_dataframe(parquet_path)

    assert list(loaded.columns) == ["age", "label", "country"]
    assert len(loaded) == 5
    assert loaded["age"].tolist() == [21, 35, 47, 52, 18]


async def test_load_dataframe_raises_when_file_missing(tmp_path: Path) -> None:
    with pytest.raises(DataLoadError, match="not found"):
        await load_dataframe(tmp_path / "nope.parquet")


async def test_load_dataframe_raises_on_corrupt_file(tmp_path: Path) -> None:
    bogus = tmp_path / "bogus.parquet"
    bogus.write_bytes(b"this is not a parquet file at all")

    with pytest.raises(DataLoadError):
        await load_dataframe(bogus)


async def test_load_dataframe_rejects_empty_parquet(tmp_path: Path) -> None:
    empty = pd.DataFrame({"a": pd.Series([], dtype="int64")})
    parquet_path = tmp_path / "empty.parquet"
    _write_parquet(parquet_path, empty)

    with pytest.raises(DataLoadError, match="0 rows"):
        await load_dataframe(parquet_path)


# ──────────────────────────────────────────────────────────────────
# validate_schema
# ──────────────────────────────────────────────────────────────────


def _df() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "age": [21, 35, 47, 52, 18],
            "label": [0, 1, 1, 0, 1],
            "country": ["US", "ES", "ES", "FR", "US"],
        }
    )


def test_validate_schema_accepts_full_match() -> None:
    validate_schema(
        _df(),
        feature_columns=[
            TrainColumn(name="age", type="number"),
            TrainColumn(name="country", type="string"),
        ],
        target=TrainTarget(column="label", task="binary_classification"),
    )


def test_validate_schema_rejects_missing_target() -> None:
    with pytest.raises(DataLoadError, match="target column"):
        validate_schema(
            _df(),
            feature_columns=[TrainColumn(name="age", type="number")],
            target=TrainTarget(column="missing", task="binary_classification"),
        )


def test_validate_schema_rejects_missing_features() -> None:
    with pytest.raises(DataLoadError, match="feature columns missing"):
        validate_schema(
            _df(),
            feature_columns=[
                TrainColumn(name="age", type="number"),
                TrainColumn(name="bogus", type="number"),
            ],
            target=TrainTarget(column="label", task="binary_classification"),
        )


def test_validate_schema_rejects_single_class() -> None:
    df = pd.DataFrame({"f": [1, 2, 3], "y": [1, 1, 1]})
    with pytest.raises(DataLoadError, match="binary_classification"):
        validate_schema(
            df,
            feature_columns=[TrainColumn(name="f", type="number")],
            target=TrainTarget(column="y", task="binary_classification"),
        )


def test_validate_schema_rejects_multi_class() -> None:
    df = pd.DataFrame({"f": [1, 2, 3, 4], "y": [0, 1, 2, 0]})
    with pytest.raises(DataLoadError, match="binary_classification"):
        validate_schema(
            df,
            feature_columns=[TrainColumn(name="f", type="number")],
            target=TrainTarget(column="y", task="binary_classification"),
        )


# ──────────────────────────────────────────────────────────────────
# validate_schema — multi-task (PR4.5.1)
# ──────────────────────────────────────────────────────────────────


def test_validate_schema_accepts_multiclass_with_three_classes() -> None:
    df = pd.DataFrame({"f": [1, 2, 3, 4, 5, 6], "y": [0, 1, 2, 0, 1, 2]})
    validate_schema(
        df,
        feature_columns=[TrainColumn(name="f", type="number")],
        target=TrainTarget(column="y", task="multiclass_classification"),
    )


def test_validate_schema_rejects_multiclass_with_only_two_classes() -> None:
    df = pd.DataFrame({"f": [1, 2, 3, 4], "y": [0, 1, 0, 1]})
    with pytest.raises(DataLoadError, match="multiclass_classification"):
        validate_schema(
            df,
            feature_columns=[TrainColumn(name="f", type="number")],
            target=TrainTarget(column="y", task="multiclass_classification"),
        )


def test_validate_schema_accepts_regression_numeric_target() -> None:
    df = pd.DataFrame({"f": [1, 2, 3], "y": [1.5, 2.7, 3.1]})
    validate_schema(
        df,
        feature_columns=[TrainColumn(name="f", type="number")],
        target=TrainTarget(column="y", task="regression"),
    )


def test_validate_schema_rejects_regression_string_target() -> None:
    df = pd.DataFrame({"f": [1, 2, 3], "y": ["low", "mid", "high"]})
    with pytest.raises(DataLoadError, match="must be numeric"):
        validate_schema(
            df,
            feature_columns=[TrainColumn(name="f", type="number")],
            target=TrainTarget(column="y", task="regression"),
        )


def test_validate_schema_clustering_ignores_target_column() -> None:
    df = pd.DataFrame({"f0": [1.0, 2.0], "f1": [3.0, 4.0]})
    # No target column required — task=clustering with column=None passes.
    validate_schema(
        df,
        feature_columns=[
            TrainColumn(name="f0", type="number"),
            TrainColumn(name="f1", type="number"),
        ],
        target=TrainTarget(column=None, task="clustering"),
    )


def test_validate_schema_anomaly_detection_requires_only_features() -> None:
    df = pd.DataFrame({"f0": [1.0, 2.0], "f1": [3.0, 4.0]})
    validate_schema(
        df,
        feature_columns=[TrainColumn(name="f0", type="number")],
        target=TrainTarget(column=None, task="anomaly_detection"),
    )


def test_validate_schema_unsupervised_still_rejects_missing_features() -> None:
    df = pd.DataFrame({"present": [1.0, 2.0]})
    with pytest.raises(DataLoadError, match="feature columns missing"):
        validate_schema(
            df,
            feature_columns=[TrainColumn(name="ghost", type="number")],
            target=TrainTarget(column=None, task="clustering"),
        )
