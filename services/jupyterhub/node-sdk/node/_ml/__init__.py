# _ml/__init__.py
#
# Public surface for the ML side of the SDK. Two things are
# re-exported here so users can write a single import:
#
#     from node._ml import publish, Model
#
# The submodule split (publish.py / model.py / deployment.py) stays
# internal to this package — callers should never have to know about
# it.

from .publish import publish
from .model import Model, ModelVersion

__all__ = ["publish", "Model", "ModelVersion"]
