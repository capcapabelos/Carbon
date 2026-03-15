// lib/logger/router.ts
/**
 * Inference Router v1.1 — Task-based model delegation
 *
 * Routes AI tasks to the optimal model based on task requirements:
 *   - Entity extraction → Claude Sonnet (ontology design, errors cascade)
 *   - Object population → Claude Sonnet (links, merge logic, geo, quality critical)
 *   - Enrichment       → Claude Haiku (normalization, mechanical, high volume)
 *   - Geo inference     → Claude Sonnet (world knowledge)
 *
 * v1.1: Simplified to Sonnet + Haiku only (no external providers).
 * Together AI / self-hosted vLLM support is pre-wired but disabled by default.
 * When you add TOGETHER_API_KEY, enrichment routes to Llama automatically.
 *
 * Features:
 *   - Automatic fallback: if Haiku fails on enrichment, falls back to Sonnet
 *   - Structured output: JSON schema passed in prompt (+ native enforcement on Together)
 *   - Observability: logs provider, model, latency, token usage per call
 *   - Dynamic parallel limits: Sonnet=2, Haiku=5, Together=20
 *   - Kill switch: INFERENCE_DISABLE_DELEGATION=true → everything to Sonnet
 */
 
import Anthropic from '@anthropic-ai/sdk';
import { workerLogger } from '@/lib/logger';
 
// ============================================================================
// TYPES
// ============================================================================
 
export type TaskType = 'entity_extraction' | 'object_population' | 'enrichment' | 'geo_inference';
 
export interface InferenceRequest {
  taskType: TaskType;
  systemPrompt: string;
  userContent: string;
  maxTokens?: number;
  jsonSchema?: Record<string, any>;
  temperature?: number;
  streaming?: boolean;
}
 
export interface InferenceResponse {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  fallbackUsed?: boolean;
}
 
interface ProviderConfig {
  id: string;
  name: string;
  type: 'anthropic' | 'openai-compatible';
  baseURL?: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  supportsJsonSchema: boolean;
  parallelLimit: number;
}
 
interface RouteConfig {
  primary: ProviderConfig;
  fallback: ProviderConfig;
}
 
// ============================================================================
// PROVIDER CONFIGS
// ============================================================================
 
function getSonnetProvider(): ProviderConfig {
  return {
    id: 'anthropic-sonnet',
    name: 'Claude Sonnet',
    type: 'anthropic',
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.AI_MODEL || 'claude-sonnet-4-20250514',
    maxTokens: 16_000,
    supportsJsonSchema: false,
    parallelLimit: 2,
  };
}
 
function getHaikuProvider(): ProviderConfig {
  return {
    id: 'anthropic-haiku',
    name: 'Claude Haiku',
    type: 'anthropic',
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.ENRICH_MODEL || 'claude-haiku-4-5-20251001',
    maxTokens: 8_000,
    supportsJsonSchema: false,
    parallelLimit: 5,
  };
}
 
function getTogetherProvider(): ProviderConfig | null {
  if (!process.env.TOGETHER_API_KEY) return null;
 
  return {
    id: 'together',
    name: 'Together AI (Llama)',
    type: 'openai-compatible',
    baseURL: 'https://api.together.xyz/v1',
    apiKey: process.env.TOGETHER_API_KEY,
    model: process.env.INFERENCE_ENRICHMENT_MODEL || 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    maxTokens: 32_000,
    supportsJsonSchema: true,
    parallelLimit: 20,
  };
}
 
// ============================================================================
// ROUTING TABLE
// ============================================================================
 
function getRouteConfig(taskType: TaskType): RouteConfig {
  const sonnet = getSonnetProvider();
  const haiku = getHaikuProvider();
  const together = getTogetherProvider();
 
  // Kill switch: everything to Sonnet
  if (process.env.INFERENCE_DISABLE_DELEGATION === 'true') {
    return { primary: sonnet, fallback: sonnet };
  }
 
  switch (taskType) {
    case 'entity_extraction':
      // Ontology design — Sonnet only. Errors cascade through entire pipeline.
      return { primary: sonnet, fallback: sonnet };
 
    case 'object_population':
      // Links, merge logic, geo. Quality critical — Sonnet.
      return { primary: sonnet, fallback: sonnet };
 
    case 'enrichment':
      // Normalization, formatting. Haiku is sufficient.
      // If Together AI is configured, use it instead (cheaper + JSON schema enforced).
      if (together) {
        return { primary: together, fallback: haiku };
      }
      return { primary: haiku, fallback: sonnet };
 
    case 'geo_inference':
      // World knowledge for coordinates — Sonnet.
      return { primary: sonnet, fallback: sonnet };
 
    default:
      return { primary: sonnet, fallback: sonnet };
  }
}
 
// ============================================================================
// PROVIDER IMPLEMENTATIONS
// ============================================================================
 
async function callAnthropic(
  provider: ProviderConfig,
  request: InferenceRequest,
): Promise<InferenceResponse> {
  const start = Date.now();
  const anthropic = new Anthropic({ apiKey: provider.apiKey });

  // Use streaming to avoid Anthropic's 10-minute non-streaming timeout.
  // stream.finalMessage() collects the full response while keeping
  // the connection alive — functionally identical to messages.create()
  // but without the timeout risk on large outputs.
  const stream = anthropic.messages.stream({
    model: provider.model,
    max_tokens: request.maxTokens || provider.maxTokens,
    system: request.systemPrompt,
    messages: [{ role: 'user', content: request.userContent }],
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
  });

  const response = await stream.finalMessage();

  const textBlock = response.content.find(b => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') {
    throw new Error(`${provider.name} returned no text response`);
  }

  return {
    text: textBlock.text,
    provider: provider.id,
    model: provider.model,
    latencyMs: Date.now() - start,
    inputTokens: response.usage?.input_tokens,
    outputTokens: response.usage?.output_tokens,
  };
}
 
async function callOpenAICompatible(
  provider: ProviderConfig,
  request: InferenceRequest,
): Promise<InferenceResponse> {
  const start = Date.now();
 
  const body: Record<string, any> = {
    model: provider.model,
    max_tokens: request.maxTokens || provider.maxTokens,
    messages: [
      { role: 'system', content: request.systemPrompt },
      { role: 'user', content: request.userContent },
    ],
    temperature: request.temperature ?? 0,
  };
 
  if (request.jsonSchema && provider.supportsJsonSchema) {
    body.response_format = {
      type: 'json_schema',
      schema: request.jsonSchema,
    };
  }
 
  const response = await fetch(`${provider.baseURL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify(body),
  });
 
  if (!response.ok) {
    const errorText = await response.text().catch(() => 'unknown');
    throw new Error(`${provider.name} API error ${response.status}: ${errorText}`);
  }
 
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
 
  if (!content) {
    throw new Error(`${provider.name} returned no content`);
  }
 
  return {
    text: content,
    provider: provider.id,
    model: provider.model,
    latencyMs: Date.now() - start,
    inputTokens: data.usage?.prompt_tokens,
    outputTokens: data.usage?.completion_tokens,
  };
}
 
// ============================================================================
// MAIN ROUTER
// ============================================================================
 
/**
 * Route an inference request to the optimal provider.
 * Falls back automatically if primary fails and fallback differs.
 */
export async function routeInference(request: InferenceRequest): Promise<InferenceResponse> {
  const route = getRouteConfig(request.taskType);
 
  try {
    const callFn = route.primary.type === 'anthropic' ? callAnthropic : callOpenAICompatible;
    const result = await callFn(route.primary, request);
 
    workerLogger.info({
      task: request.taskType,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    }, `🧠 [InferenceRouter] ${request.taskType} → ${result.provider} (${result.latencyMs}ms)`);
 
    return result;
  } catch (primaryErr: any) {
    if (route.primary.id === route.fallback.id) {
      throw primaryErr;
    }
 
    workerLogger.warn({
      task: request.taskType,
      primaryProvider: route.primary.id,
      error: primaryErr.message,
    }, `⚠️ [InferenceRouter] ${route.primary.name} failed, falling back to ${route.fallback.name}`);
 
    try {
      const callFn = route.fallback.type === 'anthropic' ? callAnthropic : callOpenAICompatible;
      const result = await callFn(route.fallback, request);
      return { ...result, fallbackUsed: true };
    } catch (fallbackErr: any) {
      workerLogger.error({
        task: request.taskType,
        primaryError: primaryErr.message,
        fallbackError: fallbackErr.message,
      }, `❌ [InferenceRouter] Both providers failed for ${request.taskType}`);
 
      throw new Error(
        `Inference failed: ${route.primary.name}: ${primaryErr.message}, ` +
        `${route.fallback.name}: ${fallbackErr.message}`
      );
    }
  }
}
 
/**
 * Route multiple requests in parallel with provider-aware concurrency.
 */
export async function routeInferenceParallel(
  requests: InferenceRequest[],
): Promise<InferenceResponse[]> {
  if (requests.length === 0) return [];
 
  const route = getRouteConfig(requests[0].taskType);
  const parallelLimit = route.primary.parallelLimit;
  const results: InferenceResponse[] = [];
 
  for (let i = 0; i < requests.length; i += parallelLimit) {
    const batch = requests.slice(i, i + parallelLimit);
    const batchResults = await Promise.all(batch.map(req => routeInference(req)));
    results.push(...batchResults);
  }
 
  return results;
}
 
/**
 * Get the parallel chunk limit for a given task type.
 * Replaces hardcoded CONFIG.AI_PARALLEL_CHUNKS in workers.
 */
export function getParallelLimit(taskType: TaskType): number {
  const route = getRouteConfig(taskType);
  return route.primary.parallelLimit;
}
 
/**
 * Get routing summary for diagnostics / logging at worker startup.
 */
export function getRoutingInfo(): Record<string, { provider: string; model: string; parallel: number }> {
  const tasks: TaskType[] = ['entity_extraction', 'object_population', 'enrichment', 'geo_inference'];
  const info: Record<string, { provider: string; model: string; parallel: number }> = {};

  for (const task of tasks) {
    const route = getRouteConfig(task);
    info[task] = {
      provider: route.primary.name,
      model: route.primary.model,
      parallel: route.primary.parallelLimit,
    };
  }

  return info;
}

// ============================================================================
// WORKER BRIDGE — inferenceComplete()
// ============================================================================
// Workers call inferenceComplete() with a slightly different interface than
// routeInference(). This bridge translates the worker call signature to the
// router's internal format so workers don't need changes.
//
// Worker calls:   inferenceComplete({ taskType, system, prompt, maxTokens, caller, metadata })
// Router expects:  routeInference({ taskType, systemPrompt, userContent, maxTokens })
// ============================================================================

/** Type alias exported for workers */
export type InferenceTaskType = TaskType | 'property_enrichment';

interface InferenceCompleteRequest {
  taskType: InferenceTaskType;
  system: string;
  prompt: string;
  maxTokens?: number;
  caller?: string;
  metadata?: Record<string, any>;
}

/**
 * Bridge function called by workers.
 * Translates worker interface → routeInference() and logs caller context.
 */
export async function inferenceComplete(request: InferenceCompleteRequest): Promise<InferenceResponse> {
  // Map 'property_enrichment' (used by workers) to 'enrichment' (used by router)
  let routerTaskType: TaskType;
  switch (request.taskType) {
    case 'property_enrichment':
      routerTaskType = 'enrichment';
      break;
    case 'entity_extraction':
    case 'object_population':
    case 'enrichment':
    case 'geo_inference':
      routerTaskType = request.taskType;
      break;
    default:
      routerTaskType = 'entity_extraction';
  }

  const result = await routeInference({
    taskType: routerTaskType,
    systemPrompt: request.system,
    userContent: request.prompt,
    maxTokens: request.maxTokens,
  });

  // Enrich log with caller context
  if (request.caller || request.metadata) {
    workerLogger.info({
      caller: request.caller,
      ...request.metadata,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      fallbackUsed: result.fallbackUsed || false,
    }, `🧠 [${request.caller || 'Inference'}] ${routerTaskType} completed (${result.latencyMs}ms)`);
  }

  return result;
}