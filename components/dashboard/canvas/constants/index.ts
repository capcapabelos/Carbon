// components/dashboard/canvas/constants/index.ts
// Constantes globales del canvas

// ============================================================================
// GRID & LAYOUT
// ============================================================================

/** Tamaño de la cuadrícula para snap */
export const GRID_SIZE = 20;

/** Tamaño por defecto de los nodos [width, height] */
export const DEFAULT_NODE_SIZE: [number, number] = [100, 100];

/** Número mínimo de inputs visibles en un nodo */
export const NODE_MIN_INPUT_ITEMS_COUNT = 4;

/** Espaciado horizontal entre nodos en layout */
export const NODE_X_SPACING = GRID_SIZE * 8; // 160px

/** Espaciado vertical entre nodos en layout */
export const NODE_Y_SPACING = GRID_SIZE * 6; // 120px

/** Espaciado entre subgrafos */
export const SUBGRAPH_SPACING = GRID_SIZE * 8; // 160px

/** Espaciado X para nodos AI */
export const AI_X_SPACING = GRID_SIZE * 3; // 60px

/** Espaciado Y para nodos AI */
export const AI_Y_SPACING = GRID_SIZE * 8; // 160px

/** Padding inferior para sticky notes */
export const STICKY_BOTTOM_PADDING = GRID_SIZE * 4; // 80px

// ============================================================================
// NODE TYPES
// ============================================================================

/** Tipo de nodo sticky note */
export const STICKY_NODE_TYPE = 'n8n-nodes-base.stickyNote';

/** Tipo de nodo para agregar nodos */
export const ADD_NODES_NODE_TYPE = 'n8n-nodes-internal.addNodes';

// ============================================================================
// CONNECTION TYPES
// ============================================================================

/**
 * Tipos de conexión disponibles (equivalente a NodeConnectionTypes de n8n)
 */
export const NodeConnectionTypes = {
  Main: 'main',
  AiAgent: 'ai_agent',
  AiChain: 'ai_chain',
  AiDocument: 'ai_document',
  AiEmbedding: 'ai_embedding',
  AiLanguageModel: 'ai_languageModel',
  AiMemory: 'ai_memory',
  AiOutputParser: 'ai_outputParser',
  AiRetriever: 'ai_retriever',
  AiTextSplitter: 'ai_textSplitter',
  AiTool: 'ai_tool',
  AiVectorStore: 'ai_vectorStore',
} as const;

export type NodeConnectionType = typeof NodeConnectionTypes[keyof typeof NodeConnectionTypes];

// ============================================================================
// DRAG & DROP
// ============================================================================

/** Key para datos de arrastre en dataTransfer */
export const DRAG_EVENT_DATA_KEY = 'application/n8n-node-data';

/** Tipo MIME alternativo para compatibilidad */
export const DRAG_EVENT_DATA_TYPE = 'text/plain';

// ============================================================================
// ZOOM
// ============================================================================

/** Zoom mínimo permitido */
export const MIN_ZOOM = 0.1;

/** Zoom máximo permitido */
export const MAX_ZOOM = 4;

/** Zoom por defecto */
export const DEFAULT_ZOOM = 1;

// ============================================================================
// TIMING
// ============================================================================

/** Delay para throttle de eventos de mouse */
export const MOUSE_EVENT_THROTTLE_MS = 100;

/** Duración de animaciones de transición */
export const ANIMATION_DURATION_MS = 200;
