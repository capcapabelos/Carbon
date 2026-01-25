// lib/nodes/index.ts
// Sistema de definición y registro de nodos

// Types
export type {
  INodeTypeDescription,
  INodeProperty,
  INodePropertyOption,
  INodePropertyTypeOptions,
  INodeCredentialDescription,
  INodeInputConfiguration,
  INodeOutputConfiguration,
  ITriggerPanelConfig,
  INodeInstance,
  IExecutionData,
  IDisplayOptions,
  NodePropertyType,
  ConnectionType,
  NodePanelType,
  MainPanelType,
  EditorType,
} from './types/node-definition.types';

// Type guards
export {
  isTriggerNode,
  isAINode,
  hasWebhooks,
  isPollingNode,
  getTriggerPanelConfig,
} from './types/node-definition.types';

// Registry
export { NodeDefinitionRegistry } from '@/lib/ai/tools/n8n/registry';

// Node Definitions (export para uso directo si es necesario)
export { GmailNode } from './definitions/Gmail.node';
export { ManualTriggerNode } from './definitions/ManualTrigger.node';