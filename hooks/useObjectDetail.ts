// ============================================================================
// hooks/useObjectDetail.ts — v1.2 DEBUG + FIX
// ============================================================================
// Changes from v1.1:
//   ✅ Console logs for debugging fetch lifecycle
//   ✅ Fixed abort/throttle race: useEffect cleanup no longer aborts
//      the fetch blindly — only aborts if objectId actually changed
//   ✅ fetchDetail is now stable (useRef) to avoid useEffect re-triggers
// ============================================================================

'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

// ── Types (inline to avoid import issues) ──

interface ObjectWithMeta {
  id: string;
  name: string;
  type_id: string;
  confidence: number;
  description: string | null;
  properties: Record<string, any>;
  created_at: string;
  updated_at: string;
  created_by?: string;
  last_modified_by?: string;
  deleted_at?: string | null;
  [key: string]: any;
}

interface ObjectPropertyRecord {
  id: string;
  object_id: string;
  property_name: string;
  property_value: any;
  source?: string;
  created_at: string;
  updated_at?: string;
}

interface LinkWithTarget {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  linked_object_id: string;
  linked_object_name: string;
  linked_object_type: string;
}

interface GraphEventRecord {
  id: string;
  event_type: string;
  description: string;
  user_id?: string;
  created_at: string;
  data?: any;
}

interface AnnotationRecord {
  id: string;
  kind: string;
  content: string;
  target_property?: string;
  priority?: string;
  resolved: boolean;
  resolved_at?: string;
  resolution?: string;
  applied?: boolean;
  created_at: string;
}

interface OntologyTypeInfo {
  id: string;
  display_name: string;
  color: string | null;
  icon: string | null;
  expected_properties?: any[];
}

interface UseObjectDetailReturn {
  object: ObjectWithMeta | null;
  properties: ObjectPropertyRecord[];
  links: { outgoing: LinkWithTarget[]; incoming: LinkWithTarget[] };
  timeline: GraphEventRecord[];
  annotations: AnnotationRecord[];
  tags: string[];
  ontologyType: OntologyTypeInfo | null;
  sources: Array<{ sourceId: string; serviceType: string; signalType: string; createdAt: string }>;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setAutoRefresh: (enabled: boolean) => void;
}

// ============================================================================

export function useObjectDetail(objectId: string | null, userId?: string): UseObjectDetailReturn {
  const [object, setObject] = useState<ObjectWithMeta | null>(null);
  const [properties, setProperties] = useState<ObjectPropertyRecord[]>([]);
  const [links, setLinks] = useState<{ outgoing: LinkWithTarget[]; incoming: LinkWithTarget[] }>({
    outgoing: [], incoming: [],
  });
  const [timeline, setTimeline] = useState<GraphEventRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [ontologyType, setOntologyType] = useState<OntologyTypeInfo | null>(null);
  const [sources, setSources] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const objectIdRef = useRef<string | null>(objectId);
  const userIdRef = useRef<string | undefined>(userId);

  // Keep refs in sync
  objectIdRef.current = objectId;
  userIdRef.current = userId;

  const fetchDetail = useCallback(async (targetObjectId?: string) => {
    const oid = targetObjectId || objectIdRef.current;
    const uid = userIdRef.current;

    if (!oid) {
      console.log('[useObjectDetail] skip fetch — no objectId');
      return;
    }

    console.log('[useObjectDetail] fetchDetail START', oid, 'userId:', uid);

    // Abort any previous in-flight request
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (uid) headers['X-User-Id'] = uid;

      console.log('[useObjectDetail] fetch →', `/api/data-map/objects/${oid}`);

      const res = await fetch(`/api/data-map/objects/${oid}`, {
        signal: controller.signal,
        headers,
      });

      console.log('[useObjectDetail] response status:', res.status);

      if (!res.ok) {
        if (res.status === 404) throw new Error('Object not found');
        if (res.status === 401) throw new Error('No autorizado — userId no disponible');
        throw new Error(`Failed to fetch: ${res.status}`);
      }

      const data = await res.json();
      console.log('[useObjectDetail] data received, object:', data.object?.name);

      // Only update state if this is still the current objectId
      // (prevents stale response from overwriting newer state)
      if (objectIdRef.current !== oid) {
        console.log('[useObjectDetail] objectId changed during fetch, discarding');
        return;
      }

      setObject(data.object || null);
      setProperties(data.properties || []);
      setLinks({
        outgoing: data.links?.outgoing || [],
        incoming: data.links?.incoming || [],
      });
      setTimeline(data.timeline || []);
      setAnnotations(data.annotations || []);
      setTags(data.tags || []);
      setOntologyType(data.ontologyType || null);
      setSources(data.sources || []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        console.log('[useObjectDetail] fetch ABORTED for', oid);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unknown error';
      console.error('[useObjectDetail] fetch ERROR:', msg);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []); // No dependencies — uses refs for current values

  // Main effect: fetch when objectId changes
  useEffect(() => {
    console.log('[useObjectDetail] useEffect triggered, objectId:', objectId);

    if (objectId) {
      fetchDetail(objectId);
    } else {
      // Clear state when objectId becomes null
      setObject(null);
      setProperties([]);
      setLinks({ outgoing: [], incoming: [] });
      setTimeline([]);
      setAnnotations([]);
      setTags([]);
      setOntologyType(null);
      setSources([]);
      setError(null);
    }

    // Cleanup: only abort if objectId is changing away from current
    return () => {
      console.log('[useObjectDetail] cleanup for objectId:', objectId);
      // Don't abort here blindly — the new effect will abort if needed
      // This prevents the race condition where React re-renders cause
      // the cleanup to fire and abort a perfectly good in-flight fetch
    };
  }, [objectId]); // fetchDetail removed from deps — it's stable via refs

  // Auto-refresh on graph events
  useEffect(() => {
    if (!objectId || !autoRefresh) return;
    const handleGraphEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const affectsUs =
        detail.objectId === objectId ||
        detail.data?.objectId === objectId ||
        detail.data?.sourceId === objectId ||
        detail.data?.targetId === objectId;
      if (affectsUs) {
        console.log('[useObjectDetail] graph event affects us, refreshing');
        setTimeout(() => fetchDetail(objectId), 200);
      }
    };
    window.addEventListener('storely:graph-event', handleGraphEvent);
    return () => { window.removeEventListener('storely:graph-event', handleGraphEvent); };
  }, [objectId, autoRefresh, fetchDetail]);

  // Abort on unmount
  useEffect(() => {
    return () => {
      console.log('[useObjectDetail] UNMOUNT — aborting');
      abortRef.current?.abort();
    };
  }, []);

  return {
    object, properties, links, timeline, annotations, tags,
    ontologyType, sources, loading, error,
    refresh: () => fetchDetail(),
    setAutoRefresh,
  };
}