// lib/ml/llm/types.ts
//
// Provider-neutral types shared across all LLM adapters (Anthropic,
// OpenAI, xAI, Google). Each adapter accepts its own *CallInput shape
// (so its provider-specific knobs can live there) but all return the
// same LLMCallResult so the endpoint dispatcher doesn't care which
// upstream answered.
//
// Why a separate file (not inside each adapter):
//   - The endpoint dispatcher needs to type the union of all adapter
//     return values cleanly. Co-located in each adapter we'd end up
//     re-exporting names that conflict.
//   - Tests and the rate-limit / usage / pricing modules also touch
//     this shape — keeping it in one place avoids drift when adding
//     a 5th provider later.


/** One turn in a conversation. All providers use the same vocab here. */
export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string;
}


/** Normalised result every adapter returns. The endpoint hands this
 *  straight to the rate-limiter commit + usage-insert pipelines. */
export interface LLMCallResult {
  /** Final text from the model — flat string, multi-block responses
   *  are concatenated. Multimodal lands later as a separate field. */
  text: string;
  /** Provider-native vocabulary preserved on purpose:
   *    Anthropic: 'end_turn' | 'max_tokens' | 'tool_use' | ...
   *    OpenAI:    'stop' | 'length' | 'tool_calls' | ...
   *  Callers branching on it should switch by provider too. */
  finishReason: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  /** Raw upstream message id — for forensics + audit linking. */
  upstreamMessageId: string | null;
}
