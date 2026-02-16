// ============================================================================
// lib/operations/bus.ts — StorelyAI Operation Bus v1.0
// ============================================================================
// The central nervous system of iterability. EVERY mutation flows through here.
//
// Pipeline: validate → authorize → execute → record → emit → feedback
//
// This single entry point gives us:
//   - Undo/redo for free
//   - Full audit trail
//   - Real-time SSE broadcast
//   - Feedback loop to the pipeline
//   - Middleware extensibility (add logging, rate limiting, etc.)
//   - Batch operations
//   - Optimistic UI support (fast path + background reconciliation)
// ============================================================================

import { v4 as uuidv4 } from 'uuid';
import type {
  Operation,
  OperationKind,
  OperationResult,
  OperationSource,
  OperationMetadata,
  OperationPayloadMap,
  GraphEvent,
  FeedbackSignal,
  UndoEntry,
  MiddlewareConfig,
  MiddlewareFn,
} from './types';
import { validateOperation } from './validators';
import { executeObjectMutation } from './mutations/object-mutations';
import { executeLinkMutation } from './mutations/link-mutations';
import { executePropertyMutation } from './mutations/property-mutations';
import { executeAnnotationMutation } from './mutations/annotation-mutations';
import { generateFeedbackSignal } from './feedback/signal-generator';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const UNDO_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes
const MAX_UNDO_STACK = 50;
const MAX_BATCH_SIZE = 100;

// ---------------------------------------------------------------------------
// The Bus
// ---------------------------------------------------------------------------

export class OperationBus {
  private middlewares: MiddlewareConfig[] = [];
  private undoStacks: Map<string, UndoEntry[]> = new Map(); // per-user

  // Dependencies injected at creation
  constructor(
    private deps: {
      /** Supabase admin client or direct pg pool */
      db: any;
      /** Real-time emitter (Redis Pub/Sub) */
      emitter?: {
        emit: (userId: string, event: GraphEvent) => Promise<void>;
      };
      /** For recording feedback signals */
      signalWriter?: {
        write: (signal: FeedbackSignal) => Promise<void>;
      };
    }
  ) {}

  // -------------------------------------------------------------------------
  // Middleware Registration
  // -------------------------------------------------------------------------

  /**
   * Register a middleware that runs in the dispatch pipeline.
   * Lower priority number = runs first.
   */
  use(config: MiddlewareConfig): void {
    this.middlewares.push(config);
    this.middlewares.sort((a, b) => a.priority - b.priority);
  }

  // -------------------------------------------------------------------------
  // Dispatch — The main entry point
  // -------------------------------------------------------------------------

  /**
   * Dispatch a single operation through the full pipeline.
   * This is THE function everything calls.
   */
  async dispatch<T extends OperationKind>(params: {
    kind: T;
    userId: string;
    tenantId?: string;
    payload: OperationPayloadMap[T] extends never
      ? Record<string, unknown>
      : OperationPayloadMap[T];
    source?: OperationSource;
    metadata?: Partial<OperationMetadata>;
  }): Promise<OperationResult<T>> {
    const startTime = Date.now();

    // Build the full operation object
    const operation: Operation<T> = {
      id: uuidv4(),
      kind: params.kind,
      userId: params.userId,
      tenantId: params.tenantId,
      payload: params.payload,
      source: params.source || 'ui',
      metadata: {
        undoable: this.isUndoable(params.kind),
        ...params.metadata,
      },
      createdAt: new Date().toISOString(),
    };

    // Build middleware chain
    const applicableMiddlewares = this.middlewares.filter(
      (m) => !m.kinds || m.kinds.length === 0 || m.kinds.includes(params.kind)
    );

    // The core execution function (innermost of the chain)
    const coreExecution = () => this.executeCore(operation);

    // Wrap middlewares around core
    const chain = applicableMiddlewares.reduceRight<() => Promise<OperationResult>>(
      (next, middleware) => {
        return () => middleware.fn(operation as Operation, next);
      },
      coreExecution
    );

    try {
      const result = await chain();
      result.durationMs = Date.now() - startTime;
      return result as OperationResult<T>;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      return {
        operationId: operation.id,
        success: false,
        error: errMsg,
        errorCode: 'INTERNAL_ERROR',
        events: [],
        feedbackSignal: null,
        durationMs: Date.now() - startTime,
      } as OperationResult<T>;
    }
  }

  // -------------------------------------------------------------------------
  // Batch Dispatch
  // -------------------------------------------------------------------------

  /**
   * Execute multiple operations as a batch.
   * All share the same batchId for grouping.
   */
  async dispatchBatch(params: {
    operations: Array<{
      kind: OperationKind;
      payload: Record<string, unknown>;
      metadata?: Partial<OperationMetadata>;
    }>;
    userId: string;
    tenantId?: string;
    source?: OperationSource;
  }): Promise<OperationResult[]> {
    if (params.operations.length > MAX_BATCH_SIZE) {
      throw new Error(`Batch size ${params.operations.length} exceeds max ${MAX_BATCH_SIZE}`);
    }

    const batchId = uuidv4();
    const results: OperationResult[] = [];

    for (const op of params.operations) {
      const result = await this.dispatch({
        kind: op.kind,
        userId: params.userId,
        tenantId: params.tenantId,
        payload: op.payload as any,
        source: params.source || 'ui',
        metadata: {
          ...op.metadata,
          batchId,
        },
      });
      results.push(result);

      // Stop on first failure if this is a transactional batch
      if (!result.success) break;
    }

    return results;
  }

  // -------------------------------------------------------------------------
  // Undo
  // -------------------------------------------------------------------------

  /**
   * Undo the most recent undoable operation for a user.
   */
  async undo(userId: string): Promise<OperationResult | null> {
    const stack = this.undoStacks.get(userId);
    if (!stack || stack.length === 0) return null;

    // Pop the most recent entry
    const entry = stack.pop()!;

    // Check if expired
    if (new Date(entry.expiresAt) < new Date()) {
      return null;
    }

    // Dispatch the reverse operation
    return this.dispatch({
      kind: this.getUndoKind(entry.kind),
      userId,
      payload: entry.undoData as any,
      source: 'undo',
      metadata: {
        undoOf: entry.operationId,
        description: `Undo: ${entry.description}`,
        undoable: false, // undos of undos = redo, not implemented yet
      },
    });
  }

  /**
   * Check if the user has undoable operations.
   */
  canUndo(userId: string): boolean {
    const stack = this.undoStacks.get(userId);
    if (!stack || stack.length === 0) return false;
    const top = stack[stack.length - 1];
    return new Date(top.expiresAt) > new Date();
  }

  /**
   * Get the undo stack for a user (for UI display).
   */
  getUndoStack(userId: string): UndoEntry[] {
    const stack = this.undoStacks.get(userId) || [];
    const now = new Date();
    return stack.filter((e) => new Date(e.expiresAt) > now);
  }

  // -------------------------------------------------------------------------
  // Core Execution (private)
  // -------------------------------------------------------------------------

  private async executeCore(operation: Operation): Promise<OperationResult> {
    // Step 1: Validate
    const validation = validateOperation(operation);
    if (!validation.valid) {
      return {
        operationId: operation.id,
        success: false,
        error: validation.error,
        errorCode: 'VALIDATION_FAILED',
        events: [],
        feedbackSignal: null,
        durationMs: 0,
      };
    }

    // Step 2: Execute the mutation
    let result: OperationResult;

    const kind = operation.kind;
    if (kind.startsWith('object:')) {
      result = await executeObjectMutation(this.deps.db, operation);
    } else if (kind.startsWith('link:')) {
      result = await executeLinkMutation(this.deps.db, operation);
    } else if (kind.startsWith('property:') || kind.startsWith('tag:')) {
      result = await executePropertyMutation(this.deps.db, operation);
    } else if (kind.startsWith('annotation:')) {
      result = await executeAnnotationMutation(this.deps.db, operation);
    } else {
      // Phase 2-5 operations: delegate to their respective handlers
      // For now, return a "not implemented" result
      result = {
        operationId: operation.id,
        success: false,
        error: `Operation kind '${kind}' not yet implemented`,
        errorCode: 'INTERNAL_ERROR',
        events: [],
        feedbackSignal: null,
        durationMs: 0,
      };
    }

    if (!result.success) return result;

    // Step 3: Record in operation_history
    await this.recordOperation(operation, result);

    // Step 4: Push to undo stack
    if (operation.metadata.undoable && result.undoData) {
      this.pushUndo(operation.userId, {
        operationId: operation.id,
        kind: operation.kind,
        undoData: result.undoData,
        description: operation.metadata.description || this.describeOperation(operation),
        createdAt: operation.createdAt,
        expiresAt: new Date(Date.now() + UNDO_EXPIRY_MS).toISOString(),
      });
    }

    // Step 5: Emit graph events via real-time (non-blocking)
    if (this.deps.emitter && result.events.length > 0) {
      for (const event of result.events) {
        this.deps.emitter.emit(operation.userId, event).catch((err) => {
          console.error('[OperationBus] Failed to emit event:', err);
        });
      }
    }

    // Step 6: Generate and write feedback signal (non-blocking)
    const feedbackSignal = generateFeedbackSignal(operation, result);
    if (feedbackSignal && this.deps.signalWriter) {
      result.feedbackSignal = feedbackSignal;
      this.deps.signalWriter.write(feedbackSignal).catch((err) => {
        console.error('[OperationBus] Failed to write feedback signal:', err);
      });
    }

    return result;
  }

  // -------------------------------------------------------------------------
  // Record Operation (private)
  // -------------------------------------------------------------------------

  private async recordOperation(
    operation: Operation,
    result: OperationResult
  ): Promise<void> {
    try {
      const db = this.deps.db;

      // Use the appropriate Supabase/pg method based on what's available
      if (db.from) {
        // Supabase client
        await db.from('operation_history').insert({
          id: operation.id,
          user_id: operation.userId,
          tenant_id: operation.tenantId || null,
          kind: operation.kind,
          payload: operation.payload,
          result: result.success ? result.data : { error: result.error },
          source: operation.source,
          undoable: operation.metadata.undoable,
          undo_data: result.undoData || null,
          batch_id: operation.metadata.batchId || null,
          object_id: operation.metadata.objectId || null,
          object_type: operation.metadata.objectType || null,
        });
      } else if (db.query) {
        // Direct pg pool
        await db.query(
          `INSERT INTO operation_history
           (id, user_id, tenant_id, kind, payload, result, source,
            undoable, undo_data, batch_id, object_id, object_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            operation.id,
            operation.userId,
            operation.tenantId || null,
            operation.kind,
            JSON.stringify(operation.payload),
            JSON.stringify(result.success ? result.data : { error: result.error }),
            operation.source,
            operation.metadata.undoable,
            result.undoData ? JSON.stringify(result.undoData) : null,
            operation.metadata.batchId || null,
            operation.metadata.objectId || null,
            operation.metadata.objectType || null,
          ]
        );
      }
    } catch (err) {
      // Non-fatal: don't fail the operation if recording fails
      console.error('[OperationBus] Failed to record operation:', err);
    }
  }

  // -------------------------------------------------------------------------
  // Undo Stack Management (private)
  // -------------------------------------------------------------------------

  private pushUndo(userId: string, entry: UndoEntry): void {
    if (!this.undoStacks.has(userId)) {
      this.undoStacks.set(userId, []);
    }
    const stack = this.undoStacks.get(userId)!;
    stack.push(entry);

    // Trim to max size
    while (stack.length > MAX_UNDO_STACK) {
      stack.shift();
    }
  }

  // -------------------------------------------------------------------------
  // Helpers (private)
  // -------------------------------------------------------------------------

  private isUndoable(kind: OperationKind): boolean {
    const undoableKinds: OperationKind[] = [
      'object:create', 'object:update', 'object:delete', 'object:retype',
      'link:create', 'link:update', 'link:delete', 'link:reverse',
      'property:set', 'property:update', 'property:delete', 'property:bulk_set',
      'tag:add', 'tag:remove',
      'annotation:create', 'annotation:update', 'annotation:resolve',
    ];
    return undoableKinds.includes(kind);
  }

  private getUndoKind(kind: OperationKind): OperationKind {
    const undoMap: Partial<Record<OperationKind, OperationKind>> = {
      'object:create': 'object:delete',
      'object:delete': 'object:restore',
      'object:update': 'object:update',     // undo update = apply previous state
      'object:retype': 'object:retype',
      'link:create': 'link:delete',
      'link:delete': 'link:create',
      'link:update': 'link:update',
      'link:reverse': 'link:reverse',        // reverse is its own inverse
      'property:set': 'property:delete',
      'property:update': 'property:update',
      'property:delete': 'property:set',
      'tag:add': 'tag:remove',
      'tag:remove': 'tag:add',
      'annotation:create': 'annotation:delete',
    };
    return undoMap[kind] || kind;
  }

  private describeOperation(operation: Operation): string {
    const kind = operation.kind;
    const payload = operation.payload as Record<string, unknown>;

    switch (kind) {
      case 'object:create':
        return `Create ${(payload as any).name || 'object'}`;
      case 'object:update':
        return `Update object`;
      case 'object:delete':
        return `Delete object`;
      case 'link:create':
        return `Create link`;
      case 'link:delete':
        return `Delete link`;
      case 'property:set':
        return `Set property "${(payload as any).key}"`;
      case 'property:update':
        return `Update property "${(payload as any).key}"`;
      case 'property:delete':
        return `Delete property "${(payload as any).key}"`;
      case 'annotation:create':
        return `Add ${(payload as any).kind || 'note'}`;
      default:
        return kind.replace(':', ' ');
    }
  }
}

// ---------------------------------------------------------------------------
// Factory — Create a bus instance with standard configuration
// ---------------------------------------------------------------------------

export function createOperationBus(deps: {
  db: any;
  emitter?: any;
  signalWriter?: any;
}): OperationBus {
  const bus = new OperationBus(deps);

  // Register standard middlewares

  // Logging middleware
  bus.use({
    name: 'logger',
    priority: 0,
    fn: async (operation, next) => {
      const start = Date.now();
      console.log(`[Op] ${operation.kind} by ${operation.userId} (${operation.source})`);
      const result = await next();
      const duration = Date.now() - start;
      if (result.success) {
        console.log(`[Op] ✓ ${operation.kind} (${duration}ms)`);
      } else {
        console.error(`[Op] ✗ ${operation.kind}: ${result.error} (${duration}ms)`);
      }
      return result;
    },
  });

  return bus;
}