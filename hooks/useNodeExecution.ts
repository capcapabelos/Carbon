// hooks/useNodeExecution.ts
// ============================================================================
// Hook para ejecutar/testear nodos individuales
// v2.0: Simplified — all routing logic moved to server-side executor registry
// ============================================================================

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
  meta?: Record<string, any>;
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
// HELPER: Extract node type name
// ============================================================================

function extractNodeType(node: Node): string {
  // Try multiple sources — canvas nodes store this differently depending
  // on how they were created (drag from palette, loaded from saved workflow, etc.)
  return (
    node.data?.nodeName ||
    node.data?.type ||
    node.data?.name ||
    node.type ||
    ''
  );
}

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

  const reset = useCallback(() => {
    setState({
      status: 'idle',
      result: null,
      inputData: [],
      outputData: [],
    });
  }, []);

  const execute = useCallback(async (
    node: Node,
    inputData: any[] = []
  ): Promise<ExecutionResult> => {
    // ── Auth check ──
    if (!userId) {
      const result: ExecutionResult = { success: false, error: 'User not authenticated' };
      setState(prev => ({ ...prev, status: 'error', result }));
      return result;
    }

    // ── Set running state ──
    setState(prev => ({
      ...prev,
      status: 'running',
      inputData,
      result: null,
      outputData: [],
    }));

    const startTime = Date.now();

    try {
      // ── Extract node info ──
      const nodeType = extractNodeType(node);
      const parameters = node.data?.parameters || node.data?.params || {};
      const resource = parameters.resource || '';
      const operation = parameters.operation || '';

      if (!nodeType) {
        throw new Error('Cannot determine node type');
      }

      // ── Trigger nodes don't need an operation — they just fire ──
      const isTriggerNode = nodeType.toLowerCase().includes('trigger') ||
        node.data?.render?.options?.trigger === true ||
        (Array.isArray(node.data?.inputs) && node.data.inputs.length === 0);

      if (isTriggerNode) {
        const result: ExecutionResult = {
          success: true,
          data: [{ json: { triggered: true, timestamp: new Date().toISOString() } }],
          executionTime: Date.now() - startTime,
          timestamp: new Date().toISOString(),
          meta: { nodeType, trigger: true },
        };

        setState({
          status: 'success',
          result,
          inputData,
          outputData: result.data,
        });

        return result;
      }

      if (!operation) {
        throw new Error('No operation selected — choose an operation in the node settings');
      }

      // ── Clean parameters (remove control fields) ──
      const cleanParams: Record<string, any> = {};
      for (const [key, value] of Object.entries(parameters)) {
        // Skip empty values
        if (value === undefined || value === null || value === '') continue;
        // Skip control fields that the server doesn't need
        if (['authentication', 'resource', 'operation'].includes(key)) continue;
        // Skip empty objects
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
        cleanParams[key] = value;
      }

      console.log('[useNodeExecution] Executing:', { nodeType, resource, operation, paramKeys: Object.keys(cleanParams) });

      // ── Single API call — server handles everything ──
      const response = await fetch('/api/integrations/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({
          nodeType,
          resource,
          operation,
          parameters: cleanParams,
        }),
      });

      const responseData = await response.json();
      const executionTime = responseData.meta?.executionTime || (Date.now() - startTime);

      if (!responseData.success) {
        throw new Error(responseData.error || 'Execution failed');
      }

      // ── Success ──
      const result: ExecutionResult = {
        success: true,
        data: responseData.data,
        executionTime,
        timestamp: new Date().toISOString(),
        meta: responseData.meta,
      };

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