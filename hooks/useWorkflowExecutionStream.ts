/**
 * useWorkflowExecutionStream
 * Subscribes to SSE execution updates for a canvas workflow.
 * Provides callbacks that CanvasBody uses to update node/edge animation states.
 */

'use client';

import { useEffect, useRef, useCallback } from 'react';

// ============================================================================
// TYPES
// ============================================================================

export interface WorkflowExecutionStreamOptions {
  workflowId: string;
  userId: string;
  /** Only connect when workflow is active */
  enabled: boolean;
  onNodeStarted?: (nodeId: string, nodeName: string) => void;
  onNodeSuccess?: (nodeId: string, data: any[], itemCount: number) => void;
  onNodeError?: (nodeId: string, error: string) => void;
  onEdgeRunning?: (sourceNodeId: string, targetNodeId: string) => void;
  onEdgeSuccess?: (sourceNodeId: string, targetNodeId: string, itemCount: number) => void;
  onEdgeError?: (sourceNodeId: string, targetNodeId: string) => void;
  onExecutionStarted?: (executionId: string, totalNodes: number) => void;
  onExecutionComplete?: (executionId: string, totalNodes: number, successNodes: number, totalTime: number) => void;
  onExecutionError?: (executionId: string, error?: string) => void;
}

// ============================================================================
// HOOK
// ============================================================================

export function useWorkflowExecutionStream(options: WorkflowExecutionStreamOptions) {
  const {
    workflowId,
    userId,
    enabled,
    onNodeStarted,
    onNodeSuccess,
    onNodeError,
    onEdgeRunning,
    onEdgeSuccess,
    onEdgeError,
    onExecutionStarted,
    onExecutionComplete,
    onExecutionError,
  } = options;

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttempts = useRef(0);

  const connect = useCallback(() => {
    if (!workflowId || !userId || !enabled) return;

    // Close existing connection
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const url = `/api/canvas-workflows/execution-stream?userId=${encodeURIComponent(userId)}&workflowId=${encodeURIComponent(workflowId)}`;
    const es = new EventSource(url);
    eventSourceRef.current = es;

    // Node events
    es.addEventListener('node-started', (e) => {
      const data = JSON.parse(e.data);
      onNodeStarted?.(data.nodeId, data.nodeName);
    });

    es.addEventListener('node-success', (e) => {
      const data = JSON.parse(e.data);
      onNodeSuccess?.(data.nodeId, data.outputData || [], data.itemCount || 0);
    });

    es.addEventListener('node-error', (e) => {
      const data = JSON.parse(e.data);
      onNodeError?.(data.nodeId, data.error || 'Unknown error');
    });

    // Edge events
    es.addEventListener('edge-running', (e) => {
      const data = JSON.parse(e.data);
      onEdgeRunning?.(data.sourceNodeId, data.targetNodeId);
    });

    es.addEventListener('edge-success', (e) => {
      const data = JSON.parse(e.data);
      onEdgeSuccess?.(data.sourceNodeId, data.targetNodeId, data.itemCount || 0);
    });

    es.addEventListener('edge-error', (e) => {
      const data = JSON.parse(e.data);
      onEdgeError?.(data.sourceNodeId, data.targetNodeId);
    });

    // Execution lifecycle events
    es.addEventListener('execution-started', (e) => {
      const data = JSON.parse(e.data);
      onExecutionStarted?.(data.executionId, data.totalNodes);
    });

    es.addEventListener('execution-complete', (e) => {
      const data = JSON.parse(e.data);
      onExecutionComplete?.(data.executionId, data.totalNodes, data.successNodes, data.totalTime);
    });

    es.addEventListener('execution-error', (e) => {
      const data = JSON.parse(e.data);
      onExecutionError?.(data.executionId, data.error);
    });

    // Connection lifecycle
    es.onopen = () => {
      reconnectAttempts.current = 0;
    };

    es.onerror = () => {
      es.close();
      eventSourceRef.current = null;

      // Reconnect with exponential backoff (max 30s)
      if (enabled) {
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempts.current), 30_000);
        reconnectAttempts.current++;
        reconnectTimeoutRef.current = setTimeout(connect, delay);
      }
    };

    // Timeout event from server
    es.addEventListener('timeout', () => {
      es.close();
      eventSourceRef.current = null;
      // Reconnect immediately after server timeout
      if (enabled) {
        reconnectTimeoutRef.current = setTimeout(connect, 1000);
      }
    });
  }, [workflowId, userId, enabled, onNodeStarted, onNodeSuccess, onNodeError, onEdgeRunning, onEdgeSuccess, onEdgeError, onExecutionStarted, onExecutionComplete, onExecutionError]);

  useEffect(() => {
    if (enabled) {
      connect();
    }

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
    };
  }, [enabled, connect]);
}
