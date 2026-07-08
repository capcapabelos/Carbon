"""Unit tests for the plan-files catalog binding (Karma engine).

The path extraction (`_files_from_table`) is pure/duck-typed, so it needs neither
pyiceberg nor a live catalog — we pass a fake table.
"""

from __future__ import annotations

from app.lakehouse.plan_files_service import _files_from_table, _table_identifier


class _Snap:
    def __init__(self, sid: int) -> None:
        self.snapshot_id = sid


class _File:
    def __init__(self, path: str) -> None:
        self.file_path = path


class _Task:
    def __init__(self, path: str) -> None:
        self.file = _File(path)


class _Scan:
    def __init__(self, tasks: list[_Task]) -> None:
        self._tasks = tasks

    def plan_files(self):
        return iter(self._tasks)


class _Table:
    def __init__(self, snap: _Snap | None, tasks: list[_Task]) -> None:
        self._snap = snap
        self._tasks = tasks

    def current_snapshot(self):
        return self._snap

    def scan(self, **_kw):
        return _Scan(self._tasks)


def test_table_identifier_strips_dashes():
    assert _table_identifier("datasets", "4f50649c-219f-4054-b6c9-8fc425b8cbf9") == (
        "datasets.ds_4f50649c219f4054b6c98fc425b8cbf9"
    )


def test_files_from_table_returns_paths_and_snapshot():
    table = _Table(
        _Snap(8780054961048912957),
        [_Task("s3://lakehouse/datasets/ds_x/data/a.parquet"), _Task("s3://lakehouse/datasets/ds_x/data/b.parquet")],
    )
    out = _files_from_table(table, "datasets", "ds-x")
    assert out["snapshot_id"] == 8780054961048912957
    assert out["files"] == [
        "s3://lakehouse/datasets/ds_x/data/a.parquet",
        "s3://lakehouse/datasets/ds_x/data/b.parquet",
    ]
    assert out["namespace"] == "datasets"
    assert out["dataset_id"] == "ds-x"


def test_no_snapshot_yields_empty_files():
    out = _files_from_table(_Table(None, []), "datasets", "ds-empty")
    assert out["snapshot_id"] is None
    assert out["files"] == []
