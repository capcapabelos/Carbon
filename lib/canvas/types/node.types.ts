// lib/canvas/types/node.types.ts
// Tipos principales de nodos compatibles con n8n

import type {
  NodeConnectionType,
  INodeInputConfiguration,
  INodeOutputConfiguration,
} from './connection.types';
import type { INodeProperties, IDataObject, INodeParameters } from './properties.types';
import type {
  INodeCredentialDescription,
  INodeCredentials,
  Icon,
  ThemeIconColor,
  Themed,
} from './credentials.types';

// ============================================================================
// TIPOS DE GRUPO DE NODOS
// ============================================================================

/**
 * Grupos/categorías de nodos
 */
export type NodeGroupType = 
  | 'input' 
  | 'output' 
  | 'organization' 
  | 'schedule' 
  | 'transform' 
  | 'trigger';

// ============================================================================
// CODEX DATA (metadata para búsqueda)
// ============================================================================

export type DocumentationLink = {
  url: string;
};

export type CodexData = {
  categories?: string[];
  subcategories?: { [category: string]: string[] };
  resources?: {
    credentialDocumentation?: DocumentationLink[];
    primaryDocumentation?: DocumentationLink[];
  };
  alias?: string[];
};

// ============================================================================
// NODE DEFAULTS
// ============================================================================

export type NodeDefaults = Partial<{
  /** @deprecated Use iconColor instead */
  color: string;
  name: string;
}>;

// ============================================================================
// TRIGGER PANEL
// ============================================================================

export type TriggerPanelDefinition = {
  hideContent?: boolean | string;
  header?: string;
  executionsHelp?: string | { active: string; inactive: string };
  activationHint?: string | { active: string; inactive: string };
};

// ============================================================================
// NODE HINTS
// ============================================================================

export type NodeHint = {
  message: string;
  type?: 'info' | 'warning' | 'danger';
  location?: 'outputPane' | 'inputPane' | 'ndv';
  displayCondition?: string;
  whenToDisplay?: 'always' | 'beforeExecution' | 'afterExecution';
};

export type NodeExecutionHint = Omit<NodeHint, 'whenToDisplay' | 'displayCondition'>;

// ============================================================================
// WEBHOOK TYPES
// ============================================================================

export type WebhookType = 'default' | 'setup';
export type IHttpRequestMethods = 'DELETE' | 'GET' | 'HEAD' | 'PATCH' | 'POST' | 'PUT';
export type WebhookResponseMode =
  | 'onReceived'
  | 'lastNode'
  | 'responseNode'
  | 'formPage'
  | 'hostedChat'
  | 'streaming';
export type WebhookResponseData = 'allEntries' | 'firstEntryJson' | 'firstEntryBinary' | 'noData';

export interface IWebhookDescription {
  [key: string]: IHttpRequestMethods | WebhookResponseMode | boolean | string | undefined;
  httpMethod: IHttpRequestMethods | string;
  isFullPath?: boolean;
  name: WebhookType;
  path: string;
  responseBinaryPropertyName?: string;
  responseContentType?: string;
  responsePropertyName?: string;
  responseMode?: WebhookResponseMode | string;
  responseData?: WebhookResponseData | string;
  restartWebhook?: boolean;
  nodeType?: 'webhook' | 'form' | 'mcp';
  ndvHideUrl?: string | boolean;
  ndvHideMethod?: string | boolean;
}

// ============================================================================
// NODE HOOK
// ============================================================================

export interface INodeHookDescription {
  method: string;
}

// ============================================================================
// EXPRESSION STRING
// ============================================================================

export type ExpressionString = `={{${string}}}`;

// ============================================================================
// FEATURES
// ============================================================================

export type NodeFeatures = Record<string, boolean>;
export type DisplayCondition = { _cnd: { eq: unknown } } | { _cnd: { not: unknown } };
export type FeatureCondition = { '@version': Array<number | DisplayCondition> };
export type NodeFeaturesDefinition = Record<string, FeatureCondition>;

// ============================================================================
// USABLE AS TOOL (para AI Agents)
// ============================================================================

export type UsableAsToolDescription = {
  replacements?: Partial<Omit<INodeTypeBaseDescription, 'usableAsTool'>>;
};

// ============================================================================
// INODE TYPE BASE DESCRIPTION
// ============================================================================

/**
 * Descripción base de un tipo de nodo
 * Contiene la metadata mínima necesaria
 */
export interface INodeTypeBaseDescription {
  /** Nombre a mostrar en la UI */
  displayName: string;
  /** Nombre interno único (ej: 'n8n-nodes-base.slack') */
  name: string;
  /** Icono del nodo */
  icon?: Icon;
  /** Color del icono */
  iconColor?: ThemeIconColor;
  /** URL del icono */
  iconUrl?: Themed<string>;
  /** Path base para resolver iconos */
  iconBasePath?: string;
  /** Badge icon URL */
  badgeIconUrl?: Themed<string>;
  /** Grupos a los que pertenece */
  group: NodeGroupType[];
  /** Descripción del nodo */
  description: string;
  /** URL de documentación */
  documentationUrl?: string;
  /** Subtítulo dinámico */
  subtitle?: string;
  /** Versión por defecto */
  defaultVersion?: number;
  /** Metadata para búsqueda */
  codex?: CodexData;
  /** Tipo de panel de parámetros */
  parameterPane?: 'wide';
  /** Si está oculto en el panel de nodos */
  hidden?: true;
  /** Si puede usarse como herramienta AI */
  usableAsTool?: true | UsableAsToolDescription;
}

// ============================================================================
// INODE TYPE DESCRIPTION (FULL)
// ============================================================================

/**
 * Descripción completa de un tipo de nodo
 * Extiende la descripción base con todos los detalles de configuración
 */
export interface INodeTypeDescription extends INodeTypeBaseDescription {
  /** Versión o versiones del nodo */
  version: number | number[];
  /** Valores por defecto */
  defaults: NodeDefaults;
  /** Descripción del evento trigger */
  eventTriggerDescription?: string;
  /** Mensaje de activación */
  activationMessage?: string;
  
  /** 
   * Inputs del nodo
   * Puede ser array de tipos o configuraciones, o una expresión
   */
  inputs: Array<NodeConnectionType | INodeInputConfiguration> | ExpressionString;
  /** Inputs requeridos */
  requiredInputs?: string | number[] | number;
  /** Nombres de inputs (legacy) */
  inputNames?: string[];
  
  /**
   * Outputs del nodo
   * Puede ser array de tipos o configuraciones, o una expresión
   */
  outputs: Array<NodeConnectionType | INodeOutputConfiguration> | ExpressionString;
  /** Nombres de outputs (legacy) */
  outputNames?: string[];
  
  /** Propiedades/parámetros del nodo */
  properties: INodeProperties[];
  
  /** Credenciales requeridas */
  credentials?: INodeCredentialDescription[];
  
  /** Máximo de nodos de este tipo en un workflow */
  maxNodes?: number;
  /** Si es un nodo de polling */
  polling?: true | undefined;
  /** Si soporta CORS */
  supportsCORS?: true | undefined;
  
  /** Opciones por defecto para requests HTTP */
  requestDefaults?: {
    baseURL?: string;
    url?: string;
    headers?: Record<string, string>;
    method?: IHttpRequestMethods;
    body?: unknown;
    qs?: Record<string, string>;
  };
  
  /** Hooks del nodo */
  hooks?: {
    [key: string]: INodeHookDescription[] | undefined;
    activate?: INodeHookDescription[];
    deactivate?: INodeHookDescription[];
  };
  
  /** Webhooks del nodo */
  webhooks?: IWebhookDescription[];
  
  /** Traducciones */
  translation?: { [key: string]: object };
  
  /** Si mockear ejecución manual */
  mockManualExecution?: true;
  
  /** Panel de trigger */
  triggerPanel?: TriggerPanelDefinition | boolean;
  
  /** Credencial que extiende */
  extendsCredential?: string;
  
  /** Hints/ayudas del nodo */
  hints?: NodeHint[];
  
  /** Versión del paquete de comunidad */
  communityNodePackageVersion?: string;
  
  /** Tooltip cuando está esperando */
  waitingNodeTooltip?: string;
  
  /** Métodos de load options (solo validación) */
  __loadOptionsMethods?: string[];
  
  /** Features del nodo */
  features?: NodeFeaturesDefinition;
}

// ============================================================================
// INODE (instancia de un nodo en un workflow)
// ============================================================================

export type OnError = 'continueErrorOutput' | 'continueRegularOutput' | 'stopWorkflow';

/**
 * Instancia de un nodo en un workflow
 */
export interface INode {
  /** ID único */
  id: string;
  /** Nombre del nodo (único en el workflow) */
  name: string;
  /** Versión del tipo de nodo */
  typeVersion: number;
  /** Tipo de nodo (ej: 'n8n-nodes-base.slack') */
  type: string;
  /** Posición [x, y] en el canvas */
  position: [number, number];
  /** Si está deshabilitado */
  disabled?: boolean;
  /** Notas del nodo */
  notes?: string;
  /** Si mostrar notas en el flujo */
  notesInFlow?: boolean;
  /** Reintentar en fallo */
  retryOnFail?: boolean;
  /** Máximo de reintentos */
  maxTries?: number;
  /** Espera entre reintentos (ms) */
  waitBetweenTries?: number;
  /** Siempre devolver datos */
  alwaysOutputData?: boolean;
  /** Ejecutar solo una vez */
  executeOnce?: boolean;
  /** Comportamiento en error */
  onError?: OnError;
  /** Continuar en fallo */
  continueOnFail?: boolean;
  /** Parámetros configurados */
  parameters: INodeParameters;
  /** Credenciales configuradas */
  credentials?: INodeCredentials;
  /** ID de webhook */
  webhookId?: string;
  /** Credencial que extiende */
  extendsCredential?: string;
}

// ============================================================================
// INODE TYPE (clase del nodo)
// ============================================================================

/**
 * Interfaz para la clase de un nodo
 * Los nodos implementan esta interfaz
 */
export interface INodeType {
  /** Descripción completa del nodo */
  description: INodeTypeDescription;
  
  /** Métodos opcionales */
  methods?: {
    loadOptions?: {
      [key: string]: () => Promise<Array<{ name: string; value: string | number | boolean }>>;
    };
    listSearch?: {
      [key: string]: (
        filter?: string,
        paginationToken?: string,
      ) => Promise<{
        results: Array<{ name: string; value: string; url?: string }>;
        paginationToken?: unknown;
      }>;
    };
    credentialTest?: {
      [functionName: string]: (
        credential: unknown,
      ) => Promise<{ status: 'OK' | 'Error'; message: string }>;
    };
  };
  
  /** Función de ejecución principal */
  execute?(): Promise<unknown>;
  
  /** Función de polling (para triggers) */
  poll?(): Promise<unknown>;
  
  /** Función de trigger */
  trigger?(): Promise<unknown>;
  
  /** Función de webhook */
  webhook?(): Promise<unknown>;
}

// ============================================================================
// VERSIONED NODE TYPE
// ============================================================================

/**
 * Nodo versionado (soporta múltiples versiones)
 */
export interface IVersionedNodeType {
  nodeVersions: {
    [key: number]: INodeType;
  };
  currentVersion: number;
  description: INodeTypeBaseDescription;
  getNodeType: (version?: number) => INodeType;
}

// ============================================================================
// NODE ISSUES
// ============================================================================

export type INodeIssueTypes = 'credentials' | 'execution' | 'input' | 'parameters' | 'typeUnknown';

export interface INodeIssueObjectProperty {
  [key: string]: string[];
}

export interface INodeIssues {
  execution?: boolean;
  credentials?: INodeIssueObjectProperty;
  input?: INodeIssueObjectProperty;
  parameters?: INodeIssueObjectProperty;
  typeUnknown?: boolean;
  [key: string]: undefined | boolean | INodeIssueObjectProperty;
}

// ============================================================================
// PINNED DATA
// ============================================================================

export interface IPinData {
  [nodeName: string]: INodeExecutionData[];
}

export interface INodeExecutionData {
  json: IDataObject;
  binary?: IBinaryKeyData;
  pairedItem?: IPairedItemData | IPairedItemData[] | number;
}

export interface IBinaryKeyData {
  [key: string]: IBinaryData;
}

export interface IBinaryData {
  data: string;
  mimeType: string;
  fileType?: 'text' | 'json' | 'image' | 'audio' | 'video' | 'pdf' | 'html';
  fileName?: string;
  fileExtension?: string;
  fileSize?: string;
}

export interface IPairedItemData {
  item: number;
  input?: number;
}
