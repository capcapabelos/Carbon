/**
 * @fileoverview Tool Repository - Database Layer (Simplificado)
 * 
 * Solo carga tool_definitions. NO maneja user_integrations.
 * Las credenciales se validan al EJECUTAR usando api_connections.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

// ============================================================================
// TYPES
// ============================================================================

export interface ToolDefinitionRow {
  id: string;
  name: string;
  display_name: string;
  description: string;
  category: string;
  handler_type: string;
  native_provider: string | null;
  parameters_schema: Record<string, unknown>;
  handler_config: Record<string, unknown>;
  is_active: boolean;
  version: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface ToolDefinition {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: string;
  handlerType: string;
  nativeProvider: string | null;
  parametersSchema: Record<string, unknown>;
  handlerConfig: Record<string, unknown>;
  isActive: boolean;
  version: string;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// CONVERSION
// ============================================================================

function rowToToolDefinition(row: ToolDefinitionRow): ToolDefinition {
  return {
    id: row.id,
    name: row.name,
    displayName: row.display_name,
    description: row.description,
    category: row.category,
    handlerType: row.handler_type,
    nativeProvider: row.native_provider,
    parametersSchema: row.parameters_schema,
    handlerConfig: row.handler_config,
    isActive: row.is_active,
    version: row.version,
    metadata: row.metadata ?? undefined,
  };
}

// ============================================================================
// REPOSITORY CLASS
// ============================================================================

export class ToolRepository {
  constructor(private supabase: SupabaseClient) {}

  /**
   * Gets ALL active tool definitions (no user filtering)
   */
  async getActiveToolDefinitions(): Promise<ToolDefinition[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('*')
      .eq('is_active', true)
      .order('category', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch tool definitions: ${error.message}`);
    }

    return (data as ToolDefinitionRow[]).map(rowToToolDefinition);
  }

  /**
   * Gets tool definitions by category
   */
  async getToolDefinitionsByCategory(category: string): Promise<ToolDefinition[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('*')
      .eq('is_active', true)
      .like('category', `${category}%`)
      .order('name', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch tool definitions: ${error.message}`);
    }

    return (data as ToolDefinitionRow[]).map(rowToToolDefinition);
  }

  /**
   * Gets a single tool by name
   */
  async getToolDefinitionByName(name: string): Promise<ToolDefinition | null> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('*')
      .eq('name', name)
      .eq('is_active', true)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new Error(`Failed to fetch tool: ${error.message}`);
    }

    return rowToToolDefinition(data as ToolDefinitionRow);
  }

  /**
   * Gets tools that have native OAuth integration
   */
  async getToolsWithNativeOAuth(): Promise<ToolDefinition[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('*')
      .eq('is_active', true)
      .not('native_provider', 'is', null)
      .order('native_provider', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch native OAuth tools: ${error.message}`);
    }

    return (data as ToolDefinitionRow[]).map(rowToToolDefinition);
  }

  /**
   * Gets tools that require manual API key
   */
  async getToolsRequiringApiKey(): Promise<ToolDefinition[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('*')
      .eq('is_active', true)
      .is('native_provider', null)
      .order('category', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch API key tools: ${error.message}`);
    }

    return (data as ToolDefinitionRow[]).map(rowToToolDefinition);
  }

  /**
   * Gets unique categories
   */
  async getCategories(): Promise<string[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('category')
      .eq('is_active', true);

    if (error) {
      throw new Error(`Failed to fetch categories: ${error.message}`);
    }

    const categories = [...new Set((data as { category: string }[]).map(d => d.category))];
    return categories.sort();
  }

  /**
   * Gets unique native providers (for matching with api_connections)
   */
  async getNativeProviders(): Promise<string[]> {
    const { data, error } = await this.supabase
      .from('tool_definitions')
      .select('native_provider')
      .eq('is_active', true)
      .not('native_provider', 'is', null);

    if (error) {
      throw new Error(`Failed to fetch providers: ${error.message}`);
    }

    const providers = [...new Set((data as { native_provider: string }[]).map(d => d.native_provider))];
    return providers.sort();
  }
}