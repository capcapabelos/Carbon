"""D3.1 — namespace migration service (rename to {catalog.slug}.{schema.slug})."""

from __future__ import annotations

import pytest

from app.lakehouse import namespace_migration_service as svc


class MockCatalog:
    """Minimal in-memory catalog: identifiers are 'ns.table' strings."""

    def __init__(self, tables: set[str]):
        self.tables = set(tables)
        self.namespaces: set[tuple[str, ...]] = set()

    def table_exists(self, ident: str) -> bool:
        return ident in self.tables

    def create_namespace(self, ns) -> None:
        ns = tuple(ns)
        if ns in self.namespaces:
            raise ValueError("namespace already exists")
        self.namespaces.add(ns)

    def rename_table(self, frm: str, to: str) -> None:
        if frm not in self.tables:
            raise ValueError(f"no such table {frm}")
        if to in self.tables:
            raise ValueError(f"table {to} already exists")
        self.tables.discard(frm)
        self.tables.add(to)

    def load_table(self, ident: str):
        if ident not in self.tables:
            raise ValueError(f"no such table {ident}")
        return object()


@pytest.fixture
def patch_catalog(monkeypatch):
    def _apply(catalog: MockCatalog):
        monkeypatch.setattr(svc, "build_catalog", lambda _cfg: catalog)
        monkeypatch.setattr(svc, "catalog_config_from_env", lambda: {})
        return catalog
    return _apply


DS = "0b312a62-dead-beef-0000-000000000001"
HEX = DS.replace("-", "")


def test_migrate_from_legacy(patch_catalog):
    cat = patch_catalog(MockCatalog({f"datasets.ds_{HEX}"}))
    out = svc.migrate_native_namespace(DS, "main.default")
    assert out["status"] == "renamed" and out["renamed"] is True
    assert out["from"] == f"datasets.ds_{HEX}"
    assert out["to"] == f"main.default.ds_{HEX}"
    assert cat.tables == {f"main.default.ds_{HEX}"}  # moved, no fork


def test_idempotent_already_at_target(patch_catalog):
    cat = patch_catalog(MockCatalog({f"main.default.ds_{HEX}"}))
    out = svc.migrate_native_namespace(DS, "main.default")
    assert out["status"] == "already_at_target" and out["renamed"] is False
    assert cat.tables == {f"main.default.ds_{HEX}"}  # untouched


def test_dry_run_plans_without_mutating(patch_catalog):
    cat = patch_catalog(MockCatalog({f"datasets.ds_{HEX}"}))
    out = svc.migrate_native_namespace(DS, "main.default", dry_run=True)
    assert out["status"] == "planned" and out["renamed"] is False
    assert out["from"] == f"datasets.ds_{HEX}"
    assert cat.tables == {f"datasets.ds_{HEX}"}  # NOT renamed


def test_not_found(patch_catalog):
    patch_catalog(MockCatalog(set()))
    out = svc.migrate_native_namespace(DS, "main.default")
    assert out["status"] == "not_found" and out["renamed"] is False
