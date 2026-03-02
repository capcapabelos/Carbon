// lib/executors/types.ts
// ============================================================================
// Executor interfaces — the contract every service executor must follow
// ============================================================================

/**
 * Credentials resolved from the database.
 * Each service gets whatever keys it stored (apiKey, token, oauth tokens, etc.)
 */
export interface ResolvedCredentials {
  [key: string]: any;
}

/**
 * What the generic endpoint sends to an executor
 */
export interface ExecuteRequest {
  /** e.g. 'message', 'channel', 'event', 'file', 'folder' */
  resource: string;
  /** e.g. 'send', 'getAll', 'create', 'delete' */
  operation: string;
  /** The node's parameters (already cleaned of resource/operation/authentication) */
  parameters: Record<string, any>;
  /** Resolved credentials from DB */
  credentials: ResolvedCredentials;
  /** User ID for audit/logging */
  userId: string;
}

/**
 * What an executor returns
 */
export interface ExecuteResponse {
  success: boolean;
  data?: any;
  error?: string;
  /** Optional metadata (rate limits, pagination cursors, etc.) */
  meta?: Record<string, any>;
}

/**
 * Every executor module must export this interface.
 * 
 * The `operations` map is optional but useful for validation —
 * listing which resource:operation combos are supported.
 */
export interface ServiceExecutor {
  /** Human-readable name for logs */
  name: string;

  /**
   * Execute an operation against the external API.
   * This is the only method that matters.
   */
  execute(request: ExecuteRequest): Promise<ExecuteResponse>;

  /**
   * Optional: list of supported operations for validation/discovery.
   * Format: ['message:send', 'channel:getAll', 'event:create', ...]
   */
  supportedOperations?: string[];

  /**
   * Optional: test the connection with the given credentials.
   * Used by the credentials test endpoint.
   */
  testConnection?(credentials: ResolvedCredentials): Promise<{ success: boolean; error?: string }>;
}

/**
 * Payload sent from the frontend to POST /api/integrations/execute
 */
export interface ExecutePayload {
  /** Raw node type name, e.g. 'n8n-nodes-base.discord' or 'discord' */
  nodeType: string;
  /** Resource being operated on */
  resource: string;
  /** Operation to perform */
  operation: string;
  /** Node parameters (excluding resource/operation/authentication) */
  parameters: Record<string, any>;
}