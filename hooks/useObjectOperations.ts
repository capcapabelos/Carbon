// ============================================================================
// hooks/useObjectOperations.ts — v1.1
// ============================================================================
// Fixed: accepts optional userId, passes X-User-Id header to ALL api calls.
// Backwards compatible — works without userId but 401s will occur.
// ============================================================================

'use client';

import { useState, useCallback, useRef, useMemo } from 'react';

// ── Inline types (avoid import issues) ──

type OperationKind =
  | 'object:create' | 'object:update' | 'object:delete' | 'object:restore'
  | 'object:merge' | 'object:split' | 'object:retype'
  | 'link:create' | 'link:delete' | 'link:reverse'
  | 'property:set' | 'property:update' | 'property:delete' | 'property:bulk_set'
  | 'tag:add' | 'tag:remove'
  | 'annotation:create' | 'annotation:resolve'
  | 'system:undo';

type AnnotationKind = 'note' | 'comment' | 'correction' | 'flag' | 'question';
type OperationSource = 'ui' | 'api' | 'automation' | 'agent';

interface OperationResult {
  operationId: string;
  success: boolean;
  data?: any;
  error?: string;
  errorCode?: string;
  events: any[];
  durationMs: number;
}

interface ObjectCreatePayload {
  name: string;
  typeId: string;
  properties?: Record<string, any>;
  tags?: string[];
  coordinates?: { lat: number; lng: number };
}

interface LinkCreatePayload {
  sourceId: string;
  targetId: string;
  label?: string;
  confidence?: number;
}

interface OperationOptions {
  source?: OperationSource;
  uiContext?: string;
  showToast?: boolean;
  onSuccess?: (result: OperationResult) => void;
  onError?: (error: string) => void;
}

interface UndoEntry {
  operationId: string;
  description: string;
  timestamp: number;
}

interface UseObjectOperationsReturn {
  loading: boolean;
  lastOperation: OperationResult | null;
  undoStack: UndoEntry[];
  canUndo: boolean;
  createObject: (payload: ObjectCreatePayload, opts?: OperationOptions) => Promise<OperationResult>;
  updateObject: (objectId: string, updates: Record<string, any>, opts?: OperationOptions) => Promise<OperationResult>;
  deleteObject: (objectId: string, reason?: string, opts?: OperationOptions) => Promise<OperationResult>;
  restoreObject: (objectId: string, opts?: OperationOptions) => Promise<OperationResult>;
  mergeObjects: (primaryId: string, mergeIds: string[], opts?: OperationOptions) => Promise<OperationResult>;
  splitObject: (objectId: string, splitProperties: string[], newName: string, opts?: OperationOptions) => Promise<OperationResult>;
  retypeObject: (objectId: string, newTypeId: string, opts?: OperationOptions) => Promise<OperationResult>;
  createLink: (payload: LinkCreatePayload, opts?: OperationOptions) => Promise<OperationResult>;
  deleteLink: (linkId: string, opts?: OperationOptions) => Promise<OperationResult>;
  reverseLink: (linkId: string, opts?: OperationOptions) => Promise<OperationResult>;
  setProperty: (objectId: string, key: string, value: unknown, opts?: OperationOptions) => Promise<OperationResult>;
  updateProperty: (objectId: string, key: string, value: unknown, opts?: OperationOptions) => Promise<OperationResult>;
  deleteProperty: (objectId: string, key: string, opts?: OperationOptions) => Promise<OperationResult>;
  bulkSetProperties: (objectId: string, properties: Record<string, unknown>, opts?: OperationOptions) => Promise<OperationResult>;
  addTag: (objectId: string, tag: string, opts?: OperationOptions) => Promise<OperationResult>;
  removeTag: (objectId: string, tag: string, opts?: OperationOptions) => Promise<OperationResult>;
  createAnnotation: (objectId: string, kind: AnnotationKind, content: string, extra?: {
    targetProperty?: string; suggestedValue?: unknown; priority?: string;
  }, opts?: OperationOptions) => Promise<OperationResult>;
  resolveAnnotation: (annotationId: string, applied: boolean, resolution?: string, opts?: OperationOptions) => Promise<OperationResult>;
  executeBatch: (operations: Array<{ kind: OperationKind; payload: Record<string, unknown> }>, opts?: OperationOptions) => Promise<OperationResult[]>;
  undo: () => Promise<OperationResult | null>;
  dispatch: (kind: OperationKind, payload: Record<string, unknown>, opts?: OperationOptions) => Promise<OperationResult>;
}

// ── API helper ──

async function apiCall(
  url: string,
  method: string,
  body?: any,
  userId?: string
): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': userId } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `API error: ${res.status}`);
  }
  return data;
}

// ============================================================================

const UNDO_TTL_MS = 30 * 60 * 1000;

export function useObjectOperations(userId?: string): UseObjectOperationsReturn {
  const [loading, setLoading] = useState(false);
  const [lastOperation, setLastOperation] = useState<OperationResult | null>(null);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const activeRequests = useRef(0);

  const dispatch = useCallback(async (
    kind: OperationKind,
    payload: Record<string, unknown>,
    opts: OperationOptions = {}
  ): Promise<OperationResult> => {
    activeRequests.current++;
    setLoading(true);

    try {
      const data = await apiCall('/api/data-map/operations', 'POST', {
        kind,
        payload,
        source: opts.source || 'ui',
        metadata: { uiContext: opts.uiContext },
      }, userId);

      const result: OperationResult = {
        operationId: data.operationId,
        success: data.success,
        data: data.data,
        events: [],
        durationMs: data.durationMs || 0,
      };

      setLastOperation(result);

      if (data.undoable) {
        setUndoStack((prev) => {
          const entry: UndoEntry = {
            operationId: data.operationId,
            description: describeOp(kind, payload),
            timestamp: Date.now(),
          };
          return [...prev.slice(-49), entry];
        });
      }

      opts.onSuccess?.(result);
      return result;
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Operation failed';
      const result: OperationResult = {
        operationId: '',
        success: false,
        error: errorMsg,
        errorCode: 'INTERNAL_ERROR',
        events: [],
        durationMs: 0,
      };
      setLastOperation(result);
      opts.onError?.(errorMsg);
      return result;
    } finally {
      activeRequests.current--;
      if (activeRequests.current === 0) setLoading(false);
    }
  }, [userId]);

  const createObject = useCallback(async (p: ObjectCreatePayload, o?: OperationOptions) => dispatch('object:create', p as any, o), [dispatch]);
  const updateObject = useCallback(async (id: string, u: Record<string, any>, o?: OperationOptions) => dispatch('object:update', { objectId: id, updates: u }, o), [dispatch]);
  const deleteObject = useCallback(async (id: string, r?: string, o?: OperationOptions) => dispatch('object:delete', { objectId: id, reason: r }, o), [dispatch]);
  const restoreObject = useCallback(async (id: string, o?: OperationOptions) => dispatch('object:restore', { objectId: id }, o), [dispatch]);
  const mergeObjects = useCallback(async (p: string, m: string[], o?: OperationOptions) => dispatch('object:merge', { primaryId: p, mergeIds: m }, o), [dispatch]);
  const splitObject = useCallback(async (id: string, sp: string[], n: string, o?: OperationOptions) => dispatch('object:split', { objectId: id, splitProperties: sp, newName: n }, o), [dispatch]);
  const retypeObject = useCallback(async (id: string, t: string, o?: OperationOptions) => dispatch('object:retype', { objectId: id, newTypeId: t }, o), [dispatch]);
  const createLink = useCallback(async (p: LinkCreatePayload, o?: OperationOptions) => dispatch('link:create', p as any, o), [dispatch]);
  const deleteLink = useCallback(async (id: string, o?: OperationOptions) => dispatch('link:delete', { linkId: id }, o), [dispatch]);
  const reverseLink = useCallback(async (id: string, o?: OperationOptions) => dispatch('link:reverse', { linkId: id }, o), [dispatch]);
  const setProperty = useCallback(async (id: string, k: string, v: unknown, o?: OperationOptions) => dispatch('property:set', { objectId: id, key: k, value: v }, o), [dispatch]);
  const updateProperty = useCallback(async (id: string, k: string, v: unknown, o?: OperationOptions) => dispatch('property:update', { objectId: id, key: k, value: v }, o), [dispatch]);
  const deleteProperty = useCallback(async (id: string, k: string, o?: OperationOptions) => dispatch('property:delete', { objectId: id, key: k }, o), [dispatch]);
  const bulkSetProperties = useCallback(async (id: string, p: Record<string, unknown>, o?: OperationOptions) => dispatch('property:bulk_set', { objectId: id, properties: p }, o), [dispatch]);
  const addTag = useCallback(async (id: string, t: string, o?: OperationOptions) => dispatch('tag:add', { objectId: id, tag: t }, o), [dispatch]);
  const removeTag = useCallback(async (id: string, t: string, o?: OperationOptions) => dispatch('tag:remove', { objectId: id, tag: t }, o), [dispatch]);

  const createAnnotation = useCallback(async (
    id: string, kind: AnnotationKind, content: string,
    extra?: { targetProperty?: string; suggestedValue?: unknown; priority?: string },
    o?: OperationOptions
  ) => dispatch('annotation:create', { objectId: id, kind, content, ...extra }, o), [dispatch]);

  const resolveAnnotation = useCallback(async (
    id: string, applied: boolean, resolution?: string, o?: OperationOptions
  ) => dispatch('annotation:resolve', { annotationId: id, applied, resolution }, o), [dispatch]);

  const executeBatch = useCallback(async (
    operations: Array<{ kind: OperationKind; payload: Record<string, unknown> }>,
    opts?: OperationOptions
  ): Promise<OperationResult[]> => {
    setLoading(true);
    try {
      const data = await apiCall('/api/data-map/operations', 'POST', {
        batch: operations,
        source: opts?.source || 'ui',
      }, userId);
      return data.results || [];
    } catch (err) {
      opts?.onError?.(err instanceof Error ? err.message : 'Batch failed');
      return [];
    } finally {
      setLoading(false);
    }
  }, [userId]);

  const undo = useCallback(async (): Promise<OperationResult | null> => {
    const stack = undoStack.filter((e) => Date.now() - e.timestamp < UNDO_TTL_MS);
    if (stack.length === 0) return null;
    const entry = stack[stack.length - 1];
    setUndoStack(stack.slice(0, -1));
    try {
      return await apiCall('/api/data-map/operations', 'POST', {
        kind: 'system:undo',
        payload: { operationId: entry.operationId },
        source: 'undo',
      }, userId);
    } catch { return null; }
  }, [undoStack, userId]);

  const canUndo = useMemo(() =>
    undoStack.some((e) => Date.now() - e.timestamp < UNDO_TTL_MS),
  [undoStack]);

  return {
    loading, lastOperation, undoStack, canUndo,
    createObject, updateObject, deleteObject, restoreObject,
    mergeObjects, splitObject, retypeObject,
    createLink, deleteLink, reverseLink,
    setProperty, updateProperty, deleteProperty, bulkSetProperties,
    addTag, removeTag, createAnnotation, resolveAnnotation,
    executeBatch, undo, dispatch,
  };
}

function describeOp(kind: OperationKind, payload: Record<string, unknown>): string {
  switch (kind) {
    case 'object:create': return `Crear "${payload.name || 'objeto'}"`;
    case 'object:update': return `Editar objeto`;
    case 'object:delete': return `Eliminar objeto`;
    case 'object:merge': return `Fusionar objetos`;
    case 'object:split': return `Dividir objeto`;
    case 'object:retype': return `Cambiar tipo`;
    case 'link:create': return `Crear relación`;
    case 'link:delete': return `Eliminar relación`;
    case 'link:reverse': return `Invertir relación`;
    case 'property:set': return `Establecer "${payload.key}"`;
    case 'property:update': return `Editar "${payload.key}"`;
    case 'property:delete': return `Eliminar "${payload.key}"`;
    case 'property:bulk_set': return `Editar propiedades`;
    case 'tag:add': return `Añadir tag "${payload.tag}"`;
    case 'tag:remove': return `Eliminar tag "${payload.tag}"`;
    case 'annotation:create': return `Añadir ${payload.kind || 'nota'}`;
    case 'annotation:resolve': return `Resolver anotación`;
    default: return kind.replace(':', ' ');
  }
}