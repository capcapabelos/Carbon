// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/twin/hooks/useTwinKnowledge.ts
// Twin Knowledge Filesystem Hook v2.1 — project_files paradigm
//
// v2.1: Diagnostic logs to trace data flow
// ═══════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

export interface KnowledgeItem {
  id: string;
  projectId: string;
  userId: string;
  parentId: string | null;
  type: 'folder' | 'knowledge';
  name: string;
  status: 'active' | 'trashed';
  pinned: boolean;
  sortOrder: number;
  metadata: KnowledgeMetadata;
  graphNodeId: string | null;
  graphLabel: string | null;
  twinGen: number;
  autoManaged: boolean;
  sourceId: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeMetadata {
  description?: string;
  category?: string;
  origin?: string;
  purpose?: string;
  content?: any[];
  focusEntities?: string[];
  relatedEntities?: string[];
  suggestedPrompt?: string;
  reason?: string;
  tags?: string[];
  healthScore?: number;
  hubScore?: number;
  riskScore?: number;
  objectCount?: number;
  anomalyCount?: number;
  [key: string]: any;
}

export interface CreateKnowledgePayload {
  type: 'folder' | 'knowledge';
  name: string;
  parentId?: string | null;
  metadata?: Record<string, any>;
}

export interface KnowledgeTree extends KnowledgeItem {
  children: KnowledgeItem[];
}

interface Breadcrumb {
  id: string | null;
  name: string;
}

// ════════════════════════════════════════════════════════════════
// API HELPER
// ════════════════════════════════════════════════════════════════

const API_BASE = '/api/projects';

async function apiFetch(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  params: Record<string, string> = {},
  body?: any,
): Promise<any> {
  const url = new URL(API_BASE, window.location.origin);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) url.searchParams.set(k, v);
  }

  const opts: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body && method !== 'GET') {
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(url.toString(), opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `Request failed: ${res.status}`);
  }
  return res.json();
}

// ════════════════════════════════════════════════════════════════
// MAP API RESPONSE → KnowledgeItem
// ════════════════════════════════════════════════════════════════

function mapItem(raw: any): KnowledgeItem {
  return {
    id: raw.id,
    projectId: raw.project_id,
    userId: raw.user_id,
    parentId: raw.parent_id,
    type: raw.type === 'knowledge' ? 'knowledge' : 'folder',
    name: raw.name,
    status: raw.trash_status === 'trashed' ? 'trashed' : 'active',
    pinned: raw.pinned ?? false,
    sortOrder: raw.sort_order ?? 0,
    metadata: raw.metadata || {},
    graphNodeId: raw.graph_node_id ?? null,
    graphLabel: raw.graph_label ?? null,
    twinGen: raw.twin_gen ?? 0,
    autoManaged: raw.auto_managed ?? false,
    sourceId: raw.source_id ?? '',
    tags: raw.tags ?? [],
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

// ════════════════════════════════════════════════════════════════
// HOOK
// ════════════════════════════════════════════════════════════════

export function useTwinKnowledge(userId: string | null, projectId: string | null) {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [activeSnippetId, setActiveSnippetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const allItemsCache = useRef<Map<string, KnowledgeItem>>(new Map());
  const parentChain = useRef<Map<string, string | null>>(new Map());

  // ── Fetch all knowledge items ──
  const fetchAll = useCallback(async () => {
    if (!userId || !projectId) {
      console.log('[useTwinKnowledge] SKIP: no userId or projectId', { userId, projectId });
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      // Step 1: Fetch root files in the project
      const data = await apiFetch('GET', { userId, projectId });

      // ── DIAGNOSTIC BLOCK ──
      console.log('[TK] Step 1 — API response keys:', Object.keys(data));
      const rootFiles = (data.files || []) as any[];
      console.log('[TK] Step 1 — root files:', rootFiles.length);
      if (rootFiles.length > 0) {
        console.log('[TK] Step 1 — types:', rootFiles.map((f: any) => `${f.name}(${f.type})`));
      } else {
        // Maybe the data is under a different key?
        console.log('[TK] Step 1 — NO files key. Checking alternatives...');
        console.log('[TK] data.items?', data.items?.length);
        console.log('[TK] data.project?', !!data.project);
        console.log('[TK] data.totalFiles?', data.totalFiles);
        console.log('[TK] raw response (first 600 chars):', JSON.stringify(data).slice(0, 600));
      }
      // ── END DIAGNOSTIC ──

      // Step 2: Find root folders
      const knowledgeFolders = rootFiles.filter(
        (f: any) => f.type === 'folder'
      );
      console.log('[TK] Step 2 — root folders:', knowledgeFolders.length);

      // Step 3: Fetch children of each folder
      const allFiles: any[] = [...rootFiles];
      for (const folder of knowledgeFolders) {
        try {
          const childData = await apiFetch('GET', {
            userId,
            projectId,
            parentId: folder.id,
          });
          const children = (childData.files || []) as any[];
          console.log(`[TK] Step 3 — "${folder.name}" → ${children.length} children:`,
            children.map((c: any) => `${c.name}(${c.type})`));
          allFiles.push(...children);
        } catch (err) {
          console.warn(`[TK] Step 3 — fetch children of "${folder.name}" failed:`, err);
        }
      }

      // Step 4: Filter
      const knowledgeItems = allFiles.filter(
        (f: any) => f.type === 'folder' || f.type === 'knowledge'
      );
      console.log('[TK] Step 4 — filtered:', knowledgeItems.length, 'items');

      const mapped = knowledgeItems.map(mapItem);
      console.log('[TK] Step 5 — mapped:', mapped.length,
        'folders:', mapped.filter(m => m.type === 'folder').length,
        'knowledge:', mapped.filter(m => m.type === 'knowledge').length);

      // Rebuild cache
      allItemsCache.current.clear();
      parentChain.current.clear();
      for (const item of mapped) {
        allItemsCache.current.set(item.id, item);
        parentChain.current.set(item.id, item.parentId);
      }

      setItems(mapped);
    } catch (err: any) {
      setError(err.message);
      console.error('[TK] FATAL fetch error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId, projectId]);

  useEffect(() => {
    if (userId && projectId) fetchAll();
  }, [userId, projectId, fetchAll]);

  // ── Build tree ──
  const tree = useMemo((): KnowledgeTree[] => {
    const activeItems = items.filter(i => i.status === 'active');
    const rootFolders: KnowledgeTree[] = [];
    const childrenMap = new Map<string, KnowledgeItem[]>();

    for (const item of activeItems) {
      if (item.parentId) {
        if (!childrenMap.has(item.parentId)) childrenMap.set(item.parentId, []);
        childrenMap.get(item.parentId)!.push(item);
      }
    }

    for (const [, children] of childrenMap) {
      children.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return a.sortOrder - b.sortOrder;
      });
    }

    const rootItems = activeItems
      .filter(i => i.parentId === null && i.type === 'folder')
      .sort((a, b) => a.sortOrder - b.sortOrder);

    for (const folder of rootItems) {
      rootFolders.push({
        ...folder,
        children: childrenMap.get(folder.id) || [],
      });
    }

    console.log('[TK] Tree:', rootFolders.length, 'root folders →',
      rootFolders.map(f => `${f.name}(${f.children.length} children)`));

    return rootFolders;
  }, [items]);

  const activeSnippet = useMemo(() => {
    if (!activeSnippetId) return null;
    return allItemsCache.current.get(activeSnippetId) || null;
  }, [activeSnippetId, items]); // eslint-disable-line react-hooks/exhaustive-deps

  const breadcrumbs = useMemo((): Breadcrumb[] => {
    const crumbs: Breadcrumb[] = [{ id: null, name: 'Twin' }];
    if (!activeSnippetId) return crumbs;

    const item = allItemsCache.current.get(activeSnippetId);
    if (!item) return crumbs;

    const chain: KnowledgeItem[] = [];
    let current: KnowledgeItem | undefined = item;
    while (current) {
      chain.unshift(current);
      current = current.parentId ? allItemsCache.current.get(current.parentId) : undefined;
    }

    for (const c of chain) {
      crumbs.push({ id: c.id, name: c.name });
    }

    return crumbs;
  }, [activeSnippetId, items]); // eslint-disable-line react-hooks/exhaustive-deps

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const q = searchQuery.toLowerCase();
    return items.filter(item =>
      item.status === 'active' && (
        item.name.toLowerCase().includes(q) ||
        (item.metadata?.description || '').toLowerCase().includes(q) ||
        (item.tags || []).some((t: string) => t.toLowerCase().includes(q))
      )
    );
  }, [items, searchQuery]);

  const navigateToFolder = useCallback((folderId: string | null) => {
    setCurrentFolderId(folderId);
    setActiveSnippetId(null);
  }, []);

  const selectSnippet = useCallback((snippetId: string) => {
    setActiveSnippetId(snippetId);
    const item = allItemsCache.current.get(snippetId);
    if (item?.parentId) {
      setCurrentFolderId(item.parentId);
    }
  }, []);

  const createItem = useCallback(async (payload: CreateKnowledgePayload): Promise<KnowledgeItem | null> => {
    if (!userId || !projectId) return null;
    try {
      const data = await apiFetch('POST', {}, {
        userId,
        projectId,
        parentId: payload.parentId ?? currentFolderId,
        name: payload.name,
        fileType: payload.type === 'knowledge' ? 'knowledge' : 'folder',
        metadata: {
          ...payload.metadata,
          origin: 'user_created',
        },
      });
      if (data.file) {
        const newItem = mapItem(data.file);
        allItemsCache.current.set(newItem.id, newItem);
        parentChain.current.set(newItem.id, newItem.parentId);
        setItems(prev => [...prev, newItem]);
        return newItem;
      }
    } catch (err: any) {
      setError(err.message);
      console.error('[useTwinKnowledge] Create failed:', err);
    }
    return null;
  }, [userId, projectId, currentFolderId]);

  const updateItem = useCallback(async (
    itemId: string,
    updates: Partial<Pick<KnowledgeItem, 'name' | 'pinned' | 'metadata'>>,
  ): Promise<boolean> => {
    if (!userId) return false;
    try {
      const apiUpdates: Record<string, any> = {};
      if (updates.name !== undefined) apiUpdates.name = updates.name;
      if (updates.pinned !== undefined) apiUpdates.pinned = updates.pinned;
      if (updates.metadata !== undefined) apiUpdates.metadata = updates.metadata;

      await apiFetch('PUT', {}, {
        userId,
        id: itemId,
        type: 'file',
        updates: apiUpdates,
      });

      const cached = allItemsCache.current.get(itemId);
      if (cached) {
        const updated = { ...cached, ...updates, updatedAt: new Date().toISOString() };
        allItemsCache.current.set(itemId, updated);
        setItems(prev => prev.map(i => i.id === itemId ? updated : i));
      }
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    }
  }, [userId]);

  const deleteItem = useCallback(async (itemId: string, permanent = false): Promise<boolean> => {
    if (!userId) return false;
    try {
      const params: Record<string, string> = {
        userId,
        id: itemId,
        type: 'file',
      };
      if (permanent) params.permanent = 'true';

      await apiFetch('DELETE', params);

      if (permanent) {
        allItemsCache.current.delete(itemId);
        setItems(prev => prev.filter(i => i.id !== itemId));
      } else {
        const cached = allItemsCache.current.get(itemId);
        if (cached) {
          const updated = { ...cached, status: 'trashed' as const };
          allItemsCache.current.set(itemId, updated);
          setItems(prev => prev.map(i => i.id === itemId ? updated : i));
        }
      }
      if (activeSnippetId === itemId) setActiveSnippetId(null);
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    }
  }, [userId, activeSnippetId]);

  const updateSnippetMeta = useCallback(async (
    itemId: string,
    metaUpdates: Record<string, any>,
  ): Promise<boolean> => {
    const cached = allItemsCache.current.get(itemId);
    if (!cached || !userId) return false;
    const merged = { ...cached.metadata, ...metaUpdates };
    try {
      await apiFetch('PUT', {}, {
        userId,
        id: itemId,
        type: 'file',
        updates: { metadata: merged },
      });
      const updated = { ...cached, metadata: merged, updatedAt: new Date().toISOString() };
      allItemsCache.current.set(itemId, updated);
      setItems(prev => prev.map(i => i.id === itemId ? updated : i));
      return true;
    } catch {
      return false;
    }
  }, [userId]);

  const stats = useMemo(() => {
    const active = items.filter(i => i.status === 'active');
    return {
      totalFolders: active.filter(i => i.type === 'folder').length,
      totalSnippets: active.filter(i => i.type === 'knowledge').length,
      staleCount: 0,
      total: active.length,
    };
  }, [items]);

  return {
    items,
    tree,
    activeSnippet,
    activeSnippetId,
    breadcrumbs,
    searchResults,
    stats,
    isLoading,
    error,
    currentFolderId,
    searchQuery,
    navigateToFolder,
    selectSnippet,
    setActiveSnippetId,
    setSearchQuery,
    createItem,
    updateItem,
    deleteItem,
    updateSnippetMeta,
    refetch: fetchAll,
  };
}