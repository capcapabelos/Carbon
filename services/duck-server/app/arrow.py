"""Serialización Arrow IPC (espeja ml-runner read_service.table_to_ipc)."""

import pyarrow as pa


def table_to_ipc(table: pa.Table) -> bytes:
    """pyarrow.Table → bytes del Arrow IPC *stream* (media type
    application/vnd.apache.arrow.stream)."""
    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    return sink.getvalue().to_pybytes()
