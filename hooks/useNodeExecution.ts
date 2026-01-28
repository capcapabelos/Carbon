// hooks/useNodeExecution.ts
// Hook para ejecutar/testear nodos individuales

import { useState, useCallback } from 'react';
import { useAuth } from '@clerk/nextjs';
import type { Node } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

export interface ExecutionResult {
  success: boolean;
  data?: any;
  error?: string;
  executionTime?: number;
  timestamp?: string;
}

export interface NodeExecutionState {
  status: 'idle' | 'running' | 'success' | 'error';
  result: ExecutionResult | null;
  inputData: any[];
  outputData: any[];
}

export interface UseNodeExecutionReturn {
  state: NodeExecutionState;
  execute: (node: Node, inputData?: any[]) => Promise<ExecutionResult>;
  reset: () => void;
  isExecuting: boolean;
}

// ============================================================================
// HELPER: Normalizar nombre del nodo
// n8n-nodes-base.discord → discord
// ============================================================================

function normalizeNodeName(rawName: string): string {
  if (!rawName) return '';
  
  // Si viene como n8n-nodes-base.xxx, extraer xxx
  if (rawName.includes('.')) {
    const parts = rawName.split('.');
    return parts[parts.length - 1].toLowerCase();
  }
  
  return rawName.toLowerCase();
}

// ============================================================================
// ENDPOINT MAPPING
// ============================================================================

/**
 * Mapeo de nodos a sus endpoints de API
 * Esto permite que cada tipo de nodo sepa qué endpoint llamar
 */
const NODE_ENDPOINTS: Record<string, {
  baseUrl: string;
  operations: Record<string, { method: string; path: string }>;
}> = {
  discord: {
    baseUrl: '/api/integrations/orquestador/discord',
    operations: {
      // Messages
      send: { method: 'POST', path: '/sendMessage' },
      get: { method: 'GET', path: '/messages' },
      getAll: { method: 'GET', path: '/messages' },
      delete: { method: 'DELETE', path: '/messages' },
      // Message resource explicit
      'message:send': { method: 'POST', path: '/sendMessage' },
      'message:get': { method: 'GET', path: '/messages' },
      'message:getAll': { method: 'GET', path: '/messages' },
      'message:delete': { method: 'DELETE', path: '/messages' },
      // Channels
      'channel:get': { method: 'GET', path: '/getChannels' },
      'channel:getAll': { method: 'GET', path: '/getChannels' },
      'channel:create': { method: 'POST', path: '/getChannels' },
      // Guilds / Servers
      'guild:getAll': { method: 'GET', path: '/guilds' },
      'member:getAll': { method: 'GET', path: '/members' },
      // Webhook operations
      sendWebhook: { method: 'POST', path: '/webhook' },
      sendMessage: { method: 'POST', path: '/sendMessage' },
    },
  },
  
  // ============================================================================
  // GITHUB
  // ============================================================================
  github: {
    baseUrl: '/api/integrations/orquestador/github',
    operations: {
      // Issues
      'issue:create': { method: 'POST', path: '/issues' },
      'issue:get': { method: 'GET', path: '/issues' },
      'issue:edit': { method: 'PATCH', path: '/issues' },
      'issue:lock': { method: 'PUT', path: '/issues/lock' },
      'issue:createComment': { method: 'POST', path: '/issues/comments' },
      // Files
      'file:create': { method: 'PUT', path: '/files' },
      'file:get': { method: 'GET', path: '/files' },
      'file:edit': { method: 'PUT', path: '/files' },
      'file:delete': { method: 'DELETE', path: '/files' },
      'file:list': { method: 'GET', path: '/files/list' },
      // Repository
      'repository:get': { method: 'GET', path: '/repos' },
      'repository:getIssues': { method: 'GET', path: '/repos/issues' },
      'repository:getPullRequests': { method: 'GET', path: '/repos/pulls' },
      // Releases
      'release:create': { method: 'POST', path: '/releases' },
      'release:get': { method: 'GET', path: '/releases' },
      'release:getAll': { method: 'GET', path: '/releases' },
      'release:delete': { method: 'DELETE', path: '/releases' },
      // User
      'user:getRepositories': { method: 'GET', path: '/user/repos' },
      'user:getUserIssues': { method: 'GET', path: '/user/issues' },
    },
  },

  // ============================================================================
  // GITLAB
  // ============================================================================
  gitlab: {
    baseUrl: '/api/integrations/orquestador/gitlab',
    operations: {
      // Issues
      'issue:create': { method: 'POST', path: '/issues' },
      'issue:get': { method: 'GET', path: '/issues' },
      'issue:edit': { method: 'PUT', path: '/issues' },
      'issue:lock': { method: 'PUT', path: '/issues/lock' },
      'issue:createComment': { method: 'POST', path: '/issues/notes' },
      // Files
      'file:create': { method: 'POST', path: '/files' },
      'file:get': { method: 'GET', path: '/files' },
      'file:edit': { method: 'PUT', path: '/files' },
      'file:delete': { method: 'DELETE', path: '/files' },
      'file:list': { method: 'GET', path: '/files/list' },
      // Repository
      'repository:get': { method: 'GET', path: '/projects' },
      'repository:getIssues': { method: 'GET', path: '/projects/issues' },
      // Releases
      'release:create': { method: 'POST', path: '/releases' },
      'release:get': { method: 'GET', path: '/releases' },
      'release:getAll': { method: 'GET', path: '/releases' },
      'release:delete': { method: 'DELETE', path: '/releases' },
      'release:update': { method: 'PUT', path: '/releases' },
      // User
      'user:getRepositories': { method: 'GET', path: '/users/projects' },
    },
  },

  // ============================================================================
  // GIT (Local operations - mostly placeholder)
  // ============================================================================
  git: {
    baseUrl: '/api/integrations/orquestador/git',
    operations: {
      log: { method: 'GET', path: '/log' },
      status: { method: 'GET', path: '/status' },
      add: { method: 'POST', path: '/add' },
      commit: { method: 'POST', path: '/commit' },
      push: { method: 'POST', path: '/push' },
      pull: { method: 'POST', path: '/pull' },
      fetch: { method: 'POST', path: '/fetch' },
      clone: { method: 'POST', path: '/clone' },
      switchBranch: { method: 'POST', path: '/checkout' },
      tag: { method: 'POST', path: '/tag' },
    },
  },

  slack: {
    baseUrl: '/api/integrations/orquestador/slack',
    operations: {
      send: { method: 'POST', path: '/sendMessage' },
      'message:send': { method: 'POST', path: '/sendMessage' },
      getChannels: { method: 'GET', path: '/channels' },
      'channel:getAll': { method: 'GET', path: '/channels' },
    },
  },

  // ============================================================================
  // 🔥 GOOGLE CALENDAR
  // ============================================================================
  googlecalendar: {
    baseUrl: '/api/integrations/orquestador/googlecalendar',
    operations: {
      // Calendar operations
      'calendar:availability': { method: 'POST', path: '/freeBusy' },
      availability: { method: 'POST', path: '/freeBusy' },
      
      // Event operations
      'event:create': { method: 'POST', path: '/events' },
      'event:delete': { method: 'DELETE', path: '/events' },
      'event:get': { method: 'GET', path: '/events' },
      'event:getAll': { method: 'GET', path: '/events' },
      'event:update': { method: 'PATCH', path: '/events' },
      
      // Default operations (sin resource prefix)
      create: { method: 'POST', path: '/events' },
      delete: { method: 'DELETE', path: '/events' },
      get: { method: 'GET', path: '/events' },
      getAll: { method: 'GET', path: '/events' },
      update: { method: 'PATCH', path: '/events' },
    },
  },
};

// ============================================================================
// HOOK
// ============================================================================

export function useNodeExecution(): UseNodeExecutionReturn {
  const { userId } = useAuth();
  
  const [state, setState] = useState<NodeExecutionState>({
    status: 'idle',
    result: null,
    inputData: [],
    outputData: [],
  });

  // ============================================================================
  // RESET
  // ============================================================================
  
  const reset = useCallback(() => {
    setState({
      status: 'idle',
      result: null,
      inputData: [],
      outputData: [],
    });
  }, []);

  // ============================================================================
  // EXECUTE
  // ============================================================================
  
  const execute = useCallback(async (
    node: Node, 
    inputData: any[] = []
  ): Promise<ExecutionResult> => {
    if (!userId) {
      const result: ExecutionResult = {
        success: false,
        error: 'User not authenticated',
      };
      setState(prev => ({ ...prev, status: 'error', result }));
      return result;
    }

    setState(prev => ({
      ...prev,
      status: 'running',
      inputData,
      result: null,
      outputData: [],
    }));

    const startTime = Date.now();

    try {
      // Extraer info del nodo
      const rawNodeName = node.data?.nodeName || node.data?.name || node.type || '';
      const nodeName = normalizeNodeName(rawNodeName);
      const parameters = node.data?.parameters || node.data?.params || {};
      const resource = parameters.resource || 'event'; // 🔥 Default 'event' para calendar
      const operation = parameters.operation || 'getAll';

      console.log('[useNodeExecution] Node info:', { rawNodeName, nodeName, resource, operation, parameters });

      // Buscar endpoint
      const serviceConfig = NODE_ENDPOINTS[nodeName];
      
      if (!serviceConfig) {
        const availableNodes = Object.keys(NODE_ENDPOINTS).join(', ');
        throw new Error(`No endpoint configured for node: "${nodeName}" (raw: "${rawNodeName}"). Available: ${availableNodes}`);
      }

      // Determinar operación específica
      // 🔥 Para Google Calendar, usamos resource:operation
      const operationKey = `${resource}:${operation}`;
      
      const endpointConfig = serviceConfig.operations[operationKey] 
        || serviceConfig.operations[operation];
      
      if (!endpointConfig) {
        const availableOps = Object.keys(serviceConfig.operations).join(', ');
        throw new Error(`No endpoint for operation: "${operationKey}" on "${nodeName}". Available: ${availableOps}`);
      }

      // Construir URL y payload
      const url = `${serviceConfig.baseUrl}${endpointConfig.path}`;
      const method = endpointConfig.method;

      console.log('[useNodeExecution] Endpoint:', { url, method, operationKey });

      // Preparar payload según el método
      let requestUrl = url;
      let requestBody: string | undefined;

      // 🔥 Filtrar y serializar parámetros correctamente
      const cleanParams: Record<string, any> = {};
      Object.entries(parameters).forEach(([key, value]) => {
        // Ignorar valores vacíos
        if (value === undefined || value === null || value === '') return;
        
        // Ignorar campos de control que no van al API
        if (['authentication', 'resource', 'operation'].includes(key)) return;
        
        // Serializar objetos a JSON string
        if (typeof value === 'object') {
          // Si el objeto está vacío, ignorarlo
          if (Object.keys(value).length === 0) return;
          cleanParams[key] = JSON.stringify(value);
        } else {
          cleanParams[key] = value;
        }
      });

      console.log('[useNodeExecution] Clean params:', cleanParams);

      if (method === 'GET' || method === 'DELETE') {
        // Añadir parámetros a la URL
        const params = new URLSearchParams();
        Object.entries(cleanParams).forEach(([key, value]) => {
          params.set(key, String(value));
        });
        const queryString = params.toString();
        requestUrl = queryString ? `${url}?${queryString}` : url;
      } else {
        // POST/PUT/PATCH - body JSON
        requestBody = JSON.stringify(cleanParams);
      }

      console.log('[useNodeExecution] Request:', { requestUrl, body: requestBody });

      // Hacer la llamada
      const response = await fetch(requestUrl, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        ...(requestBody && { body: requestBody }),
      });

      const responseData = await response.json();
      const executionTime = Date.now() - startTime;

      if (!responseData.success) {
        throw new Error(responseData.error || 'Execution failed');
      }

      // Éxito
      const result: ExecutionResult = {
        success: true,
        data: responseData.data,
        executionTime,
        timestamp: new Date().toISOString(),
      };

      // Formatear output data para el panel
      const outputData = Array.isArray(responseData.data) 
        ? responseData.data 
        : [responseData.data];

      setState({
        status: 'success',
        result,
        inputData,
        outputData,
      });

      return result;

    } catch (error: any) {
      const executionTime = Date.now() - startTime;
      
      const result: ExecutionResult = {
        success: false,
        error: error.message,
        executionTime,
        timestamp: new Date().toISOString(),
      };

      setState(prev => ({
        ...prev,
        status: 'error',
        result,
        outputData: [],
      }));

      return result;
    }
  }, [userId]);

  return {
    state,
    execute,
    reset,
    isExecuting: state.status === 'running',
  };
}

export default useNodeExecution;