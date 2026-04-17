// lib/nodes/types/node-definition.types.ts
// Sistema de tipos para definición de nodos estilo n8n
// Cada nodo tendrá su archivo .node.ts que implementa estas interfaces

// ============================================================================
// PROPERTY TYPES
// ============================================================================

export type NodePropertyType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'options'
  | 'multiOptions'
  | 'collection'
  | 'fixedCollection'
  | 'json'
  | 'color'
  | 'dateTime'
  | 'filter'
  | 'resourceLocator'
  | 'resourceMapper'
  | 'notice'
  | 'hidden';

export type EditorType =
  | 'code'
  | 'codeNodeEditor'
  | 'htmlEditor'
  | 'sqlEditor'
  | 'json';

// ============================================================================
// DISPLAY OPTIONS - Condiciones para mostrar/ocultar propiedades
// ============================================================================

export interface IDisplayOptions {
  show?: {
    [key: string]: Array<string | number | boolean>;
  };
  hide?: {
    [key: string]: Array<string | number | boolean>;
  };
}

// ============================================================================
// PROPERTY OPTIONS
// ============================================================================

export interface INodePropertyOption {
  name: string;
  value: string | number | boolean;
  description?: string;
  action?: string;
}

// ============================================================================
// TYPE OPTIONS - Configuración específica por tipo
// ============================================================================

export interface INodePropertyTypeOptions {
  // String options
  password?: boolean;
  rows?: number;
  editor?: EditorType;
  editorLanguage?: string;
  alwaysOpenEditWindow?: boolean;
  
  // Number options
  minValue?: number;
  maxValue?: number;
  numberPrecision?: number;
  numberStepSize?: number;
  
  // Options/MultiOptions
  loadOptionsMethod?: string;
  loadOptionsDependsOn?: string[];
  
  // Collection
  multipleValues?: boolean;
  multipleValueButtonText?: string;
  sortable?: boolean;
  
  // Resource Locator
  resourceLocatorModes?: string[];
  
  // Generic
  [key: string]: any;
}

// ============================================================================
// NODE PROPERTY - Definición de una propiedad individual
// ============================================================================

export interface INodeProperty {
  /** Nombre interno de la propiedad */
  name: string;
  
  /** Nombre visible para el usuario */
  displayName: string;
  
  /** Tipo de la propiedad */
  type: NodePropertyType;
  
  /** Valor por defecto */
  default?: any;
  
  /** Descripción/ayuda */
  description?: string;
  
  /** Placeholder del input */
  placeholder?: string;
  
  /** Si es requerido */
  required?: boolean;
  
  /** No se puede editar */
  noDataExpression?: boolean;
  
  /** Opciones para type='options' o 'multiOptions' */
  options?: INodePropertyOption[] | INodeProperty[];
  
  /** Condiciones para mostrar/ocultar */
  displayOptions?: IDisplayOptions;
  
  /** Configuración específica del tipo */
  typeOptions?: INodePropertyTypeOptions;
  
  /** Texto del hint debajo del campo */
  hint?: string;
  
  /** Routing para API (n8n declarative style) */
  routing?: {
    send?: {
      type?: string;
      property?: string;
      value?: string;
    };
    request?: Record<string, any>;
  };
}

// ============================================================================
// CREDENTIALS
// ============================================================================

export interface INodeCredentialDescription {
  name: string;
  displayName?: string;
  required?: boolean;
  testedBy?: string;
  displayOptions?: IDisplayOptions;
}

// ============================================================================
// CONNECTION TYPES
// ============================================================================

export type ConnectionType =
  | 'main'
  | 'ai_agent'
  | 'ai_chain'
  | 'ai_document'
  | 'ai_embedding'
  | 'ai_languageModel'
  | 'ai_memory'
  | 'ai_outputParser'
  | 'ai_retriever'
  | 'ai_textSplitter'
  | 'ai_tool'
  | 'ai_vectorStore';

export interface INodeInputConfiguration {
  type: ConnectionType;
  displayName?: string;
  required?: boolean;
  maxConnections?: number;
}

export interface INodeOutputConfiguration {
  type: ConnectionType;
  displayName?: string;
}

// ============================================================================
// TRIGGER PANEL - Configuración para nodos trigger
// ============================================================================

export interface ITriggerPanelConfig {
  /** Ocultar contenido del panel */
  hideContent?: boolean;
  
  /** Header personalizado */
  header?: string;
  
  /** Hint de activación */
  activationHint?: string | {
    active?: string;
    inactive?: string;
  };
  
  /** Ayuda sobre ejecuciones */
  executionsHelp?: string | {
    active?: string;
    inactive?: string;
  };
}

// ============================================================================
// NODE TYPE DESCRIPTION - Definición completa del nodo
// ============================================================================

export interface INodeTypeDescription {
  /** Nombre único del nodo (ej: 'gmail', 'slack') */
  name: string;
  
  /** Nombre visible */
  displayName: string;
  
  /** Descripción del nodo */
  description: string;
  
  /** Icono del nodo */
  icon?: string;
  
  /** Color del icono */
  iconColor?: string;
  
  /** Grupo: trigger, transform, output, etc */
  group: string[];
  
  /** Versión(es) del nodo */
  version: number | number[];
  
  /** Subtítulo dinámico */
  subtitle?: string;
  
  /** Inputs del nodo */
  inputs: Array<ConnectionType | INodeInputConfiguration>;
  
  /** Outputs del nodo */
  outputs: Array<ConnectionType | INodeOutputConfiguration>;
  
  /** Propiedades configurables */
  properties: INodeProperty[];
  
  /** Credenciales requeridas */
  credentials?: INodeCredentialDescription[];
  
  /** Webhooks (para triggers) */
  webhooks?: Array<{
    name: string;
    httpMethod: string | string[];
    path: string;
    responseMode?: string;
  }>;
  
  /** Es polling node */
  polling?: boolean;
  
  /** Configuración del trigger panel */
  triggerPanel?: boolean | ITriggerPanelConfig;
  
  /** URL de documentación */
  documentationUrl?: string;
  
  /** Codex metadata (categorías, alias, etc) */
  codex?: {
    categories?: string[];
    subcategories?: Record<string, string[]>;
    alias?: string[];
  };
  
  /** Valores por defecto del nodo */
  defaults?: {
    name?: string;
    color?: string;
  };
  
  /** Métodos del nodo (para lógica custom) */
  methods?: {
    loadOptions?: Record<string, () => Promise<INodePropertyOption[]>>;
    credentialTest?: Record<string, (credential: any) => Promise<boolean>>;
  };
}

// ============================================================================
// NODE INSTANCE - Instancia de un nodo en el canvas
// ============================================================================

export interface INodeInstance {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: { x: number; y: number };
  parameters: Record<string, any>;
  credentials?: Record<string, { id: string; name: string }>;
  disabled?: boolean;
  notes?: string;
  notesInFlow?: boolean;
}

// ============================================================================
// EXECUTION DATA
// ============================================================================

export interface IExecutionData {
  startTime: number;
  endTime?: number;
  status: 'waiting' | 'running' | 'success' | 'error';
  data?: {
    main?: Array<Array<{ json: Record<string, any>; binary?: Record<string, any> }>>;
  };
  error?: {
    message: string;
    stack?: string;
  };
}

// ============================================================================
// PANEL TYPES
// ============================================================================

export type NodePanelType = 'trigger' | 'input' | 'output' | 'settings';

export type MainPanelType = 'regular' | 'inputless' | 'wide';

// ============================================================================
// HELPER TYPE GUARDS
// ============================================================================

export function isTriggerNode(description: INodeTypeDescription): boolean {
  return description.group.includes('trigger');
}

export function isAINode(description: INodeTypeDescription): boolean {
  return description.codex?.categories?.includes('AI') ?? false;
}

export function hasWebhooks(description: INodeTypeDescription): boolean {
  return (description.webhooks?.length ?? 0) > 0;
}

export function isPollingNode(description: INodeTypeDescription): boolean {
  return description.polling === true;
}

export function getTriggerPanelConfig(description: INodeTypeDescription): ITriggerPanelConfig | null {
  if (!description.triggerPanel) return null;
  if (typeof description.triggerPanel === 'boolean') {
    return description.triggerPanel ? {} : null;
  }
  return description.triggerPanel;
}
