# adapters/contract.py
#
# Structural validation of a user adapter module. Vendored into the
# runner alongside base.py and run after a single cheap exec at
# /import/serialize and the deploy probe — NEVER instantiates an
# adapter, NEVER calls predict(). Comparisons are by value/structure,
# never identity, so it survives running across module instances (the
# user code and this validator may carry distinct AdapterKind objects).

from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Optional

from .base import AdapterKind, BaseAdapter, ExternalAdapter, ModelAdapter

_BASES = (ModelAdapter, BaseAdapter, ExternalAdapter)
_FORBIDDEN_ON_EXTERNAL = ("serialize", "deserialize", "load")


def _in_mro(cls: type, base: type) -> bool:
    # Sealed-base detection via __mro__ (a plain tuple), never issubclass:
    # a failed mixed-class creation corrupts ABCMeta's subclass cache
    # process-wide and would make sibling checks return false positives.
    return base in getattr(cls, "__mro__", ())


def _defining_attr(cls: type, base: type, name: str) -> Any:
    # The raw __dict__ entry (classmethod/staticmethod/function/...) for
    # `name` in the first class above `base` in the MRO that defines it,
    # or None. Used both to detect overrides and to inspect the
    # descriptor type the runner will invoke.
    for c in cls.__mro__:
        if c is base:
            return None
        if name in c.__dict__:
            return c.__dict__[name]
    return None


def _overrides(cls: type, base: type, name: str) -> bool:
    return _defining_attr(cls, base, name) is not None


@dataclass(frozen=True)
class CandidacyResult:
    ok: bool
    kind: Optional[str]
    class_name: Optional[str]
    code: str
    detail: str
    unverifiable: bool = False


def find_adapter_classes(module: Any) -> list[type]:
    return [
        obj
        for obj in vars(module).values()
        if isinstance(obj, type)
        and _in_mro(obj, ModelAdapter)
        and obj not in _BASES
    ]


def _predict_takes_input(cls: type) -> bool:
    try:
        sig = inspect.signature(cls.predict)
    except (TypeError, ValueError):
        return True
    params = [p for name, p in sig.parameters.items() if name != "self"]
    if any(p.kind == p.VAR_POSITIONAL for p in params):
        return True
    positional = [
        p for p in params if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
    ]
    return len(positional) >= 1


def validate_candidate(
    module: Any, *, require_entrypoint: bool = False
) -> CandidacyResult:
    """Validate that `module` declares exactly one valid adapter.

    `require_entrypoint` enforces the headless-import entrypoint
    (upload: load() overridden; external: extract_config() overridden).
    It is False for a generic candidacy check and True only inside
    /import/serialize, the one flow that actually calls them.
    """
    candidates = find_adapter_classes(module)
    if not candidates:
        return CandidacyResult(False, None, None, "NO_ADAPTER", "no ModelAdapter subclass found")
    if len(candidates) > 1:
        names = ", ".join(c.__name__ for c in candidates)
        return CandidacyResult(False, None, None, "AMBIGUOUS", f"multiple adapter classes: {names}")

    cls = candidates[0]
    is_upload = _in_mro(cls, BaseAdapter)
    is_external = _in_mro(cls, ExternalAdapter)
    if is_upload == is_external:
        return CandidacyResult(False, None, cls.__name__, "MIXED_KIND", "adapter must be exactly one kind")

    expected = AdapterKind.UPLOAD if is_upload else AdapterKind.EXTERNAL
    if getattr(cls, "kind", None) != expected:
        return CandidacyResult(False, None, cls.__name__, "KIND_MISMATCH", f"cls.kind != {expected.value!r}")

    abstract = getattr(cls, "__abstractmethods__", frozenset())
    if abstract:
        missing = ", ".join(sorted(abstract))
        return CandidacyResult(False, expected.value, cls.__name__, "ABSTRACT", f"unimplemented abstract methods: {missing}")

    if not _predict_takes_input(cls):
        return CandidacyResult(False, expected.value, cls.__name__, "PREDICT_ARITY", "predict must accept one argument besides self")

    if is_upload:
        # deserialize() is the serving entrypoint — the runner calls it as
        # cls.deserialize(bytes), so a plain-method override (satisfies
        # __abstractmethods__ but breaks at call time) must be rejected.
        d = _defining_attr(cls, BaseAdapter, "deserialize")
        if d is not None and not isinstance(d, classmethod):
            return CandidacyResult(False, "upload", cls.__name__, "DESERIALIZE_WRONG_TYPE", "deserialize() must be a @classmethod")
        if require_entrypoint:
            load = _defining_attr(cls, BaseAdapter, "load")
            if load is None:
                return CandidacyResult(False, "upload", cls.__name__, "LOAD_NOT_OVERRIDDEN", "load() not overridden (required for headless import)")
            if not isinstance(load, classmethod):
                return CandidacyResult(False, "upload", cls.__name__, "LOAD_WRONG_TYPE", "load() must be a @classmethod")
    else:
        present = [m for m in _FORBIDDEN_ON_EXTERNAL if hasattr(cls, m)]
        if present:
            return CandidacyResult(False, "external", cls.__name__, "FORBIDDEN_METHOD", f"external adapter must not define: {', '.join(present)}")
        if require_entrypoint:
            cfg = _defining_attr(cls, ExternalAdapter, "extract_config")
            if cfg is None:
                return CandidacyResult(False, "external", cls.__name__, "CONFIG_NOT_OVERRIDDEN", "extract_config() not overridden (required for import)")
            if not isinstance(cfg, classmethod):
                return CandidacyResult(False, "external", cls.__name__, "CONFIG_WRONG_TYPE", "extract_config() must be a @classmethod")

    return CandidacyResult(True, expected.value, cls.__name__, "READY", "ok")
