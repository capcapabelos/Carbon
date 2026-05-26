# adapters/base.py
from abc import ABC, abstractmethod
from typing import Any


class BaseAdapter(ABC):
    """Minimal contract between a trained model and the registry.

    Two flavours of methods:

      • Required (abstract): every concrete adapter implements all
        four. They drive the round-trip — serialize → upload →
        deserialize → predict.

      • Recommended (concrete with default): ``load()`` is a
        classmethod that returns a ready-to-publish adapter instance
        by reading the model from disk. Foundry's ModelAdapter has
        the equivalent and it's what makes their "Import" button a
        no-kernel-state operation. The default raises
        NotImplementedError with a helpful pointer; user-generated
        adapters from AliasSidebar override it with a real loader.
    """

    adapter_class: str = ""
    framework_hint: str = "custom"

    @abstractmethod
    def serialize(self) -> bytes:
        ...

    @abstractmethod
    def schema(self) -> dict[str, Any]:
        ...

    @abstractmethod
    def predict(self, input: Any) -> Any:
        ...

    @classmethod
    @abstractmethod
    def deserialize(cls, data: bytes) -> "BaseAdapter":
        ...

    @classmethod
    def load(cls) -> "BaseAdapter":
        """Construct a ready-to-publish adapter instance from artefacts
        on disk. Override in user-generated adapters so Studio can
        invoke the import flow without requiring the model to be live
        in any specific kernel namespace.

        The convention from AliasSidebar is:
          1. User saves their trained model to ``<alias>_model.pkl``
             next to ``<alias>_adapter.py`` (using joblib or similar).
          2. ``load()`` reads that file and returns ``cls(model)``.

        Built-in adapters (SklearnAdapter, etc.) don't override this
        because they're never instantiated via load() — the SDK's
        wrap_model() handles them by taking a fitted model directly.
        """
        raise NotImplementedError(
            f"{cls.__name__}.load() is not implemented. "
            "Studio's Import flow calls this classmethod to build the "
            "adapter without needing the model to be live in any kernel "
            "namespace. Override it to read your trained model from disk "
            "(typically a sibling .pkl / .joblib file) and return cls(model)."
        )
