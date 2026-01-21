/**
 * @fileoverview Dynamic Tool Factory for LangChain Integration
 * 
 * Inspired by n8n's tool generation patterns:
 * - WorkflowToolService.ts
 * - create-node-as-tool.ts
 * - ToolCode.node.ts
 * - ToolHttpRequest.node.ts
 * 
 * This factory creates LangChain-compatible tools dynamically from:
 * 1. Database definitions (tool_definitions table)
 * 2. User integrations/connections (user_integrations table)
 * 3. Runtime configurations
 */

import { DynamicStructuredTool, DynamicTool } from '@langchain/core/tools';
import { z, type ZodObject, type ZodRawShape } from 'zod';
import {
  createZodSchemaFromToolDefinition,
  createZodSchemaFromParams,
  type ToolSchemaDefinition,
  type ToolParameterDefinition,
  type DynamicZodObject,
  extractPlaceholders,
} from './schemas';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Handler types supported by the factory
 */
export type ToolHandlerType = 
  | 'http'           // External API calls
  | 'workflow'       // Internal workflow execution
  | 'code'           // Custom code execution (JS/Python)
  | 'database'       // Direct database operations
  | 'mcp'            // Model Context Protocol servers
  | 'internal';      // Built-in platform functions

/**
 * Tool category for organization and filtering
 */
export type ToolCategory = 
  | 'query'          // Read operations (query:shopify, query:notion)
  | 'action'         // Write operations (action:shopify, action:slack)
  | 'utility'        // Helper tools (utility:transform, utility:parse)
  | 'integration';   // Third-party integrations

/**
 * Tool definition as stored in database
 */
export interface ToolDefinition {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: string;              // e.g., "action:shopify", "query:notion"
  handlerType: ToolHandlerType;
  parametersSchema: ToolSchemaDefinition;
  handlerConfig: ToolHandlerConfig;
  isActive: boolean;
  version: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * User's integration/connection to a tool
 */
export interface UserIntegration {
  id: string;
  userId: string;
  toolId: string;
  credentials: Record<string, unknown>; // Encrypted in DB
  isActive: boolean;
  settings?: Record<string, unknown>;
  lastUsedAt?: string;
  createdAt: string;
}

/**
 * Configuration for tool handlers
 */
export interface ToolHandlerConfig {
  // HTTP handler config
  http?: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    baseUrl: string;
    endpoint: string;
    headers?: Record<string, string>;
    authType?: 'bearer' | 'api_key' | 'oauth2' | 'none';
    authHeaderName?: string;
  };
  
  // Workflow handler config
  workflow?: {
    workflowId: string;
    inputMapping?: Record<string, string>;
    outputPath?: string;
  };
  
  // Code handler config
  code?: {
    language: 'javascript' | 'python';
    source: string;
  };
  
  // Database handler config
  database?: {
    table: string;
    operation: 'select' | 'insert' | 'update' | 'delete';
    filters?: Record<string, unknown>;
  };
  
  // MCP handler config
  mcp?: {
    serverUrl: string;
    toolName: string;
    transport: 'sse' | 'http' | 'stdio';
  };
  
  // Internal handler config
  internal?: {
    functionName: string;
    module: string;
  };
}

/**
 * Context passed to tool handlers during execution
 */
export interface ToolExecutionContext {
  userId: string;
  credentials?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  abortSignal?: AbortSignal;
}

/**
 * Result from tool execution
 */
export interface ToolExecutionResult {
  success: boolean;
  data?: unknown;
  error?: string;
  metadata?: {
    executionTime?: number;
    tokensUsed?: number;
    [key: string]: unknown;
  };
}

/**
 * Options for the ToolFactory
 */
export interface ToolFactoryOptions {
  /** Maximum retries for tool execution */
  maxRetries?: number;
  /** Timeout for tool execution in ms */
  timeout?: number;
  /** Enable execution logging */
  enableLogging?: boolean;
  /** Custom logger */
  logger?: ToolLogger;
  /** Filter tools by category */
  categoryFilter?: string[];
  /** Filter tools by handler type */
  handlerTypeFilter?: ToolHandlerType[];
}

/**
 * Logger interface for tool execution
 */
export interface ToolLogger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
  debug: (message: string, meta?: Record<string, unknown>) => void;
}

/**
 * Handler function signature
 */
export type ToolHandlerFunction = (
  args: Record<string, unknown>,
  context: ToolExecutionContext
) => Promise<ToolExecutionResult>;

// ============================================================================
// DEFAULT IMPLEMENTATIONS
// ============================================================================

const defaultLogger: ToolLogger = {
  info: (msg, meta) => console.log(`[ToolFactory] INFO: ${msg}`, meta || ''),
  warn: (msg, meta) => console.warn(`[ToolFactory] WARN: ${msg}`, meta || ''),
  error: (msg, meta) => console.error(`[ToolFactory] ERROR: ${msg}`, meta || ''),
  debug: (msg, meta) => console.debug(`[ToolFactory] DEBUG: ${msg}`, meta || ''),
};

// ============================================================================
// TOOL FACTORY CLASS
// ============================================================================

/**
 * Factory class for creating dynamic LangChain tools
 * 
 * Usage:
 * ```typescript
 * const factory = new ToolFactory({
 *   enableLogging: true,
 *   maxRetries: 3
 * });
 * 
 * // Register handlers
 * factory.registerHandler('http', httpHandler);
 * factory.registerHandler('workflow', workflowHandler);
 * 
 * // Create tools for a user
 * const tools = await factory.createToolsForUser(userId, toolDefinitions, userIntegrations);
 * ```
 */
export class ToolFactory {
  private options: Required<ToolFactoryOptions>;
  private handlers: Map<ToolHandlerType, ToolHandlerFunction> = new Map();
  private toolCache: Map<string, DynamicStructuredTool | DynamicTool> = new Map();

  constructor(options: ToolFactoryOptions = {}) {
    this.options = {
      maxRetries: options.maxRetries ?? 3,
      timeout: options.timeout ?? 30000,
      enableLogging: options.enableLogging ?? true,
      logger: options.logger ?? defaultLogger,
      categoryFilter: options.categoryFilter ?? [],
      handlerTypeFilter: options.handlerTypeFilter ?? [],
    };

    // Register default handlers
    this.registerDefaultHandlers();
  }

  // ==========================================================================
  // HANDLER REGISTRATION
  // ==========================================================================

  /**
   * Register a handler for a specific tool type
   */
  registerHandler(type: ToolHandlerType, handler: ToolHandlerFunction): void {
    this.handlers.set(type, handler);
    this.log('debug', `Registered handler for type: ${type}`);
  }

  /**
   * Register default handlers for common tool types
   */
  private registerDefaultHandlers(): void {
    // HTTP Handler - for external API calls
    this.registerHandler('http', this.createHttpHandler());
    
    // Internal Handler - placeholder, should be overridden
    this.registerHandler('internal', async (args, ctx) => {
      return {
        success: false,
        error: 'Internal handler not implemented. Override with registerHandler().',
      };
    });
  }

  // ==========================================================================
  // TOOL CREATION
  // ==========================================================================

  /**
   * Creates all active tools for a specific user
   * Filters by user's active integrations
   * 
   * @param userId - The user's ID
   * @param toolDefinitions - All available tool definitions
   * @param userIntegrations - User's active integrations
   * @returns Array of LangChain tools
   */
  async createToolsForUser(
    userId: string,
    toolDefinitions: ToolDefinition[],
    userIntegrations: UserIntegration[]
  ): Promise<Array<DynamicStructuredTool | DynamicTool>> {
    this.log('info', `Creating tools for user: ${userId}`, {
      totalDefinitions: toolDefinitions.length,
      activeIntegrations: userIntegrations.length,
    });

    const tools: Array<DynamicStructuredTool | DynamicTool> = [];

    // Create a map of user integrations by tool ID
    const integrationMap = new Map(
      userIntegrations
        .filter(i => i.isActive)
        .map(i => [i.toolId, i])
    );

    for (const definition of toolDefinitions) {
      // Skip inactive tools
      if (!definition.isActive) continue;

      // Apply category filter
      if (
        this.options.categoryFilter.length > 0 &&
        !this.options.categoryFilter.some(cat => definition.category.startsWith(cat))
      ) {
        continue;
      }

      // Apply handler type filter
      if (
        this.options.handlerTypeFilter.length > 0 &&
        !this.options.handlerTypeFilter.includes(definition.handlerType)
      ) {
        continue;
      }

      // Check if user has an active integration (for tools that require it)
      const requiresIntegration = ['http', 'mcp', 'workflow'].includes(definition.handlerType);
      const integration = integrationMap.get(definition.id);

      if (requiresIntegration && !integration) {
        this.log('debug', `Skipping tool ${definition.name}: no active integration`);
        continue;
      }

      try {
        const tool = this.createToolFromDefinition(
          definition,
          {
            userId,
            credentials: integration?.credentials,
            settings: integration?.settings,
          }
        );
        tools.push(tool);
        this.log('debug', `Created tool: ${definition.name}`);
      } catch (error) {
        this.log('error', `Failed to create tool: ${definition.name}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    this.log('info', `Created ${tools.length} tools for user ${userId}`);
    return tools;
  }

  /**
   * Creates a single tool from a definition
   * 
   * @param definition - The tool definition
   * @param context - Execution context (credentials, settings, etc.)
   * @returns A LangChain DynamicStructuredTool or DynamicTool
   */
  createToolFromDefinition(
    definition: ToolDefinition,
    context: Partial<ToolExecutionContext>
  ): DynamicStructuredTool | DynamicTool {
    const cacheKey = `${definition.id}:${definition.version}`;
    
    // Check cache
    if (this.toolCache.has(cacheKey)) {
      return this.toolCache.get(cacheKey)!;
    }

    const handler = this.handlers.get(definition.handlerType);
    if (!handler) {
      throw new Error(`No handler registered for type: ${definition.handlerType}`);
    }

    // Create the tool function
    const toolFunc = async (args: Record<string, unknown>): Promise<string> => {
      const startTime = Date.now();
      const fullContext: ToolExecutionContext = {
        userId: context.userId || 'unknown',
        credentials: context.credentials,
        settings: context.settings,
        metadata: {
          toolId: definition.id,
          toolName: definition.name,
          handlerType: definition.handlerType,
        },
      };

      // Check for placeholders that need user input
      const placeholders = extractPlaceholders(args as Record<string, unknown>);
      if (placeholders.length > 0) {
        return JSON.stringify({
          success: false,
          error: 'Missing required inputs',
          missingParams: placeholders,
        });
      }

      let lastError: Error | undefined;
      for (let attempt = 1; attempt <= this.options.maxRetries; attempt++) {
        try {
          const result = await Promise.race([
            handler(args, fullContext),
            this.createTimeoutPromise(this.options.timeout),
          ]) as ToolExecutionResult;

          const executionTime = Date.now() - startTime;
          
          if (result.success) {
            this.log('debug', `Tool ${definition.name} executed successfully`, {
              executionTime,
              attempt,
            });
            return JSON.stringify(result.data);
          } else {
            return JSON.stringify({ error: result.error });
          }
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
          this.log('warn', `Tool ${definition.name} attempt ${attempt} failed`, {
            error: lastError.message,
          });

          if (attempt < this.options.maxRetries) {
            await this.sleep(1000 * attempt); // Exponential backoff
          }
        }
      }

      return JSON.stringify({
        error: `Tool execution failed after ${this.options.maxRetries} attempts: ${lastError?.message}`,
      });
    };

    // Determine if we should use structured tool (has schema) or simple tool
    const hasSchema = 
      definition.parametersSchema?.properties &&
      Object.keys(definition.parametersSchema.properties).length > 0;

    let tool: DynamicStructuredTool | DynamicTool;

    if (hasSchema) {
      const schema = createZodSchemaFromToolDefinition(definition.parametersSchema);
      tool = new DynamicStructuredTool({
        name: this.sanitizeToolName(definition.name),
        description: definition.description,
        schema,
        func: toolFunc,
      });
    } else {
      tool = new DynamicTool({
        name: this.sanitizeToolName(definition.name),
        description: definition.description,
        func: async (input: string) => toolFunc({ query: input }),
      });
    }

    // Cache the tool
    this.toolCache.set(cacheKey, tool);

    return tool;
  }

  /**
   * Creates a tool directly from parameters (without DB definition)
   * Useful for ad-hoc tool creation
   */
  createToolFromParams(
    name: string,
    description: string,
    params: ToolParameterDefinition[],
    handler: ToolHandlerFunction,
    context?: Partial<ToolExecutionContext>
  ): DynamicStructuredTool {
    const schema = createZodSchemaFromParams(params);
    
    return new DynamicStructuredTool({
      name: this.sanitizeToolName(name),
      description,
      schema,
      func: async (args: z.infer<typeof schema>): Promise<string> => {
        const result = await handler(args as Record<string, unknown>, {
          userId: context?.userId || 'unknown',
          credentials: context?.credentials,
          settings: context?.settings,
        });
        return JSON.stringify(result.success ? result.data : { error: result.error });
      },
    });
  }

  // ==========================================================================
  // BUILT-IN HANDLERS
  // ==========================================================================

  /**
   * Creates the HTTP handler for external API calls
   */
  private createHttpHandler(): ToolHandlerFunction {
    return async (args, context): Promise<ToolExecutionResult> => {
      const config = context.metadata?.handlerConfig as ToolHandlerConfig | undefined;
      
      if (!config?.http) {
        return { success: false, error: 'HTTP configuration missing' };
      }

      const { method, baseUrl, endpoint, headers = {}, authType, authHeaderName } = config.http;

      // Build URL with path parameters
      let url = `${baseUrl}${endpoint}`;
      for (const [key, value] of Object.entries(args)) {
        url = url.replace(`{${key}}`, encodeURIComponent(String(value)));
      }

      // Build headers with authentication
      const requestHeaders: Record<string, string> = { ...headers };
      
      if (authType && authType !== 'none' && context.credentials) {
        const token = context.credentials.token || context.credentials.apiKey;
        if (token) {
          if (authType === 'bearer') {
            requestHeaders['Authorization'] = `Bearer ${token}`;
          } else if (authType === 'api_key') {
            const headerName = authHeaderName || 'X-API-Key';
            requestHeaders[headerName] = String(token);
          }
        }
      }

      try {
        const fetchOptions: RequestInit = {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...requestHeaders,
          },
          signal: context.abortSignal,
        };

        // Add body for non-GET requests
        if (method !== 'GET' && Object.keys(args).length > 0) {
          fetchOptions.body = JSON.stringify(args);
        }

        const response = await fetch(url, fetchOptions);
        
        if (!response.ok) {
          return {
            success: false,
            error: `HTTP ${response.status}: ${response.statusText}`,
          };
        }

        const data = await response.json();
        return { success: true, data };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : 'HTTP request failed',
        };
      }
    };
  }

  // ==========================================================================
  // UTILITIES
  // ==========================================================================

  /**
   * Sanitizes tool name to be compatible with LangChain/OpenAI requirements
   * Only alphanumeric, underscores, and hyphens allowed
   */
  private sanitizeToolName(name: string): string {
    return name
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^[0-9]/, '_$&') // Can't start with number
      .slice(0, 64); // Max 64 characters
  }

  /**
   * Creates a timeout promise for tool execution
   */
  private createTimeoutPromise(ms: number): Promise<never> {
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`Tool execution timed out after ${ms}ms`)), ms);
    });
  }

  /**
   * Sleep utility for retries
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Logging utility
   */
  private log(
    level: 'info' | 'warn' | 'error' | 'debug',
    message: string,
    meta?: Record<string, unknown>
  ): void {
    if (this.options.enableLogging) {
      this.options.logger[level](message, meta);
    }
  }

  /**
   * Clears the tool cache
   */
  clearCache(): void {
    this.toolCache.clear();
  }

  /**
   * Gets tools in a format suitable for the orchestrator prompt
   * Returns a simplified representation for LLM consumption
   */
  getToolsForPrompt(
    tools: Array<DynamicStructuredTool | DynamicTool>
  ): Array<{ name: string; description: string; parameters: unknown }> {
    return tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: 'schema' in tool ? this.zodSchemaToJson(tool.schema as DynamicZodObject) : {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Input query' }
        },
        required: ['query']
      },
    }));
  }

  /**
   * Converts Zod schema to JSON Schema for prompt inclusion
   */
  private zodSchemaToJson(schema: DynamicZodObject): Record<string, unknown> {
    // This is a simplified conversion - in production you'd use zod-to-json-schema
    const shape = schema.shape;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];

    for (const [key, value] of Object.entries(shape)) {
      const zodType = value as z.ZodTypeAny;
      const description = zodType.description;
      
      properties[key] = {
        type: this.getZodTypeName(zodType),
        description,
      };

      // Check if required (not optional)
      if (!zodType.isOptional()) {
        required.push(key);
      }
    }

    return {
      type: 'object',
      properties,
      required: required.length > 0 ? required : undefined,
    };
  }

  /**
   * Gets the JSON Schema type name from a Zod type
   */
  private getZodTypeName(zodType: z.ZodTypeAny): string {
    const typeName = zodType._def?.typeName;
    
    switch (typeName) {
      case 'ZodString': return 'string';
      case 'ZodNumber': return 'number';
      case 'ZodBoolean': return 'boolean';
      case 'ZodArray': return 'array';
      case 'ZodObject': return 'object';
      case 'ZodEnum': return 'string';
      case 'ZodOptional': return this.getZodTypeName(zodType._def.innerType);
      case 'ZodDefault': return this.getZodTypeName(zodType._def.innerType);
      default: return 'string';
    }
  }
}

// ============================================================================
// SINGLETON INSTANCE
// ============================================================================

let factoryInstance: ToolFactory | null = null;

/**
 * Gets or creates the singleton ToolFactory instance
 */
export function getToolFactory(options?: ToolFactoryOptions): ToolFactory {
  if (!factoryInstance) {
    factoryInstance = new ToolFactory(options);
  }
  return factoryInstance;
}

/**
 * Resets the singleton instance (useful for testing)
 */
export function resetToolFactory(): void {
  factoryInstance = null;
}

// ============================================================================
// CONVENIENCE EXPORTS
// ============================================================================

export { DynamicStructuredTool, DynamicTool } from '@langchain/core/tools';