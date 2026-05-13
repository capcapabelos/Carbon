# adapters/sklearn.py
from typing import Any

from .base import BaseAdapter


class SklearnAdapter(BaseAdapter):
    """Adapter for scikit-learn models. Uses pickle for serialization.

    Lazy import: scikit-learn is only loaded when serialize/deserialize runs.
    """

    adapter_class = "SklearnAdapter"
    framework_hint = "sklearn"

    def __init__(self, model: Any = None):
        self.model = model

    def serialize(self) -> bytes:
        import pickle
        return pickle.dumps(self.model)

    def schema(self) -> dict[str, Any]:
        result: dict[str, Any] = {"input": {}, "output": {}}
        if self.model is None:
            return result
        try:
            result["input"]["features"] = list(getattr(self.model, "feature_names_in_", []))
        except Exception:
            pass
        try:
            result["input"]["shape"] = [None, getattr(self.model, "n_features_in_", None)]
        except Exception:
            pass
        try:
            classes = list(getattr(self.model, "classes_", []))
            if classes:
                result["output"]["classes"] = classes
        except Exception:
            pass
        return result

    def predict(self, input: Any) -> Any:
        return self.model.predict(input)

    @classmethod
    def deserialize(cls, data: bytes) -> "SklearnAdapter":
        import pickle
        return cls(pickle.loads(data))
