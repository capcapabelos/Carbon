"""Diagnostic for the lakehouse wiring — catalog connectivity + bucket write.

Synchronous; the router runs it via asyncio.to_thread. Lets an operator
confirm LAKEHOUSE_CATALOG_URI and the S3 config are correct before depending
on the first real dataset commit.
"""

from __future__ import annotations

import uuid
from typing import Any

from .writer import build_catalog, catalog_config_from_env


def check_health() -> dict[str, Any]:
    result: dict[str, Any] = {"ok": False, "catalog": {}, "storage": {}}

    # 1. Config present?
    try:
        config = catalog_config_from_env()
    except RuntimeError as err:
        result["config_error"] = str(err)
        return result

    # Echo the non-secret config so signature/endpoint/region mismatches are
    # diagnosable at a glance (secret shown as length only — compare to the
    # known-good values, e.g. access_key_id 32 chars, secret_len 64).
    result["config_used"] = {
        "endpoint": config["s3.endpoint"],
        "region": config.get("s3.region", "us-east-1"),
        "access_key_id": config["s3.access-key-id"],
        "secret_len": len(config["s3.secret-access-key"]),
        "warehouse": config["warehouse"],
    }

    # 2. Catalog connectivity. The first catalog op creates pyiceberg's metadata
    #    tables (iceberg_tables / iceberg_namespace_properties) if missing — so
    #    this also verifies the iceberg_catalog role can CREATE in its schema.
    try:
        catalog = build_catalog(config)
        namespaces = catalog.list_namespaces()
        result["catalog"] = {"ok": True, "namespaces": len(namespaces)}
    except Exception as err:  # noqa: BLE001 — report, don't raise
        result["catalog"] = {"ok": False, "error": f"{type(err).__name__}: {err}"}
        return result

    # 3. Storage writability — use pyiceberg's OWN FileIO (the exact path the
    #    real /lakehouse/sync writes through), not a hand-built s3fs client. It
    #    inherits the s3fs config build_catalog() set up (path-style + checksum)
    #    and is the proven write path from the Phase 0 spike.
    try:
        from pyiceberg.io import load_file_io

        io = load_file_io(
            properties={
                "s3.endpoint": config["s3.endpoint"],
                "s3.access-key-id": config["s3.access-key-id"],
                "s3.secret-access-key": config["s3.secret-access-key"],
                "s3.region": config.get("s3.region", "us-east-1"),
                "py-io-impl": "pyiceberg.io.fsspec.FsspecFileIO",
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
        result["storage"] = {"ok": read_back == payload, "probe": probe}
    except Exception as err:  # noqa: BLE001 — report, don't raise
        result["storage"] = {"ok": False, "error": f"{type(err).__name__}: {err}"}
        return result

    result["ok"] = bool(result["catalog"].get("ok")) and bool(result["storage"].get("ok"))
    return result
