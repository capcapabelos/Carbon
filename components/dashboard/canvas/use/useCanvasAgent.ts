// components/dashboard/canvas/use/useCanvasAgent.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Canvas Agent Hook — Connects a fine-tuned model to the canvas runtime.
//
// Responsibilities:
// 1. Maintain conversation history with the model
// 2. Serialize current canvas state before each request
// 3. Send requests to POST /api/canvas-workflows/agent
// 4. Parse structured AgentResponse
// 5. Apply actions to the canvas (add nodes, create sheets, etc.)
// 6. Manage agent lifecycle (loading, thinking, applying, error)
//
// Usage:
//   const agent = useCanvasAgent({
//     workflowId: currentWorkflow.id,
//     projectFolderId: currentWorkflow.folderId,
//     agentConfig: { modelId, provider, trainingRunId, systemPrompt, mode, tags },
//   });
//
//   agent.send("Build me a pipeline that extracts BSEG data and loads it into S3");
// ═══════════════════════════════════════════════════════════════════════════════

import { useCallback, useRef, useState } from 'react';
import { useReactFlow } from 'reactflow';
import type { Node, Edge } from 'reactflow';

import type {
  AgentAction,
  AgentConfig,
  AgentMessage,
  AgentResponse,
  AgentStatus,
  AgentCanvasState,
  ActionResult,
  CreateSheetAction,
  UpsertNodesAction,
  RemoveNodesAction,
} from '@/lib/canvas/agent/agent-protocol.types';

import type { SerializedNode, N8nConnections } from '@/lib/canvas/types';

// ─── Imports from the existing canvas stack ──────────────────────────────────
// These are the real functions from your codebase:

import {
  serializeNodes,
  deserializeNodes,
  edgesToConnections,
  connectionsToEdges,
} from '@/lib/canvas/serialization';

import { useCanvasWorkflowStore } from './useCanvasWorkflowStore';

// ─── Types ──────────────────────────────────────────────────────────────────

interface UseCanvasAgentOptions {
  /** Current workflow (sheet) ID */
  workflowId: string;
  /** Project folder ID — the agent lives here and can see all sheets */
  projectFolderId: string;
  /** Project ID — needed for creating new sheets */
  projectId: string;
  /** Folder path — needed for creating new sheets */
  folderPath: string;
  /** Agent configuration from the loaded training run */
  agentConfig: AgentConfig;
  /** User ID for API calls */
  userId: string;
  /** Callback when agent creates a new sheet */
  onSheetCreated?: (sheetId: string, name: string) => void;
  /** Callback when agent modifies nodes (for undo/redo integration) */
  onNodesChanged?: (action: 'add' | 'update' | 'remove', nodeIds: string[]) => void;
}

interface UseCanvasAgentReturn {
  /** Send a message to the agent */
  send: (text: string) => Promise<void>;
  /** Conversation history */
  messages: AgentMessage[];
  /** Current agent status */
  status: AgentStatus;
  /** Error message if status === 'error' */
  error: string | null;
  /** Approve pending actions (supervised mode) */
  approve: () => Promise<void>;
  /** Reject pending actions (supervised mode) */
  reject: () => void;
  /** Pending actions waiting for approval */
  pendingActions: AgentAction[] | null;
  /** Clear conversation and reset */
  reset: () => void;
  /** Whether the agent is configured and ready */
  isReady: boolean;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function generateMessageId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Hook Implementation ────────────────────────────────────────────────────

export function useCanvasAgent(options: UseCanvasAgentOptions): UseCanvasAgentReturn {
  const {
    workflowId,
    projectFolderId,
    projectId,
    folderPath,
    agentConfig,
    userId,
    onSheetCreated,
    onNodesChanged,
  } = options;

  // ── State ───────────────────────────────────────────────────────────────
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pendingActions, setPendingActions] = useState<AgentAction[] | null>(null);
  const pendingResponseRef = useRef<AgentResponse | null>(null);

  // ── ReactFlow instance (for reading current nodes/edges) ──────────────
  const reactFlowInstance = useReactFlow();

  // ── Zustand store (for project-level operations) ──────────────────────
  const store = useCanvasWorkflowStore();

  // ── Build canvas state snapshot ───────────────────────────────────────
  const buildCanvasState = useCallback((): AgentCanvasState => {
    const nodes = reactFlowInstance.getNodes();
    const edges = reactFlowInstance.getEdges();

    // Serialize using the existing serialization functions
    const serializedNodes = serializeNodes(nodes);
    const connections = edgesToConnections(edges);

    // Get project sheets from the store
    const projectSheets = (store.workflowsByFolder[projectFolderId] || []).map(w => ({
      id: w.id,
      name: w.name,
      nodeCount: Array.isArray(w.nodes) ? w.nodes.length : 0,
      description: w.description ?? undefined,
    }));

    return {
      activeSheetId: workflowId,
      nodes: serializedNodes,
      connections,
      projectSheets,
    };
  }, [reactFlowInstance, store.workflowsByFolder, projectFolderId, workflowId]);

  // ── Apply a single action to the canvas ────────────────────────────────
  const applyAction = useCallback(async (action: AgentAction): Promise<ActionResult> => {
    switch (action.action) {

      // ─── UPSERT NODES ──────────────────────────────────────────────────
      case 'upsert_nodes': {
        const { params } = action as UpsertNodesAction;
        const targetSheetId = params.sheetId || workflowId;

        // If targeting a different sheet, use the API to update it
        if (targetSheetId !== workflowId) {
          try {
            const response = await fetch(`/api/canvas-workflows/${targetSheetId}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                'X-User-Id': userId,
              },
              body: JSON.stringify({
                nodes: params.nodes,
                connections: params.connections,
              }),
            });

            if (!response.ok) {
              const err = await response.json();
              return { action: 'upsert_nodes', success: false, error: err.error };
            }

            return {
              action: 'upsert_nodes',
              success: true,
              sheetId: targetSheetId,
              affectedNodeIds: params.nodes.map(n => n.id),
            };
          } catch (e) {
            return {
              action: 'upsert_nodes',
              success: false,
              error: e instanceof Error ? e.message : String(e),
            };
          }
        }

        // Targeting the active sheet — apply directly to ReactFlow
        const currentNodes = reactFlowInstance.getNodes();
        const currentEdges = reactFlowInstance.getEdges();

        if (params.replace) {
          // Full replace mode
          const newNodes = deserializeNodes(params.nodes, {});
          const newEdges = connectionsToEdges(params.connections);
          reactFlowInstance.setNodes(newNodes);
          reactFlowInstance.setEdges(newEdges);

          onNodesChanged?.('add', params.nodes.map(n => n.id));

          return {
            action: 'upsert_nodes',
            success: true,
            affectedNodeIds: params.nodes.map(n => n.id),
          };
        }

        // Merge mode (default)
        const existingNodeIds = new Set(currentNodes.map(n => n.id));
        const addedIds: string[] = [];
        const updatedIds: string[] = [];

        // Deserialize incoming nodes
        const incomingNodes = deserializeNodes(params.nodes, {});

        // Merge: update existing, add new
        const mergedNodes = [...currentNodes];
        for (const incoming of incomingNodes) {
          const existingIdx = mergedNodes.findIndex(n => n.id === incoming.id);
          if (existingIdx >= 0) {
            // Update existing node
            mergedNodes[existingIdx] = {
              ...mergedNodes[existingIdx],
              position: incoming.position,
              data: { ...mergedNodes[existingIdx].data, ...incoming.data },
            };
            updatedIds.push(incoming.id);
          } else {
            // Add new node
            mergedNodes.push(incoming);
            addedIds.push(incoming.id);
          }
        }

        // Merge connections: convert incoming to edges and add non-duplicates
        const incomingEdges = connectionsToEdges(params.connections);
        const existingEdgeIds = new Set(currentEdges.map(e => e.id));
        const newEdges = incomingEdges.filter(e => !existingEdgeIds.has(e.id));
        const mergedEdges = [...currentEdges, ...newEdges];

        reactFlowInstance.setNodes(mergedNodes);
        reactFlowInstance.setEdges(mergedEdges);

        // Notify for undo/redo
        if (addedIds.length > 0) onNodesChanged?.('add', addedIds);
        if (updatedIds.length > 0) onNodesChanged?.('update', updatedIds);

        return {
          action: 'upsert_nodes',
          success: true,
          affectedNodeIds: [...addedIds, ...updatedIds],
        };
      }

      // ─── CREATE SHEET ──────────────────────────────────────────────────
      case 'create_sheet': {
        const { params } = action as CreateSheetAction;

        try {
          const response = await fetch('/api/canvas-workflows', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-User-Id': userId,
            },
            body: JSON.stringify({
              name: params.name,
              description: params.description || '',
              nodes: params.nodes,
              connections: params.connections,
              settings: {},
              meta: {
                createdBy: 'canvas-agent',
                agentModelId: agentConfig.modelId,
                agentTrainingRunId: agentConfig.trainingRunId,
              },
              tags: [],
              folderId: projectFolderId,
              folderPath,
              projectId,
            }),
          });

          if (!response.ok) {
            const err = await response.json();
            return { action: 'create_sheet', success: false, error: err.error };
          }

          const result = await response.json();
          const newSheetId = result.data?.id;

          // Notify parent component
          onSheetCreated?.(newSheetId, params.name);

          // Refresh store
          store.fetchWorkflowsByFolder?.(projectFolderId);

          return {
            action: 'create_sheet',
            success: true,
            sheetId: newSheetId,
          };
        } catch (e) {
          return {
            action: 'create_sheet',
            success: false,
            error: e instanceof Error ? e.message : String(e),
          };
        }
      }

      // ─── REMOVE NODES ──────────────────────────────────────────────────
      case 'remove_nodes': {
        const { params } = action as RemoveNodesAction;
        const targetSheetId = params.sheetId || workflowId;

        if (targetSheetId !== workflowId) {
          // For other sheets, we'd need to fetch, modify, and patch
          // V1: only support removing from active sheet
          return {
            action: 'remove_nodes',
            success: false,
            error: 'V1: remove_nodes only supported on the active sheet',
          };
        }

        const idsToRemove = new Set(params.nodeIds);
        const currentNodes = reactFlowInstance.getNodes();
        const currentEdges = reactFlowInstance.getEdges();

        const filteredNodes = currentNodes.filter(n => !idsToRemove.has(n.id));
        const filteredEdges = currentEdges.filter(
          e => !idsToRemove.has(e.source) && !idsToRemove.has(e.target)
        );

        reactFlowInstance.setNodes(filteredNodes);
        reactFlowInstance.setEdges(filteredEdges);

        onNodesChanged?.('remove', params.nodeIds);

        return {
          action: 'remove_nodes',
          success: true,
          affectedNodeIds: params.nodeIds,
        };
      }

      // ─── MESSAGE ───────────────────────────────────────────────────────
      case 'message': {
        // No canvas mutation — the message is already in the conversation
        return { action: 'message', success: true };
      }

      default:
        return { action: 'message', success: false, error: `Unknown action: ${(action as any).action}` };
    }
  }, [
    workflowId, userId, reactFlowInstance, agentConfig,
    projectFolderId, projectId, folderPath, store, onSheetCreated, onNodesChanged,
  ]);

  // ── Apply all actions from a response ──────────────────────────────────
  const applyAllActions = useCallback(async (response: AgentResponse): Promise<ActionResult[]> => {
    setStatus('applying');
    const results: ActionResult[] = [];

    for (const action of response.actions) {
      const result = await applyAction(action);
      results.push(result);

      if (!result.success) {
        console.warn('[Canvas Agent] Action failed:', result);
      }
    }

    setStatus('idle');
    return results;
  }, [applyAction]);

  // ── Send a message to the agent ────────────────────────────────────────
  const send = useCallback(async (text: string) => {
    setError(null);
    setStatus('thinking');

    // Add user message to conversation
    const userMessage: AgentMessage = {
      id: generateMessageId(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    setMessages(prev => [...prev, userMessage]);

    try {
      // Build canvas state snapshot
      const canvasState = buildCanvasState();

      // Build conversation history for the API
      // (include all previous messages + the new one)
      const conversationMessages = [...messages, userMessage].map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

      // Call the agent API
      const response = await fetch('/api/canvas-workflows/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: conversationMessages,
          modelId: agentConfig.modelId,
          provider: agentConfig.provider,
          trainingRunId: agentConfig.trainingRunId,
          systemPrompt: agentConfig.systemPrompt,
          canvasState,
          mode: agentConfig.mode,
          userId,
          temperature: 0.4,
          maxTokens: 8192,
        }),
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || `Agent API error: ${response.status}`);
      }

      const result = await response.json();

      if (!result.success || !result.response) {
        throw new Error(result.error || 'No response from agent');
      }

      const agentResponse: AgentResponse = result.response;

      // Build assistant message content
      const messageTexts: string[] = [];
      if (agentResponse.thinking) {
        messageTexts.push(agentResponse.thinking);
      }
      // Include any message-type actions
      for (const action of agentResponse.actions) {
        if (action.action === 'message') {
          messageTexts.push(action.params.text);
        }
      }

      const assistantMessage: AgentMessage = {
        id: generateMessageId(),
        role: 'assistant',
        content: messageTexts.join('\n\n') || 'Actions applied.',
        actions: agentResponse.actions,
        applied: false,
        timestamp: Date.now(),
      };

      // Check if there are canvas-mutating actions
      const hasMutations = agentResponse.actions.some(
        a => a.action !== 'message'
      );

      if (hasMutations && agentConfig.mode === 'supervised') {
        // Supervised mode: show preview, wait for approval
        setPendingActions(agentResponse.actions);
        pendingResponseRef.current = agentResponse;
        setMessages(prev => [...prev, assistantMessage]);
        setStatus('awaiting_confirm');
        return;
      }

      // Collaborative or autonomous: apply directly
      if (hasMutations) {
        const results = await applyAllActions(agentResponse);
        assistantMessage.applied = true;

        // Log results
        const failed = results.filter(r => !r.success);
        if (failed.length > 0) {
          console.warn('[Canvas Agent] Some actions failed:', failed);
        }
      }

      setMessages(prev => [...prev, assistantMessage]);
      setStatus('idle');

    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : String(e);
      setError(errorMsg);
      setStatus('error');

      // Add error as assistant message
      setMessages(prev => [...prev, {
        id: generateMessageId(),
        role: 'assistant',
        content: `Error: ${errorMsg}`,
        timestamp: Date.now(),
      }]);
    }
  }, [messages, buildCanvasState, agentConfig, userId, applyAllActions]);

  // ── Approve pending actions (supervised mode) ──────────────────────────
  const approve = useCallback(async () => {
    if (!pendingResponseRef.current) return;

    const results = await applyAllActions(pendingResponseRef.current);

    // Mark the last assistant message as applied
    setMessages(prev => {
      const updated = [...prev];
      const lastAssistant = updated.findLast(m => m.role === 'assistant');
      if (lastAssistant) lastAssistant.applied = true;
      return updated;
    });

    setPendingActions(null);
    pendingResponseRef.current = null;
    setStatus('idle');
  }, [applyAllActions]);

  // ── Reject pending actions (supervised mode) ───────────────────────────
  const reject = useCallback(() => {
    setPendingActions(null);
    pendingResponseRef.current = null;
    setStatus('idle');

    // Add rejection note
    setMessages(prev => [...prev, {
      id: generateMessageId(),
      role: 'assistant',
      content: 'Actions rejected. Let me know what you\'d like me to do instead.',
      timestamp: Date.now(),
    }]);
  }, []);

  // ── Reset ──────────────────────────────────────────────────────────────
  const reset = useCallback(() => {
    setMessages([]);
    setStatus('idle');
    setError(null);
    setPendingActions(null);
    pendingResponseRef.current = null;
  }, []);

  return {
    send,
    messages,
    status,
    error,
    approve,
    reject,
    pendingActions,
    reset,
    isReady: !!(agentConfig.modelId && agentConfig.provider && agentConfig.trainingRunId),
  };
}