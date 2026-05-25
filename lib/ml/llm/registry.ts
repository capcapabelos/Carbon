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


// PR1: Anthropic-only, single model. PR2 onwards adds the rest.
// Adding here is the only place the routing needs to learn a new
// model — the SDK, the picker UI, and the rate limiter all dispatch
// off `provider` returned by getModelEntry().
const MODELS: LLMModelEntry[] = [
  {
    id: 'AnthropicClaude_Opus_4_7',
    provider: 'anthropic',
    // Anthropic's canonical id for Opus 4.7. Bump in lockstep with
    // their model lifecycle announcements; the user-facing id stays
    // stable so notebooks don't break.
    providerModelId: 'claude-opus-4-7',
    maxOutputTokens: 32_000,
    contextWindow: 200_000,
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
