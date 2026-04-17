// lib/canvas/types/connection.types.ts
// Tipos de conexión compatibles con n8n

/**
 * Tipos de conexión disponibles en n8n
 * Incluye Main para datos regulares y tipos AI para nodos de IA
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
  AiReranker: 'ai_reranker',
  AiTextSplitter: 'ai_textSplitter',
  AiTool: 'ai_tool',
  AiVectorStore: 'ai_vectorStore',
} as const;

export type NodeConnectionType = (typeof NodeConnectionTypes)[keyof typeof NodeConnectionTypes];

/** Tipos de conexión AI (excluyendo Main) */
export type AINodeConnectionType = Exclude<NodeConnectionType, typeof NodeConnectionTypes.Main>;

/** Array con todos los tipos de conexión */
export const nodeConnectionTypes: NodeConnectionType[] = Object.values(NodeConnectionTypes);

/**
 * Filtro para inputs de nodos
 * Permite especificar qué nodos pueden conectarse
 */
export interface INodeInputFilter {
  /** Nodos permitidos */
  nodes?: string[];
  /** Nodos excluidos */
  excludedNodes?: string[];
}

/**
 * Configuración de un input de nodo
 * Compatible con n8n INodeInputConfiguration
 */
export interface INodeInputConfiguration {
  /** Categoría del input */
  category?: string;
  /** Nombre a mostrar */
  displayName?: string;
  /** Si es requerido */
  required?: boolean;
  /** Tipo de conexión */
  type: NodeConnectionType;
  /** Filtro de nodos permitidos */
  filter?: INodeInputFilter;
  /** Máximo de conexiones permitidas */
  maxConnections?: number;
}

/**
 * Configuración de un output de nodo
 * Compatible con n8n INodeOutputConfiguration
 */
export interface INodeOutputConfiguration {
  /** Categoría (ej: 'error') */
  category?: 'error';
  /** Nombre a mostrar */
  displayName?: string;
  /** Máximo de conexiones */
  maxConnections?: number;
  /** Si es requerido */
  required?: boolean;
  /** Tipo de conexión */
  type: NodeConnectionType;
}

/**
 * Puerto de conexión del canvas (adaptado de CanvasConnectionPort)
 * Usado para renderizar handles en el canvas
 */
export interface CanvasConnectionPort {
  /** Nombre del nodo (opcional) */
  node?: string;
  /** Tipo de conexión */
  type: NodeConnectionType;
  /** Índice del puerto */
  index: number;
  /** Si es requerido */
  required?: boolean;
  /** Máximo de conexiones */
  maxConnections?: number;
  /** Etiqueta a mostrar */
  label?: string;
}

/**
 * Modo de conexión en el canvas
 */
export const CanvasConnectionMode = {
  Input: 'inputs',
  Output: 'outputs',
} as const;

export type CanvasConnectionModeType = (typeof CanvasConnectionMode)[keyof typeof CanvasConnectionMode];

/**
 * Conexión legacy de n8n (para compatibilidad)
 */
export interface IConnection {
  /** Nombre del nodo destino */
  node: string;
  /** Tipo de input en el nodo destino */
  type: NodeConnectionType;
  /** Índice del input/output */
  index: number;
}

/**
 * Primera dimensión: índice del output/input
 * Segunda dimensión: diferentes conexiones (un nodo puede conectar a varios)
 */
export type NodeInputConnections = Array<IConnection[] | null>;

/**
 * Conexiones de un nodo por tipo de input
 */
export interface INodeConnections {
  [inputType: string]: NodeInputConnections;
}

/**
 * Todas las conexiones del workflow
 */
export interface IConnections {
  [nodeName: string]: INodeConnections;
}
