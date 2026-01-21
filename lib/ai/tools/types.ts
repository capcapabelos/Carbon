/**
 * @fileoverview Shared Types and Constants for Dynamic Tool System
 * 
 * This module exports all types used across the tool system,
 * including database schema types and utility constants.
 */

// Re-export core types from schemas
export type {
  ParameterType,
  ToolParameterDefinition,
  JSONSchema7Compatible,
  ToolSchemaDefinition,
  DynamicZodObject,
} from './schemas';

// Re-export factory types
export type {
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
} from './ToolFactory';

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * Standard tool categories used in the system
 */
export const TOOL_CATEGORIES = {
  // Query operations (read-only)
  QUERY_SHOPIFY: 'query:shopify',
  QUERY_NOTION: 'query:notion',
  QUERY_AIRTABLE: 'query:airtable',
  QUERY_HUBSPOT: 'query:hubspot',
  QUERY_GOOGLE: 'query:google',
  
  // Action operations (write)
  ACTION_SHOPIFY: 'action:shopify',
  ACTION_NOTION: 'action:notion',
  ACTION_SLACK: 'action:slack',
  ACTION_EMAIL: 'action:email',
  ACTION_CALENDAR: 'action:calendar',
  
  // Utility operations
  UTILITY_TRANSFORM: 'utility:transform',
  UTILITY_PARSE: 'utility:parse',
  UTILITY_VALIDATE: 'utility:validate',
  
  // Integration operations
  INTEGRATION_WEBHOOK: 'integration:webhook',
  INTEGRATION_API: 'integration:api',
} as const;

export type ToolCategoryKey = keyof typeof TOOL_CATEGORIES;
export type ToolCategoryValue = typeof TOOL_CATEGORIES[ToolCategoryKey];

/**
 * Handler types with their configurations
 */
export const HANDLER_TYPES = {
  HTTP: 'http',
  WORKFLOW: 'workflow',
  CODE: 'code',
  DATABASE: 'database',
  MCP: 'mcp',
  INTERNAL: 'internal',
} as const;

/**
 * Placeholder pattern for parameters requiring user input
 */
export const REQUIRES_INPUT_PLACEHOLDER = '{{REQUIRES_INPUT}}';

/**
 * Maximum values for validation
 */
export const LIMITS = {
  MAX_TOOL_NAME_LENGTH: 64,
  MAX_DESCRIPTION_LENGTH: 1000,
  MAX_PARAMETER_KEY_LENGTH: 64,
  MAX_RETRIES: 5,
  DEFAULT_TIMEOUT_MS: 30000,
  MAX_TIMEOUT_MS: 300000, // 5 minutes
} as const;

/**
 * Validation regex patterns
 */
export const PATTERNS = {
  TOOL_NAME: /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/,
  PARAMETER_KEY: /^[a-zA-Z0-9_-]{1,64}$/,
} as const;

// ============================================================================
// DATABASE SCHEMA TYPES (for Supabase)
// ============================================================================

/**
 * Database row type for tool_definitions table
 */
export interface ToolDefinitionRow {
  id: string;
  name: string;
  display_name: string;
  description: string;
  category: string;
  handler_type: string;
  parameters_schema: Record<string, unknown>;
  handler_config: Record<string, unknown>;
  is_active: boolean;
  version: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

/**
 * Database row type for user_integrations table
 */
export interface UserIntegrationRow {
  id: string;
  user_id: string;
  tool_id: string;
  credentials: Record<string, unknown>; // Encrypted
  is_active: boolean;
  settings: Record<string, unknown> | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Database row type for tool_execution_logs table
 */
export interface ToolExecutionLogRow {
  id: string;
  user_id: string;
  tool_id: string;
  workflow_id: string | null;
  input_params: Record<string, unknown>;
  output_result: Record<string, unknown> | null;
  status: 'pending' | 'success' | 'error';
  error_message: string | null;
  execution_time_ms: number | null;
  created_at: string;
}

// ============================================================================
// UTILITY FUNCTIONS FOR TYPE CONVERSION
// ============================================================================

import type { ToolDefinition, UserIntegration, ToolHandlerConfig } from './ToolFactory';

/**
 * Converts a database row to a ToolDefinition
 */
export function rowToToolDefinition(row: ToolDefinitionRow): ToolDefinition {
  return {
    id: row.id,
    name: row.name,
    displayName: row.display_name,
    description: row.description,
    category: row.category,
    handlerType: row.handler_type as ToolDefinition['handlerType'],
    // 🔧 FIX: Doble cast para evitar error de TypeScript
    parametersSchema: row.parameters_schema as unknown as ToolDefinition['parametersSchema'],
    handlerConfig: row.handler_config as unknown as ToolHandlerConfig,
    isActive: row.is_active,
    version: row.version,
    metadata: row.metadata ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Converts a database row to a UserIntegration
 */
export function rowToUserIntegration(row: UserIntegrationRow): UserIntegration {
  return {
    id: row.id,
    userId: row.user_id,
    toolId: row.tool_id,
    credentials: row.credentials,
    isActive: row.is_active,
    settings: row.settings ?? undefined,
    lastUsedAt: row.last_used_at ?? undefined,
    createdAt: row.created_at,
  };
}

/**
 * Converts a ToolDefinition to a database row (for inserts/updates)
 */
export function toolDefinitionToRow(
  def: Omit<ToolDefinition, 'id' | 'createdAt' | 'updatedAt'>
): Omit<ToolDefinitionRow, 'id' | 'created_at' | 'updated_at'> {
  return {
    name: def.name,
    display_name: def.displayName,
    description: def.description,
    category: def.category,
    handler_type: def.handlerType,
    parameters_schema: def.parametersSchema as unknown as Record<string, unknown>,
    handler_config: def.handlerConfig as unknown as Record<string, unknown>,
    is_active: def.isActive,
    version: def.version,
    metadata: def.metadata ?? null,
  };
}