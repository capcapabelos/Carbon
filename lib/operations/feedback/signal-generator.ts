// ============================================================================
// lib/operations/feedback/signal-generator.ts — Feedback Loop v1.0
// ============================================================================
// THIS IS WHAT CLOSES THE LOOP.
//
// Every user action generates a data_signal of type 'user_action'.
// The pipeline-worker processes it like any other signal.
// The Reasoner learns from the user's behavior:
//   - User corrected a name → extractor was wrong → adjust future extraction
//   - User approved an action → that pattern is strong → reinforce it
//   - User rejected an action → that pattern is noise → suppress it
//   - User created a link → new relationship discovered → expand ontology
//   - User deleted an entity → it was noise → tighten extraction
//
// Over time, the system gets smarter because every interaction is a signal.
// ============================================================================

import type {
  Operation,
  OperationResult,
  FeedbackSignal,
  FeedbackSignalType,
  OperationKind,
} from '../types';

// ---------------------------------------------------------------------------
// Main Generator
// ---------------------------------------------------------------------------

/**
 * Generate a feedback signal from a completed operation.
 * Returns null if this operation type doesn't generate feedback.
 */
export function generateFeedbackSignal(
  operation: Operation,
  result: OperationResult
): FeedbackSignal | null {
  if (!result.success) return null;

  const generator = SIGNAL_GENERATORS[operation.kind];
  if (!generator) return null;

  const signal = generator(operation, result);
  if (!signal) return null;

  return {
    sourceId: `user_action:${operation.id}`,
    userId: operation.userId,
    serviceType: 'user_action',
    signalType: signal.type,
    payload: {
      operationId: operation.id,
      operationKind: operation.kind,
      source: operation.source,
      objectId: operation.metadata.objectId,
      objectType: operation.metadata.objectType,
      timestamp: operation.createdAt,
      uiContext: operation.metadata.uiContext,
      ...signal.data,
    },
  };
}

// ---------------------------------------------------------------------------
// Signal Generator per Operation Kind
// ---------------------------------------------------------------------------

interface SignalOutput {
  type: FeedbackSignalType;
  data: Record<string, unknown>;
}

type SignalGeneratorFn = (
  operation: Operation,
  result: OperationResult
) => SignalOutput | null;

const SIGNAL_GENERATORS: Partial<Record<OperationKind, SignalGeneratorFn>> = {

  // -----------------------------------------------------------------------
  // Object operations → entity feedback
  // -----------------------------------------------------------------------

  'object:create': (op, result) => ({
    type: 'entity_creation',
    data: {
      name: (op.payload as any).name,
      typeId: (op.payload as any).typeId,
      properties: (op.payload as any).properties || {},
      coordinates: (op.payload as any).coordinates,
      // Signal to the Reasoner: the user created this entity manually.
      // If the pipeline missed it, it should learn to detect similar entities.
      feedback: 'User created an entity that the pipeline did not extract.',
    },
  }),

  'object:update': (op, result) => {
    const updates = (op.payload as any).updates || {};
    // Only generate feedback if the user changed the name (correction)
    if (!updates.name) return null;

    return {
      type: 'entity_correction',
      data: {
        field: 'name',
        oldValue: (result.undoData as any)?.updates?.name,
        newValue: updates.name,
        feedback: 'User corrected the entity name. The extractor produced an incorrect name.',
      },
    };
  },

  'object:delete': (op) => ({
    type: 'entity_deletion',
    data: {
      reason: (op.payload as any).reason || 'user_deleted',
      feedback: 'User deleted this entity. It may have been noise, a duplicate, or irrelevant.',
    },
  }),

  'object:merge': (op) => ({
    type: 'entity_merge',
    data: {
      primaryId: (op.payload as any).primaryId,
      mergedIds: (op.payload as any).mergeIds,
      feedback: 'User merged duplicate entities. The resolver failed to detect these as the same entity.',
    },
  }),

  'object:retype': (op, result) => ({
    type: 'entity_retype',
    data: {
      previousTypeId: (result as any)?.data?.previousTypeId,
      newTypeId: (op.payload as any).newTypeId,
      feedback: 'User changed the entity type. The classifier assigned the wrong type.',
    },
  }),

  // -----------------------------------------------------------------------
  // Link operations → relationship feedback
  // -----------------------------------------------------------------------

  'link:create': (op) => ({
    type: 'link_creation',
    data: {
      sourceId: (op.payload as any).sourceId,
      targetId: (op.payload as any).targetId,
      linkTypeId: (op.payload as any).linkTypeId,
      label: (op.payload as any).label,
      feedback: 'User created a relationship that the pipeline did not detect.',
    },
  }),

  'link:delete': (op, result) => ({
    type: 'link_deletion',
    data: {
      sourceId: result.undoData?.sourceId,
      targetId: result.undoData?.targetId,
      label: result.undoData?.label,
      feedback: 'User deleted a relationship. It may have been a false positive from the extractor.',
    },
  }),

  // -----------------------------------------------------------------------
  // Property operations → data quality feedback
  // -----------------------------------------------------------------------

  'property:set': (op, result) => {
    // Only interesting if it's overwriting an existing value (correction)
    if (!result.undoData?.value) return null;

    return {
      type: 'entity_correction',
      data: {
        field: (op.payload as any).key,
        oldValue: result.undoData.value,
        newValue: (op.payload as any).value,
        feedback: `User corrected property "${(op.payload as any).key}". Previous value was wrong.`,
      },
    };
  },

  'property:update': (op, result) => ({
    type: 'entity_correction',
    data: {
      field: (op.payload as any).key,
      oldValue: result.undoData?.value || (op.payload as any).previousValue,
      newValue: (op.payload as any).value,
      feedback: `User updated property "${(op.payload as any).key}".`,
    },
  }),

  // -----------------------------------------------------------------------
  // Annotation operations → correction/feedback signals
  // -----------------------------------------------------------------------

  'annotation:create': (op) => {
    const payload = op.payload as any;
    if (payload.kind !== 'correction' && payload.kind !== 'flag') return null;

    return {
      type: 'annotation_correction',
      data: {
        annotationKind: payload.kind,
        targetProperty: payload.targetProperty,
        suggestedValue: payload.suggestedValue,
        content: payload.content,
        priority: payload.priority,
        feedback: payload.kind === 'correction'
          ? `User flagged a correction on property "${payload.targetProperty}".`
          : `User flagged this entity for review (priority: ${payload.priority || 'normal'}).`,
      },
    };
  },

  'annotation:resolve': (op) => {
    const payload = op.payload as any;
    return {
      type: payload.applied ? 'entity_correction' : 'general_feedback',
      data: {
        annotationId: payload.annotationId,
        applied: payload.applied,
        resolution: payload.resolution,
        feedback: payload.applied
          ? 'User applied a correction. The original data was wrong.'
          : 'User reviewed but did not apply the correction.',
      },
    };
  },

  // -----------------------------------------------------------------------
  // Phase 2: Action feedback (stubs)
  // -----------------------------------------------------------------------

  'action:approve': (op) => ({
    type: 'action_approved',
    data: {
      actionId: (op.payload as any).actionId,
      reason: (op.payload as any).reason,
      feedback: 'User approved a proposed action. The pattern that generated it is valuable.',
    },
  }),

  'action:reject': (op) => ({
    type: 'action_rejected',
    data: {
      actionId: (op.payload as any).actionId,
      reason: (op.payload as any).reason,
      feedback: 'User rejected a proposed action. The pattern may be noise or the action was inappropriate.',
    },
  }),

  'pattern:confirm': (op) => ({
    type: 'pattern_confirmed',
    data: {
      patternId: (op.payload as any).patternId,
      reason: (op.payload as any).reason,
      feedback: 'User confirmed this pattern is real and valuable. Increase its weight.',
    },
  }),

  'pattern:dismiss': (op) => ({
    type: 'pattern_dismissed',
    data: {
      patternId: (op.payload as any).patternId,
      reason: (op.payload as any).reason,
      feedback: 'User dismissed this pattern as noise. Decrease its weight or suppress it.',
    },
  }),
};

// ---------------------------------------------------------------------------
// Signal Writer — Writes feedback signals to data_signals table
// ---------------------------------------------------------------------------

/**
 * Creates a signal writer that inserts feedback signals into data_signals.
 * This is what connects user actions back to the pipeline.
 */
export function createSignalWriter(db: any) {
  return {
    async write(signal: FeedbackSignal): Promise<void> {
      try {
        if (db.from) {
          await db.from('data_signals').insert({
            source_id: signal.sourceId,
            user_id: signal.userId,
            service_type: signal.serviceType,
            signal_type: signal.signalType,
            payload: signal.payload,
            processed: false,
          });
        } else {
          await db.query(
            `INSERT INTO data_signals (source_id, user_id, service_type, signal_type, payload, processed)
             VALUES ($1, $2, $3, $4, $5, false)
             ON CONFLICT (source_id) DO NOTHING`,
            [
              signal.sourceId,
              signal.userId,
              signal.serviceType,
              signal.signalType,
              JSON.stringify(signal.payload),
            ]
          );
        }
        // The pg NOTIFY 'pipeline_signal_ready' trigger fires automatically
        // → pipeline-worker picks it up → Reasoner processes it
        console.log(`[Feedback] Signal written: ${signal.signalType} for ${signal.sourceId}`);
      } catch (err) {
        console.error('[Feedback] Failed to write signal:', err);
      }
    },
  };
}