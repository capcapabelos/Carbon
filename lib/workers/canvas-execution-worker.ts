/**
 * Canvas Workflow Execution Worker
 * v2.0 — workspace paradigm. Service-role reads now filter by `workspace_id`
 * (RLS bypass demands explicit tenancy). Column rename: canvas_workflows.user_id
 * is now `created_by` (kept for audit only — workspace_id is the tenancy key).
 *
 * Reads workflow graph from `canvas_workflows`, executes nodes server-side
 * using the executor registry, and emits realtime events for live animations.
 *
 * Note on userId: still threaded through executors and Redis SSE channels
 * (`rt:${userId}`). Workspace-aware credential selection is a follow-up.
 */

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { emitRealtimeEvent } from '@/lib/realtime/emitter';
import { getExecutor, normalizeNodeType, hasExecutor } from '@/lib/executors/registry';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import { resolveCredentialMapping } from '@/lib/executors/utils/credential-map';
import { preprocessExecutionRequest } from '@/lib/executors/actiontype/request-preprocessor';
import { resolvePinnedVersionId } from '@/lib/executors/actiontype/version-pin';
import {
  CHAIN_PARAM_UPSTREAM,
  CHAIN_PARAM_ROOT,
  CHAIN_PARAM_DEPTH,
} from '@/lib/chains';
import {
  buildStepOutputs,
  STEP_OUTPUTS_KEY,
  type StepOutputsPayload,
} from './canvas-data-lineage';
import {
  createRootContext,
  serializeContext,
  flushAll,
  type ExecutionContext,
} from '@/lib/observability';
import type { CanvasExecutionJobData } from './schedule/schedule-manager';

const LOG_PREFIX = '[CANVAS-EXEC]';

// ============================================================================
// TYPES
// ============================================================================

interface SerializedNode {
  id: string;
  type: string;
  data: {
    nodeName?: string;
    label?: string;
    parameters?: Record<string, any>;
    params?: Record<string, any>;
    render?: { options?: { trigger?: boolean } };
    inputs?: any[];
    outputs?: any[];
    [key: string]: any;
  };
  position: { x: number; y: number };
}

/** n8n connection format: { [sourceNodeId]: { main: [[{ node, type, index }]] } } */
type N8nConnections = Record<string, { [outputType: string]: Array<Array<{ node: string; type: string; index: number }>> }>;

// ============================================================================
// GRAPH TRAVERSAL
// ============================================================================

function buildAdjacencyList(connections: N8nConnections): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const [sourceId, outputs] of Object.entries(connections)) {
    const children: string[] = [];
    for (const outputType of Object.values(outputs)) {
      for (const connectionGroup of outputType) {
        for (const conn of connectionGroup) {
          children.push(conn.node);
        }
      }
    }
    adj.set(sourceId, children);
  }
  return adj;
}

function bfsExecutionOrder(triggerNodeId: string, adj: Map<string, string[]>): string[] {
  const order: string[] = [];
  const visited = new Set<string>();
  const queue = [triggerNodeId];

  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);
    order.push(nodeId);
    const children = adj.get(nodeId) || [];
    for (const child of children) {
      if (!visited.has(child)) queue.push(child);
    }
  }

  return order;
}

/** Find the parent node of a given node from the adjacency list */
function findParentNodeId(nodeId: string, adj: Map<string, string[]>): string | undefined {
  for (const [sourceId, children] of adj) {
    if (children.includes(nodeId)) return sourceId;
  }
  return undefined;
}

// ============================================================================
// NODE EXECUTION
// ============================================================================

/**
 * Fase 6.7 — hint de chain lineage que el canvas-worker pasa al wrapper
 * para construir el DAG de causalidad dentro de la cadena.
 */
interface ChainHint {
  upstreamExecutionId: string;
  rootExecutionId:     string;
  depth:               number;
}

async function executeNode(
  node: SerializedNode,
  inputData: any[],
  userId: string,
  workspaceId: string,
  canvasObsContextSerialized: string | null,
  chainHint: ChainHint | null,
  stepOutputs: StepOutputsPayload | null,
): Promise<{
  success: boolean;
  data?: any[];
  error?: string;
  executionTime: number;
  /** Fase 6.7 — si el node corrió vía wrapper, su executionRowId. */
  executionRowId?: string;
}> {
  const startTime = Date.now();
  const nodeName = node.data?.nodeName || node.data?.label || node.id;
  const params = node.data?.parameters || node.data?.params || {};
  const resource = params.resource || '';
  const operation = params.operation || '';

  // Trigger nodes return timestamp data (no external call needed)
  const isTrigger = node.data?.render?.options?.trigger === true ||
    (nodeName || '').toLowerCase().includes('trigger');

  if (isTrigger) {
    const now = new Date();
    const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];

    return {
      success: true,
      data: [{
        json: {
          timestamp: now.toISOString(),
          'Day of week': daysOfWeek[now.getDay()],
          Year: now.getFullYear(),
          Month: months[now.getMonth()],
          'Day of month': now.getDate(),
          Hour: String(now.getHours()).padStart(2, '0'),
          Minute: String(now.getMinutes()).padStart(2, '0'),
          Second: String(now.getSeconds()).padStart(2, '0'),
        },
      }],
      executionTime: Date.now() - startTime,
    };
  }

  // Non-trigger nodes: call executor
  const normalizedType = normalizeNodeType(nodeName);

  if (!hasExecutor(nodeName)) {
    return {
      success: false,
      error: `No executor for node type: ${normalizedType}`,
      executionTime: Date.now() - startTime,
    };
  }

  const executor = getExecutor(nodeName)!;

  // For action_type nodes, resolve the underlying service BEFORE
  // credential lookup and propagate the id/workspace into params.
  let credentialLookupType: string;
  let preparedParams: Record<string, any>;
  try {
    const pre = await preprocessExecutionRequest(nodeName, params, workspaceId);
    credentialLookupType = pre.credentialLookupType;
    preparedParams       = pre.effectiveParameters;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to preprocess action type request',
      executionTime: Date.now() - startTime,
    };
  }

  const credMapping = resolveCredentialMapping(credentialLookupType);
  let credentials = await getUserCredentials(userId, credMapping.serviceType, credMapping.credentialType);

  if (!credentials && credMapping.alternativeTypes) {
    for (const altType of credMapping.alternativeTypes) {
      credentials = await getUserCredentials(userId, credMapping.serviceType, altType);
      if (credentials) break;
    }
  }

  if (!credentials) {
    return {
      success: false,
      error: `No credentials for service: ${credentialLookupType}`,
      executionTime: Date.now() - startTime,
    };
  }

  // Clean parameters — strip framework-level keys but keep wrapper helpers.
  // Fase 8.2 — `__stepOutputs` se añade como preserved para que el wrapper
  // lo vea en request.parameters y pueda pasarlo al mapping context.
  const PRESERVED = new Set([
    'actionTypeId', '__workspaceId', '__upstreamItem', '__executionId', '__obsContext',
    STEP_OUTPUTS_KEY,
  ]);
  const cleanParams: Record<string, any> = {};
  for (const [key, value] of Object.entries(preparedParams)) {
    if (PRESERVED.has(key)) { cleanParams[key] = value; continue; }
    if (value === undefined || value === null || value === '') continue;
    if (['authentication', 'resource', 'operation'].includes(key)) continue;
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
    cleanParams[key] = value;
  }

  // Fase 0.5 — propagar el contexto canvas-level al action type wrapper
  // para que comparta rootTraceId con toda la cadena. El wrapper lo
  // adopta en `adoptParentContext` y crea su propio span hijo.
  if (canvasObsContextSerialized) {
    cleanParams.__obsContext = canvasObsContextSerialized;
  }
  if (!cleanParams.__workspaceId) {
    cleanParams.__workspaceId = workspaceId;
  }

  // Fase 6.7 — inyectar chain lineage al wrapper si tenemos upstream.
  // Roots del canvas (primer nodo o sin parent) no llevan hint →
  // wrapper los trata como chain roots naturales (depth=0, self-root).
  if (chainHint) {
    cleanParams[CHAIN_PARAM_UPSTREAM] = chainHint.upstreamExecutionId;
    cleanParams[CHAIN_PARAM_ROOT]     = chainHint.rootExecutionId;
    cleanParams[CHAIN_PARAM_DEPTH]    = chainHint.depth;
  }

  // Fase 8.2 — data lineage: outputs de nodos previos, indexados por
  // nodeId. Habilita el contrato `stepped` (Q4): el wrapper lo pasa
  // al mapping resolver para que expressions puedan referir
  // $step.<nodeId>.output.<field>. Si el canvas aún no tiene nodos
  // previos (primer nodo del DAG), stepOutputs = null → no inyecta.
  if (stepOutputs && Object.keys(stepOutputs).length > 0) {
    cleanParams[STEP_OUTPUTS_KEY] = stepOutputs;
  }

  // Fase 9.1.1.2 — version pinning. `node.data.actionTypeVersionId`
  // lo backfilled la migration 9.1.1.0 en workflows existentes y lo
  // seteará el builder en drop (9.1.1.3). Inyectado, el wrapper
  // (9.1.1.1) lo honra y carga esa versión exacta — eliminando la
  // mutación silenciosa cuando alguien edita el action_type. Si el
  // nodo es huérfano (sin pinning), el wrapper cae a current_version
  // — comportamiento idéntico a pre-Fase 9.1.1.
  const pinnedVersionId = resolvePinnedVersionId(node.data?.actionTypeVersionId);
  if (pinnedVersionId) {
    cleanParams.__actionTypeVersionId = pinnedVersionId;
  }

  try {
    const result = await executor.execute({
      resource,
      operation,
      parameters: cleanParams,
      credentials,
      userId,
    });

    const outputData = Array.isArray(result.data) ? result.data : [result.data];
    // Fase 6.7 — el wrapper expone executionRowId en meta para que
    // tracqueemos la lineage nodo-a-nodo dentro del canvas.
    const execRowId = typeof (result.meta as any)?.executionRowId === 'string'
      ? (result.meta as any).executionRowId as string
      : undefined;

    return {
      success: result.success,
      data: result.success ? outputData : undefined,
      executionRowId: execRowId,
      error: result.error,
      executionTime: Date.now() - startTime,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Execution failed',
      executionTime: Date.now() - startTime,
    };
  }
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processCanvasExecution(job: Job<CanvasExecutionJobData>): Promise<void> {
  const { workflowId, userId, workspaceId } = job.data;
  const executionId = `exec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // Fase 0.5 — ExecutionContext canvas-level: raíz de la cadena de
  // observabilidad. NO emite eventos propios (no hay fila en
  // action_type_executions para este canvas), pero propaga traceId y
  // rootTraceId a todos los action types que dispare, unificándolos
  // bajo una misma cadena consultable por rootTraceId.
  //
  // actionTypeId se deja como el workflowId a efectos de agrupación
  // lógica; los action types hijos sobrescriben con el suyo al adoptar.
  const canvasObsCtx: ExecutionContext = createRootContext({
    executionId:  executionId,          // sintético; no persiste
    workspaceId,
    userId,
    actionTypeId: workflowId,           // proxy-id del canvas
    source:       'canvas',
  });
  const canvasObsSerialized = serializeContext(canvasObsCtx);

  workerLogger.info(
    { workflowId, executionId, workspaceId, traceId: canvasObsCtx.traceId },
    `${LOG_PREFIX} Starting execution`,
  );

  if (!workspaceId) {
    workerLogger.error(
      { workflowId, jobId: job.id },
      `${LOG_PREFIX} Job missing workspaceId — refusing to run (tenancy guard)`,
    );
    return;
  }

  // 1. Load workflow — service-role bypasses RLS, so we filter by workspace_id
  // explicitly to enforce tenancy.
  const { data: workflow, error: fetchError } = await supabaseAdmin
    .from('canvas_workflows')
    .select('*')
    .eq('id', workflowId)
    .eq('workspace_id', workspaceId)
    .single();

  if (fetchError || !workflow) {
    workerLogger.error({ workflowId, workspaceId, fetchError }, `${LOG_PREFIX} Workflow not found`);
    await emitRealtimeEvent(userId, 'workflow:execution-error', {
      workflowId, executionId, error: 'Workflow not found',
    });
    return;
  }

  if (!workflow.is_active) {
    workerLogger.info({ workflowId }, `${LOG_PREFIX} Workflow is inactive, skipping`);
    return;
  }

  const nodes: SerializedNode[] = workflow.nodes || [];
  const connections: N8nConnections = workflow.connections || {};

  if (nodes.length === 0) {
    workerLogger.warn({ workflowId }, `${LOG_PREFIX} Workflow has no nodes`);
    return;
  }

  // 2. Find trigger node
  const triggerNode = nodes.find((n) => {
    const name = (n.data?.nodeName || '').toLowerCase();
    return name.includes('trigger') ||
      n.data?.render?.options?.trigger === true ||
      (Array.isArray(n.data?.inputs) && n.data.inputs.length === 0);
  });

  if (!triggerNode) {
    workerLogger.error({ workflowId }, `${LOG_PREFIX} No trigger node found`);
    await emitRealtimeEvent(userId, 'workflow:execution-error', {
      workflowId, executionId, error: 'No trigger node found',
    });
    return;
  }

  // 3. Build graph and BFS execution order
  const adj = buildAdjacencyList(connections);
  const executionOrder = bfsExecutionOrder(triggerNode.id, adj);

  // Emit execution started
  workerLogger.info({ workflowId, executionId, totalNodes: executionOrder.length, userId }, `${LOG_PREFIX} Emitting execution-started to rt:${userId}`);
  const emitResult = await emitRealtimeEvent(userId, 'workflow:execution-started', {
    workflowId, executionId, totalNodes: executionOrder.length,
  });
  workerLogger.info({ emitResult }, `${LOG_PREFIX} emitRealtimeEvent result`);

  // 4. Execute nodes sequentially
  let lastOutputData: any[] = [];
  let successCount = 0;
  let hasError = false;
  const totalStartTime = Date.now();

  // Fase 6.7 — tracking de lineage dentro del canvas. Cada nodo que corra
  // vía wrapper expone su executionRowId; lo usamos para encadenar hijos.
  interface NodeExecInfo { executionRowId: string; depth: number; }
  const nodeExecInfo = new Map<string, NodeExecInfo>();
  let canvasChainRoot: string | null = null;

  // Fase 8.2 — data lineage dentro del canvas. Map ordenado por
  // ejecución (insertion order = BFS order). Cada nodo recibe un
  // snapshot de los outputs de todos los nodos previos, indexados por
  // nodeId estable. Con cap 256KB + FIFO drop en `buildStepOutputs`.
  const nodeOutputs = new Map<string, any>();

  for (const nodeId of executionOrder) {
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const parentId = findParentNodeId(nodeId, adj);

    // Emit node started + edge running
    await emitRealtimeEvent(userId, 'workflow:node-started', {
      workflowId, executionId, nodeId, nodeName: node.data?.label || nodeId,
    });

    if (parentId) {
      await emitRealtimeEvent(userId, 'workflow:edge-running', {
        workflowId, executionId, sourceNodeId: parentId, targetNodeId: nodeId,
      });
    }

    // Small delay so frontend can show the running animation
    await new Promise((r) => setTimeout(r, 300));

    // Fase 6.7 — chain hint basado en el parent inmediato del DAG.
    // Si el parent corrió vía wrapper, su executionRowId es el upstream
    // del nodo actual. Root del canvas se establece al primer hit.
    const parentInfo = parentId ? nodeExecInfo.get(parentId) : null;
    const chainHint = parentInfo && canvasChainRoot
      ? {
          upstreamExecutionId: parentInfo.executionRowId,
          rootExecutionId:     canvasChainRoot,
          depth:               parentInfo.depth + 1,
        }
      : null;

    // Fase 8.2 — snapshot de outputs previos para el nodo actual.
    // Si estamos en el primer nodo del DAG (sin parent o con trigger
    // como único parent), el payload estará vacío y NO se inyecta.
    const stepOutputsSnapshot = nodeOutputs.size > 0
      ? buildStepOutputs(nodeOutputs).payload
      : null;

    // Execute (con contexto canvas-level propagado para observabilidad + chain).
    const result = await executeNode(
      node,
      lastOutputData,
      userId,
      workspaceId,
      canvasObsSerialized,
      chainHint,
      stepOutputsSnapshot,
    );

    // Fase 6.7 — capturamos el executionRowId para que el próximo nodo
    // en el DAG lo use como su upstream.
    if (result.executionRowId) {
      const newDepth = parentInfo ? parentInfo.depth + 1 : 0;
      nodeExecInfo.set(nodeId, { executionRowId: result.executionRowId, depth: newDepth });
      if (canvasChainRoot === null) canvasChainRoot = result.executionRowId;
    }

    if (result.success && result.data) {
      successCount++;
      lastOutputData = result.data;
      // Fase 8.2 — data lineage: persistir output por nodeId para que
      // los nodos descendientes puedan referenciarlo via $step.<nodeId>.
      nodeOutputs.set(nodeId, result.data);

      await emitRealtimeEvent(userId, 'workflow:node-success', {
        workflowId, executionId, nodeId,
        outputData: result.data,
        itemCount: result.data.length,
        executionTime: result.executionTime,
      });

      if (parentId) {
        await emitRealtimeEvent(userId, 'workflow:edge-success', {
          workflowId, executionId,
          sourceNodeId: parentId, targetNodeId: nodeId,
          itemCount: result.data.length,
        });
      }
    } else {
      hasError = true;

      await emitRealtimeEvent(userId, 'workflow:node-error', {
        workflowId, executionId, nodeId,
        error: result.error || 'Unknown error',
        executionTime: result.executionTime,
      });

      if (parentId) {
        await emitRealtimeEvent(userId, 'workflow:edge-error', {
          workflowId, executionId,
          sourceNodeId: parentId, targetNodeId: nodeId,
        });
      }

      workerLogger.error(
        { workflowId, executionId, nodeId, error: result.error },
        `${LOG_PREFIX} Node execution failed, stopping workflow`,
      );
      break;
    }
  }

  const totalTime = Date.now() - totalStartTime;

  // 5. Emit final status
  if (hasError) {
    await emitRealtimeEvent(userId, 'workflow:execution-error', {
      workflowId, executionId,
      totalNodes: executionOrder.length,
      successNodes: successCount,
      totalTime,
    });
  } else {
    await emitRealtimeEvent(userId, 'workflow:execution-complete', {
      workflowId, executionId,
      totalNodes: executionOrder.length,
      successNodes: successCount,
      totalTime,
    });
  }

  // 6. Update workflow meta — scoped by workspace_id under service role.
  const meta = workflow.meta || {};
  await supabaseAdmin
    .from('canvas_workflows')
    .update({
      meta: {
        ...meta,
        last_execution: {
          executionId,
          timestamp: new Date().toISOString(),
          success: !hasError,
          totalNodes: executionOrder.length,
          successNodes: successCount,
          totalTime,
        },
      },
    })
    .eq('id', workflowId)
    .eq('workspace_id', workspaceId);

  workerLogger.info(
    { workflowId, executionId, success: !hasError, totalTime, successCount, traceId: canvasObsCtx.traceId },
    `${LOG_PREFIX} Execution ${hasError ? 'failed' : 'completed'}`,
  );

  // Fase 0.5 — flush eventos de observabilidad emitidos por los
  // action types descendientes antes de cerrar el worker.
  await flushAll();
}

// ============================================================================
// WORKER STARTUP
// ============================================================================

export function startCanvasExecutionWorker(): Worker {
  const worker = new Worker<CanvasExecutionJobData>(
    QUEUE_NAMES.CANVAS_WORKFLOW_EXECUTION,
    processCanvasExecution,
    {
      connection: createRedisConnection(),
      concurrency: 5,
      limiter: { max: 20, duration: 1000 },
    },
  );

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, workflowId: job.data.workflowId }, `${LOG_PREFIX} Job completed`);
  });

  worker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, workflowId: job?.data?.workflowId, error: err.message },
      `${LOG_PREFIX} Job failed`,
    );
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, `${LOG_PREFIX} Worker error`);
  });

  workerLogger.info(`${LOG_PREFIX} Canvas Execution Worker started (concurrency: 5)`);

  return worker;
}
