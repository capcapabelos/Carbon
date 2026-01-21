/**
 * @fileoverview Dynamic Tools Module - Main Entry Point
 * 
 * This module provides a complete system for dynamic tool generation
 * inspired by n8n's LangChain integration patterns.
 * 
 * @example
 * ```typescript
 * import { 
 *   ToolFactory, 
 *   getToolFactory,
 *   createZodSchemaFromToolDefinition,
 *   type ToolDefinition 
 * } from '@/lib/ai/tools';
 * 
 * // Create factory
 * const factory = getToolFactory({ enableLogging: true });
 * 
 * // Register custom handlers
 * factory.registerHandler('workflow', myWorkflowHandler);
 * 
 * // Create tools for user
 * const tools = await factory.createToolsForUser(userId, definitions, integrations);
 * ```
 */

// ============================================================================
// FACTORY EXPORTS
// ============================================================================

export {
  ToolFactory,
  getToolFactory,
  resetToolFactory,
  // Re-exported from LangChain
  DynamicStructuredTool,
  DynamicTool,
} from './ToolFactory';

// ============================================================================
// SCHEMA EXPORTS
// ============================================================================

export {
  // Core schema generators
  generateZodSchemaFromParam,
  convertJsonSchemaToZod,
  createZodSchemaFromParams,
  createZodSchemaFromToolDefinition,
  
  // Schema inference
  generateSchemaFromExample,
  
  // Validation utilities
  validateToolArguments,
  safeValidateToolArguments,
  
  // Placeholder utilities
  extractPlaceholders,
  replacePlaceholders,
} from './schemas';

// ============================================================================
// TYPE EXPORTS
// ============================================================================

export type {
  // Parameter types
  ParameterType,
  ToolParameterDefinition,
  JSONSchema7Compatible,
  ToolSchemaDefinition,
  DynamicZodObject,
  
  // Factory types
  ToolHandlerType,
  ToolCategory,
  ToolDefinition,
  UserIntegration,
  ToolHandlerConfig,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolFactoryOptions,
  ToolLogger,
  ToolHandlerFunction,
  
  // Database types
  ToolDefinitionRow,
  UserIntegrationRow,
  ToolExecutionLogRow,
} from './types';

// ============================================================================
// CONSTANT EXPORTS
// ============================================================================

export {
  TOOL_CATEGORIES,
  HANDLER_TYPES,
  REQUIRES_INPUT_PLACEHOLDER,
  LIMITS,
  PATTERNS,
} from './types';

// ============================================================================
// UTILITY EXPORTS
// ============================================================================

export {
  rowToToolDefinition,
  rowToUserIntegration,
  toolDefinitionToRow,
} from './types';