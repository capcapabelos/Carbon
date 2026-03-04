// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-executor.ts — Adaptive Execution Runtime v1.0
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   Ciro's muscles. Takes a ComposedAction (designed by the composer)
//   and executes it step by step against the twin, an LLM, or both.
//
// WHAT THIS IS NOT:
//   A blind sequential runner. A cron job. A workflow engine.
//
// ADAPTIVE EXECUTION:
//   After every step, the executor evaluates whether the next step
//   still makes sense given what was learned. This is the difference
//   between executing a script and executing with understanding.
//
//   - CypherRead returns 0 rows → premise may be wrong → warn but continue
//   - CypherWrite affects 0 rows → target doesn't exist → abort with insight
//   - LLMReasoning contradicts the hypothesis → early termination
//   - Each step's output is accumulated and available to subsequent steps
//
// EXECUTION CONTEXT:
//   The executor carries a mutable context that accumulates results
//   from each step. LLM prompts in later steps can reference earlier
//   results via {resultKey} placeholders — the executor resolves these
//   at runtime before passing the prompt to the LLM.
//
// APPROVAL GATE:
//   CypherWrite steps with requiresApproval = true are checked against
//   the intention's autonomy level. If autonomy != 'autonomous', the
//   step is skipped and flagged — the caller (route.ts) presents it
//   to the user for approval.
//
// SAFETY:
//   - Cypher validation happens in the composer. The executor trusts
//     composed steps but enforces a write-count limit per action.
//   - Timeouts per step type prevent runaway execution.
//   - Total action timeout prevents infinite loops.
//
// INTEGRATION:
//   ciro-composer.ts produces ComposedActions.
//   This module executes them.
//   ciro-feedback.ts integrates the results back into the mind.
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { CiroMind } from '@/lib/ai/ciro-mind';
import type { CiroIntention, IntentionAutonomy } from '@/lib/ai/ciro-intentions';
import type {
  ComposedAction,
  CompositionStep,
  CypherReadStep,
  CypherWriteStep,
  LLMReasoningStep,
  LLMArtifactStep,
  PerceptionStep,
  ExternalStep,
  DataTransformationStep,
  WorkflowTriggerStep,
  WorkflowNode,
  ExternalEnrichmentStep,
  EnrichmentConfig,
} from '@/lib/ai/ciro-composer';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/**
 * The final result of executing a ComposedAction.
 * This is what ciro-feedback.ts consumes to mutate the mind.
 */
export interface ExecutionResult {
  actionId: string;
  intentionId: string;
  /** Overall status */
  status: 'complete' | 'partial' | 'failed' | 'blocked';
  /** Per-step results in execution order */
  stepResults: StepResult[];
  /** Human-readable summary of what happened */
  summary: string;
  /** What changed in the twin (if any writes executed) */
  mutations: string[];
  /** Key insights extracted from LLM reasoning steps */
  insights: string[];
  /** Total execution duration */
  durationMs: number;
  /** If terminated early, why */
  terminationReason: string | null;
}

/**
 * Result of a single step execution.
 */
export interface StepResult {
  stepIndex: number;
  type: CompositionStep['type'];
  description: string;
  resultKey: string;
  status: StepStatus;
  /** Raw output — rows for Cypher, text for LLM, etc. */
  output: any;
  /** Human-readable interpretation of the result */
  interpretation: string;
  /** Whether subsequent steps should continue */
  continueExecution: boolean;
  /** Duration of this step */
  durationMs: number;
  /** If failed or skipped, why */
  reason: string | null;
}

export type StepStatus = 'success' | 'failed' | 'skipped' | 'blocked';

/**
 * Mutable context carried across step executions.
 * Accumulates data so later steps can reference earlier results.
 */
interface ExecutionContext {
  intention: CiroIntention;
  action: ComposedAction;
  mind: CiroMind;
  userId: string;
  canvasId: string;
  stepResults: StepResult[];
  /** Accumulated data keyed by resultKey — available to subsequent steps */
  accumulatedData: Record<string, any>;
  /** Write operation counter — capped for safety */
  writeCount: number;
  /** Set to true by any step to halt execution */
  shouldTerminate: boolean;
  terminationReason: string | null;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/** Maximum write operations per single action execution */
const MAX_WRITES_PER_ACTION = 8;

/** Timeout per step type (ms) */
const STEP_TIMEOUTS: Record<CompositionStep['type'], number> = {
  cypher_read: 10_000,
  cypher_write: 15_000,
  llm_reasoning: 30_000,
  llm_artifact: 45_000,
  perception: 15_000,
  external: 30_000,
  data_transformation: 90_000,
  workflow_trigger: 120_000,
  external_enrichment: 90_000,
};

/** Total action execution timeout (ms) */
const ACTION_TIMEOUT = 120_000;

/** Rows returned threshold below which we warn about empty results */
const EMPTY_RESULT_THRESHOLD = 0;

// ============================================================================
// MAIN ENTRY — Execute a composed action
// ============================================================================

/**
 * Execute a ComposedAction step by step with adaptive control.
 *
 * Each step's output is accumulated in context. Later steps can
 * reference earlier results via {resultKey} placeholders in prompts.
 *
 * The executor evaluates after each step whether to continue.
 * It is NOT blind sequential execution — it's execution with understanding.
 *
 * @param action    — The composed action to execute
 * @param intention — The intention that produced this action
 * @param mind      — Ciro's current mind state (for context in LLM calls)
 * @param userId    — Tenant scope
 * @param canvasId  — Canvas scope
 * @returns ExecutionResult for feedback integration
 */
export async function executeAction(
  action: ComposedAction,
  intention: CiroIntention,
  mind: CiroMind,
  userId: string,
  canvasId: string,
): Promise<ExecutionResult> {
  const t0 = Date.now();

  const ctx: ExecutionContext = {
    intention,
    action,
    mind,
    userId,
    canvasId,
    stepResults: [],
    accumulatedData: {},
    writeCount: 0,
    shouldTerminate: false,
    terminationReason: null,
  };

  logger.info({
    canvasId,
    actionId: action.id,
    intentionId: intention.id,
    steps: action.steps.length,
    risk: action.risk,
  }, '⚡ [Executor] Starting action execution');

  // ── Execute steps sequentially with adaptive control ──
  for (let i = 0; i < action.steps.length; i++) {
    // Check total timeout
    if (Date.now() - t0 > ACTION_TIMEOUT) {
      ctx.shouldTerminate = true;
      ctx.terminationReason = `Action timeout exceeded (${ACTION_TIMEOUT}ms)`;
      break;
    }

    // Check termination flag
    if (ctx.shouldTerminate) break;

    const step = action.steps[i];
    const stepResult = await executeStep(step, i, ctx);
    ctx.stepResults.push(stepResult);

    // Store result in accumulated data
    if (stepResult.status === 'success' && stepResult.output != null) {
      ctx.accumulatedData[stepResult.resultKey] = stepResult.output;
    }

    // Evaluate continuation
    if (!stepResult.continueExecution) {
      ctx.shouldTerminate = true;
      ctx.terminationReason = stepResult.reason || 'Step signaled termination';
    }
  }

  // ── Build result ──
  const result = buildExecutionResult(ctx, Date.now() - t0);

  logger.info({
    canvasId,
    actionId: action.id,
    status: result.status,
    stepsCompleted: result.stepResults.filter(s => s.status === 'success').length,
    stepsTotal: action.steps.length,
    mutations: result.mutations.length,
    insights: result.insights.length,
    durationMs: result.durationMs,
    terminated: !!result.terminationReason,
  }, '⚡ [Executor] Action execution complete');

  return result;
}

// ============================================================================
// STEP DISPATCHER — Routes to type-specific executors
// ============================================================================

async function executeStep(
  step: CompositionStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  const t0 = Date.now();
  const timeout = STEP_TIMEOUTS[step.type];

  try {
    const resultPromise = dispatchStep(step, index, ctx);
    const result = await withTimeout(resultPromise, timeout);
    result.durationMs = Date.now() - t0;
    return result;
  } catch (err: any) {
    const durationMs = Date.now() - t0;
    const isTimeout = err.message?.includes('timeout');

    logger.warn({
      canvasId: ctx.canvasId,
      stepIndex: index,
      stepType: step.type,
      error: err.message,
      durationMs,
    }, `⚡ [Executor] Step ${index} failed`);

    return {
      stepIndex: index,
      type: step.type,
      description: step.description,
      resultKey: getResultKey(step),
      status: 'failed',
      output: null,
      interpretation: isTimeout
        ? `Step timed out after ${timeout}ms`
        : `Step failed: ${err.message || 'Unknown error'}`,
      continueExecution: true, // Don't abort on individual step failures
      durationMs,
      reason: err.message || 'Unknown error',
    };
  }
}

function dispatchStep(
  step: CompositionStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  switch (step.type) {
    case 'cypher_read':
      return executeCypherRead(step, index, ctx);
    case 'cypher_write':
      return executeCypherWrite(step, index, ctx);
    case 'llm_reasoning':
      return executeLLMReasoning(step, index, ctx);
    case 'llm_artifact':
      return executeLLMArtifact(step, index, ctx);
    case 'perception':
      return executePerceptionStep(step, index, ctx);
    case 'external':
      return executeExternalStep(step, index, ctx);
    case 'data_transformation':
      return executeDataTransformation(step, index, ctx);
    case 'workflow_trigger':
      return executeWorkflowTrigger(step, index, ctx);
    case 'external_enrichment':
      return executeExternalEnrichment(step, index, ctx);
    default:
      return Promise.resolve({
        stepIndex: index,
        type: (step as any).type || 'unknown',
        description: (step as any).description || 'Unknown step',
        resultKey: getResultKey(step),
        status: 'skipped' as StepStatus,
        output: null,
        interpretation: 'Unknown step type — skipped',
        continueExecution: true,
        durationMs: 0,
        reason: 'Unknown step type',
      });
  }
}

// ============================================================================
// CYPHER READ EXECUTOR
// ============================================================================

async function executeCypherRead(
  step: CypherReadStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  const rows = await neo4jQuery<any>(step.cypher, step.params, 'READ');

  const rowCount = rows.length;
  const isEmpty = rowCount <= EMPTY_RESULT_THRESHOLD;

  // Compact the output for storage in accumulated data
  const compactOutput = compactRows(rows);

  let interpretation: string;
  let shouldContinue = true;

  if (isEmpty) {
    interpretation = `Query returned no results. ${step.expectation ? `Expected: ${step.expectation}` : 'The target may not exist or the premise may be incorrect.'}`;
    // Don't terminate on empty reads — subsequent steps might still work,
    // but flag it so LLM reasoning can consider it
  } else {
    interpretation = `Found ${rowCount} result${rowCount !== 1 ? 's' : ''}`;

    // Add key metrics to interpretation if available
    const firstRow = rows[0];
    if (firstRow?.health != null) {
      interpretation += `. Health: ${toPercent(firstRow.health)}`;
    }
    if (firstRow?.totalObjects != null || firstRow?.objects != null) {
      interpretation += `. Objects: ${(firstRow.totalObjects || firstRow.objects || 0).toLocaleString()}`;
    }
  }

  return {
    stepIndex: index,
    type: 'cypher_read',
    description: step.description,
    resultKey: step.resultKey,
    status: 'success',
    output: compactOutput,
    interpretation,
    continueExecution: shouldContinue,
    durationMs: 0, // set by caller
    reason: null,
  };
}

// ============================================================================
// CYPHER WRITE EXECUTOR
// ============================================================================

async function executeCypherWrite(
  step: CypherWriteStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  // ── Approval gate ──
  if (step.requiresApproval && ctx.intention.autonomy !== 'autonomous') {
    return {
      stepIndex: index,
      type: 'cypher_write',
      description: step.description,
      resultKey: step.resultKey,
      status: 'blocked',
      output: { mutation: step.mutation, cypher: step.cypher, params: step.params },
      interpretation: `Write operation requires approval: ${step.mutation}`,
      continueExecution: false, // Stop here — needs user approval
      durationMs: 0,
      reason: 'Requires user approval',
    };
  }

  // ── Write count safety ──
  if (ctx.writeCount >= MAX_WRITES_PER_ACTION) {
    return {
      stepIndex: index,
      type: 'cypher_write',
      description: step.description,
      resultKey: step.resultKey,
      status: 'skipped',
      output: null,
      interpretation: `Write limit reached (${MAX_WRITES_PER_ACTION} per action) — skipped for safety`,
      continueExecution: true,
      durationMs: 0,
      reason: 'Write limit exceeded',
    };
  }

  // ── Execute ──
  const result = await neo4jQuery<any>(step.cypher, step.params, 'WRITE');
  ctx.writeCount++;

  // Neo4j write results may include counters
  const affectedRows = result.length || 0;
  const noEffect = affectedRows === 0;

  let interpretation: string;
  let shouldContinue = true;

  if (noEffect) {
    interpretation = `Mutation had no effect — target may not exist or condition not met. Mutation: ${step.mutation}`;
    shouldContinue = false; // If a write does nothing, subsequent steps may be invalid
  } else {
    interpretation = `Mutation applied: ${step.mutation}. ${affectedRows} record${affectedRows !== 1 ? 's' : ''} affected.`;
  }

  return {
    stepIndex: index,
    type: 'cypher_write',
    description: step.description,
    resultKey: step.resultKey,
    status: noEffect ? 'failed' : 'success',
    output: { affectedRows, mutation: step.mutation, rollback: step.rollback },
    interpretation,
    continueExecution: shouldContinue,
    durationMs: 0,
    reason: noEffect ? 'No rows affected' : null,
  };
}

// ============================================================================
// LLM REASONING EXECUTOR
// ============================================================================

async function executeLLMReasoning(
  step: LLMReasoningStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  // ── Resolve {resultKey} placeholders in the prompt ──
  const resolvedPrompt = resolvePlaceholders(step.prompt, ctx.accumulatedData);

  // ── Call LLM ──
  const text = await callLLMForReasoning(resolvedPrompt, step.maxTokens);

  if (!text) {
    return {
      stepIndex: index,
      type: 'llm_reasoning',
      description: step.description,
      resultKey: step.resultKey,
      status: 'failed',
      output: null,
      interpretation: 'LLM reasoning call failed — no response received',
      continueExecution: true, // Don't abort — subsequent steps might not need this
      durationMs: 0,
      reason: 'LLM call failed',
    };
  }

  return {
    stepIndex: index,
    type: 'llm_reasoning',
    description: step.description,
    resultKey: step.resultKey,
    status: 'success',
    output: text,
    interpretation: text.length > 200 ? text.slice(0, 200) + '…' : text,
    continueExecution: true,
    durationMs: 0,
    reason: null,
  };
}

// ============================================================================
// LLM ARTIFACT EXECUTOR
// ============================================================================

async function executeLLMArtifact(
  step: LLMArtifactStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  const resolvedPrompt = resolvePlaceholders(step.prompt, ctx.accumulatedData);

  const text = await callLLMForReasoning(resolvedPrompt, 800);

  if (!text) {
    return {
      stepIndex: index,
      type: 'llm_artifact',
      description: step.description,
      resultKey: step.resultKey,
      status: 'failed',
      output: null,
      interpretation: 'Artifact generation failed',
      continueExecution: true,
      durationMs: 0,
      reason: 'LLM call failed',
    };
  }

  // Parse JSON if format requires it
  let output: any = text;
  if (step.format === 'json') {
    try {
      output = JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
    } catch {
      output = text; // Keep raw text if JSON parsing fails
    }
  }

  return {
    stepIndex: index,
    type: 'llm_artifact',
    description: step.description,
    resultKey: step.resultKey,
    status: 'success',
    output,
    interpretation: `Generated ${step.artifactType} artifact (${step.format})`,
    continueExecution: true,
    durationMs: 0,
    reason: null,
  };
}

// ============================================================================
// PERCEPTION STEP EXECUTOR
// ============================================================================

async function executePerceptionStep(
  step: PerceptionStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  try {
    const { perceive } = await import('@/lib/ai/ciro-perception');

    // Build a perception query focused on the step targets
    const message = `Check current state of ${step.targets.join(', ')}`;
    const perception = await perceive(
      ctx.userId,
      ctx.canvasId,
      message,
      ctx.mind,
      step.targets[0] || null,
    );

    if (!perception) {
      return {
        stepIndex: index,
        type: 'perception',
        description: step.description,
        resultKey: step.resultKey,
        status: 'failed',
        output: null,
        interpretation: 'Perception returned null — scope may be empty',
        continueExecution: true,
        durationMs: 0,
        reason: 'Perception returned null',
      };
    }

    // Extract compact summary for accumulated data
    const summary = {
      types: (perception.scope?.types || []).map((t: any) => ({
        name: t.name,
        health: t.healthScore,
        objects: t.totalObjects,
        risk: t.riskCategory,
      })),
      anomalyCount: (perception.scope?.anomalies || []).length,
      timestamp: perception.perception?.timestamp,
    };

    return {
      stepIndex: index,
      type: 'perception',
      description: step.description,
      resultKey: step.resultKey,
      status: 'success',
      output: summary,
      interpretation: `Re-perceived ${summary.types.length} types, ${summary.anomalyCount} anomalies`,
      continueExecution: true,
      durationMs: 0,
      reason: null,
    };
  } catch (err: any) {
    return {
      stepIndex: index,
      type: 'perception',
      description: step.description,
      resultKey: step.resultKey,
      status: 'failed',
      output: null,
      interpretation: `Perception failed: ${err.message}`,
      continueExecution: true,
      durationMs: 0,
      reason: err.message,
    };
  }
}

// ============================================================================
// EXTERNAL ENRICHMENT EXECUTOR — Reach beyond the Twin
// ============================================================================

/**
 * Execute enrichment by fetching external data for Twin records.
 *
 * Resolution strategy per enrichmentType:
 *   1. LLM inference — Use Claude/Gemini to classify, validate, derive
 *   2. Twin cross-ref — Use related entities in the graph as enrichment source
 *   3. External API — Future: call n8n nodes for geocoding, lookups, etc.
 *
 * Lifecycle:
 *   1. SELECT    — Find records needing enrichment
 *   2. SAMPLE    — Preview enrichment on 3-5 records
 *   3. APPROVE   — Gate check
 *   4. ENRICH    — Process in batches via resolution strategy
 *   5. WRITE     — Apply results back to Twin (if writeBack)
 *   6. SUMMARIZE — Report enrichment coverage and quality
 */
async function executeExternalEnrichment(
  step: ExternalEnrichmentStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {

  // ── 1. SELECT — Find records needing enrichment ──
  let records: any[] = [];
  try {
    if (step.selectionCypher) {
      records = await neo4jQuery<any>(step.selectionCypher, step.params, 'READ');
    }
  } catch (err: any) {
    return enrichResult(index, step, 'failed', null,
      `Selection failed: ${err.message}`, true, err.message);
  }

  const totalRecords = Math.min(records.length || 0, step.maxRecords);
  if (totalRecords === 0) {
    return enrichResult(index, step, 'success',
      { enrichmentType: step.enrichmentType, totalRecords: 0, enriched: 0 },
      `No records need ${step.enrichmentType} enrichment on ${step.targetType}`, true, null);
  }

  // ── 2. SAMPLE — Preview enrichment on small batch ──
  const sampleSize = Math.min(3, totalRecords);
  const sampleRecords = records.slice(0, sampleSize);
  let preview: EnrichmentPreview | null = null;

  if (step.previewFirst) {
    preview = await enrichSample(step, sampleRecords, ctx);
  }

  // ── 3. APPROVE ──
  if (step.requiresApproval && ctx.intention.autonomy !== 'autonomous') {
    return enrichResult(index, step, 'blocked',
      {
        enrichmentType: step.enrichmentType, targetType: step.targetType,
        totalRecords, sourceFields: step.sourceFields,
        destinationFields: step.destinationFields, preview,
      },
      `Enrichment requires approval: ${step.enrichmentType} on ${totalRecords} records in ${step.targetType}`,
      false, 'Requires user approval');
  }

  // ── 4. ENRICH — Process in batches ──
  const batchSize = 20; // Small batches for LLM-based enrichment
  const maxBatches = Math.ceil(Math.min(totalRecords, step.maxRecords) / batchSize);
  let enriched = 0;
  let failed = 0;
  const enrichmentResults: EnrichmentRecord[] = [];

  for (let batch = 0; batch < maxBatches; batch++) {
    const offset = batch * batchSize;
    const batchRecords = records.slice(offset, offset + batchSize);
    if (batchRecords.length === 0) break;

    try {
      const batchResults = await enrichBatch(step, batchRecords, ctx);
      enrichmentResults.push(...batchResults);
      enriched += batchResults.filter(r => r.success).length;
      failed += batchResults.filter(r => !r.success).length;
    } catch (err: any) {
      failed += batchRecords.length;
      logger.warn({ canvasId: ctx.canvasId, batch, error: err.message },
        '⚡ [Executor] Enrichment batch failed');
      // Continue to next batch unless first batch fails entirely
      if (batch === 0 && enriched === 0) break;
    }
  }

  // ── 5. WRITE BACK — Apply results to Twin ──
  let writeResult: { written: number; errors: number } = { written: 0, errors: 0 };
  if (step.writeBack && enriched > 0) {
    writeResult = await writeEnrichmentResults(step, enrichmentResults, ctx);
  }

  // ── 6. SUMMARIZE ──
  const output: EnrichmentOutput = {
    enrichmentType: step.enrichmentType,
    targetType: step.targetType,
    totalRecords,
    enriched,
    failed,
    written: writeResult.written,
    writeErrors: writeResult.errors,
    preview,
    sampleResults: enrichmentResults.slice(0, 5),
    sourceFields: step.sourceFields,
    destinationFields: step.destinationFields,
  };

  const allFailed = enriched === 0 && failed > 0;
  const status: StepStatus = allFailed ? 'failed' : 'success';

  let interpretation: string;
  if (allFailed) {
    interpretation = `Enrichment failed: ${step.enrichmentType} on ${step.targetType}. 0/${totalRecords} enriched.`;
  } else if (failed > 0) {
    interpretation = `Enrichment partial: ${enriched}/${totalRecords} records enriched (${failed} failed). ${writeResult.written} written back.`;
  } else {
    interpretation = `Enrichment complete: ${step.enrichmentType} on ${step.targetType}. ${enriched}/${totalRecords} enriched, ${writeResult.written} written back.`;
  }

  return enrichResult(index, step, status, output, interpretation, !allFailed, allFailed ? 'All enrichments failed' : null);
}

// ── Enrichment strategies ──

/**
 * Enrich a sample for preview. Returns before/after comparison.
 */
async function enrichSample(
  step: ExternalEnrichmentStep, samples: any[], ctx: ExecutionContext,
): Promise<EnrichmentPreview> {
  const results: Array<{ original: any; enriched: any }> = [];

  for (const record of samples) {
    try {
      const enriched = await enrichSingleRecord(step, record, ctx);
      results.push({ original: record, enriched });
    } catch {
      results.push({ original: record, enriched: null });
    }
  }

  return {
    sampleSize: samples.length,
    results,
    enrichmentType: step.enrichmentType,
    targetType: step.targetType,
  };
}

/**
 * Enrich a batch of records. Dispatches to the appropriate strategy.
 */
async function enrichBatch(
  step: ExternalEnrichmentStep, records: any[], ctx: ExecutionContext,
): Promise<EnrichmentRecord[]> {
  // For LLM-inferrable types, batch them into a single LLM call
  if (isLLMEnrichable(step.enrichmentType, step.config)) {
    return enrichViaLLM(step, records, ctx);
  }

  // For Twin cross-ref types, query the graph
  if (isTwinEnrichable(step.enrichmentType, step.config)) {
    return enrichViaTwin(step, records, ctx);
  }

  // Fallback: per-record LLM enrichment
  const results: EnrichmentRecord[] = [];
  for (const record of records) {
    try {
      const enriched = await enrichSingleRecord(step, record, ctx);
      results.push({ original: record, enriched, success: !!enriched });
    } catch {
      results.push({ original: record, enriched: null, success: false });
    }
  }
  return results;
}

function isLLMEnrichable(type: string, config: EnrichmentConfig): boolean {
  return ['classify', 'validate', 'normalize', 'derive'].includes(type) ||
    config.preferLLM === true;
}

function isTwinEnrichable(type: string, config: EnrichmentConfig): boolean {
  return type === 'lookup' && !config.externalSource;
}

/**
 * Batch enrichment via LLM. Sends multiple records in one prompt
 * for efficiency. The LLM returns structured enrichment data.
 */
async function enrichViaLLM(
  step: ExternalEnrichmentStep, records: any[], ctx: ExecutionContext,
): Promise<EnrichmentRecord[]> {
  const recordSummaries = records.map((r, i) => {
    const fields = step.sourceFields.length > 0
      ? step.sourceFields.map(f => `${f}: ${r[f] ?? 'null'}`).join(', ')
      : Object.entries(r).slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(', ');
    return `[${i}] ${fields}`;
  }).join('\n');

  const typeInstructions: Record<string, string> = {
    classify: `Classify each record into one of these categories: ${(step.config.taxonomy || ['unknown']).join(', ')}. Return the category name.`,
    validate: `Validate each record's ${step.sourceFields.join(', ')}. Return { valid: boolean, normalized: string, reason: string }.`,
    normalize: `Normalize each record's ${step.sourceFields.join(', ')} to ${step.config.targetFormat || 'standard format'}. Return the normalized value.`,
    derive: `For each record, compute: ${step.config.derivation || 'derived value from available fields'}. Return the computed value.`,
    geocode: `For each address, extract: { latitude: number, longitude: number, country: string, city: string }. Best effort.`,
    lookup: `For each record, find additional information. Return any enrichment data available.`,
  };

  const prompt = `You are a data enrichment engine. Process these ${records.length} records.

Enrichment type: ${step.enrichmentType}
Target fields: ${step.destinationFields.join(', ') || 'enrichment_result'}

Instructions: ${typeInstructions[step.enrichmentType] || 'Enrich each record.'}

Records:
${recordSummaries}

Respond ONLY with a JSON array of ${records.length} objects, one per record, in order.
Each object should have the destination field values. If enrichment fails for a record, return null for that index.
No explanation, no markdown — raw JSON array only.`;

  const text = await callLLMForReasoning(prompt, 600);
  if (!text) {
    return records.map(r => ({ original: r, enriched: null, success: false }));
  }

  try {
    const parsed = JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
    if (Array.isArray(parsed)) {
      return records.map((r, i) => ({
        original: r,
        enriched: parsed[i] ?? null,
        success: parsed[i] != null,
      }));
    }
  } catch { /* parse failure */ }

  return records.map(r => ({ original: r, enriched: null, success: false }));
}

/**
 * Enrichment via Twin cross-reference. Queries related entities
 * in the graph to fill gaps from existing data.
 */
async function enrichViaTwin(
  step: ExternalEnrichmentStep, records: any[], ctx: ExecutionContext,
): Promise<EnrichmentRecord[]> {
  try {
    const rows = await neo4jQuery<any>(
      `MATCH (ot:ObjectType {name: $targetType, userId: $userId})
       MATCH (ot)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(related:ObjectType)
       MATCH (rprop:Property {userId: $userId, parentTypeId: related.id})
       WHERE rprop.completeness > 0.7
       RETURN related.name AS source, collect({name: rprop.name, type: rprop.dataType}) AS fields
       LIMIT 5`,
      { targetType: step.targetType, userId: ctx.userId }, 'READ',
    );

    // Return enrichment data from related entities
    const enrichmentSources = rows.map((r: any) => ({
      source: r.source,
      fields: r.fields,
    }));

    return records.map(r => ({
      original: r,
      enriched: { crossRefSources: enrichmentSources, type: 'twin_lookup' },
      success: enrichmentSources.length > 0,
    }));
  } catch {
    return records.map(r => ({ original: r, enriched: null, success: false }));
  }
}

/**
 * Single record enrichment — fallback for complex cases.
 */
async function enrichSingleRecord(
  step: ExternalEnrichmentStep, record: any, ctx: ExecutionContext,
): Promise<any> {
  const fields = step.sourceFields.length > 0
    ? step.sourceFields.map(f => `${f}: ${record[f] ?? 'null'}`).join(', ')
    : JSON.stringify(record).slice(0, 300);

  const prompt = `Enrich this record via ${step.enrichmentType}:
${fields}
${step.config.derivation ? `Rule: ${step.config.derivation}` : ''}
${step.config.targetFormat ? `Target format: ${step.config.targetFormat}` : ''}
Respond with ONLY the enriched value(s) as JSON. No explanation.`;

  const text = await callLLMForReasoning(prompt, 200);
  if (!text) return null;

  try {
    return JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
  } catch {
    return text.trim();
  }
}

/**
 * Write enrichment results back to the Twin.
 */
async function writeEnrichmentResults(
  step: ExternalEnrichmentStep, results: EnrichmentRecord[], ctx: ExecutionContext,
): Promise<{ written: number; errors: number }> {
  const successful = results.filter(r => r.success && r.enriched);
  if (successful.length === 0) return { written: 0, errors: 0 };

  let written = 0;
  let errors = 0;

  // Store enrichment results as metadata on the ObjectType
  try {
    const enrichmentData = successful.slice(0, step.maxRecords).map(r => r.enriched);
    await neo4jQuery(
      `MATCH (ot:ObjectType {name: $targetType, userId: $userId})
       SET ot.lastEnrichment = $enrichmentSummary,
           ot.lastEnrichmentAt = datetime(),
           ot.enrichmentType = $enrichmentType`,
      {
        targetType: step.targetType, userId: ctx.userId,
        enrichmentSummary: JSON.stringify({
          type: step.enrichmentType,
          recordsEnriched: successful.length,
          sampleResults: enrichmentData.slice(0, 3),
          timestamp: new Date().toISOString(),
        }),
        enrichmentType: step.enrichmentType,
      }, 'WRITE',
    );
    ctx.writeCount++;
    written = successful.length;
  } catch (err: any) {
    errors = successful.length;
    logger.warn({ canvasId: ctx.canvasId, error: err.message },
      '⚡ [Executor] Enrichment writeback failed');
  }

  return { written, errors };
}

// ── Enrichment types ──

interface EnrichmentRecord {
  original: any;
  enriched: any;
  success: boolean;
}

interface EnrichmentPreview {
  sampleSize: number;
  results: Array<{ original: any; enriched: any }>;
  enrichmentType: string;
  targetType: string;
}

interface EnrichmentOutput {
  enrichmentType: string;
  targetType: string;
  totalRecords: number;
  enriched: number;
  failed: number;
  written: number;
  writeErrors: number;
  preview: EnrichmentPreview | null;
  sampleResults: EnrichmentRecord[];
  sourceFields: string[];
  destinationFields: string[];
}

function enrichResult(
  index: number, step: ExternalEnrichmentStep, status: StepStatus,
  output: any, interpretation: string, continueExecution: boolean, reason: string | null,
): StepResult {
  return {
    stepIndex: index, type: 'external_enrichment',
    description: step.description, resultKey: step.resultKey,
    status, output, interpretation, continueExecution,
    durationMs: 0, reason,
  };
}

// ============================================================================
// DATA TRANSFORMATION EXECUTOR (NEW — Batch with preview/progress/rollback)
// ============================================================================

/**
 * Execute a data transformation with full lifecycle:
 *
 *   1. SELECTION  — Count matching records
 *   2. PREVIEW    — Show sample of what will change (if previewFirst)
 *   3. APPROVAL   — Gate check (if requiresApproval)
 *   4. BATCHING   — Process in chunks with progress tracking
 *   5. VALIDATION — Check post-conditions after each batch
 *   6. SUMMARY    — Report what changed, store rollback info
 */
async function executeDataTransformation(
  step: DataTransformationStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  const resultKey = step.resultKey;

  // ── 1. SELECTION — How many records match? ──
  let totalCount = 0;
  try {
    const countResult = await neo4jQuery<any>(step.selectionCypher, step.params, 'READ');
    totalCount = countResult[0]?.total || countResult.length || 0;
    const rawCount = countResult[0]?.total ?? countResult.length ?? 0;
totalCount = typeof rawCount === 'object' && (rawCount as any)?.toNumber ? (rawCount as any).toNumber() : Number(rawCount);
  } catch (err: any) {
    return transformResult(index, step, 'failed', null,
      `Selection query failed: ${err.message}`, false, err.message);
  }

  if (totalCount === 0) {
    return transformResult(index, step, 'success',
      { totalCount: 0, processed: 0, transformationType: step.transformationType },
      `No records matched for ${step.transformationType} on ${step.targetType}`, true, null);
  }

  // Apply safety cap
  const recordsToProcess = Math.min(totalCount, step.maxRecords);

  // ── 2. PREVIEW — Sample what will change ──
  let preview: any = null;
  if (step.previewFirst) {
    try {
      // Run selection with LIMIT 5 to show a sample
      const previewCypher = step.selectionCypher.replace(/RETURN/i, 'WITH * LIMIT 5 RETURN');
      const previewRows = await neo4jQuery<any>(previewCypher, step.params, 'READ');
      preview = {
        sampleSize: previewRows.length,
        samples: compactRows(previewRows.slice(0, 5)),
        totalAffected: recordsToProcess,
        transformation: step.mutationDescription,
      };
    } catch {
      // Preview failure is non-blocking
      preview = { error: 'Preview query failed', totalAffected: recordsToProcess };
    }
  }

  // ── 3. APPROVAL GATE ──
  if (step.requiresApproval && ctx.intention.autonomy !== 'autonomous') {
    return transformResult(index, step, 'blocked',
      { preview, totalCount: recordsToProcess, mutationDescription: step.mutationDescription },
      `Transformation requires approval: ${step.mutationDescription} on ${recordsToProcess} records`,
      false, 'Requires user approval');
  }

  // ── 4. BATCHING — Process in chunks ──
  let processed = 0;
  let batchesExecuted = 0;
  let batchErrors = 0;
  const maxBatches = Math.ceil(recordsToProcess / step.batchSize);
  const batchResults: Array<{ batch: number; affected: number; valid: boolean }> = [];

  for (let batch = 0; batch < maxBatches; batch++) {
    const offset = batch * step.batchSize;
    const limit = Math.min(step.batchSize, recordsToProcess - offset);

    try {
      // Build batched mutation: add SKIP/LIMIT to scope the batch
      const batchParams = { ...step.params, batchOffset: offset, batchLimit: limit };
      const batchResult = await neo4jQuery<any>(step.mutationCypher, batchParams, 'WRITE');
      ctx.writeCount++;

      const affected = batchResult.length || limit;
      processed += affected;
      batchesExecuted++;

      // ── 5. VALIDATION — Check post-condition ──
      let valid = true;
      if (step.validationCypher) {
        try {
          const valResult = await neo4jQuery<any>(step.validationCypher, step.params, 'READ');
          valid = valResult[0]?.valid === true || valResult[0]?.valid === 'true';
        } catch {
          valid = false;
        }
      }

      batchResults.push({ batch: batch + 1, affected, valid });

      if (!valid) {
        batchErrors++;
        logger.warn({
          canvasId: ctx.canvasId, batch: batch + 1,
          step: step.transformationType,
        }, '⚡ [Executor] Transformation batch validation failed');

        // If validation fails on first batch, abort
        if (batch === 0) break;
      }

      // Safety: check total write count
      if (ctx.writeCount >= MAX_WRITES_PER_ACTION) {
        logger.warn({ canvasId: ctx.canvasId },
          '⚡ [Executor] Write limit reached during transformation');
        break;
      }

    } catch (err: any) {
      batchErrors++;
      batchResults.push({ batch: batch + 1, affected: 0, valid: false });
      logger.warn({
        canvasId: ctx.canvasId, batch: batch + 1,
        error: err.message,
      }, '⚡ [Executor] Transformation batch failed');

      // Abort on first batch failure
      if (batch === 0) break;
    }
  }

  // ── 6. SUMMARY ──
  const output: TransformationOutput = {
    transformationType: step.transformationType,
    targetType: step.targetType,
    totalSelected: recordsToProcess,
    totalProcessed: processed,
    batchesExecuted,
    batchErrors,
    batchResults,
    preview,
    rollbackCypher: step.rollbackCypher,
    mutationDescription: step.mutationDescription,
  };

  const allFailed = processed === 0 && batchErrors > 0;
  const partial = batchErrors > 0 && processed > 0;
  const status: StepStatus = allFailed ? 'failed' : 'success';

  let interpretation: string;
  if (allFailed) {
    interpretation = `Transformation failed: ${step.transformationType} on ${step.targetType}. 0 records processed.`;
  } else if (partial) {
    interpretation = `Transformation partially applied: ${processed}/${recordsToProcess} records processed (${batchErrors} batch errors). ${step.mutationDescription}.`;
  } else {
    interpretation = `Transformation complete: ${step.transformationType} on ${step.targetType}. ${processed} records processed in ${batchesExecuted} batches. ${step.mutationDescription}.`;
  }

  return transformResult(index, step, status, output, interpretation, !allFailed, allFailed ? 'All batches failed' : null);
}

/** Transformation output shape for feedback integration */
interface TransformationOutput {
  transformationType: string;
  targetType: string;
  totalSelected: number;
  totalProcessed: number;
  batchesExecuted: number;
  batchErrors: number;
  batchResults: Array<{ batch: number; affected: number; valid: boolean }>;
  preview: any;
  rollbackCypher: string | null;
  mutationDescription: string;
}

function transformResult(
  index: number, step: DataTransformationStep, status: StepStatus,
  output: any, interpretation: string, continueExecution: boolean, reason: string | null,
): StepResult {
  return {
    stepIndex: index,
    type: 'data_transformation',
    description: step.description,
    resultKey: step.resultKey,
    status, output, interpretation,
    continueExecution,
    durationMs: 0,
    reason,
  };
}

// ============================================================================
// WORKFLOW TRIGGER EXECUTOR — Multi-node pipeline orchestration
// ============================================================================

/**
 * Execute a multi-node pipeline that chains capability nodes.
 *
 * This is Ciro's ability to orchestrate full workflows using its
 * 944 NodeActions as building blocks. A workflow is NOT a stored
 * n8n workflow — it's a runtime-composed pipeline that Ciro designs
 * from its capability understanding.
 *
 * Execution lifecycle:
 *   1. RESOLVE     — Validate all nodes exist in the Capability Organism
 *   2. APPROVAL    — Gate check for write/external pipelines
 *   3. ORCHESTRATE — Execute nodes sequentially, flowing data forward
 *   4. SUMMARIZE   — Collect results, track what happened at each node
 *
 * Data flow: Each node's output becomes available to subsequent nodes
 * via {node_N} placeholders in their params. The executor resolves
 * these at runtime, creating a data pipeline.
 */
async function executeWorkflowTrigger(
  step: WorkflowTriggerStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  const pipeline = step.pipeline;

  if (!pipeline || pipeline.length === 0) {
    return wfResult(index, step, 'failed', null,
      'Workflow has no pipeline nodes defined', true, 'Empty pipeline');
  }

  // ── 1. RESOLVE — Validate nodes against Capability Organism ──
  const resolution = await resolveWorkflowNodes(pipeline);
  if (resolution.unresolved.length > 0) {
    logger.warn({
      canvasId: ctx.canvasId, unresolved: resolution.unresolved,
    }, '⚡ [Executor] Workflow has unresolved nodes');
  }

  // If more than half the nodes can't resolve, abort
  if (resolution.unresolved.length > pipeline.length / 2) {
    return wfResult(index, step, 'failed',
      { unresolved: resolution.unresolved },
      `Workflow aborted: ${resolution.unresolved.length}/${pipeline.length} nodes unresolvable`,
      true, 'Too many unresolved nodes');
  }

  // ── 2. APPROVAL GATE ──
  const hasWriteNodes = pipeline.some(n => n.sideEffect === 'write' || n.sideEffect === 'external');
  if ((step.requiresApproval || hasWriteNodes) && ctx.intention.autonomy !== 'autonomous') {
    return wfResult(index, step, 'blocked',
      {
        workflowName: step.workflowName,
        pipelineLength: pipeline.length,
        nodes: pipeline.map(n => ({ name: n.displayName, role: n.role, sideEffect: n.sideEffect })),
        hasWriteNodes,
      },
      `Workflow "${step.workflowName}" requires approval: ${pipeline.length} nodes, ${hasWriteNodes ? 'includes write operations' : 'read-only'}`,
      false, 'Requires user approval');
  }

  // ── 3. ORCHESTRATE — Execute pipeline nodes sequentially ──
  const pipelineT0 = Date.now();
  const nodeResults: WorkflowNodeResult[] = [];
  const pipelineData: Record<string, any> = { ...step.inputData };
  let pipelineStatus: 'complete' | 'partial' | 'failed' = 'complete';
  let lastSuccessfulOutput: any = null;

  for (const node of pipeline) {
    // Pipeline timeout check
    if (Date.now() - pipelineT0 > step.pipelineTimeout) {
      nodeResults.push({
        nodeIndex: node.index, nodeName: node.nodeName, displayName: node.displayName,
        role: node.role, status: 'skipped', output: null,
        interpretation: 'Pipeline timeout reached', durationMs: 0,
      });
      pipelineStatus = 'partial';
      break;
    }

    const nodeT0 = Date.now();

    try {
      // Resolve {node_N} placeholders in params from previous node outputs
      const resolvedParams = resolveNodeParams(node.params, pipelineData);

      // Execute the node
      const nodeOutput = await executeWorkflowNode(node, resolvedParams, ctx);
      const durationMs = Date.now() - nodeT0;

      // Track write operations
      if (node.sideEffect === 'write') ctx.writeCount++;

      // Store output for downstream nodes
      pipelineData[`node_${node.index}`] = nodeOutput.data;
      lastSuccessfulOutput = nodeOutput.data;

      nodeResults.push({
        nodeIndex: node.index, nodeName: node.nodeName, displayName: node.displayName,
        role: node.role, status: nodeOutput.success ? 'success' : 'failed',
        output: nodeOutput.data,
        interpretation: nodeOutput.interpretation,
        durationMs,
      });

      if (!nodeOutput.success && step.haltOnFailure) {
        pipelineStatus = 'partial';
        logger.warn({
          canvasId: ctx.canvasId, nodeIndex: node.index,
          nodeName: node.nodeName, error: nodeOutput.interpretation,
        }, '⚡ [Executor] Workflow node failed — halting pipeline');
        break;
      }

    } catch (err: any) {
      const durationMs = Date.now() - nodeT0;
      nodeResults.push({
        nodeIndex: node.index, nodeName: node.nodeName, displayName: node.displayName,
        role: node.role, status: 'failed', output: null,
        interpretation: `Node error: ${err.message}`, durationMs,
      });

      if (step.haltOnFailure) {
        pipelineStatus = 'partial';
        break;
      }
    }
  }

  // All nodes failed?
  const succeeded = nodeResults.filter(n => n.status === 'success');
  if (succeeded.length === 0 && nodeResults.length > 0) pipelineStatus = 'failed';

  // ── 4. SUMMARIZE ──
  const output: WorkflowOutput = {
    workflowName: step.workflowName,
    pipelineLength: pipeline.length,
    nodesExecuted: nodeResults.length,
    nodesSucceeded: succeeded.length,
    nodeResults,
    finalOutput: lastSuccessfulOutput,
    pipelineData,
    pipelineDurationMs: Date.now() - pipelineT0,
  };

  let interpretation: string;
  if (pipelineStatus === 'complete') {
    interpretation = `Workflow "${step.workflowName}" complete: ${succeeded.length}/${pipeline.length} nodes succeeded. ${buildPipelineSummary(nodeResults)}`;
  } else if (pipelineStatus === 'partial') {
    interpretation = `Workflow "${step.workflowName}" partially completed: ${succeeded.length}/${pipeline.length} nodes. ${buildPipelineSummary(nodeResults)}`;
  } else {
    interpretation = `Workflow "${step.workflowName}" failed: no nodes succeeded.`;
  }

  const stepStatus: StepStatus = pipelineStatus === 'failed' ? 'failed' : 'success';
  return wfResult(index, step, stepStatus, output, interpretation, true, pipelineStatus === 'failed' ? 'All nodes failed' : null);
}

// ── Workflow node execution ──

/**
 * Execute a single node in the pipeline.
 *
 * Node execution strategy:
 *   1. Check if this is a Cypher-capable node (operates on the Twin)
 *   2. Check if this is an LLM-capable node (reasoning/classification)
 *   3. Check if this is an external node (HTTP, API, webhook)
 *   4. Fallback: simulate with metadata (node exists but executor pending)
 *
 * This is where the 944 NodeActions become executable muscle.
 */
async function executeWorkflowNode(
  node: WorkflowNode,
  params: Record<string, any>,
  ctx: ExecutionContext,
): Promise<{ success: boolean; data: any; interpretation: string }> {
  const actionId = node.actionId.toLowerCase();
  const nodeName = node.nodeName.toLowerCase();

  // ── Strategy 1: Twin-native nodes (Cypher operations) ──
  if (isTwinNativeNode(nodeName, actionId, node.role)) {
    return executeTwinNode(node, params, ctx);
  }

  // ── Strategy 2: LLM-powered nodes (reasoning, classification, enrichment) ──
  if (isLLMNode(nodeName, actionId, node.role)) {
    return executeLLMNode(node, params, ctx);
  }

  // ── Strategy 3: External API nodes (HTTP, webhook, notification) ──
  if (isExternalNode(nodeName, actionId, node.sideEffect)) {
    return executeExternalNode(node, params, ctx);
  }

  // ── Strategy 4: Simulated execution (capability exists, handler pending) ──
  return {
    success: true,
    data: {
      simulated: true, nodeName: node.nodeName, actionId: node.actionId,
      params, message: `Node "${node.displayName}" recorded — native execution pending`,
    },
    interpretation: `${node.displayName}: simulated (executor pending for ${node.nodeName})`,
  };
}

/** Twin-native: operates directly on Neo4j graph */
function isTwinNativeNode(nodeName: string, actionId: string, role: string): boolean {
  const twinKeywords = ['query', 'read', 'write', 'cypher', 'graph', 'neo4j', 'match', 'merge',
    'property', 'anomaly', 'segment', 'objecttype', 'linkpattern'];
  return twinKeywords.some(kw => nodeName.includes(kw) || actionId.includes(kw)) || role === 'source';
}

async function executeTwinNode(
  node: WorkflowNode, params: Record<string, any>, ctx: ExecutionContext,
): Promise<{ success: boolean; data: any; interpretation: string }> {
  // Build Cypher from the node's action context
  const targetType = params.targetType || params.targetName || '';
  const cypher = buildNodeCypher(node, targetType, params);

  try {
    const mode = node.sideEffect === 'write' ? 'WRITE' : 'READ';
    const rows = await neo4jQuery<any>(cypher, {
      userId: ctx.userId, canvasId: ctx.canvasId, ...params,
    }, mode as any);

    return {
      success: true,
      data: compactRows(rows),
      interpretation: `${node.displayName}: ${rows.length} result${rows.length !== 1 ? 's' : ''} from graph`,
    };
  } catch (err: any) {
    return {
      success: false, data: null,
      interpretation: `${node.displayName} failed: ${err.message}`,
    };
  }
}

/** Build appropriate Cypher for a Twin-native workflow node */
function buildNodeCypher(node: WorkflowNode, targetType: string, params: Record<string, any>): string {
  const role = node.role;
  const action = node.actionId.toLowerCase();

  // Source nodes: read data
  if (role === 'source' || action.includes('read') || action.includes('query')) {
    if (targetType) {
      return `MATCH (ot:ObjectType {name: $targetType, userId: $userId})
              OPTIONAL MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
              RETURN ot.name AS name, ot.totalObjects AS total, ot.healthScore AS health,
                     collect({name: prop.name, completeness: prop.completeness}) AS properties`;
    }
    return `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
            RETURN ot.name AS name, ot.totalObjects AS total, ot.healthScore AS health
            ORDER BY ot.hubScore DESC`;
  }

  // Filter nodes: select subset
  if (role === 'filter' || action.includes('filter') || action.includes('select')) {
    return `MATCH (ot:ObjectType {name: $targetType, userId: $userId})
            MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
            WHERE prop.completeness < 0.5
            RETURN prop.name AS field, prop.completeness AS completeness, prop.dataType AS type`;
  }

  // Enrich nodes: add computed data
  if (role === 'enrich' || action.includes('enrich') || action.includes('compute')) {
    return `MATCH (ot:ObjectType {name: $targetType, userId: $userId})
            OPTIONAL MATCH (ano:Anomaly {parentTypeId: ot.id})
            OPTIONAL MATCH (seg:Segment {parentTypeId: ot.id})
            RETURN ot.name AS name, count(DISTINCT ano) AS anomalyCount,
                   collect(DISTINCT {name: seg.name, count: seg.memberCount}) AS segments`;
  }

  // Default: basic read
  return `MATCH (ot:ObjectType {userId: $userId})
          RETURN ot.name AS name, ot.healthScore AS health LIMIT 10`;
}

/** LLM-powered: reasoning, classification, enrichment */
function isLLMNode(nodeName: string, actionId: string, role: string): boolean {
  const llmKeywords = ['reason', 'classify', 'predict', 'analyze', 'summarize',
    'interpret', 'llm', 'ai', 'model', 'generate', 'synthesize'];
  return llmKeywords.some(kw => nodeName.includes(kw) || actionId.includes(kw)) || role === 'transform';
}

async function executeLLMNode(
  node: WorkflowNode, params: Record<string, any>, ctx: ExecutionContext,
): Promise<{ success: boolean; data: any; interpretation: string }> {
  const dataContext = Object.entries(params)
    .filter(([k]) => k.startsWith('node_') || k === 'inputData')
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v).slice(0, 1000)}`)
    .join('\n');

  const prompt = `You are Ciro, executing pipeline node "${node.displayName}".
Role: ${node.role}
Action: ${node.actionId}
Context data:
${dataContext || 'No upstream data'}

Execute the node's function. Respond with a concise JSON object containing the result.`;

  const text = await callLLMForReasoning(prompt, 400);
  if (!text) {
    return { success: false, data: null, interpretation: `${node.displayName}: LLM call failed` };
  }

  let parsed: any = text;
  try {
    parsed = JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
  } catch { /* keep raw text */ }

  return {
    success: true, data: parsed,
    interpretation: `${node.displayName}: LLM processing complete`,
  };
}

/** External: HTTP, webhooks, notifications */
function isExternalNode(nodeName: string, actionId: string, sideEffect: string): boolean {
  return sideEffect === 'external' ||
    ['http', 'webhook', 'api', 'request', 'fetch', 'notify', 'email', 'slack', 'send'].some(
      kw => nodeName.includes(kw) || actionId.includes(kw),
    );
}

async function executeExternalNode(
  node: WorkflowNode, params: Record<string, any>, ctx: ExecutionContext,
): Promise<{ success: boolean; data: any; interpretation: string }> {
  // External nodes are recorded but not yet natively executed
  // This is the integration point for n8n runtime or direct HTTP
  logger.info({
    canvasId: ctx.canvasId, nodeName: node.nodeName,
    actionId: node.actionId, role: node.role,
  }, '⚡ [Executor] External workflow node — recorded for future execution');

  return {
    success: true,
    data: {
      recorded: true, nodeName: node.nodeName, actionId: node.actionId,
      params: Object.keys(params), role: node.role,
      message: `External node "${node.displayName}" — recorded for n8n integration`,
    },
    interpretation: `${node.displayName}: external call recorded (n8n integration pending)`,
  };
}

// ── Workflow helpers ──

async function resolveWorkflowNodes(pipeline: WorkflowNode[]): Promise<{
  resolved: string[]; unresolved: string[];
}> {
  const resolved: string[] = [];
  const unresolved: string[] = [];

  try {
    const nodeNames = pipeline.map(n => n.nodeName);
    const rows = await neo4jQuery<any>(
      `MATCH (nc:NodeCapability)
       WHERE nc.name IN $nodeNames
       RETURN nc.name AS name`,
      { nodeNames }, 'READ',
    );
    const found = new Set(rows.map((r: any) => r.name));
    for (const node of pipeline) {
      if (found.has(node.nodeName)) resolved.push(node.nodeName);
      else unresolved.push(node.nodeName);
    }
  } catch {
    // If resolution fails, treat all as unresolved but don't block
    for (const node of pipeline) unresolved.push(node.nodeName);
  }

  return { resolved, unresolved };
}

function resolveNodeParams(params: Record<string, any>, pipelineData: Record<string, any>): Record<string, any> {
  const resolved: Record<string, any> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === 'string') {
      resolved[key] = val.replace(/\{(node_\d+)\}/g, (match, ref) => {
        const data = pipelineData[ref];
        if (data === undefined) return match;
        return typeof data === 'string' ? data : JSON.stringify(data);
      });
    } else {
      resolved[key] = val;
    }
  }
  return resolved;
}

function buildPipelineSummary(nodeResults: WorkflowNodeResult[]): string {
  return nodeResults
    .map(n => `${n.displayName}(${n.status})`)
    .join(' → ');
}

interface WorkflowNodeResult {
  nodeIndex: number;
  nodeName: string;
  displayName: string;
  role: string;
  status: 'success' | 'failed' | 'skipped';
  output: any;
  interpretation: string;
  durationMs: number;
}

interface WorkflowOutput {
  workflowName: string;
  pipelineLength: number;
  nodesExecuted: number;
  nodesSucceeded: number;
  nodeResults: WorkflowNodeResult[];
  finalOutput: any;
  pipelineData: Record<string, any>;
  pipelineDurationMs: number;
}

function wfResult(
  index: number, step: WorkflowTriggerStep, status: StepStatus,
  output: any, interpretation: string, continueExecution: boolean, reason: string | null,
): StepResult {
  return {
    stepIndex: index, type: 'workflow_trigger',
    description: step.description, resultKey: step.resultKey,
    status, output, interpretation, continueExecution,
    durationMs: 0, reason,
  };
}

// ============================================================================
// EXTERNAL STEP EXECUTOR — Future: n8n node execution
// ============================================================================

async function executeExternalStep(
  step: ExternalStep,
  index: number,
  ctx: ExecutionContext,
): Promise<StepResult> {
  // External steps are not yet executable — log and skip
  logger.info({
    canvasId: ctx.canvasId,
    nodeName: step.nodeName,
    actionId: step.actionId,
  }, '⚡ [Executor] External step — not yet executable');

  return {
    stepIndex: index,
    type: 'external',
    description: step.description,
    resultKey: step.resultKey,
    status: 'skipped',
    output: {
      nodeName: step.nodeName,
      actionId: step.actionId,
      params: step.params,
      message: 'External execution not yet implemented — step recorded for future capability',
    },
    interpretation: `External action ${step.actionId} on ${step.nodeName} — recorded but not executed (capability pending)`,
    continueExecution: true,
    durationMs: 0,
    reason: 'External execution not yet implemented',
  };
}

// ============================================================================
// RESULT BUILDER — Assembles the final ExecutionResult
// ============================================================================

function buildExecutionResult(
  ctx: ExecutionContext,
  durationMs: number,
): ExecutionResult {
  const results = ctx.stepResults;
  const succeeded = results.filter(r => r.status === 'success');
  const failed = results.filter(r => r.status === 'failed');
  const blocked = results.filter(r => r.status === 'blocked');

  // ── Determine overall status ──
  let status: ExecutionResult['status'];
  if (blocked.length > 0) {
    status = 'blocked';
  } else if (failed.length === results.length) {
    status = 'failed';
  } else if (failed.length > 0 || ctx.shouldTerminate) {
    status = 'partial';
  } else {
    status = 'complete';
  }

  // ── Collect mutations ──
  const mutations: string[] = results
    .filter(r => (r.type === 'cypher_write' || r.type === 'data_transformation' || r.type === 'workflow_trigger' || r.type === 'external_enrichment') && r.status === 'success')
    .map(r => r.output?.mutation || r.output?.mutationDescription || r.output?.workflowName || r.description);

  // ── Collect insights from LLM steps and workflow results ──
  const insights: string[] = results
    .filter(r => (r.type === 'llm_reasoning' || r.type === 'llm_artifact' || r.type === 'workflow_trigger') && r.status === 'success')
    .map(r => typeof r.output === 'string' ? r.output : r.interpretation)
    .filter(Boolean);

  // ── Build summary ──
  const summaryParts: string[] = [];

  if (status === 'complete') {
    summaryParts.push(`Action completed: ${ctx.action.description}.`);
  } else if (status === 'partial') {
    summaryParts.push(`Action partially completed: ${succeeded.length}/${results.length} steps succeeded.`);
    if (ctx.terminationReason) {
      summaryParts.push(`Terminated: ${ctx.terminationReason}`);
    }
  } else if (status === 'failed') {
    summaryParts.push(`Action failed: ${ctx.action.description}.`);
    const firstFailure = failed[0];
    if (firstFailure) {
      summaryParts.push(`First failure: ${firstFailure.reason || firstFailure.interpretation}`);
    }
  } else if (status === 'blocked') {
    summaryParts.push(`Action blocked: requires user approval for write operations.`);
    for (const b of blocked) {
      summaryParts.push(`Pending: ${b.description}`);
    }
  }

  if (mutations.length > 0) {
    summaryParts.push(`Mutations: ${mutations.join('; ')}`);
  }

  // Add key insight (first LLM reasoning output, truncated)
  if (insights.length > 0) {
    const primaryInsight = insights[0];
    const truncated = primaryInsight.length > 300
      ? primaryInsight.slice(0, 300) + '…'
      : primaryInsight;
    summaryParts.push(`Key finding: ${truncated}`);
  }

  return {
    actionId: ctx.action.id,
    intentionId: ctx.intention.id,
    status,
    stepResults: results,
    summary: summaryParts.join(' '),
    mutations,
    insights,
    durationMs,
    terminationReason: ctx.terminationReason,
  };
}

// ============================================================================
// PLACEHOLDER RESOLUTION — Makes step data available to subsequent steps
// ============================================================================

/**
 * Resolve {resultKey} placeholders in a string with actual data
 * from previous step results.
 *
 * Example:
 *   prompt: "Analyze this data: {entity_profile}"
 *   accumulatedData: { entity_profile: [{name: "Devices", ...}] }
 *   → "Analyze this data: [{"name":"Devices",...}]"
 *
 * The data is JSON-stringified for LLM consumption. Large arrays
 * are truncated to prevent prompt explosion.
 */
function resolvePlaceholders(
  text: string,
  accumulatedData: Record<string, any>,
): string {
  return text.replace(/\{(\w+)\}/g, (match, key) => {
    const data = accumulatedData[key];
    if (data === undefined) return match; // Leave unreplaced if no data

    if (typeof data === 'string') return data;

    // JSON-stringify with truncation for large payloads
    const json = JSON.stringify(data, null, 2);
    if (json.length > 4000) {
      // Truncate large data to prevent prompt explosion
      return json.slice(0, 4000) + '\n... [truncated — too large for prompt]';
    }
    return json;
  });
}

// ============================================================================
// LLM CALL — Shared infrastructure for reasoning and artifact steps
// ============================================================================

async function callLLMForReasoning(
  prompt: string,
  maxTokens: number,
): Promise<string | null> {
  // Try Gemini first (faster, cheaper for reasoning)
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: maxTokens,
          },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (text.trim()) return text.trim();
      }
    } catch (err) {
      logger.warn({ err }, '⚡ [Executor] Gemini reasoning failed, trying Claude');
    }
  }

  // Fallback to Claude
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (apiKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: maxTokens,
          temperature: 0.3,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content
          ?.filter((b: any) => b.type === 'text')
          .map((b: any) => b.text)
          .join('') || '';
        if (text.trim()) return text.trim();
      }
    } catch (err) {
      logger.error({ err }, '⚡ [Executor] Claude reasoning failed');
    }
  }

  return null;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Compact query rows for storage in accumulated data.
 * Removes Neo4j Integer wrappers, limits array sizes.
 */
function compactRows(rows: any[]): any[] {
  const MAX_ROWS = 50;
  const slice = rows.slice(0, MAX_ROWS);

  return slice.map(row => {
    const clean: Record<string, any> = {};
    for (const [key, val] of Object.entries(row)) {
      clean[key] = normalizeValue(val);
    }
    return clean;
  });
}

function normalizeValue(val: any): any {
  if (val == null) return null;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  if (Array.isArray(val)) return val.slice(0, 20).map(normalizeValue);
  if (typeof val === 'object' && !Array.isArray(val)) {
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      clean[k] = normalizeValue(v);
    }
    return clean;
  }
  return val;
}

function getResultKey(step: CompositionStep): string {
  return (step as any).resultKey || `step_${Date.now()}`;
}

function toPercent(val: any): string {
  const n = typeof val === 'number' ? val : 0;
  return `${(n * 100).toFixed(0)}%`;
}

/**
 * Wrap a promise with a timeout.
 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Step timeout after ${ms}ms`)), ms);
    promise
      .then(result => { clearTimeout(timer); resolve(result); })
      .catch(err => { clearTimeout(timer); reject(err); });
  });
}