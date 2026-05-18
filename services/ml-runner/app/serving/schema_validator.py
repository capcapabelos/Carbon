"""Input schema validator for the serving layer.

Validates incoming ``instances`` against the model's stored
``signature_inputs`` — the column schema recorded at training time.

Three validation modes
----------------------
``off``
    Skip validation entirely.  Use in performance-critical environments
    where the caller guarantees schema correctness.

``soft``
    Log a warning on mismatch but let the prediction proceed.  The
    adapter will likely raise its own error if a column is truly missing
    or incompatible, but soft mode gives richer diagnostic context.

``strict``
    Raise :class:`SchemaMismatchError` on the first violation.  The
    serving route maps this to an HTTP 400 with code ``SCHEMA_MISMATCH``.

Validation scope
----------------
Column-presence check
    Every column declared in ``signature_inputs`` must appear in at
    least one instance dict (absent columns are treated as missing, not
    null).

Type coercion check (best-effort)
    We attempt a lightweight type check against the declared
    ``SupportedColumnType``.  We do *not* raise on coercible mismatches
    (e.g. ``int`` value for a ``number`` column); only hard
    incompatibilities (e.g. a string where a numeric type is declared)
    are flagged.

We intentionally do **not** re-implement full Pandas dtype promotion
here — the adapter receives a DataFrame and will raise its own clear
error if the data truly can't be coerced.  This layer is an early
guard, not a full type system.
"""

from __future__ import annotations

import logging
from enum import Enum
from typing import Any

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Types
# ──────────────────────────────────────────────────────────────────

class ValidationMode(str, Enum):
    OFF    = "off"
    SOFT   = "soft"
    STRICT = "strict"


class SchemaMismatchError(Exception):
    """Raised in ``strict`` mode when validation fails.

    Attributes
    ----------
    violations:
        Human-readable list of detected problems.
    """

    def __init__(self, violations: list[str]) -> None:
        super().__init__(f"Schema mismatch ({len(violations)} violation(s)): {'; '.join(violations)}")
        self.violations = violations


# Maps SupportedColumnType → Python types that are acceptable.
_TYPE_MAP: dict[str, tuple[type, ...]] = {
    "integer":   (int,),
    "number":    (int, float),
    "string":    (str,),
    "boolean":   (bool,),
    "timestamp": (str,),  # ISO-8601 strings; Pandas parses them downstream.
}


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────

def validate_instances(
    instances: list[dict[str, Any]],
    signature_inputs: list[dict[str, Any]],
    mode: ValidationMode | str = ValidationMode.SOFT,
) -> list[str]:
    """Validate *instances* against *signature_inputs*.

    Parameters
    ----------
    instances:
        List of raw input dicts from the request body.
    signature_inputs:
        Schema declared at training time.  Each element is a dict with
        at least a ``name`` key and an optional ``type`` key.
    mode:
        One of ``ValidationMode.OFF``, ``SOFT``, ``STRICT``.

    Returns
    -------
    list[str]
        List of human-readable violation strings.  Empty on success.

    Raises
    ------
    :class:`SchemaMismatchError`
        If *mode* is ``strict`` and any violations are found.
    """
    mode = ValidationMode(mode)

    if mode is ValidationMode.OFF or not signature_inputs or not instances:
        return []

    violations: list[str] = []

    # Collect the superset of keys actually present across all instances.
    present_keys: set[str] = set()
    for inst in instances:
        present_keys.update(inst.keys())

    for field_spec in signature_inputs:
        col_name: str = field_spec.get("name", "")
        col_type: str | None = field_spec.get("type")
        nullable: bool = field_spec.get("nullable", True)

        if not col_name:
            continue  # Defensive — skip unnamed entries.

        # ── Presence check ────────────────────────────────────────
        if col_name not in present_keys:
            violations.append(f"missing column '{col_name}'")
            continue  # No point type-checking an absent column.

        # ── Type check (best-effort, non-null values only) ────────
        if col_type and col_type in _TYPE_MAP:
            accepted = _TYPE_MAP[col_type]
            for i, inst in enumerate(instances):
                value = inst.get(col_name)
                if value is None:
                    if not nullable:
                        violations.append(
                            f"column '{col_name}' is null in instance[{i}] "
                            f"but declared non-nullable"
                        )
                    continue
                if not isinstance(value, accepted):
                    violations.append(
                        f"column '{col_name}' in instance[{i}]: "
                        f"expected {col_type} but got {type(value).__name__}"
                    )

    if not violations:
        return []

    if mode is ValidationMode.SOFT:
        logger.warning(
            "schema validation warnings — proceeding anyway",
            extra={"violations": violations},
        )
        return violations

    # STRICT
    raise SchemaMismatchError(violations)


__all__ = ["validate_instances", "ValidationMode", "SchemaMismatchError"]
