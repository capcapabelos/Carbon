# adapters/custom.py
from typing import Any, Callable, Optional

from .base import BaseAdapter


class CustomAdapter(BaseAdapter):
    """Adapter with user-provided serialize/deserialize callables.

    Useful for models that don't fit Sklearn/XGBoost/PyTorch —
    inference wrappers, prompt templates, ensembling, etc.
    """

    adapter_class = "CustomAdapter"
    framework_hint = "custom"

    def __init__(
        self,
        model: Any = None,
        *,
        serialize_fn: Callable[[Any], bytes],
        deserialize_fn: Callable[[bytes], Any],
        predict_fn: Optional[Callable[[Any], Any]] = None,
        schema: Optional[dict[str, Any]] = None,
    ):
        self.model = model
        self._serialize = serialize_fn
        self._deserialize = deserialize_fn
        self._predict = predict_fn
        self._schema = schema or {}

    def serialize(self) -> bytes:
        return self._serialize(self.model)

    def schema(self) -> dict[str, Any]:
        return self._schema

    def predict(self, input: Any) -> Any:
        if self._predict:
            return self._predict(input)
        return self.model.predict(input)

    @classmethod
    def deserialize(cls, data: bytes) -> "CustomAdapter":
        raise NotImplementedError(
            "CustomAdapter.deserialize() requires user-provided deserialize_fn"
        )

    @classmethod
    def from_data(
        cls,
        data: bytes,
        *,
        deserialize_fn: Callable[[bytes], Any],
        predict_fn: Optional[Callable[[Any], Any]] = None,
        schema: Optional[dict[str, Any]] = None,
    ) -> "CustomAdapter":
        model = deserialize_fn(data)
        # We need a valid serialize_fn for re-serialization.
        # If the caller doesn't provide one, fall back to identity
        # (re-uses the same bytes).
        def _identity(_m: Any) -> bytes:
            return data
        return cls(
            model=model,
            serialize_fn=_identity,
            deserialize_fn=deserialize_fn,
            predict_fn=predict_fn,
            schema=schema,
        )
