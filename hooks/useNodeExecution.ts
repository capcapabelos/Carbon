// hooks/useNodeExecution.ts
// ============================================================================
// Hook para ejecutar/testear nodos individuales
// v2.0: Simplified — all routing logic moved to server-side executor registry
// ============================================================================

import { useState, useCallback } from 'react';
import { useAuth } from '@clerk/nextjs';
import type { Node } from 'reactflow';
import { resolveAllExpressions, buildContext } from '@/lib/expressions/resolver';

// ============================================================================
// HELPERS
// ============================================================================

function getOrdinalSuffix(day: number): string {
  if (day >= 11 && day <= 13) return 'th';
  switch (day % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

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
        const now = new Date();
        const isScheduleTrigger = nodeType.toLowerCase().includes('schedule') ||
          nodeType.toLowerCase().includes('cron');

        // Build rich output data — mirrors n8n's Schedule Trigger output
        let triggerOutput: Record<string, any>;
        if (isScheduleTrigger) {
          const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          const months = ['January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'];
          const hours = now.getHours();
          const minutes = now.getMinutes();
          const ampm = hours >= 12 ? 'pm' : 'am';
          const h12 = hours % 12 || 12;
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          const offsetMin = -now.getTimezoneOffset();
          const offsetH = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
          const offsetM = String(Math.abs(offsetMin) % 60).padStart(2, '0');
          const offsetSign = offsetMin >= 0 ? '+' : '-';
          const utcLabel = `UTC${offsetSign}${offsetH}:${offsetM}`;

          triggerOutput = {
            timestamp: now.toISOString(),
            'Readable date': `${months[now.getMonth()]} ${now.getDate()}${getOrdinalSuffix(now.getDate())} ${now.getFullYear()}, ${h12}:${String(minutes).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')} ${ampm}`,
            'Readable time': `${h12}:${String(minutes).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')} ${ampm}`,
            'Day of week': daysOfWeek[now.getDay()],
            Year: now.getFullYear(),
            Month: months[now.getMonth()],
            'Day of month': now.getDate(),
            Hour: String(now.getHours()).padStart(2, '0'),
            Minute: String(minutes).padStart(2, '0'),
            Second: String(now.getSeconds()).padStart(2, '0'),
            Timezone: `${tz} (${utcLabel})`,
          };
        } else {
          triggerOutput = {
            triggered: true,
            timestamp: now.toISOString(),
          };
        }

        const result: ExecutionResult = {
          success: true,
          data: [{ json: triggerOutput }],
          executionTime: Date.now() - startTime,
          timestamp: now.toISOString(),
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

      // Some nodes don't use resource/operation (HTTP Request, Set/Edit Fields)
      const lowerType = nodeType.toLowerCase();
      const isInSuiteNode = lowerType.includes('storely-insuite.');
      const isGenericNode = lowerType.includes('httprequest') ||
        lowerType === 'http' ||
        lowerType.includes('.set') ||
        lowerType === 'set' ||
        lowerType === 'code' ||
        lowerType.includes('.code') ||
        isInSuiteNode;

      if (!operation && !isGenericNode) {
        throw new Error('No operation selected — choose an operation in the node settings');
      }

      // ── Clean parameters (remove control fields) ──
      // For generic nodes: keep all params — they ARE the config
      const controlFields = isGenericNode
        ? ['resource', 'operation']
        : ['authentication', 'resource', 'operation'];

      const cleanParams: Record<string, any> = {};
      for (const [key, value] of Object.entries(parameters)) {
        // Skip empty values
        if (value === undefined || value === null || value === '') continue;
        // Skip control fields that the server doesn't need
        if (controlFields.includes(key)) continue;
        // Skip empty objects
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
        cleanParams[key] = value;
      }

      // ── Resolve expressions before sending to API ──
      const exprContext = buildContext(inputData?.[0]);
      const resolvedParams = resolveAllExpressions(cleanParams, exprContext);

      // Inject inputData for nodes that process it server-side (Code, Set)
      if (isGenericNode && inputData.length > 0) {
        resolvedParams.inputData = inputData;
      }

      console.log('[useNodeExecution] Executing:', { nodeType, resource, operation, paramKeys: Object.keys(resolvedParams) });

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
          parameters: resolvedParams,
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