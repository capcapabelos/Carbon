"""Shared filesystem utilities for the env-builder service."""

from __future__ import annotations

import os


def dir_size_bytes(path: str) -> int:
    """Sum file sizes under `path` recursively.

    Tolerant of mid-walk deletions (files coming and going under
    high churn): an OSError on any single getsize is swallowed and
    that file contributes 0. The caller is meant to use this for
    accounting / metrics, where a slightly low number is preferable
    to raising mid-traversal."""
    total = 0
    for dirpath, _dirs, filenames in os.walk(path):
        for f in filenames:
            try:
                total += os.path.getsize(os.path.join(dirpath, f))
            except OSError:
                pass
    return total
