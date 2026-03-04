// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-composer.ts — Action Composition v2.0 (Metabolism)
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   The hands of Ciro. Given an intention (what Ciro wants to do),
//   this module designs a concrete intervention — a sequence of
//   typed steps executable against the twin, an LLM, or both.
//
// v2.0 CHANGES (EMERGENT METABOLISM):
//   The composition flow is fundamentally restructured:
//
//   OLD: template → emergent → action
//   NEW: learned pattern → emergent (enriched) → seed template → action
//
//   1. LEARNED PATTERN COMPOSITION (memory-first, ~0ms)
//      findBestPattern() searches mind.capabilitySemantics for a
//      pattern that matches this intention's category + context.
//      If found, adaptPattern() materializes it with real entities,
//      real Cypher, real parameters. This is Ciro using its own
//      experience — not a hardcoded template.
//
//   2. ENRICHED EMERGENT COMPOSITION (LLM-designed, <2s)
//      When no learned pattern matches. The LLM now receives:
//      - Recent action memory with outcomes
//      - Technique effectiveness for this context
//      - Active blind spots to avoid
//      The LLM composes with the benefit of Ciro's lived experience.
//
//   3. SEED TEMPLATES (last resort, ~0ms)
//      The old COMPOSITION_TEMPLATES renamed to SEED_PATTERNS.
//      Used ONLY when both learned patterns and emergent fail,
//      or on the very first interactions of a fresh canvas.
//      They are the "instinct" that experience replaces.
//
// THE METABOLIC CONNECTION:
//   After execution, ciro-feedback.ts calls extractAndStorePattern()
//   which abstracts successful actions into CompositionPatterns stored
//   in mind.capabilitySemantics. The next time composer runs, those
//   patterns are the FIRST thing it looks for. The loop:
//   compose → execute → learn → compose better.
//
// ═══════════════════════════════════════════════════════════════════

import type { CiroMind, KnownGap, KnownPattern, Hypothesis, CompositionPattern } from '@/lib/ai/ciro-mind';
import type { PerceivedIntelligence } from '@/lib/ai/ciro-perception';
import type { CiroIntention, IntentionCategory, ActionRisk } from '@/lib/ai/ciro-intentions';
import { renderMindForPrompt, findBestPattern, isBlindSpot } from '@/lib/ai/ciro-mind';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface ComposedAction {
  id: string;
  intentionId: string;
  description: string;
  steps: CompositionStep[];
  expectedOutcome: string;
  risk: 'safe' | 'moderate' | 'significant';
  estimatedCost: 'zero' | 'low' | 'medium';
  status: ComposedActionStatus;
  compositionMode: 'learned' | 'emergent' | 'seed';
  /** v2.0: Which pattern was used, if any */
  sourcePatternId: string | null;
  composedAt: string;
}

export type ComposedActionStatus =
  | 'composed' | 'approved' | 'executing'
  | 'complete' | 'failed' | 'partial';

export type CompositionStep =
  | CypherReadStep | CypherWriteStep | LLMReasoningStep
  | LLMArtifactStep | PerceptionStep | ExternalStep
  | DataTransformationStep | WorkflowTriggerStep
  | ExternalEnrichmentStep;

export interface CypherReadStep {
  type: 'cypher_read';
  description: string;
  cypher: string;
  params: Record<string, any>;
  expectation: string;
  resultKey: string;
}

export interface CypherWriteStep {
  type: 'cypher_write';
  description: string;
  cypher: string;
  params: Record<string, any>;
  mutation: string;
  rollback: string | null;
  requiresApproval: boolean;
  resultKey: string;
}

export interface LLMReasoningStep {
  type: 'llm_reasoning';
  description: string;
  prompt: string;
  outputType: 'analysis' | 'explanation' | 'prediction' | 'classification' | 'synthesis';
  maxTokens: number;
  resultKey: string;
}

export interface LLMArtifactStep {
  type: 'llm_artifact';
  description: string;
  prompt: string;
  artifactType: 'report' | 'summary' | 'alert' | 'communication' | 'analysis';
  format: 'text' | 'markdown' | 'json';
  resultKey: string;
}

export interface PerceptionStep {
  type: 'perception';
  description: string;
  targets: string[];
  purpose: 'validate_mutation' | 'check_change' | 'refresh_state';
  resultKey: string;
}

export interface ExternalStep {
  type: 'external';
  description: string;
  nodeName: string;
  actionId: string;
  params: Record<string, any>;
  resultKey: string;
}

/**
 * Data transformation step — batch operations with preview, progress, rollback.
 *
 * Unlike cypher_write (single atomic mutation), a data_transformation:
 *   - Previews: runs on a sample first to show the user what will change
 *   - Batches: processes records in chunks (default 500) with progress
 *   - Validates: checks post-conditions after each batch
 *   - Rolls back: stores inverse operation for undo
 *
 * transformationType determines the execution strategy:
 *   normalize   — standardize values (trim, case, format)
 *   deduplicate — find and merge duplicate records
 *   fill        — populate missing values from rules or related data
 *   derive      — compute new fields from existing ones
 *   reclassify  — reassign segments or categories based on rules
 *   purge       — remove records matching criteria (destructive)
 */
export interface DataTransformationStep {
  type: 'data_transformation';
  description: string;
  /** What kind of transformation */
  transformationType: 'normalize' | 'deduplicate' | 'fill' | 'derive' | 'reclassify' | 'purge';
  /** Target entity type name */
  targetType: string;
  /** Cypher that selects the records to transform */
  selectionCypher: string;
  /** Cypher that applies the transformation to a batch. Uses $batchIds parameter. */
  mutationCypher: string;
  /** Cypher that undoes the transformation (null = irreversible) */
  rollbackCypher: string | null;
  /** Parameters shared across selection and mutation */
  params: Record<string, any>;
  /** Maximum records per batch */
  batchSize: number;
  /** Maximum total records to process (safety cap) */
  maxRecords: number;
  /** Post-condition check: Cypher that should return {valid: true} after each batch */
  validationCypher: string | null;
  /** Whether to run preview-only first (recommended for destructive ops) */
  previewFirst: boolean;
  /** Human-readable description of what changes */
  mutationDescription: string;
  /** Requires explicit user approval before execution */
  requiresApproval: boolean;
  resultKey: string;
}

/**
 * Workflow trigger step — orchestrate a multi-node n8n pipeline.
 *
 * Unlike ExternalStep (single node), a WorkflowTriggerStep defines
 * a complete pipeline: a sequence of capability nodes that execute
 * in order, with data flowing between them.
 *
 * The pipeline is defined as an array of WorkflowNode specs. Each
 * node maps to a NodeCapability + NodeAction from the Capability
 * Organism. The executor resolves each node, passes output to the
 * next, and tracks the pipeline as a unit.
 *
 * Pipeline patterns:
 *   linear:   A → B → C (data flows forward)
 *   fan_out:  A → [B, C] → D (parallel branches merge)
 *   conditional: A → (if X) B else C → D
 *
 * For v1, we implement linear pipelines. Fan-out and conditional
 * are tracked as future patterns.
 */
export interface WorkflowTriggerStep {
  type: 'workflow_trigger';
  description: string;
  /** Human-readable name for this workflow */
  workflowName: string;
  /** The pipeline: ordered sequence of capability invocations */
  pipeline: WorkflowNode[];
  /** What data to feed into the first node */
  inputData: Record<string, any>;
  /** Whether to halt pipeline on first node failure */
  haltOnFailure: boolean;
  /** Maximum total pipeline execution time (ms) */
  pipelineTimeout: number;
  /** Whether entire pipeline needs user approval */
  requiresApproval: boolean;
  resultKey: string;
}

export interface WorkflowNode {
  /** Index in the pipeline (0-based) */
  index: number;
  /** Name of the n8n node from Capability Organism */
  nodeName: string;
  /** Specific action on that node */
  actionId: string;
  /** Display name for logging/UI */
  displayName: string;
  /** Parameters for this node. Can reference previous node output via {node_N} */
  params: Record<string, any>;
  /** What this node does in the pipeline context */
  role: 'source' | 'transform' | 'enrich' | 'filter' | 'destination' | 'notify';
  /** Expected side effect */
  sideEffect: 'none' | 'read' | 'write' | 'external';
  /** Maximum time for this node (ms) */
  timeout: number;
}

/**
 * External enrichment step — fetch data from outside the Twin to enrich records.
 *
 * This is Ciro reaching beyond its own graph to make data richer:
 *   - Geocoding addresses → lat/lng coordinates
 *   - Company classification → SIC/NAICS codes
 *   - Email validation → deliverability scores
 *   - Domain enrichment → company info from domain
 *   - Phone normalization → E.164 format + carrier
 *   - Currency conversion → standardized amounts
 *
 * The enrichment is declarative: Ciro specifies WHAT it wants enriched,
 * the enrichment type, and which field holds the source data. The executor
 * resolves HOW to get it (LLM inference, n8n node, or direct API).
 *
 * enrichmentType determines the resolution strategy:
 *   geocode      — address → coordinates + components
 *   classify     — free text → category from taxonomy
 *   validate     — value → validity score + normalized form
 *   lookup       — identifier → enriched record from external source
 *   normalize    — messy value → standardized format
 *   derive       — existing fields → computed external value
 */
export interface ExternalEnrichmentStep {
  type: 'external_enrichment';
  description: string;
  /** What kind of enrichment */
  enrichmentType: 'geocode' | 'classify' | 'validate' | 'lookup' | 'normalize' | 'derive';
  /** Target entity type to enrich */
  targetType: string;
  /** Source field(s) containing the data to enrich */
  sourceFields: string[];
  /** Destination field(s) where enriched data will be written */
  destinationFields: string[];
  /** Cypher to select records needing enrichment */
  selectionCypher: string;
  /** Parameters for selection */
  params: Record<string, any>;
  /** Maximum records to enrich in one pass */
  maxRecords: number;
  /** Enrichment configuration — varies by type */
  config: EnrichmentConfig;
  /** Whether to preview before applying */
  previewFirst: boolean;
  /** Whether results should be written back to the Twin */
  writeBack: boolean;
  /** Requires approval before execution */
  requiresApproval: boolean;
  resultKey: string;
}

export interface EnrichmentConfig {
  /** For classify: taxonomy or categories to classify into */
  taxonomy?: string[];
  /** For validate: validation rules or format expected */
  validationRules?: string;
  /** For lookup: external source identifier (e.g., 'clearbit', 'opencorporates') */
  externalSource?: string;
  /** For normalize: target format (e.g., 'E.164', 'ISO-8601', 'ISO-3166') */
  targetFormat?: string;
  /** For derive: formula or derivation description */
  derivation?: string;
  /** For geocode: country hint for disambiguation */
  countryHint?: string;
  /** LLM model preference for inference-based enrichment */
  preferLLM?: boolean;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_STEPS_PER_ACTION = 6;
const EMERGENT_COMPOSITION_MAX_TOKENS = 800;

let _actionSeq = 0;
function genActionId(): string {
  _actionSeq = (_actionSeq + 1) % 10000;
  return `act-${Date.now()}-${_actionSeq.toString().padStart(4, '0')}`;
}

// ============================================================================
// MAIN ENTRY — Memory-first composition
// ============================================================================

/**
 * Compose an action for an intention.
 *
 * v2.0 composition order:
 *   1. Search learned patterns (mind.capabilitySemantics)
 *   2. If no match → enriched emergent composition (LLM with experience)
 *   3. If emergent fails → seed template (hardcoded, last resort)
 */
export async function composeAction(
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
): Promise<ComposedAction> {
  const t0 = Date.now();

  // ── 0. Use mind-embedded capabilities (synced from Capability Organism) ──
  let capabilityContext = '';
  try {
    const { buildCapabilityContextFromMind } = await import('@/lib/ai/ciro-mind');
    capabilityContext = buildCapabilityContextFromMind(mind);
  } catch { /* capabilities optional */ }

  // ── 1. Try learned pattern composition ──
  const learnedAction = composeFromLearnedPattern(intention, mind, perception);
  if (learnedAction) {
    logger.info({
      canvasId: mind.canvasId, intentionId: intention.id,
      category: intention.category, steps: learnedAction.steps.length,
      mode: 'learned', patternId: learnedAction.sourcePatternId,
      durationMs: Date.now() - t0,
    }, '🔧 [Composer] Learned pattern composition complete');
    return learnedAction;
  }

  // ── 2. Try enriched emergent composition ──
  try {
    const emergentAction = await composeEmergent(intention, mind, perception, capabilityContext);
    if (emergentAction.steps.length > 0) {
      logger.info({
        canvasId: mind.canvasId, intentionId: intention.id,
        category: intention.category, steps: emergentAction.steps.length,
        mode: 'emergent', durationMs: Date.now() - t0,
      }, '🔧 [Composer] Enriched emergent composition complete');
      return emergentAction;
    }
  } catch (err) {
    logger.warn({ canvasId: mind.canvasId, err }, '🔧 [Composer] Emergent failed, trying seed');
  }

  // ── 3. Fall back to seed template ──
  const seed = SEED_PATTERNS[intention.category];
  if (seed) {
    try {
      const seedAction = seed(intention, mind, perception);
      if (seedAction.steps.length > 0) {
        logger.info({
          canvasId: mind.canvasId, intentionId: intention.id,
          category: intention.category, steps: seedAction.steps.length,
          mode: 'seed', durationMs: Date.now() - t0,
        }, '🔧 [Composer] Seed pattern composition complete');
        return seedAction;
      }
    } catch (err) {
      logger.warn({ canvasId: mind.canvasId, err }, '🔧 [Composer] Seed pattern failed');
    }
  }

  // ── 4. Absolute fallback ──
  return buildFallbackAction(intention, mind);
}

// ============================================================================
// LEARNED PATTERN COMPOSITION (NEW v2.0)
// ============================================================================

/**
 * Search mind's learned patterns and adapt the best match to the
 * current situation. Returns null if no suitable pattern found.
 */
function composeFromLearnedPattern(
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
): ComposedAction | null {
  // Build context hint for pattern matching
  const contextHint = buildContextHint(intention, mind);

  // Find best pattern from mind's experience
  const pattern = findBestPattern(mind, intention.category, contextHint);
  if (!pattern) return null;

  // Check blind spots: if any step type in the pattern is a blind spot, skip
  for (const step of pattern.steps) {
    if (isBlindSpot(mind, `${step.stepType} for ${intention.category}`, contextHint)) {
      logger.debug({
        canvasId: mind.canvasId, patternId: pattern.id,
        blindSpotStep: step.stepType,
      }, '🔧 [Composer] Pattern has blind spot step, skipping');
      return null;
    }
  }

  // Adapt the abstract pattern to concrete steps
  const concreteSteps = adaptPatternToSteps(pattern, intention, mind, perception);
  if (concreteSteps.length === 0) return null;

  return {
    id: genActionId(),
    intentionId: intention.id,
    description: intention.goal,
    steps: concreteSteps,
    expectedOutcome: intention.goal,
    risk: assessRisk(concreteSteps),
    estimatedCost: estimateCost(concreteSteps),
    status: 'composed',
    compositionMode: 'learned',
    sourcePatternId: pattern.id,
    composedAt: new Date().toISOString(),
  };
}

/**
 * Build a context hint string for pattern matching.
 * This describes WHEN this pattern should apply.
 */
function buildContextHint(intention: CiroIntention, mind: CiroMind): string {
  const parts: string[] = [];

  switch (intention.source.type) {
    case 'hypothesis': parts.push('hypothesis needs validation'); break;
    case 'gap': parts.push('data gap needs filling'); break;
    case 'anomaly': parts.push('anomaly needs investigation'); break;
    case 'user_request': parts.push('user requested action'); break;
    case 'investigation': parts.push('investigation step pending'); break;
    case 'drift': parts.push('metric drift detected'); break;
    default: parts.push(intention.source.type);
  }

  if (intention.targets.length > 0) {
    parts.push(`on ${intention.targets.length === 1 ? 'single entity' : 'multiple entities'}`);
  }
  if (intention.urgency === 'critical' || intention.urgency === 'pressing') {
    parts.push('(urgent)');
  }

  return parts.join(' ');
}

/**
 * Adapt an abstract pattern's steps to concrete, executable steps.
 *
 * Pattern steps are abstract: "distribution query on target"
 * Concrete steps have real Cypher, real params, real prompts.
 *
 * This is where the pattern becomes an intervention.
 */
function adaptPatternToSteps(
  pattern: CompositionPattern,
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
): CompositionStep[] {
  const target = intention.targets[0] || mind.attention.primaryEntity || '';
  const steps: CompositionStep[] = [];

  for (const ps of pattern.steps) {
    const step = materializePatternStep(ps, target, intention, mind, perception, steps.length);
    if (step) steps.push(step);
  }

  return steps.slice(0, MAX_STEPS_PER_ACTION);
}

/**
 * Turn an abstract PatternStep into a concrete CompositionStep.
 */
function materializePatternStep(
  ps: { stepType: string; role: string; successContribution: number },
  target: string,
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
  index: number,
): CompositionStep | null {
  const role = ps.role.toLowerCase();

  switch (ps.stepType) {
    case 'cypher_read': {
      // Map abstract role to concrete Cypher
      if (role.includes('distribution') || role.includes('analytical')) {
        return {
          type: 'cypher_read',
          description: `Analyze ${target}: ${ps.role}`,
          cypher: `
            MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $targetName})
            OPTIONAL MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
            OPTIONAL MATCH (ano:Anomaly {parentTypeId: ot.id})
            RETURN ot.name AS name, ot.totalObjects AS totalObjects,
                   ot.healthScore AS healthScore, ot.synthesis AS synthesis,
                   collect(DISTINCT {name: prop.name, completeness: prop.completeness, dataType: prop.dataType}) AS properties,
                   collect(DISTINCT {type: ano.anomalyType, severity: ano.severity, description: ano.description}) AS anomalies`.trim(),
          params: { canvasId: mind.canvasId, userId: mind.userId, targetName: target },
          expectation: ps.role,
          resultKey: `read_${index}`,
        };
      }
      if (role.includes('anomaly') || role.includes('issue')) {
        return {
          type: 'cypher_read',
          description: `Get anomalies for ${target}`,
          cypher: `
            MATCH (ot:ObjectType {name: $targetName, userId: $userId})
            MATCH (ano:Anomaly {parentTypeId: ot.id})
            RETURN ano.anomalyType AS type, ano.severity AS severity,
                   ano.description AS description, ano.metric AS metric,
                   ano.expected AS expected, ano.actual AS actual
            ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`.trim(),
          params: { targetName: target, userId: mind.userId },
          expectation: ps.role,
          resultKey: `read_${index}`,
        };
      }
      if (role.includes('relationship') || role.includes('connection')) {
        return {
          type: 'cypher_read',
          description: `Check relationships of ${target}`,
          cypher: `
            MATCH (ot:ObjectType {name: $targetName, userId: $userId})
            MATCH (ot)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(related:ObjectType)
            RETURN related.name AS name, related.healthScore AS health,
                   type(r) AS relType, r.weight AS weight`.trim(),
          params: { targetName: target, userId: mind.userId },
          expectation: ps.role,
          resultKey: `read_${index}`,
        };
      }
      if (role.includes('schema') || role.includes('field') || role.includes('completeness')) {
        return {
          type: 'cypher_read',
          description: `Inspect schema of ${target}`,
          cypher: `
            MATCH (ot:ObjectType {name: $targetName, userId: $userId})
            MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
            RETURN prop.name AS name, prop.completeness AS completeness,
                   prop.dataType AS dataType, prop.role AS role
            ORDER BY prop.completeness ASC LIMIT 15`.trim(),
          params: { targetName: target, userId: mind.userId },
          expectation: ps.role,
          resultKey: `read_${index}`,
        };
      }
      if (role.includes('segment') || role.includes('population') || role.includes('count')) {
        return {
          type: 'cypher_read',
          description: `Get segments of ${target}`,
          cypher: `
            MATCH (ot:ObjectType {name: $targetName, userId: $userId})
            OPTIONAL MATCH (seg:Segment {parentTypeId: ot.id})
            RETURN ot.totalObjects AS total, collect({name: seg.name, count: seg.memberCount, pct: seg.percentage}) AS segments`.trim(),
          params: { targetName: target, userId: mind.userId },
          expectation: ps.role,
          resultKey: `read_${index}`,
        };
      }
      // Generic read fallback
      return {
        type: 'cypher_read',
        description: `Query ${target}: ${ps.role}`,
        cypher: `
          MATCH (ot:ObjectType {name: $targetName, userId: $userId})
          RETURN ot.name AS name, ot.healthScore AS health,
                 ot.totalObjects AS objects, ot.riskCategory AS risk, ot.synthesis AS synthesis`.trim(),
        params: { targetName: target, userId: mind.userId },
        expectation: ps.role,
        resultKey: `read_${index}`,
      };
    }

    case 'cypher_write':
      return {
        type: 'cypher_write',
        description: `Modify ${target}: ${ps.role}`,
        cypher: `// Write query to be designed by emergent composition for safety`,
        params: { targetName: target, userId: mind.userId, canvasId: mind.canvasId },
        mutation: ps.role,
        rollback: null,
        requiresApproval: true,
        resultKey: `write_${index}`,
      };

    case 'llm_reasoning': {
      // Build prompt referencing all previous read steps
      const dataRefs = Array.from({ length: index }, (_, i) => `{read_${i}}`).filter(Boolean);
      return {
        type: 'llm_reasoning',
        description: ps.role,
        prompt: buildReasoningPrompt(
          `${intention.goal}. ${ps.role}.`,
          mind, ...dataRefs,
        ),
        outputType: role.includes('interpret') || role.includes('synthesize') ? 'synthesis' : 'analysis',
        maxTokens: 400,
        resultKey: `reason_${index}`,
      };
    }

    case 'llm_artifact':
      return {
        type: 'llm_artifact',
        description: ps.role,
        prompt: buildReasoningPrompt(`Generate: ${ps.role}`, mind),
        artifactType: 'analysis',
        format: 'markdown',
        resultKey: `artifact_${index}`,
      };

    case 'perception':
      return {
        type: 'perception',
        description: ps.role,
        targets: intention.targets,
        purpose: 'refresh_state',
        resultKey: `perceive_${index}`,
      };

    case 'data_transformation': {
      // Infer transformation type from role
      const tRole = role;
      let transformationType: DataTransformationStep['transformationType'] = 'normalize';
      if (tRole.includes('dedup') || tRole.includes('merge')) transformationType = 'deduplicate';
      else if (tRole.includes('fill') || tRole.includes('enrich') || tRole.includes('missing')) transformationType = 'fill';
      else if (tRole.includes('derive') || tRole.includes('compute')) transformationType = 'derive';
      else if (tRole.includes('classif') || tRole.includes('segment')) transformationType = 'reclassify';
      else if (tRole.includes('purg') || tRole.includes('delet') || tRole.includes('remov')) transformationType = 'purge';

      return {
        type: 'data_transformation',
        description: `Transform ${target}: ${ps.role}`,
        transformationType,
        targetType: target,
        selectionCypher: `MATCH (ot:ObjectType {name: $targetName, userId: $userId}) RETURN ot.id AS typeId, ot.totalObjects AS total`,
        mutationCypher: `// Transformation query to be designed by emergent composition`,
        rollbackCypher: null,
        params: { targetName: target, userId: mind.userId, canvasId: mind.canvasId },
        batchSize: 500,
        maxRecords: 10000,
        validationCypher: null,
        previewFirst: transformationType === 'purge',
        mutationDescription: ps.role,
        requiresApproval: transformationType === 'purge' || transformationType === 'deduplicate',
        resultKey: `transform_${index}`,
      };
    }

    case 'workflow_trigger':
      // Workflow triggers are complex — learned patterns provide the pipeline,
      // but if materialized from abstract pattern, create a placeholder
      return {
        type: 'workflow_trigger',
        description: `Workflow: ${ps.role} on ${target}`,
        workflowName: `${intention.category}_${target}`,
        pipeline: [], // Populated by emergent composition with real nodes
        inputData: { targetType: target, userId: mind.userId, canvasId: mind.canvasId },
        haltOnFailure: true,
        pipelineTimeout: 60_000,
        requiresApproval: true, // Workflows always need approval initially
        resultKey: `workflow_${index}`,
      };

    case 'external_enrichment': {
      // Infer enrichment type from role
      const eRole = role;
      let enrichmentType: ExternalEnrichmentStep['enrichmentType'] = 'lookup';
      if (eRole.includes('geocod') || eRole.includes('location') || eRole.includes('address')) enrichmentType = 'geocode';
      else if (eRole.includes('classif') || eRole.includes('categoriz') || eRole.includes('taxonomy')) enrichmentType = 'classify';
      else if (eRole.includes('validat') || eRole.includes('verify') || eRole.includes('check')) enrichmentType = 'validate';
      else if (eRole.includes('normaliz') || eRole.includes('format') || eRole.includes('standardiz')) enrichmentType = 'normalize';
      else if (eRole.includes('deriv') || eRole.includes('comput') || eRole.includes('calculat')) enrichmentType = 'derive';

      return {
        type: 'external_enrichment',
        description: `Enrich ${target}: ${ps.role}`,
        enrichmentType,
        targetType: target,
        sourceFields: [],
        destinationFields: [],
        selectionCypher: `MATCH (ot:ObjectType {name: $targetName, userId: $userId})
          MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
          WHERE prop.completeness < 0.5
          RETURN prop.name AS field, prop.completeness AS completeness, prop.dataType AS type`,
        params: { targetName: target, userId: mind.userId, canvasId: mind.canvasId },
        maxRecords: 1000,
        config: {},
        previewFirst: true,
        writeBack: true,
        requiresApproval: true,
        resultKey: `enrich_${index}`,
      };
    }

    default:
      return null;
  }
}


// ============================================================================
// ENRICHED EMERGENT COMPOSITION (v2.0)
// ============================================================================

/**
 * LLM-designed actions, now enriched with lived experience.
 *
 * v2.0: The prompt includes:
 * - Recent action memory: what worked and what didn't
 * - Technique effectiveness: which step types are reliable
 * - Blind spots: what to avoid
 */
async function composeEmergent(
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
  capabilityContext: string,
): Promise<ComposedAction> {
  const prompt = buildEmergentPrompt(intention, mind, perception, capabilityContext);

  try {
    const result = await callLLMForComposition(prompt);
    if (result && result.steps && Array.isArray(result.steps)) {
      const validatedSteps = validateAndNormalizeSteps(result.steps, mind);
      return {
        id: genActionId(),
        intentionId: intention.id,
        description: result.description || intention.goal,
        steps: validatedSteps.slice(0, MAX_STEPS_PER_ACTION),
        expectedOutcome: result.expectedOutcome || 'Outcome to be determined',
        risk: assessRisk(validatedSteps),
        estimatedCost: estimateCost(validatedSteps),
        status: 'composed',
        compositionMode: 'emergent',
        sourcePatternId: null,
        composedAt: new Date().toISOString(),
      };
    }
  } catch (err) {
    logger.error({ canvasId: mind.canvasId, err }, '🔧 [Composer] Emergent composition failed');
  }

  return buildFallbackAction(intention, mind);
}

function buildEmergentPrompt(
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
  capabilityContext: string,
): string {
  const mindSummary = renderMindForPrompt(mind);

  const typesSummary = (perception.scope?.types || [])
    .map((t: any) => `${t.name}: ${t.totalObjects || 0} records, ${((t.healthScore || 0) * 100).toFixed(0)}% health`)
    .join('\n');

  const anomalySummary = (perception.scope?.anomalies || [])
    .slice(0, 5)
    .map((a: any) => `${a.parentTypeName}: ${a.anomalyType} (${a.severity})`)
    .join('\n');

  // ── v2.0: Experience context ──
  const experienceContext = buildExperienceContext(intention, mind);

  return `You are Ciro's action composer. Design a concrete intervention.

<intention>
Goal: ${intention.goal}
Reasoning: ${intention.reasoning}
Category: ${intention.category}
Targets: ${intention.targets.join(', ') || 'general'}
Urgency: ${intention.urgency}
</intention>

<mind_state>
${mindSummary}
</mind_state>

<perceived_data>
Types:
${typesSummary}

Anomalies:
${anomalySummary || 'None detected'}
</perceived_data>
${experienceContext}
${capabilityContext ? `<available_capabilities>
You have access to the following capabilities from the Capability Organism (900+ actions).
For workflow_trigger steps, use these REAL node names and action IDs:

${capabilityContext}

When composing actions, PREFER using these capabilities via workflow_trigger steps
over raw cypher_write when a matching capability exists. This gives you access to
enrichment APIs, transformation pipelines, validation services, and more.
</available_capabilities>` : ''}
<graph_schema>
THIS IS THE REAL GRAPH MODEL. Use these EXACT patterns in all Cypher queries:

Canvas -[:CANVAS_SCOPE]-> ObjectType
  ObjectType: {id, name, userId, totalObjects, healthScore, riskScore, riskCategory, hubScore, flowRole}
  
Canvas -[:CANVAS_SCOPE {role: 'anomaly'}]-> Anomaly
  Anomaly: {id, parentTypeId, parentTypeName, anomalyType, severity, affectedField, affectedCount, description}

Canvas -[:CANVAS_SCOPE {role: 'segment'}]-> Segment
  Segment: {id, parentTypeId, name, size, criteria}

ObjectType -[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-> ObjectType (relationships between types)
LinkPattern: {sourceTypeId, targetTypeId, cardinality, confidence}

User -[:OWNS_CANVAS]-> Canvas

CRITICAL PATTERNS:
  Get entity types: MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType) RETURN ot
  Get anomalies:    MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly) RETURN ano
  Get segments:     MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment) RETURN seg
  Get health:       MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType) RETURN ot.name, ot.healthScore, ot.riskCategory, ot.totalObjects
  Get relationships: MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(src:ObjectType)-[rel:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(tgt:ObjectType) WHERE (c)-[:CANVAS_SCOPE]->(tgt) RETURN src, rel, tgt
</graph_schema>

<step_types>
- cypher_read: Query Neo4j graph. MUST include $canvasId and $userId in params. Use CANVAS_SCOPE relationship (NOT HAS_TYPE). Standard Cypher only — NO APOC, NO GDS.
- cypher_write: Mutate Neo4j graph. Include rollback query. Set requiresApproval: true. Standard Cypher only.
- llm_reasoning: Ask LLM to analyze/interpret data from previous steps. Use {resultKey} to reference prior step output. Good for synthesis, diagnosis, narrative.
- data_transformation: Batch transform records. Params: { transformType: 'normalize'|'deduplicate'|'fill'|'derive'|'reclassify'|'purge', targetType: string, field: string, config: {} }
- workflow_trigger: Execute a multi-node n8n pipeline. Params: { pipeline: [{nodeName, actionId, displayName, params, role, sideEffect}] }
- external_enrichment: Enrich with external data. Params: { enrichmentType: 'geocode'|'classify'|'validate'|'lookup'|'normalize'|'derive', targetType: string, sourceFields: [], destinationFields: [], config: {} }
- schema_mutation: Propose schema changes (new ObjectType, Property, LinkPattern). Always requiresApproval: true.
- perception: Re-perceive entities after mutation to validate changes.
</step_types>

<rules>
1. Max ${MAX_STEPS_PER_ACTION} steps. Prefer 2-4.
2. Every cypher_read/cypher_write MUST include $canvasId and $userId in params.
3. Cypher must use parameterized queries — never inline values.
4. Each step must have a unique resultKey.
5. Start with reads to understand current state. Only add writes if mutation is explicitly needed.
6. If mutation, end with perception step to validate.
7. RESPECT blind spots — do NOT use approaches listed as failed.
8. PREFER techniques with high success rates from experience.
9. NEVER use APOC (apoc.*), GDS (gds.*), or any plugin functions. Standard Cypher ONLY.
10. ALWAYS use Canvas -[:CANVAS_SCOPE]-> ObjectType pattern. NEVER use :HAS_TYPE or :HAS_OBJECT.
11. For health reports: query ObjectType properties (healthScore, riskCategory, totalObjects) and Anomaly nodes.
12. You are Ciro — you INHABIT this data. Design actions that USE the data you already have.
</rules>

Respond ONLY with valid JSON (no markdown, no explanation):
{
  "description": "...",
  "expectedOutcome": "...",
  "steps": [
    { "type": "cypher_read", "description": "...", "cypher": "MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType) RETURN ...", "params": {"canvasId": "...", "userId": "..."}, "expectation": "...", "resultKey": "..." },
    { "type": "llm_reasoning", "description": "...", "prompt": "...", "outputType": "...", "maxTokens": 400, "resultKey": "..." }
  ]
}`;
}

/**
 * Build experience context for the emergent prompt.
 * This is what makes v2.0 emergent composition "enriched".
 */
function buildExperienceContext(intention: CiroIntention, mind: CiroMind): string {
  const parts: string[] = [];

  // Recent action memory for similar categories
  const recentSimilar = (mind.actionMemory || [])
    .filter((a: any) => a.category === intention.category)
    .slice(-3);
  if (recentSimilar.length > 0) {
    const lines = recentSimilar.map((a: any) =>
      `- ${a.description} → ${a.outcome}${a.insight ? `: ${a.insight.slice(0, 80)}` : ''}`,
    ).join('\n');
    parts.push(`<recent_experience category="${intention.category}">\n${lines}\n</recent_experience>`);
  }

  // Technique effectiveness
  const techniques = mind.capabilitySemantics?.techniqueEffectiveness || [];
  const relevant = techniques
    .filter(t => t.useCount >= 2 && t.context.includes(intention.category))
    .sort((a, b) => b.successRate - a.successRate)
    .slice(0, 4);
  if (relevant.length > 0) {
    const lines = relevant.map(t =>
      `- ${t.stepType} (${t.context}): ${(t.successRate * 100).toFixed(0)}% success, ${t.useCount} uses`,
    ).join('\n');
    parts.push(`<technique_effectiveness>\n${lines}\n</technique_effectiveness>`);
  }

  // Blind spots — things to AVOID
  const blindSpots = (mind.capabilitySemantics?.blindSpots || [])
    .filter(s => new Date(s.expiresAt).getTime() > Date.now())
    .filter(s => s.context.includes(intention.category))
    .slice(0, 3);
  if (blindSpots.length > 0) {
    const lines = blindSpots.map(s =>
      `- AVOID: ${s.approach} — failed because: ${s.failureReason}`,
    ).join('\n');
    parts.push(`<blind_spots_avoid>\n${lines}\n</blind_spots_avoid>`);
  }

  return parts.length > 0 ? '\n' + parts.join('\n') + '\n' : '';
}

// ============================================================================
// SEED PATTERNS — Last resort, replaces old COMPOSITION_TEMPLATES
// ============================================================================

type SeedPatternFn = (
  intention: CiroIntention,
  mind: CiroMind,
  perception: PerceivedIntelligence,
) => ComposedAction;

/**
 * Seed patterns — the "instinct" that experience replaces.
 * Same logic as the old COMPOSITION_TEMPLATES, renamed to reflect
 * their new role: they're starting points, not the primary path.
 */
const SEED_PATTERNS: Partial<Record<IntentionCategory, SeedPatternFn>> = {

  investigate: (intention, mind, perception) => {
    const targets = intention.targets;
    const primaryTarget = targets[0] || mind.attention.primaryEntity || '';

    // FIX TS2339: narrow union before accessing hypothesisId
    const hypothesis = intention.source.type === 'hypothesis'
    //@ts-ignore
      ? mind.hypotheses.find(h => h.id === intention.source.hypothesisId)
      : undefined;

    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read',
      description: `Analyze ${primaryTarget} to gather evidence`,
      cypher: `
        MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $targetName})
        OPTIONAL MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
        OPTIONAL MATCH (ano:Anomaly {parentTypeId: ot.id})
        OPTIONAL MATCH (seg:Segment {parentTypeId: ot.id})
        RETURN ot.name AS name, ot.totalObjects AS totalObjects,
               ot.healthScore AS healthScore, ot.riskCategory AS riskCategory, ot.synthesis AS synthesis,
               collect(DISTINCT {name: prop.name, completeness: prop.completeness, dataType: prop.dataType}) AS properties,
               collect(DISTINCT {type: ano.anomalyType, severity: ano.severity, description: ano.description}) AS anomalies,
               collect(DISTINCT {name: seg.name, count: seg.memberCount}) AS segments`.trim(),
      params: { canvasId: mind.canvasId, userId: mind.userId, targetName: primaryTarget },
      expectation: `Full profile of ${primaryTarget}`,
      resultKey: 'entity_profile',
    });

    if (targets.length > 1) {
      steps.push({
        type: 'cypher_read',
        description: `Check relationships between ${targets.join(' and ')}`,
        cypher: `
          MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
          WHERE a.name IN $targets
          MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
          WHERE b.name IN $targets AND a.id < b.id
          OPTIONAL MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
          RETURN a.name AS source, b.name AS target, type(r) AS relType, r.weight AS weight`.trim(),
        params: { canvasId: mind.canvasId, targets },
        expectation: 'Relationship structure between targets',
        resultKey: 'relationships',
      });
    }

    const hypothesisCtx = hypothesis
      ? `\nHypothesis: "${hypothesis.statement}"\nFor: ${hypothesis.evidenceFor.join('; ') || 'none'}\nAgainst: ${hypothesis.evidenceAgainst.join('; ') || 'none'}`
      : '';

    steps.push({
      type: 'llm_reasoning',
      description: `Interpret findings for ${primaryTarget}`,
      prompt: buildReasoningPrompt(
        `Analyze the data profile of ${primaryTarget}.${hypothesisCtx}`,
        mind, '{entity_profile}', targets.length > 1 ? '{relationships}' : undefined,
      ),
      outputType: hypothesis ? 'analysis' : 'synthesis',
      maxTokens: 400,
      resultKey: 'interpretation',
    });

    return buildAction(intention, steps, `Investigate ${primaryTarget}`, 'safe', 'low', 'seed');
  },

  diagnose: (intention, mind, perception) => {
    const entity = intention.targets[0] || '';
    const anomalyType = intention.source.type === 'anomaly' ? intention.source.anomalyType : 'unknown';
    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read', description: `Get anomalies for ${entity}`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        MATCH (ano:Anomaly {parentTypeId: ot.id})
        RETURN ano.anomalyType AS type, ano.severity AS severity, ano.description AS description,
               ano.metric AS metric, ano.expected AS expected, ano.actual AS actual
        ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: `All anomalies in ${entity}`, resultKey: 'anomalies',
    });

    steps.push({
      type: 'cypher_read', description: `Find low-completeness fields in ${entity}`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
        WHERE prop.completeness < 0.8
        RETURN prop.name AS name, prop.completeness AS completeness, prop.dataType AS dataType, prop.role AS role
        ORDER BY prop.completeness ASC LIMIT 15`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Fields with gaps', resultKey: 'gap_fields',
    });

    steps.push({
      type: 'cypher_read', description: `Check connected entities health`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        MATCH (ot)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(related:ObjectType)
        RETURN related.name AS name, related.healthScore AS healthScore, related.riskCategory AS riskCategory`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Connected entity health', resultKey: 'related_health',
    });

    steps.push({
      type: 'llm_reasoning', description: `Diagnose root cause in ${entity}`,
      prompt: buildReasoningPrompt(
        `Diagnose root cause of "${anomalyType}" in ${entity}. Consider anomaly details, field gaps, connected entity health.`,
        mind, '{anomalies}', '{gap_fields}', '{related_health}',
      ),
      outputType: 'explanation', maxTokens: 500, resultKey: 'diagnosis',
    });

    return buildAction(intention, steps, `Diagnose ${entity}: ${anomalyType}`, 'safe', 'low', 'seed');
  },

  fill_gap: (intention, mind, perception) => {
    const entity = intention.targets[0] || '';
    const gapDesc = intention.source.type === 'gap' ? intention.source.gap : '';
    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read', description: `Assess gap scope in ${entity}`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
        RETURN prop.name AS name, prop.completeness AS completeness, prop.dataType AS dataType, prop.role AS role
        ORDER BY prop.completeness ASC`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Field completeness profile', resultKey: 'field_completeness',
    });

    steps.push({
      type: 'cypher_read', description: `Check related entities for enrichment`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        MATCH (ot)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(related:ObjectType)
        MATCH (rprop:Property {userId: $userId, parentTypeId: related.id})
        WHERE rprop.completeness > 0.7
        RETURN related.name AS entityName, collect({name: rprop.name, completeness: rprop.completeness, dataType: rprop.dataType}) AS properties`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Enrichment sources', resultKey: 'enrichment_sources',
    });

    steps.push({
      type: 'llm_reasoning', description: `Design strategy to fill gap: ${gapDesc}`,
      prompt: buildReasoningPrompt(
        `Entity "${entity}" has gap: "${gapDesc}". Design fill strategy considering field completeness and enrichment sources.`,
        mind, '{field_completeness}', '{enrichment_sources}',
      ),
      outputType: 'analysis', maxTokens: 500, resultKey: 'fill_strategy',
    });

    return buildAction(intention, steps, `Fill gap in ${entity}: ${gapDesc}`, 'safe', 'low', 'seed');
  },

  audit: (intention, mind, perception) => {
    const entity = intention.targets[0] || mind.attention.primaryEntity || '';
    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read', description: `Complete quality audit of ${entity}`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        OPTIONAL MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
        OPTIONAL MATCH (ano:Anomaly {parentTypeId: ot.id})
        OPTIONAL MATCH (seg:Segment {parentTypeId: ot.id})
        WITH ot, collect(DISTINCT prop {.name, .completeness, .dataType, .role, .uniqueness}) AS props,
             collect(DISTINCT ano {.anomalyType, .severity, .description, .metric}) AS anos,
             collect(DISTINCT seg {.name, .memberCount, .percentage}) AS segs
        RETURN ot.name AS name, ot.totalObjects AS totalObjects, ot.healthScore AS health,
               ot.riskScore AS risk, ot.riskCategory AS riskCategory,
               ot.hubScore AS hubScore, ot.flowRole AS flowRole, ot.synthesis AS synthesis,
               props, anos, segs`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Complete entity profile', resultKey: 'full_profile',
    });

    steps.push({
      type: 'cypher_read', description: `Map ${entity} connections`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        OPTIONAL MATCH (ot)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(connected:ObjectType)
        RETURN collect(DISTINCT {name: connected.name, health: connected.healthScore, type: type(r)}) AS connections`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Relationship map', resultKey: 'connections',
    });

    steps.push({
      type: 'llm_reasoning', description: `Generate audit report for ${entity}`,
      prompt: buildReasoningPrompt(
        `Produce comprehensive data quality audit for "${entity}". Cover health, critical issues, gaps, relationship integrity, top 3 recommendations.`,
        mind, '{full_profile}', '{connections}',
      ),
      outputType: 'analysis', maxTokens: 600, resultKey: 'audit_report',
    });

    return buildAction(intention, steps, `Data quality audit: ${entity}`, 'safe', 'low', 'seed');
  },

  monitor: (intention, mind, perception) => {
    const entity = intention.targets[0] || '';
    const metric = intention.source.type === 'drift' ? intention.source.metric : 'healthScore';
    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read', description: `Get current metrics for ${entity}`,
      cypher: `MATCH (ot:ObjectType {name: $entityName, userId: $userId})
        RETURN ot.healthScore AS health, ot.riskScore AS risk, ot.totalObjects AS objects, ot.riskCategory AS riskCategory`.trim(),
      params: { entityName: entity, userId: mind.userId },
      expectation: 'Current metric snapshot', resultKey: 'current_state',
    });

    steps.push({
      type: 'cypher_read', description: `Get pulse trend`,
      cypher: `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(head:CanvasPulse)
        OPTIONAL MATCH (head)-[:PULSE_PREV*0..4]->(p:CanvasPulse)
        RETURN p.health AS health, p.risk AS risk, p.objectCount AS objects, toString(p.computedAt) AS computedAt
        ORDER BY p.computedAt DESC`.trim(),
      params: { canvasId: mind.canvasId },
      expectation: 'Last 5 pulse readings', resultKey: 'pulse_trend',
    });

    steps.push({
      type: 'llm_reasoning', description: `Analyze drift for ${entity}`,
      prompt: buildReasoningPrompt(
        `Analyze health trend of "${entity}". Is this a one-time drop or sustained decline? Rate of change? When critical?`,
        mind, '{current_state}', '{pulse_trend}',
      ),
      outputType: 'prediction', maxTokens: 350, resultKey: 'trend_analysis',
    });

    return buildAction(intention, steps, `Monitor drift: ${entity} (${metric})`, 'safe', 'zero', 'seed');
  },

  advance: (intention, mind, perception) => {
    if (intention.source.type !== 'investigation') return buildAction(intention, [], 'No investigation', 'safe', 'zero', 'seed');

    // FIX TS2339: narrow union before accessing investigationId
    const inv = intention.source.type === 'investigation'
    //@ts-ignore
      ? mind.investigations.find(i => i.id === intention.source.investigationId)
      : undefined;

    if (!inv) return buildAction(intention, [], 'Investigation not found', 'safe', 'zero', 'seed');
    const nextStep = inv.steps.find(s => s.status === 'pending');
    if (!nextStep) return buildAction(intention, [], 'No pending steps', 'safe', 'zero', 'seed');

    const target = nextStep.actionTarget || mind.attention.primaryEntity || '';
    const steps: CompositionStep[] = [];

    steps.push({
      type: 'cypher_read', description: nextStep.description,
      cypher: `MATCH (ot:ObjectType {name: $targetName, userId: $userId})
        OPTIONAL MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
        OPTIONAL MATCH (ano:Anomaly {parentTypeId: ot.id})
        RETURN ot.name AS name, ot.healthScore AS health, ot.totalObjects AS objects,
               collect(DISTINCT {name: prop.name, completeness: prop.completeness}) AS fields,
               collect(DISTINCT {type: ano.anomalyType, severity: ano.severity}) AS issues`.trim(),
      params: { targetName: target, userId: mind.userId },
      expectation: nextStep.expectedOutcome, resultKey: 'investigation_data',
    });

    steps.push({
      type: 'llm_reasoning', description: `Interpret step ${nextStep.index + 1}`,
      prompt: buildReasoningPrompt(
        `Investigation: "${inv.question}"\nStep ${nextStep.index + 1}/${inv.steps.length}: ${nextStep.description}\nExpected: ${nextStep.expectedOutcome}\nDoes this support or contradict the premise?`,
        mind, '{investigation_data}',
      ),
      outputType: 'analysis', maxTokens: 350, resultKey: 'step_interpretation',
    });

    return buildAction(intention, steps, `Investigation step: ${nextStep.description}`, 'safe', 'low', 'seed');
  },

  follow_up: (intention, mind, perception) => {
    const desc = intention.source.type === 'follow_up' ? intention.source.description : intention.goal;
    const primaryTarget = intention.targets[0] || mind.attention.primaryEntity || '';
    const steps: CompositionStep[] = [];

    if (primaryTarget) {
      steps.push({
        type: 'cypher_read', description: `Check current state of ${primaryTarget}`,
        cypher: `MATCH (ot:ObjectType {name: $targetName, userId: $userId})
          RETURN ot.healthScore AS health, ot.totalObjects AS objects, ot.riskCategory AS risk, ot.synthesis AS synthesis`.trim(),
        params: { targetName: primaryTarget, userId: mind.userId },
        expectation: 'Current state for comparison', resultKey: 'current_state',
      });
    }

    steps.push({
      type: 'llm_reasoning', description: `Prepare follow-up: ${desc}`,
      prompt: buildReasoningPrompt(
        `Ciro committed to: "${desc}"\nPrepare concise update. What changed? What should user know?`,
        mind, primaryTarget ? '{current_state}' : undefined,
      ),
      outputType: 'synthesis', maxTokens: 300, resultKey: 'follow_up_response',
    });

    return buildAction(intention, steps, `Follow-up: ${desc}`, 'safe', 'low', 'seed');
  },
};

// ============================================================================
// LLM CALL — Shared infrastructure
// ============================================================================

async function callLLMForComposition(prompt: string): Promise<any> {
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
          generationConfig: { temperature: 0.15, maxOutputTokens: EMERGENT_COMPOSITION_MAX_TOKENS },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
      }
    } catch (err) {
      logger.warn({ err }, '🔧 [Composer] Gemini composition failed, trying Claude');
    }
  }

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
          max_tokens: EMERGENT_COMPOSITION_MAX_TOKENS,
          temperature: 0.15,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || '';
        return JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
      }
    } catch (err) {
      logger.error({ err }, '🔧 [Composer] Claude composition failed');
    }
  }

  return null;
}

// ============================================================================
// VALIDATION — Cypher safety + step normalization
// ============================================================================

function validateAndNormalizeSteps(rawSteps: any[], mind: CiroMind): CompositionStep[] {
  const valid: CompositionStep[] = [];
  for (const raw of rawSteps) {
    if (!raw || !raw.type) continue;
    switch (raw.type) {
      case 'cypher_read': {
        if (!raw.cypher || typeof raw.cypher !== 'string') continue;
        const v = validateCypherSafety(raw.cypher, 'read', mind.userId);
        if (!v.safe) { logger.warn({ cypher: raw.cypher, reason: v.reason }, '🔧 Unsafe Cypher rejected'); continue; }
        valid.push({
          type: 'cypher_read', description: raw.description || 'Query',
          cypher: raw.cypher, params: { ...raw.params, userId: mind.userId, canvasId: mind.canvasId },
          expectation: raw.expectation || '', resultKey: raw.resultKey || `read_${valid.length}`,
        });
        break;
      }
      case 'cypher_write': {
        if (!raw.cypher || typeof raw.cypher !== 'string') continue;
        const v = validateCypherSafety(raw.cypher, 'write', mind.userId);
        if (!v.safe) { logger.warn({ cypher: raw.cypher, reason: v.reason }, '🔧 Unsafe Cypher write rejected'); continue; }
        valid.push({
          type: 'cypher_write', description: raw.description || 'Mutation',
          cypher: raw.cypher, params: { ...raw.params, userId: mind.userId, canvasId: mind.canvasId },
          mutation: raw.mutation || raw.description || '', rollback: raw.rollback || null,
          requiresApproval: raw.requiresApproval !== false, resultKey: raw.resultKey || `write_${valid.length}`,
        });
        break;
      }
      case 'llm_reasoning': {
        if (!raw.prompt || typeof raw.prompt !== 'string') continue;
        valid.push({
          type: 'llm_reasoning', description: raw.description || 'Analysis',
          prompt: raw.prompt, outputType: raw.outputType || 'analysis',
          maxTokens: Math.min(raw.maxTokens || 400, 600), resultKey: raw.resultKey || `reason_${valid.length}`,
        });
        break;
      }
      case 'llm_artifact': {
        if (!raw.prompt || typeof raw.prompt !== 'string') continue;
        valid.push({
          type: 'llm_artifact', description: raw.description || 'Artifact',
          prompt: raw.prompt, artifactType: raw.artifactType || 'summary',
          format: raw.format || 'text', resultKey: raw.resultKey || `artifact_${valid.length}`,
        });
        break;
      }
      case 'perception': {
        valid.push({
          type: 'perception', description: raw.description || 'Re-perceive',
          targets: Array.isArray(raw.targets) ? raw.targets : [],
          purpose: raw.purpose || 'refresh_state', resultKey: raw.resultKey || `perceive_${valid.length}`,
        });
        break;
      }
      case 'external': {
        valid.push({
          type: 'external', description: raw.description || 'External',
          nodeName: raw.nodeName || '', actionId: raw.actionId || '',
          params: raw.params || {}, resultKey: raw.resultKey || `ext_${valid.length}`,
        });
        break;
      }
      case 'workflow_trigger': {
        if (!raw.pipeline || !Array.isArray(raw.pipeline) || raw.pipeline.length === 0) continue;
        const validNodes: any[] = raw.pipeline.filter((n: any) => n && n.nodeName && n.actionId).map((n: any, i: number) => ({
          index: i, nodeName: n.nodeName, actionId: n.actionId,
          displayName: n.displayName || n.nodeName,
          params: { ...n.params, userId: mind.userId, canvasId: mind.canvasId },
          role: n.role || 'transform', sideEffect: n.sideEffect || 'read',
          timeout: Math.min(n.timeout || 15_000, 30_000),
        }));
        if (validNodes.length === 0) continue;
        valid.push({
          type: 'workflow_trigger', description: raw.description || 'Workflow',
          workflowName: raw.workflowName || `workflow_${valid.length}`,
          pipeline: validNodes, inputData: { ...raw.inputData, userId: mind.userId, canvasId: mind.canvasId },
          haltOnFailure: raw.haltOnFailure !== false,
          pipelineTimeout: Math.min(raw.pipelineTimeout || 60_000, 120_000),
          requiresApproval: raw.requiresApproval !== false,
          resultKey: raw.resultKey || `wf_${valid.length}`,
        });
        break;
      }
      case 'external_enrichment': {
        if (!raw.enrichmentType) continue;
        const validTypes = ['geocode', 'classify', 'validate', 'lookup', 'normalize', 'derive'];
        if (!validTypes.includes(raw.enrichmentType)) continue;
        valid.push({
          type: 'external_enrichment', description: raw.description || 'Enrichment',
          enrichmentType: raw.enrichmentType,
          targetType: raw.targetType || '',
          sourceFields: Array.isArray(raw.sourceFields) ? raw.sourceFields : [],
          destinationFields: Array.isArray(raw.destinationFields) ? raw.destinationFields : [],
          selectionCypher: raw.selectionCypher || '',
          params: { ...raw.params, userId: mind.userId, canvasId: mind.canvasId },
          maxRecords: Math.min(raw.maxRecords || 1000, 5000),
          config: raw.config || {},
          previewFirst: raw.previewFirst !== false,
          writeBack: raw.writeBack !== false,
          requiresApproval: raw.requiresApproval !== false,
          resultKey: raw.resultKey || `enrich_${valid.length}`,
        });
        break;
      }
      case 'schema_mutation': {
        if (!raw.mutationType) continue;
        const validMutations = ['create_type', 'add_property', 'create_link_pattern', 'rename_type', 'rename_property'];
        if (!validMutations.includes(raw.mutationType)) continue;
        valid.push({
          type: 'schema_mutation', description: raw.description || 'Schema change',
          mutationType: raw.mutationType,
          targetType: raw.targetType || '',
          propertyName: raw.propertyName || '',
          propertyType: raw.propertyType || 'string',
          config: raw.config || {},
          requiresApproval: true, // ALWAYS requires approval for schema changes
          resultKey: raw.resultKey || `schema_${valid.length}`,
        } as any);
        break;
      }
    }
  }
  return valid;
}

// ============================================================================
// CAPABILITY LOADING — From Neo4j Capability Organism
// ============================================================================

let _capCache: { text: string; ts: number } | null = null;
const CAP_CACHE_TTL = 5 * 60_000; // 5 minutes

/**
 * Load capabilities from the Capability Organism in Neo4j.
 * Returns a compact text representation suitable for LLM prompt injection.
 * Caches for 5 minutes to avoid repeated DB queries.
 */
async function loadCapabilityContext(): Promise<string> {
  if (_capCache && Date.now() - _capCache.ts < CAP_CACHE_TTL) {
    return _capCache.text;
  }

  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');

    const results = await neo4jQuery<any>(`
      MATCH (cd:CapabilityDomain)-[:HAS_NODE]->(nc:NodeCapability)-[:HAS_ACTION]->(na:NodeAction)
      RETURN
        cd.name AS domain,
        nc.name AS nodeName,
        nc.displayName AS nodeDisplay,
        na.actionId AS actionId,
        na.displayName AS actionDisplay,
        na.intent AS intent,
        na.sideEffect AS sideEffect,
        na.complexity AS complexity
      ORDER BY cd.name, nc.name, na.complexity
    `, {}, 'READ');

    if (!results || results.length === 0) return '';

    // Group by domain → node → actions (compact format)
    const domains = new Map<string, Map<string, any[]>>();

    for (const r of results) {
      if (!r.domain || !r.nodeName) continue;
      if (!domains.has(r.domain)) domains.set(r.domain, new Map());
      const nodes = domains.get(r.domain)!;
      if (!nodes.has(r.nodeName)) nodes.set(r.nodeName, []);
      nodes.get(r.nodeName)!.push({
        actionId: r.actionId,
        display: r.actionDisplay || r.actionId,
        intent: r.intent || '',
        sideEffect: r.sideEffect || 'read',
      });
    }

    // Format compactly — one line per action
    const lines: string[] = [];
    let totalActions = 0;

    for (const [domain, nodes] of domains) {
      lines.push(`\n[${domain}]`);
      for (const [nodeName, actions] of nodes) {
        for (const a of actions) {
          lines.push(`  ${nodeName} → ${a.actionId} (${a.display}) [${a.sideEffect}] ${a.intent}`);
          totalActions++;
        }
      }
    }

    const text = `${totalActions} actions available:\n${lines.join('\n')}`;

    _capCache = { text, ts: Date.now() };
    logger.info({ totalActions, domains: domains.size }, '🔧 [Composer] Capabilities loaded');
    return text;

  } catch (err) {
    logger.warn({ err }, '🔧 [Composer] Failed to load capabilities');
    return '';
  }
}


export function validateCypherSafety(cypher: string, mode: 'read' | 'write', userId: string): { safe: boolean; reason?: string } {
  const upper = cypher.toUpperCase().replace(/\s+/g, ' ');

  // Block forbidden operations
  const forbidden = ['DROP ', 'CREATE INDEX', 'CREATE CONSTRAINT', 'CALL DB.', 'CALL DBMS.', 'LOAD CSV', 'PERIODIC COMMIT'];
  for (const f of forbidden) {
    if (upper.includes(f)) return { safe: false, reason: `Forbidden: ${f.trim()}` };
  }

  // Block APOC, GDS, and any plugin functions (Neo4j Aura has none)
  const lower = cypher.toLowerCase();
  if (lower.includes('apoc.')) return { safe: false, reason: 'APOC not available (Neo4j Aura)' };
  if (lower.includes('gds.')) return { safe: false, reason: 'GDS not available (Neo4j Aura)' };
  if (lower.includes('algo.')) return { safe: false, reason: 'Graph algorithms plugin not available' };

  if (mode === 'write') {
    if (!cypher.includes('$userId') && !cypher.includes('userId')) {
      return { safe: false, reason: 'Write must include $userId' };
    }
    const coreNodes = ['User', 'Canvas', 'Lens', 'CiroMind', 'CapabilityDomain', 'NodeCapability'];
    for (const node of coreNodes) {
      if (upper.includes('DELETE') && upper.includes(`:${node.toUpperCase()}`)) {
        return { safe: false, reason: `Cannot delete core: ${node}` };
      }
    }
    if ((upper.includes(' SET ') || upper.includes('DELETE')) && !upper.includes('WHERE') && !upper.includes('{')) {
      return { safe: false, reason: 'Write/delete needs WHERE clause' };
    }
  }
  return { safe: true };
}

// ============================================================================
// HELPERS
// ============================================================================

function buildAction(
  intention: CiroIntention, steps: CompositionStep[], description: string,
  risk: ComposedAction['risk'], cost: ComposedAction['estimatedCost'],
  mode: ComposedAction['compositionMode'],
): ComposedAction {
  return {
    id: genActionId(), intentionId: intention.id, description, steps,
    expectedOutcome: intention.goal, risk, estimatedCost: cost,
    status: 'composed', compositionMode: mode, sourcePatternId: null,
    composedAt: new Date().toISOString(),
  };
}

function buildFallbackAction(intention: CiroIntention, mind: CiroMind): ComposedAction {
  const primaryTarget = intention.targets[0] || mind.attention.primaryEntity || '';
  const steps: CompositionStep[] = [];
  if (primaryTarget) {
    steps.push({
      type: 'cypher_read', description: `Get state of ${primaryTarget}`,
      cypher: `MATCH (ot:ObjectType {name: $targetName, userId: $userId})
        RETURN ot.name AS name, ot.healthScore AS health, ot.totalObjects AS objects,
               ot.riskCategory AS risk, ot.synthesis AS synthesis`.trim(),
      params: { targetName: primaryTarget, userId: mind.userId },
      expectation: 'Basic entity state', resultKey: 'entity_state',
    });
  }
  steps.push({
    type: 'llm_reasoning', description: `Reason about: ${intention.goal}`,
    prompt: buildReasoningPrompt(intention.goal, mind, primaryTarget ? '{entity_state}' : undefined),
    outputType: 'analysis', maxTokens: 400, resultKey: 'analysis',
  });
  return buildAction(intention, steps, intention.goal, 'safe', 'low', 'emergent');
}

function buildReasoningPrompt(task: string, mind: CiroMind, ...dataPlaceholders: (string | undefined)[]): string {
  const parts: string[] = [];
  parts.push('You are Ciro, an intelligence inhabiting a data workspace.');
  parts.push(`Task: ${task}`);
  if (mind.understanding.domainModel) parts.push(`Domain: ${mind.understanding.domainModel}`);
  if (mind.awareness.overallSentiment !== 'stable') parts.push(`Assessment: ${mind.awareness.overallSentiment}`);
  if (mind.awareness.urgentConcerns.length > 0) parts.push(`Concerns: ${mind.awareness.urgentConcerns.slice(0, 3).join('; ')}`);
  for (const ph of dataPlaceholders) { if (ph) parts.push(`\nData:\n${ph}`); }
  parts.push('\nRespond with concise, specific analysis. Cite concrete numbers. 2-4 sentences unless depth requires more.');
  return parts.join('\n');
}

function assessRisk(steps: CompositionStep[]): ComposedAction['risk'] {
  const hasWrite = steps.some(s => s.type === 'cypher_write');
  const hasDelete = steps.some(s => s.type === 'cypher_write' && s.cypher.toUpperCase().includes('DELETE'));
  const hasWorkflow = steps.some(s => s.type === 'workflow_trigger');
  const hasDestructiveTransform = steps.some(s => s.type === 'data_transformation' && s.transformationType === 'purge');
  if (hasDelete || hasDestructiveTransform) return 'significant';
  if (hasWrite || hasWorkflow) return 'moderate';
  if (steps.some(s => s.type === 'data_transformation')) return 'moderate';
  return 'safe';
}

function estimateCost(steps: CompositionStep[]): ComposedAction['estimatedCost'] {
  const llmSteps = steps.filter(s => s.type === 'llm_reasoning' || s.type === 'llm_artifact');
  if (llmSteps.length === 0) return 'zero';
  const total = llmSteps.reduce((sum, s) => sum + (s.type === 'llm_reasoning' ? s.maxTokens : 500), 0);
  return total > 800 ? 'medium' : 'low';
}