# adapters/xgboost.py
from typing import Any

from .base import BaseAdapter


class XGBoostAdapter(BaseAdapter):
    """Adapter for XGBoost models. Uses the native save_model() format
    (JSON / binary) for serialization.

    Lazy import: xgboost is only loaded when serialize/deserialize runs.
    """

    adapter_class = "XGBoostAdapter"
    framework_hint = "xgboost"

    def __init__(self, model: Any = None):
        self.model = model

    def serialize(self) -> bytes:
        import xgboost as xgb
        if self.model is None:
            raise ValueError("No model to serialize")
        return self.model.serialize()

    def schema(self) -> dict[str, Any]:
        result: dict[str, Any] = {"input": {}, "output": {}}
        if self.model is None:
            return result
        try:
            from io import StringIO
            import json

            # XGBoost booster stores feature names internally
            config_str = self.model.save_config()
            buf = StringIO(config_str)
            config = json.loads(buf.read())
            feature_names = config.get("learner", {}).get("feature_names", [])
            if feature_names:
                result["input"]["features"] = feature_names
        except Exception:
            pass
        try:
            # Best-effort output shape
            result["output"]["shape"] = [None]
        except Exception:
            pass
        return result

    def predict(self, input: Any) -> Any:
        return self.model.predict(input)

    @classmethod
    def deserialize(cls, data: bytes) -> "XGBoostAdapter":
        import xgboost as xgb
        booster = xgb.Booster()
        booster.load_model(bytearray(data))
        return cls(booster)
