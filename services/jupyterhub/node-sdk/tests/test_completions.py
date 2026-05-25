"""Tests for the Foundation-models PR1 surface:

  - GenericCompletionRequest validation
  - GenericCompletionLanguageModel.get + create_completion
  - Request serialisation (prompt vs messages vs system)
  - Response parsing (usage block, finish_reason, cost)

The Python ``request`` helper is patched so no network calls happen.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest

from node.completions import (
    ChatMessage,
    CompletionUsage,
    GenericCompletionRequest,
    GenericCompletionResponse,
)
from node.models import GenericCompletionLanguageModel


# ──────────────────────────────────────────────────────────────────
# GenericCompletionRequest validation
# ──────────────────────────────────────────────────────────────────


class TestGenericCompletionRequest:
    def test_prompt_only(self) -> None:
        r = GenericCompletionRequest(prompt="hello")
        assert r.prompt == "hello"
        assert r.messages == []

    def test_messages_only(self) -> None:
        r = GenericCompletionRequest(messages=[ChatMessage("user", "hi")])
        assert r.prompt is None
        assert len(r.messages) == 1
        assert r.messages[0].role == "user"

    def test_neither_raises(self) -> None:
        with pytest.raises(ValueError, match="requires either prompt or messages"):
            GenericCompletionRequest()

    def test_both_raises(self) -> None:
        with pytest.raises(ValueError, match="prompt OR messages"):
            GenericCompletionRequest(prompt="hi", messages=[ChatMessage("user", "ho")])

    def test_optional_fields_pass_through(self) -> None:
        r = GenericCompletionRequest(
            prompt="hi", system="You are X", max_tokens=512, temperature=0.7,
        )
        assert r.system == "You are X"
        assert r.max_tokens == 512
        assert r.temperature == 0.7


# ──────────────────────────────────────────────────────────────────
# GenericCompletionLanguageModel.get
# ──────────────────────────────────────────────────────────────────


class TestGetModel:
    def test_returns_handle(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        assert isinstance(m, GenericCompletionLanguageModel)

    def test_empty_id_raises(self) -> None:
        with pytest.raises(ValueError):
            GenericCompletionLanguageModel.get("")

    def test_non_string_id_raises(self) -> None:
        with pytest.raises(ValueError):
            GenericCompletionLanguageModel.get(None)  # type: ignore[arg-type]


# ──────────────────────────────────────────────────────────────────
# create_completion — wire shape sent to the server
# ──────────────────────────────────────────────────────────────────


def _ok_response() -> dict:
    return {
        "text": "Because of Rayleigh scattering.",
        "finish_reason": "end_turn",
        "model": "AnthropicClaude_Opus_4_7",
        "usage": {
            "prompt_tokens": 12,
            "completion_tokens": 18,
            "cache_read_tokens": 0,
            "cache_write_tokens": 0,
            "cost_usd": 0.00135,
        },
    }


class TestCreateCompletion:
    def test_prompt_serialises_to_prompt_field(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(prompt="hello"))

        method, path = req.call_args.args[0], req.call_args.args[1]
        body = req.call_args.kwargs["json"]
        assert method == "POST"
        assert path == "/api/sdk/v1/ml/llm/completions"
        assert body["model"] == "AnthropicClaude_Opus_4_7"
        assert body["prompt"] == "hello"
        assert "messages" not in body
        # Idempotency-Key must NOT be set (completions are non-idempotent).
        assert req.call_args.kwargs.get("idempotent") is False

    def test_messages_serialises_to_messages_array(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(
                messages=[
                    ChatMessage("user", "what is 2+2?"),
                    ChatMessage("assistant", "4"),
                    ChatMessage("user", "what about 3+3?"),
                ],
            ))

        body = req.call_args.kwargs["json"]
        assert "prompt" not in body
        assert body["messages"] == [
            {"role": "user", "content": "what is 2+2?"},
            {"role": "assistant", "content": "4"},
            {"role": "user", "content": "what about 3+3?"},
        ]

    def test_system_and_overrides_pass_through(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(
                prompt="hi", system="be terse", max_tokens=64, temperature=0.2,
            ))

        body = req.call_args.kwargs["json"]
        assert body["system"] == "be terse"
        assert body["max_tokens"] == 64
        assert body["temperature"] == 0.2

    def test_omits_unset_optional_fields(self) -> None:
        """We don't want to send `temperature: null` to the server — the
        server treats absent fields as 'use provider default'. Verify the
        serialiser omits unset optionals entirely."""
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(prompt="hi"))
        body = req.call_args.kwargs["json"]
        assert "system" not in body
        assert "max_tokens" not in body
        assert "temperature" not in body
        # Caching defaults are also omitted — server applies its own default
        # (cache_system=True), no wire bandwidth wasted on the common case.
        assert "cache_system" not in body
        assert "cache_context" not in body

    def test_sends_cache_system_false_explicitly(self) -> None:
        """Only opting OUT travels on the wire — the True default is
        implicit at the server. Mirrors how the SDK omits other defaults."""
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(
                prompt="hi", cache_system=False,
            ))
        body = req.call_args.kwargs["json"]
        assert body["cache_system"] is False

    def test_sends_cache_context_when_set(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request") as req:
            req.return_value = _ok_response()
            m.create_completion(GenericCompletionRequest(
                prompt="hi", cache_context="<long doc dump>",
            ))
        body = req.call_args.kwargs["json"]
        assert body["cache_context"] == "<long doc dump>"


# ──────────────────────────────────────────────────────────────────
# Response parsing
# ──────────────────────────────────────────────────────────────────


class TestResponseParsing:
    def test_full_response(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request", return_value=_ok_response()):
            resp = m.create_completion(GenericCompletionRequest(prompt="hi"))

        assert isinstance(resp, GenericCompletionResponse)
        assert resp.text == "Because of Rayleigh scattering."
        assert resp.finish_reason == "end_turn"
        assert resp.model == "AnthropicClaude_Opus_4_7"
        assert resp.usage.prompt_tokens == 12
        assert resp.usage.completion_tokens == 18
        assert resp.usage.cost_usd == pytest.approx(0.00135)

    def test_missing_usage_defaults_to_zeros(self) -> None:
        """The server could in theory omit the usage block (or the cache
        sub-fields) — we should not crash. All counts default to 0."""
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request", return_value={
            "text": "ok", "finish_reason": "stop", "model": "X",
        }):
            resp = m.create_completion(GenericCompletionRequest(prompt="hi"))

        assert resp.usage == CompletionUsage(
            prompt_tokens=0, completion_tokens=0,
            cache_read_tokens=0, cache_write_tokens=0, cost_usd=0.0,
        )

    def test_missing_top_level_fields_default_safely(self) -> None:
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with patch("node.models.request", return_value={}):
            resp = m.create_completion(GenericCompletionRequest(prompt="hi"))

        assert resp.text == ""
        assert resp.finish_reason == "unknown"
        assert resp.model == ""
