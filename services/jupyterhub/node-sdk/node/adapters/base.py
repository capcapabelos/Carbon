# adapters/base.py
from abc import ABC, abstractmethod
from typing import Any


class BaseAdapter(ABC):
    """Minimal contract between a trained model and the registry."""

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
