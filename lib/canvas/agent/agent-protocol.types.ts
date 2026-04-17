// lib/canvas/agent/agent-protocol.types.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Canvas Agent Protocol — Tool-call based communication between fine-tuned
// models and the canvas runtime.
//
// The model receives a system prompt (baked in during fine-tuning) that tells it
// to respond with structured "actions" alongside natural-language reasoning.
// Each action maps to a canvas operation (create sheet, upsert nodes, etc.)
// ═══════════════════════════════════════════════════════════════════════════════

import type { SerializedNode, N8nConnections } from '@/lib/canvas/types';

// ─── Agent Actions (what the model can do) ──────────────────────────────────

/**
 * CREATE_SHEET — Create a new sheet (canvas) within the project.
 * The agent uses this when the workflow needs a separate canvas
 * (e.g., a sub-pipeline, a monitoring flow, an error-handling sheet).
 */
export interface CreateSheetAction {
  action: 'create_sheet';
  params: {
    name: string;
    description?: string;
    nodes: SerializedNode[];
    connections: N8nConnections;
  };
}

/**
 * UPSERT_NODES — Add or update nodes + connections in an existing sheet.
 * - If `sheetId` is omitted, targets the currently active sheet.
 * - Nodes with IDs that already exist on the canvas are UPDATED (position, data, params).
 * - Nodes with new IDs are ADDED.
 * - Connections are MERGED (existing connections are preserved, new ones added).
 */
export interface UpsertNodesAction {
  action: 'upsert_nodes';
  params: {
    sheetId?: string;           // target sheet — null = active sheet
    nodes: SerializedNode[];
    connections: N8nConnections;
    /** If true, REPLACE all nodes/connections instead of merging */
    replace?: boolean;
  };
}

/**
 * REMOVE_NODES — Remove specific nodes (and their connections) from a sheet.
 */
export interface RemoveNodesAction {
  action: 'remove_nodes';
  params: {
    sheetId?: string;
    nodeIds: string[];
  };
}

/**
 * MESSAGE — Pure text response to the user (explanation, question, status update).
 * No canvas mutation. Used when the agent needs to communicate without acting.
 */
export interface MessageAction {
  action: 'message';
  params: {
    text: string;
  };
}

/** Union of all actions the agent can emit in V1 */
export type AgentAction =
  | CreateSheetAction
  | UpsertNodesAction
  | RemoveNodesAction
  | MessageAction;

// ─── Agent Response (full model output) ─────────────────────────────────────

/**
 * The structured response format the fine-tuned model produces.
 * 
 * `thinking` — the model's chain-of-thought (shown to user in collaborative mode)
 * `actions`  — ordered list of canvas mutations to apply sequentially
 *
 * Example model output:
 * ```json
 * {
 *   "thinking": "The user needs a data extraction pipeline from SAP BSEG to S3. I'll create a trigger node, connect it to an HTTP Request that queries the SAP API, then pipe results through a transform before writing to S3.",
 *   "actions": [
 *     {
 *       "action": "upsert_nodes",
 *       "params": {
 *         "nodes": [
 *           { "id": "trigger_1", "type": "n8nNode", "position": { "x": 100, "y": 200 }, "data": { "label": "Schedule Trigger", "nodeName": "scheduleTrigger", ... } },
 *           { "id": "http_1", "type": "n8nNode", "position": { "x": 400, "y": 200 }, "data": { "label": "SAP BSEG Query", "nodeName": "httpRequest", ... } },
 *           ...
 *         ],
 *         "connections": {
 *           "trigger_1": { "main": [[{ "node": "http_1", "type": "main", "index": 0 }]] }
 *         }
 *       }
 *     }
 *   ]
 * }
 * ```
 */
export interface AgentResponse {
  thinking?: string;
  actions: AgentAction[];
}

// ─── Agent Request (what the frontend sends to the API) ─────────────────────

export interface AgentCanvasState {
  /** Current sheet ID (the one open in the editor) */
  activeSheetId: string;
  /** Serialized nodes of the active sheet */
  nodes: SerializedNode[];
  /** Connections of the active sheet */
  connections: N8nConnections;
  /** Summary of all sheets in the project (id + name + node count) */
  projectSheets: Array<{
    id: string;
    name: string;
    nodeCount: number;
    description?: string;
  }>;
}

export interface AgentRequest {
  /** Conversation messages (user + assistant history) */
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
  }>;
  /** Fine-tuned model ID */
  modelId: string;
  /** Provider: openai | google | together */
  provider: 'openai' | 'google' | 'together';
  /** Training run ID — used to resolve API key from Redis */
  trainingRunId: string;
  /** System prompt from the purpose (contains agent directives + mission) */
  systemPrompt: string;
  /** Current canvas state — injected as context for the model */
  canvasState?: AgentCanvasState;
  /** Operating mode from the purpose tags */
  mode: 'supervised' | 'collaborative' | 'autonomous';
  /** User ID */
  userId: string;
  /** Optional: direct API key (bypasses Redis) */
  apiKey?: string;
  /** Model params */
  temperature?: number;
  maxTokens?: number;
}

// ─── Agent Session (frontend state) ──────────────────────────────────────────

export type AgentStatus =
  | 'idle'
  | 'loading'          // loading agent config
  | 'thinking'         // waiting for model response
  | 'applying'         // applying actions to canvas
  | 'awaiting_confirm' // supervised mode: waiting for user to approve
  | 'error';

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Actions that were part of this response (assistant only) */
  actions?: AgentAction[];
  /** Whether the actions have been applied to the canvas */
  applied?: boolean;
  timestamp: number;
}

export interface AgentConfig {
  modelId: string;
  provider: 'openai' | 'google' | 'together';
  trainingRunId: string;
  systemPrompt: string;
  mode: 'supervised' | 'collaborative' | 'autonomous';
  mission?: string;
  /** Tags from the purpose */
  tags: string[];
}

// ─── Action Result (what the runtime returns after applying) ─────────────────

export interface ActionResult {
  action: AgentAction['action'];
  success: boolean;
  /** For create_sheet: the new sheet ID */
  sheetId?: string;
  /** For upsert_nodes: IDs of nodes that were added/updated */
  affectedNodeIds?: string[];
  error?: string;
}
