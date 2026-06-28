"""Lakehouse writer — Stage 0a of the Iceberg dual-write.

Publishes platform datasets (`dataset_rows`) as Apache Iceberg tables.
This is NOT ML-scoped: it lives in ml-runner only because that is the
existing Python service with the PyArrow/columnar toolchain. The
lakehouse is global — every committed dataset (ingestion, transforms,
ML, analytics) flows in via the commit-ledger poller.

See C:\\Karma\\docs\\01-stage-0a-lakehouse-dual-write.md.
"""

import os

# botocore >=1.36 attaches a proactive CRC32 checksum to S3 PutObject via an
# aws-chunked streaming trailer. Supabase Storage's S3 gateway can't decode it
# and rejects the request ("must have required property 'Body'"). pyiceberg's
# FsspecFileIO builds its own S3FileSystem and the checksum is resolved through
# botocore's session config-variable chain (NOT s3fs config_kwargs), so the
# only reliable switch is these env vars — set here so the fix ships with the
# code regardless of the deploy environment. Ref: apache/iceberg-python#1546.
#
# NOTE (large files): `when_required` still re-adds a checksum for MULTIPART
# uploads + DeleteObjects. Small single-part writes (Iceberg metadata + modest
# data files) are fixed; very large Parquet that triggers multipart may need
# the botocore<1.36 pin (see docs/01 Phase 4). Fine for Stage 0a validation.
os.environ.setdefault("AWS_REQUEST_CHECKSUM_CALCULATION", "when_required")
os.environ.setdefault("AWS_RESPONSE_CHECKSUM_VALIDATION", "when_required")
