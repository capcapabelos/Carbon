"""Lakehouse writer — Stage 0a of the Iceberg dual-write.

Publishes platform datasets (`dataset_rows`) as Apache Iceberg tables.
This is NOT ML-scoped: it lives in ml-runner only because that is the
existing Python service with the PyArrow/columnar toolchain. The
lakehouse is global — every committed dataset (ingestion, transforms,
ML, analytics) flows in via the commit-ledger poller.

See C:\\Karma\\docs\\01-stage-0a-lakehouse-dual-write.md.
"""
