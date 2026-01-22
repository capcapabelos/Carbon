/**
 * @fileoverview Dynamic Tool Executor
 * 
 * ANTES: Switch gigante con 70+ casos hardcodeados
 * AHORA: Busca la tool en tool_definitions y ejecuta según handler_config
 * 
 * Version: 7.0-dynamic-executor
 */

import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000';

// ============================================================================
// TYPES
// ============================================================================

interface ToolDefinitionRow {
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
}

interface ApiConnectionRow {
  access_token: string;
  refresh_token: string | null;
  service_type: string;
  shop_domain: string | null;
  slack_workspace_id: string | null;
  data: Record<string, unknown> | null;
}

interface HandlerConfig {
  api_route?: string;
  method?: string;
  http?: {
    method: string;
    baseUrl: string;
    endpoint: string;
    authType: string;
  };
  internal?: {
    functionName: string;
    module: string;
  };
}

// ============================================================================
// CACHING
// ============================================================================

// Cache de definiciones de tools (TTL: 5 minutos)
let toolDefinitionsCache: Map<string, ToolDefinitionRow> = new Map();
let cacheTimestamp: number = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutos

async function getToolDefinition(functionName: string): Promise<ToolDefinitionRow | null> {
  const now = Date.now();
  
  // Invalidar cache si expiró
  if (now - cacheTimestamp > CACHE_TTL) {
    toolDefinitionsCache.clear();
    cacheTimestamp = now;
  }
  
  // Buscar en cache
  if (toolDefinitionsCache.has(functionName)) {
    return toolDefinitionsCache.get(functionName)!;
  }
  
  // Buscar en DB
  const { data, error } = await supabaseAdmin
    .from('tool_definitions')
    .select('*')
    .eq('name', functionName)
    .eq('is_active', true)
    .single();
  
  if (error || !data) {
    workerLogger.warn({ functionName, error }, '⚠️ Tool no encontrada en tool_definitions');
    return null;
  }
  
  // Guardar en cache
  toolDefinitionsCache.set(functionName, data as ToolDefinitionRow);
  
  return data as ToolDefinitionRow;
}

// ============================================================================
// CREDENTIALS
// ============================================================================

async function getCredentials(userId: string, provider: string): Promise<ApiConnectionRow | null> {
  const { data, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, refresh_token, service_type, shop_domain, slack_workspace_id, data')
    .eq('user_id', userId)
    .eq('service_type', provider)
    .eq('connection_status', 'connected')
    .single();
  
  if (error || !data) {
    workerLogger.warn({ userId, provider, error }, '⚠️ Credenciales no encontradas');
    return null;
  }
  
  return data as ApiConnectionRow;
}

// ============================================================================
// PARAMETER NORMALIZATION
// ============================================================================

/**
 * Mapa de normalización de parámetros
 * Traduce alias comunes a las llaves oficiales
 */
const UNIVERSAL_KEY_MAP: Record<string, string[]> = {
  summary: ['title', 'subject', 'asunto', 'resumen', 'name', 'event_title'],
  start_time: ['date', 'time', 'start', 'fecha_inicio', 'startTime', 'start_date'],
  end_time: ['end', 'fecha_fin', 'duration', 'endTime', 'end_date'],
  text: ['message', 'body', 'content', 'mensaje', 'text_content'],
  channel: ['channelId', 'canal', 'destination', 'slack_channel'],
  filename: ['file_name', 'name', 'archivo', 'title'],
  content_base64: ['file_content', 'data', 'base64', 'content', 'file', 'body_base64', 'file_data'],
  productId: ['product_id', 'id_producto', 'id'],
  mime_type: ['type', 'contentType', 'file_type', 'extension'],
  to: ['recipient', 'email', 'destinatario'],
  workspaceId: ['workspace_id', 'team_id', 'slack_workspace'],
};

function normalizeParameters(
  rawArgs: Record<string, unknown>,
  schema: Record<string, unknown>
): Record<string, unknown> {
  const properties = (schema as any).properties || {};
  const normalized: Record<string, unknown> = {};
  
  Object.keys(properties).forEach(officialKey => {
    // Primero buscar el valor directo
    if (rawArgs[officialKey] !== undefined) {
      normalized[officialKey] = rawArgs[officialKey];
    } else {
      // Buscar en aliases
      const aliases = UNIVERSAL_KEY_MAP[officialKey] || [];
      const foundAlias = aliases.find(alias => rawArgs[alias] !== undefined);
      if (foundAlias) {
        normalized[officialKey] = rawArgs[foundAlias];
      }
    }
  });
  
  return normalized;
}

/**
 * Inyecta contexto por defecto para parámetros faltantes
 */
function injectDefaultContext(
  params: Record<string, unknown>,
  credentials: ApiConnectionRow | null
): Record<string, unknown> {
  const result = { ...params };
  
  // Inyectar workspaceId de Slack si falta
  if ((!result.workspaceId || result.workspaceId === '{{MISSING}}') && credentials?.slack_workspace_id) {
    result.workspaceId = credentials.slack_workspace_id;
  }
  
  // Inyectar shop_domain de Shopify si falta
  if ((!result.shop_domain || result.shop_domain === '{{MISSING}}') && credentials?.shop_domain) {
    result.shop_domain = credentials.shop_domain;
  }
  
  // Inyectar valores por defecto de env
  if (!result.workspaceId || result.workspaceId === '{{MISSING}}') {
    result.workspaceId = process.env.SLACK_DEFAULT_WORKSPACE_ID;
  }
  
  if (!result.parent_id || result.parent_id === '{{MISSING}}') {
    result.parent_id = process.env.NOTION_DEFAULT_PAGE_ID;
  }
  
  return result;
}

// ============================================================================
// VALIDATION
// ============================================================================

function validateParameters(
  params: Record<string, unknown>,
  schema: Record<string, unknown>
): string[] {
  const required = (schema as any).required || [];
  const missing: string[] = [];
  
  required.forEach((param: string) => {
    const value = params[param];
    if (
      value === undefined || 
      value === null || 
      (typeof value === 'string' && (value.trim() === '' || value.includes('{{')))
    ) {
      missing.push(param);
    }
  });
  
  return missing;
}

// ============================================================================
// API ROUTE GENERATION
// ============================================================================

/**
 * Genera la ruta de API interna basada en el nombre de la tool
 * Esto permite añadir nuevas tools sin modificar código
 */
function generateApiRoute(toolName: string, category: string): { route: string; method: string } {
  // Extraer el servicio de la categoría (e.g., 'action:shopify' -> 'shopify')
  const [actionType, service] = category.split(':');
  
  // Mapeo de nombres de tool a rutas de API
  const routeMap: Record<string, { route: string; method: string }> = {
    // Shopify
    createShopifyProduct: { route: '/api/integrations/shopify/createProduct', method: 'POST' },
    getShopifySalesSummary: { route: '/api/integrations/shopify/getSalesSummary', method: 'GET' },
    getShopifyOrders: { route: '/api/integrations/shopify/getOrders', method: 'GET' },
    updateShopifyProductStock: { route: '/api/integrations/shopify/updateProductStock', method: 'POST' },
    updateShopifyProductPrice: { route: '/api/integrations/shopify/updateProductPrice', method: 'POST' },
    getShopifyProductDetails: { route: '/api/integrations/shopify/getProductDetails', method: 'GET' },
    searchShopifyProduct: { route: '/api/integrations/shopify/searchProduct', method: 'GET' },
    
    // Gmail
    sendGmailEmail: { route: '/api/integrations/gmail/sendEmail', method: 'POST' },
    listGmailEmails: { route: '/api/integrations/gmail/listEmails', method: 'GET' },
    readGmailEmail: { route: '/api/integrations/gmail/readEmail', method: 'GET' },
    createGmailDraft: { route: '/api/integrations/gmail/createDraft', method: 'POST' },
    
    // Calendar
    createGoogleCalendarEvent: { route: '/api/integrations/calendar/createEvent', method: 'POST' },
    
    // Drive
    uploadGoogleDriveFile: { route: '/api/integrations/drive/uploadFile', method: 'POST' },
    listGoogleDriveFiles: { route: '/api/integrations/drive/listFiles', method: 'GET' },
    shareGoogleDriveFile: { route: '/api/integrations/drive/shareFile', method: 'POST' },
    createGoogleDriveFolder: { route: '/api/integrations/drive/createFolder', method: 'POST' },
    
    // Notion
    createNotionPage: { route: '/api/integrations/notion/createPage', method: 'POST' },
    updateNotionPage: { route: '/api/integrations/notion/updatePage', method: 'POST' },
    searchNotion: { route: '/api/integrations/notion/search', method: 'GET' },
    getNotionPageContent: { route: '/api/integrations/notion/getPageContent', method: 'GET' },
    
    // Instagram
    createInstagramPost: { route: '/api/integrations/instagram/createPost', method: 'POST' },
    getInstagramPostInsights: { route: '/api/integrations/instagram/getPostInsights', method: 'GET' },
    
    // Facebook
    createFacebookPagePost: { route: '/api/integrations/facebook/createPagePost', method: 'POST' },
    getFacebookPageInsights: { route: '/api/integrations/facebook/getFacebookPageInsights', method: 'GET' },
    getFacebookPageDetails: { route: '/api/integrations/facebook/getPageDetails', method: 'GET' },
    listFacebookManagedPages: { route: '/api/integrations/facebook/listManagedPages', method: 'GET' },
    
    // Microsoft/Outlook
    sendOutlookEmail: { route: '/api/integrations/microsoft/email/send', method: 'POST' },
    createOutlookCalendarEvent: { route: '/api/integrations/microsoft/calendar/create', method: 'POST' },
    listOutlookEmails: { route: '/api/integrations/microsoft/email/list', method: 'GET' },
    
    // Slack
    sendSlackMessage: { route: '/api/slack/actions/post-message-test', method: 'POST' },
    getSlackUserInfo: { route: '/api/slack/actions/get-user-info', method: 'GET' },
    getSlackFileInfo: { route: '/api/integrations/slack/actions/get-file-info', method: 'GET' },
    
    // Utility
    imageGeneration: { route: '/api/integrations/image/generate', method: 'POST' },
    internetSearchTool: { route: '/api/integrations/search/internet', method: 'GET' },
  };
  
  // Si existe en el mapa, usar esa ruta
  if (routeMap[toolName]) {
    return routeMap[toolName];
  }
  
  // Generar ruta dinámica basada en convención
  // e.g., 'createAirtableRecord' con category 'action:airtable' -> '/api/integrations/airtable/createRecord'
  const actionName = toolName.replace(new RegExp(`^(create|get|update|delete|list|search)${service}`, 'i'), '$1');
  const method = actionType === 'query' ? 'GET' : 'POST';
  
  return {
    route: `/api/integrations/${service}/${actionName}`,
    method,
  };
}

// ============================================================================
// HTTP EXECUTOR
// ============================================================================

async function executeHttpRequest(
  endpoint: string,
  userId: string,
  method: string,
  body?: Record<string, unknown>
): Promise<unknown> {
  const queryParams = method === 'GET' && body 
    ? `?${new URLSearchParams(body as Record<string, string>).toString()}` 
    : '';
  const fullUrl = `${BASE_URL}${endpoint}${queryParams}`;
  
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    'X-User-Id': userId,
  };
  
  const options: RequestInit = {
    method,
    headers,
    body: (method === 'POST' || method === 'PUT') && body ? JSON.stringify(body) : undefined,
  };
  
  workerLogger.info({ endpoint, method, userId }, '🌐 Ejecutando request HTTP');
  
  const response = await fetch(fullUrl, options);
  
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.message || `Error ${response.status} en API interna`);
  }
  
  return await response.json();
}

// ============================================================================
// INTERNAL HANDLERS
// ============================================================================

/**
 * Handlers para tools internas que no usan HTTP
 */
const internalHandlers: Record<string, (args: Record<string, unknown>, userId: string) => Promise<unknown>> = {
  // Aquí puedes añadir handlers para tools internas
  // Por ejemplo, transformaciones de datos, cálculos, etc.
};

// ============================================================================
// MAIN EXECUTOR
// ============================================================================

/**
 * ⚡️ DYNAMIC TOOL EXECUTOR
 * 
 * Ejecuta herramientas dinámicamente basándose en tool_definitions.
 * NO requiere modificar código para añadir nuevas tools.
 */
export async function executeToolDirectly(
  functionName: string, 
  rawArgs: Record<string, unknown>, 
  userId: string
): Promise<{
  status: 'success' | 'error';
  tool: string;
  data?: unknown;
  message?: string;
}> {
  try {
    workerLogger.info({ functionName, userId }, '🚀 [EXECUTOR] Iniciando ejecución dinámica...');
    
    // =========================================================================
    // 1. OBTENER DEFINICIÓN DE LA TOOL
    // =========================================================================
    
    const toolDef = await getToolDefinition(functionName);
    
    if (!toolDef) {
      // Fallback: intentar ejecutar con el mapa de rutas estático
      workerLogger.warn({ functionName }, '⚠️ [EXECUTOR] Tool no en DB, usando fallback estático');
      return await executeFallback(functionName, rawArgs, userId);
    }
    
    workerLogger.info({ 
      functionName, 
      category: toolDef.category,
      handlerType: toolDef.handler_type,
      nativeProvider: toolDef.native_provider
    }, '📋 [EXECUTOR] Tool encontrada en DB');
    
    // =========================================================================
    // 2. OBTENER CREDENCIALES (si tiene native_provider)
    // =========================================================================
    
    let credentials: ApiConnectionRow | null = null;
    
    if (toolDef.native_provider) {
      credentials = await getCredentials(userId, toolDef.native_provider);
      
      if (!credentials) {
        return {
          status: 'error',
          tool: functionName,
          message: `No se encontraron credenciales para ${toolDef.native_provider}. Por favor conecta tu cuenta en Integraciones.`,
        };
      }
      
      workerLogger.info({ 
        functionName, 
        provider: toolDef.native_provider 
      }, '🔑 [EXECUTOR] Credenciales obtenidas');
    }
    
    // =========================================================================
    // 3. NORMALIZAR PARÁMETROS
    // =========================================================================
    
    let normalizedParams = normalizeParameters(rawArgs, toolDef.parameters_schema);
    normalizedParams = injectDefaultContext(normalizedParams, credentials);
    
    workerLogger.info({ 
      functionName,
      rawKeys: Object.keys(rawArgs),
      normalizedKeys: Object.keys(normalizedParams)
    }, '🔄 [EXECUTOR] Parámetros normalizados');
    
    // =========================================================================
    // 4. VALIDAR PARÁMETROS
    // =========================================================================
    
    const missingParams = validateParameters(normalizedParams, toolDef.parameters_schema);
    
    if (missingParams.length > 0) {
      workerLogger.warn({ functionName, missingParams }, '⚠️ [EXECUTOR] Validación fallida');
      return {
        status: 'error',
        tool: functionName,
        message: `Faltan parámetros obligatorios: [${missingParams.join(', ')}]`,
      };
    }
    
    // =========================================================================
    // 5. EJECUTAR SEGÚN handler_type
    // =========================================================================
    
    const handlerConfig = toolDef.handler_config as HandlerConfig;
    let result: unknown;
    
    switch (toolDef.handler_type) {
      case 'http': {
        // Usar api_route del handler_config o generar dinámicamente
        const { route, method } = handlerConfig.api_route 
          ? { route: handlerConfig.api_route, method: handlerConfig.method || 'POST' }
          : generateApiRoute(functionName, toolDef.category);
        
        result = await executeHttpRequest(route, userId, method, normalizedParams);
        break;
      }
      
      case 'internal': {
        // Ejecutar handler interno
        const handler = internalHandlers[handlerConfig.internal?.functionName || functionName];
        if (!handler) {
          throw new Error(`Handler interno no encontrado: ${functionName}`);
        }
        result = await handler(normalizedParams, userId);
        break;
      }
      
      default:
        throw new Error(`Handler type no soportado: ${toolDef.handler_type}`);
    }
    
    workerLogger.info({ functionName }, '✅ [EXECUTOR] Ejecución completada');
    
    return {
      status: 'success',
      tool: functionName,
      data: result,
    };
    
  } catch (error: any) {
    workerLogger.error({ 
      functionName, 
      error: error.message,
      stack: error.stack
    }, '❌ [EXECUTOR] Error en ejecución');
    
    return {
      status: 'error',
      tool: functionName,
      message: `Fallo en ${functionName}: ${error.message}`,
    };
  }
}

// ============================================================================
// FALLBACK EXECUTOR (para tools no migradas a DB)
// ============================================================================

/**
 * Fallback para tools que aún no están en tool_definitions
 * Usa el mapa estático de rutas
 */
async function executeFallback(
  functionName: string,
  rawArgs: Record<string, unknown>,
  userId: string
): Promise<{
  status: 'success' | 'error';
  tool: string;
  data?: unknown;
  message?: string;
}> {
  // Importar definición legacy
  const { allAvailableTools } = await import('@/lib/ai/tools/availableTools');
  
  const toolDef = allAvailableTools.find(t => t.function.name === functionName);
  
  if (!toolDef) {
    return {
      status: 'error',
      tool: functionName,
      message: `Herramienta '${functionName}' no encontrada en catálogo.`,
    };
  }
  
  // Normalizar parámetros usando schema legacy
  const properties = toolDef.function.parameters.properties;
  const normalized: Record<string, unknown> = {};
  
  Object.keys(properties).forEach(key => {
    if (rawArgs[key] !== undefined) {
      normalized[key] = rawArgs[key];
    } else {
      const aliases = UNIVERSAL_KEY_MAP[key] || [];
      const found = aliases.find(a => rawArgs[a] !== undefined);
      if (found) normalized[key] = rawArgs[found];
    }
  });
  
  // Generar ruta y ejecutar
  const category = toolDef.function.category || 'action:unknown';
  const { route, method } = generateApiRoute(functionName, category);
  
  try {
    const result = await executeHttpRequest(route, userId, method, normalized);
    return { status: 'success', tool: functionName, data: result };
  } catch (error: any) {
    return { status: 'error', tool: functionName, message: error.message };
  }
}

// ============================================================================
// UTILITY: Limpiar cache (útil para testing)
// ============================================================================

export function clearToolCache(): void {
  toolDefinitionsCache.clear();
  cacheTimestamp = 0;
}