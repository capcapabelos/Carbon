# adapters/pytorch.py
from typing import Any

from .base import BaseAdapter


class PyTorchAdapter(BaseAdapter):
    """Adapter for PyTorch models. Default serialization uses
    state_dict (pickle). Optionally supports TorchScript trace
    when `example_input` is provided.

    Lazy import: torch is only loaded when serialize/deserialize runs.
    """

    adapter_class = "PyTorchAdapter"
    framework_hint = "pytorch"

    def __init__(
        self,
        model: Any = None,
        *,
        example_input: Any = None,
        use_trace: bool = False,
    ):
        self.model = model
        self._example_input = example_input
        self._use_trace = use_trace and example_input is not None

    def serialize(self) -> bytes:
        import torch
        import io

        if self.model is None:
            raise ValueError("No model to serialize")

        if self._use_trace:
            # TorchScript trace — portable, no Python dependency at serving time
            import torch.jit as jit
            traced = jit.trace(self.model, self._example_input)
            buf = io.BytesIO()
            torch.jit.save(traced, buf)
            return buf.getvalue()
        else:
            # state_dict — default, requires Python + module definition to load
            buf = io.BytesIO()
            torch.save(self.model.state_dict(), buf)
            return buf.getvalue()

    def schema(self) -> dict[str, Any]:
        result: dict[str, Any] = {"input": {}, "output": {}}
        if self.model is None:
            return result
        try:
            # Best-effort: report example_input shape if provided
            if self._example_input is not None:
                result["input"]["shape"] = list(self._example_input.shape)
        except Exception:
            pass
        return result

    def predict(self, input: Any) -> Any:
        import torch
        self.model.eval()
        with torch.no_grad():
            if isinstance(input, torch.Tensor):
                return self.model(input)
            return self.model(torch.tensor(input))

    @classmethod
    def deserialize(cls, data: bytes) -> "PyTorchAdapter":
        import torch
        import io

        buf = io.BytesIO(data)
        # Try TorchScript first (jit.load), fall back to state_dict
        try:
            import torch.jit as jit
            model = jit.load(buf)
            return cls(model, use_trace=False)
        except Exception:
            pass

        # state_dict path — needs a model class reference
        raise NotImplementedError(
            "PyTorchAdapter.deserialize() for state_dict requires "
            "a model class. Use from_state_dict() instead."
        )

    @classmethod
    def from_state_dict(
        cls,
        data: bytes,
        model_class: type,
        *,
        model_args: tuple = (),
        model_kwargs: dict[str, Any] | None = None,
    ) -> "PyTorchAdapter":
        """Deserialize a state_dict into a specific model instance."""
        import torch
        import io

        model = model_class(*model_args, **(model_kwargs or {}))
        state_dict = torch.load(io.BytesIO(data), weights_only=True)
        model.load_state_dict(state_dict)
        return cls(model)
