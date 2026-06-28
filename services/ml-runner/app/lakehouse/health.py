"""Diagnostic for the lakehouse wiring — catalog connectivity + bucket write.

Reports installed versions + the checksum env vars, and probes the bucket via
BOTH FileIO backends: fsspec/s3fs (botocore — subject to the aws-chunked
checksum bug) AND pyarrow (AWS C++ SDK — bypasses botocore). One call tells us
exactly what works and why.
"""

from __future__ import annotations

import importlib.metadata as _md
import os
import traceback
import uuid
from typing import Any

from .writer import build_catalog, catalog_config_from_env


def _ver(pkg: str) -> str | None:
    try:
        return _md.version(pkg)
    except Exception:  # noqa: BLE001
        return None


def _probe(config: dict[str, str], py_io_impl: str) -> dict[str, Any]:
    """Write/read/delete a probe object through the given pyiceberg FileIO."""
    try:
        from pyiceberg.io import load_file_io

        io = load_file_io(
            properties={
                "s3.endpoint": config["s3.endpoint"],
                "s3.access-key-id": config["s3.access-key-id"],
                "s3.secret-access-key": config["s3.secret-access-key"],
                "s3.region": config.get("s3.region", "us-east-1"),
                "py-io-impl": py_io_impl,
            }
        )
        warehouse = config["warehouse"].rstrip("/")
        probe = f"{warehouse}/_health/probe-{uuid.uuid4().hex}.txt"
        payload = b"lakehouse-health"

        out = io.new_output(probe)
        with out.create(overwrite=True) as f:
            f.write(payload)
        with io.new_input(probe).open() as f:
            read_back = f.read()
        io.delete(probe)
        return {"ok": read_back == payload, "probe": probe}
    except Exception as err:  # noqa: BLE001 — report, don't raise
        return {
            "ok": False,
            "error": f"{type(err).__name__}: {err}",
            "trace": traceback.format_exc()[-1600:],
        }


def check_health() -> dict[str, Any]:
    result: dict[str, Any] = {"ok": False}

    result["versions"] = {
        p: _ver(p)
        for p in ("botocore", "boto3", "aiobotocore", "s3fs", "pyiceberg", "pyarrow", "fsspec")
    }
    result["env"] = {
        "AWS_REQUEST_CHECKSUM_CALCULATION": os.environ.get("AWS_REQUEST_CHECKSUM_CALCULATION"),
        "AWS_RESPONSE_CHECKSUM_VALIDATION": os.environ.get("AWS_RESPONSE_CHECKSUM_VALIDATION"),
    }

    try:
        config = catalog_config_from_env()
    except RuntimeError as err:
        result["config_error"] = str(err)
        return result

    result["config_used"] = {
        "endpoint": config["s3.endpoint"],
        "region": config.get("s3.region", "us-east-1"),
        "access_key_id": config["s3.access-key-id"],
        "secret_len": len(config["s3.secret-access-key"]),
        "warehouse": config["warehouse"],
    }

    # Catalog (Postgres) — also applies the s3fs path-style monkeypatch.
    try:
        catalog = build_catalog(config)
        result["catalog"] = {"ok": True, "namespaces": len(catalog.list_namespaces())}
    except Exception as err:  # noqa: BLE001
        result["catalog"] = {"ok": False, "error": f"{type(err).__name__}: {err}"}
        return result

    # Storage — probe BOTH backends so we know which path works.
    result["storage_fsspec"] = _probe(config, "pyiceberg.io.fsspec.FsspecFileIO")
    result["storage_pyarrow"] = _probe(config, "pyiceberg.io.pyarrow.PyArrowFileIO")

    result["ok"] = bool(result["catalog"].get("ok")) and (
        bool(result["storage_fsspec"].get("ok")) or bool(result["storage_pyarrow"].get("ok"))
    )
    return result
