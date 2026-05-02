"""Structured JSON logging.

All app logs (and uvicorn access logs) emit single-line JSON, friendly
to Sentry, Loki and Grafana. Uvicorn's default text format is replaced
on `setup_logging` so production deploys never stream double-formatted
output.
"""

import logging

from pythonjsonlogger.json import JsonFormatter

_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"
_RENAME = {"asctime": "ts", "levelname": "level", "name": "logger"}


def setup_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter(_FORMAT, rename_fields=_RENAME))

    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())

    # Replace uvicorn's pretty handlers so everything is one JSON stream.
    for name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        log = logging.getLogger(name)
        log.handlers = [handler]
        log.propagate = False
