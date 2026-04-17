// lib/canvas/types/index.ts
// Exportaciones centralizadas de tipos n8n

// Import for local use in helper functions
import type { INodeTypeDescription } from './node.types';

// ============================================================================
// CONNECTION TYPES
// ============================================================================
export {
  // Constants
  NodeConnectionTypes,
  nodeConnectionTypes,
  CanvasConnectionMode,
  
  // Types
  type NodeConnectionType,
  type AINodeConnectionType,
  type CanvasConnectionModeType,
  type CanvasConnectionPort,
  
  // Interfaces
  type INodeInputFilter,
  type INodeInputConfiguration,
  type INodeOutputConfiguration,
  type IConnection,
  type NodeInputConnections,
  type INodeConnections,
  type IConnections,
} from './connection.types';

// ============================================================================
// PROPERTY TYPES
// ============================================================================
export {
  // Basic types
  type NodePropertyTypes,
  type NodeParameterValue,
  type GenericValue,
  type NodeParameterValueType,
  type FieldType,
  
  // Complex types
  type IDataObject,
  type INodeParameters,
  type INodeParameterResourceLocator,
  type ResourceLocatorModes,
  type ResourceMapperValue,
  type ResourceMapperField,
  
  // Filter types
  type FilterValue,
  type FilterTypeCombinator,
  type FilterOptionsValue,
  type FilterConditionValue,
  type FilterOperatorValue,
  type FilterOperatorType,
  
  // Display types
  type DisplayCondition,
  type IDisplayOptions,
  
  // Property types
  type INodePropertyOptions,
  type INodePropertyCollection,
  type INodePropertyTypeOptions,
  type NodePropertyAction,
  type INodeProperties,
  type IParameterDependencies,
} from './properties.types';

// ============================================================================
// CREDENTIAL TYPES
// ============================================================================
export {
  // Icon types
  type ThemeIconColor,
  type Themed,
  type IconRef,
  type IconFile,
  type Icon,
  
  // Credential description
  type INodeCredentialDescription,
  type ICredentialsDisplayOptions,
  type ICredentialTestRequest,
  type IAuthenticateRuleBase,
  type ICredentialHttpRequestNode,
  type IAuthenticateGeneric,
  type ICredentialType,
  
  // Credential data
  type ICredentialDataDecryptedObject,
  type CredentialInformation,
  type INodeCredentials,
  type INodeCredentialsDetails,
  type ICredentialsDecrypted,
  type ICredentialsEncrypted,
} from './credentials.types';

// ============================================================================
// NODE TYPES
// ============================================================================
export {
  // Group types
  type NodeGroupType,
  
  // Codex
  type DocumentationLink,
  type CodexData,
  
  // Defaults
  type NodeDefaults,
  
  // Trigger panel
  type TriggerPanelDefinition,
  
  // Hints
  type NodeHint,
  type NodeExecutionHint,
  
  // Webhook
  type WebhookType,
  type IHttpRequestMethods,
  type WebhookResponseMode,
  type WebhookResponseData,
  type IWebhookDescription,
  
  // Hooks
  type INodeHookDescription,
  
  // Expression
  type ExpressionString,
  
  // Features
  type NodeFeatures,
  type FeatureCondition,
  type NodeFeaturesDefinition,
  
  // Tool description
  type UsableAsToolDescription,
  
  // Main node types
  type INodeTypeBaseDescription,
  type INodeTypeDescription,
  type INode,
  type INodeType,
  type IVersionedNodeType,
  type OnError,
  
  // Issues
  type INodeIssueTypes,
  type INodeIssueObjectProperty,
  type INodeIssues,
  
  // Execution data
  type IPinData,
  type INodeExecutionData,
  type IBinaryKeyData,
  type IBinaryData,
  type IPairedItemData,
} from './node.types';

// ============================================================================
// RE-EXPORTS FOR CONVENIENCE
// ============================================================================

/**
 * Helper type para verificar si un nodo es un trigger
 */
export function isTriggerNode(nodeType: INodeTypeDescription): boolean {
  return nodeType.group?.includes('trigger') ?? false;
}

/**
 * Helper para obtener la versión actual de un nodo
 */
export function getCurrentNodeVersion(description: INodeTypeDescription): number {
  if (Array.isArray(description.version)) {
    return Math.max(...description.version);
  }
  return description.version;
}

/**
 * Helper para verificar si inputs/outputs son expresiones
 */
export function isExpressionString(value: unknown): value is `={{${string}}}` {
  return typeof value === 'string' && value.startsWith('={{') && value.endsWith('}}');
}
