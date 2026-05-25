// lib/ml/llm/registry.ts
//
// Server-side catalogue for the LLM serving layer (PR1).
//
// The SDK addresses models by their user-facing id
// (e.g. "AnthropicClaude_Opus_4_7"). This module maps that string to:
//   - the provider that hosts it ("anthropic")
//   - the API id the provider expects ("claude-opus-4-7-...")
//   - sensible default request shape limits (max_tokens, temperature)
//
// Adding a model = appending a row to MODELS. Adding a provider = also
// implementing a sibling of anthropic.ts and updating the switch in
// /api/sdk/v1/ml/llm/completions/route.ts. Single source of truth.
//
// Note: this catalogue lives server-side (Vercel + Railway). The
// browser-side NodeProvidedPicker CATALOG is the *display* catalogue
// — same logical entries today, but the picker carries more
// presentation-only fields (description, modelClass, cost tier). We
// could collapse them but they answer different questions.

export type LLMProvider = 'anthropic' | 'openai' | 'xai' | 'google';


export interface LLMModelEntry {
  /** User-facing id the SDK accepts in
   *  `GenericCompletionLanguageModel.get(id)`. PascalCase + underscores
   *  for readability (Foundry calque). */
  id: string;
  /** Wire provider that owns this model. */
  provider: LLMProvider;
  /** API id the provider expects in its request body. The two diverge
   *  intentionally — we let the upstream rename their model_id without
   *  breaking notebook code that hardcoded the user-facing id. */
  providerModelId: string;
  /** Hard ceiling on `max_tokens` for the completion. Used to clamp
   *  caller-supplied values so a runaway agent can't request the
   *  model's theoretical max (huge cost, huge latency). */
  maxOutputTokens: number;
  /** Provider context window — informational only today; the request
   *  body doesn't carry it. Surfaces in error messages when a prompt
   *  exceeds the window so the SDK can give an actionable hint. */
  contextWindow: number;
}


// Adding a model is the only place routing needs an update — SDK,
// picker UI, and rate limiter all dispatch off `provider` returned by
// getModelEntry().
//
// User-facing ids stay stable across upstream model bumps. When OpenAI
// ships an actual gpt-5.4 (today the catalogue calque names exceed
// what they've shipped), bump the providerModelId here without
// touching the SDK contract.
const MODELS: LLMModelEntry[] = [
  // ── Anthropic ──────────────────────────────────────────────
  {
    id: 'AnthropicClaude_Opus_4_7',
    provider: 'anthropic',
    providerModelId: 'claude-opus-4-7',
    maxOutputTokens: 32_000,
    contextWindow: 200_000,
  },

  // ── OpenAI ─────────────────────────────────────────────────
  // Flagship → GPT-4o until OpenAI ships an actual 5.4. The catalogue
  // entry naming (GPT_5_4) is Foundry-calque; what callers get behind
  // the abstraction is the current best OpenAI multimodal model.
  {
    id: 'OpenAIGPT_5_4',
    provider: 'openai',
    providerModelId: 'gpt-4o',
    maxOutputTokens: 16_384,
    contextWindow: 128_000,
  },
  {
    id: 'OpenAIGPT_5_4_mini',
    provider: 'openai',
    providerModelId: 'gpt-4o-mini',
    maxOutputTokens: 16_384,
    contextWindow: 128_000,
  },
  // Nano → same as mini for now; OpenAI has no nano tier today.
  // Documented gap; bump separately when one ships.
  {
    id: 'OpenAIGPT_5_4_nano',
    provider: 'openai',
    providerModelId: 'gpt-4o-mini',
    maxOutputTokens: 16_384,
    contextWindow: 128_000,
  },
  // Codex slot → o1 reasoning model. Closer in spirit (deliberate
  // multi-step thinking on code) than the older Codex completion API.
  {
    id: 'OpenAIGPT_5_3_Codex',
    provider: 'openai',
    providerModelId: 'o1',
    maxOutputTokens: 32_768,
    contextWindow: 200_000,
  },

  // ── xAI ────────────────────────────────────────────────────
  // Grok 4.3 calque → grok-3 (xAI's current reasoning flagship).
  {
    id: 'xAIGrok_4_3',
    provider: 'xai',
    providerModelId: 'grok-3',
    maxOutputTokens: 16_384,
    contextWindow: 131_072,
  },
  // Grok 420 non-reasoning calque → grok-2-1212 (their fast tier).
  {
    id: 'xAIGrok_420_Non_Reasoning_Mode',
    provider: 'xai',
    providerModelId: 'grok-2-1212',
    maxOutputTokens: 16_384,
    contextWindow: 131_072,
  },

  // ── Google ─────────────────────────────────────────────────
  // Gemini 3 Flash (Preview) calque → gemini-2.0-flash (current Flash).
  {
    id: 'GoogleGemini_3_Flash',
    provider: 'google',
    providerModelId: 'gemini-2.0-flash',
    maxOutputTokens: 8_192,
    contextWindow: 1_000_000,
  },
  // Gemini 3.1 Flash Lite calque → gemini-2.0-flash-lite (cheapest tier).
  {
    id: 'GoogleGemini_3_1_Flash_Lite',
    provider: 'google',
    providerModelId: 'gemini-2.0-flash-lite',
    maxOutputTokens: 8_192,
    contextWindow: 1_000_000,
  },
  // Gemini 3 Pro calque → gemini-2.0-pro (flagship reasoning, 2M context).
  // New entry — also added to the picker catalogue in this PR.
  {
    id: 'GoogleGemini_3_Pro',
    provider: 'google',
    providerModelId: 'gemini-2.0-pro',
    maxOutputTokens: 8_192,
    contextWindow: 2_000_000,
  },
];


const MODEL_BY_ID: Map<string, LLMModelEntry> = new Map(
  MODELS.map((m) => [m.id, m]),
);


export function getLLMModelEntry(id: string): LLMModelEntry | null {
  return MODEL_BY_ID.get(id) ?? null;
}


export function listLLMModels(): LLMModelEntry[] {
  // Return a copy so callers can't mutate the catalogue.
  return [...MODELS];
}
