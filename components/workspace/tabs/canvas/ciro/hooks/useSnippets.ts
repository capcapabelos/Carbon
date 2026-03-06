// ═══════════════════════════════════════════════════════════════════
// hooks/useSnippets.ts — Snippet Filesystem v1.0
//
// Manages the folder/snippet hierarchy for Ciro's workspace.
// Persisted in Supabase (organizational structure).
// Each snippet maps to a CiroSession in Neo4j (cognitive state).
//
// HIERARCHY:
//   Canvas (implicit root)
//   └── Folder
//       ├── Folder (nested)
//       │   ├── Snippet (chat instance)
//       │   └── Snippet
//       └── Snippet
//
// DATA MODEL (Supabase: ciro_snippets):
//   id          — UUID
//   user_id     — Clerk user ID
//   canvas_id   — Canvas this belongs to
//   parent_id   — Parent folder ID (null = root)
//   type        — 'folder' | 'snippet'
//   name        — Display name
//   icon        — Optional emoji/icon
//   color       — Optional accent color
//   session_id  — Neo4j CiroSession ID (snippets only)
//   status      — 'active' | 'archived' | 'trashed'
//   pinned      — Boolean
//   sort_order  — Integer for manual ordering
//   metadata    — JSON (tags, description, last_message_preview)
//   created_at  — Timestamp
//   updated_at  — Timestamp
//
// INTEGRATION:
//   useSnippets (this file) ←→ Supabase (hierarchy)
//   CiroPanel (chat) ←→ Neo4j via ciro-cognition (messages, mind)
//   Bridge: snippet.session_id links Supabase item → Neo4j session
//
// ═══════════════════════════════════════════════════════════════════

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

export interface SnippetItem {
  id: string;
  userId: string;
  canvasId: string;
  parentId: string | null;
  type: 'folder' | 'snippet';
  name: string;
  icon: string | null;
  color: string | null;
  /** Neo4j CiroSession ID — only for type='snippet' */
  sessionId: string | null;
  status: 'active' | 'archived' | 'trashed';
  pinned: boolean;
  sortOrder: number;
  metadata: SnippetMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface SnippetMetadata {
  description?: string;
  tags?: string[];
  lastMessagePreview?: string;
  messageCount?: number;
  /** Intent/category of the snippet's primary activity */
  intent?: string;
  /** Whether this snippet has active running processes */
  isActive?: boolean;
  /** Origin of the snippet (e.g. 'scaffold', 'ciro_spawned') */
  origin?: string;
  /** Why this snippet was created */
  reason?: string;
  /** Primary entities this snippet focuses on */
  focusEntities?: string[];
  /** Related entities from parent/sibling context */
  relatedEntities?: string[];
  /** Ambient entities in the broader context */
  ambientEntities?: string[];
  /** Category of the snippet (e.g. 'overview', 'investigation') */
  category?: string;
  /** ID of the snippet that spawned this one */
  spawnedFrom?: string | null;
  /** Sibling snippet names/info for context */
  siblings?: string[];
  /** Patterns detected in source data */
  sourcePatterns?: string[];
}

export interface SnippetBreadcrumb {
  id: string | null; // null = root
  name: string;
}

export interface SnippetsState {
  /** Items currently visible (in current folder) */
  items: SnippetItem[];
  /** Current folder ID (null = root) */
  currentFolderId: string | null;
  /** Breadcrumb trail from root to current folder */
  breadcrumbs: SnippetBreadcrumb[];
  /** Currently active snippet (the one open in chat) */
  activeSnippetId: string | null;
  /** Loading state */
  isLoading: boolean;
  /** Error message */
  error: string | null;
}

export interface CreateSnippetPayload {
  type: 'folder' | 'snippet';
  name: string;
  parentId?: string | null;
  icon?: string | null;
  color?: string | null;
  metadata?: Partial<SnippetMetadata>;
}

export interface UpdateSnippetPayload {
  name?: string;
  icon?: string | null;
  color?: string | null;
  parentId?: string | null;
  pinned?: boolean;
  status?: 'active' | 'archived' | 'trashed';
  sortOrder?: number;
  metadata?: Partial<SnippetMetadata>;
  /** Neo4j CiroSession ID — set when a snippet gets its first session */.
  sessionId?: string | null;
}

// ════════════════════════════════════════════════════════════════
// API CLIENT
// ════════════════════════════════════════════════════════════════

const API_BASE = '/api/canvas-workflows/ciro/snippets';

async function snippetFetch(
  method: string,
  params: Record<string, any>,
  body?: Record<string, any>,
): Promise<any> {
  const url = new URL(API_BASE, window.location.origin);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) url.searchParams.set(k, String(v));
  }

  const opts: RequestInit = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(url.toString(), opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `Request failed: ${res.status}`);
  }
  return res.json();
}

// ════════════════════════════════════════════════════════════════
// HOOK
// ════════════════════════════════════════════════════════════════

export function useSnippets(
  userId: string,
  canvasId: string | null,
  /** Ciro API bridge — used to create Neo4j sessions for new snippets */
  ciroApi?: (payload: any) => Promise<any>,
) {
  // ── State ──
  const [items, setItems] = useState<SnippetItem[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [activeSnippetId, setActiveSnippetId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<SnippetBreadcrumb[]>([{ id: null, name: 'Snippets' }]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Cache: all items for breadcrumb resolution ──
  const allItemsCache = useRef<Map<string, SnippetItem>>(new Map());

  // ── Load items for current folder ──
  const loadItems = useCallback(async (folderId: string | null = currentFolderId) => {
    if (!userId || !canvasId) return;
    setIsLoading(true);
    setError(null);

    try {
      const data = await snippetFetch('GET', {
        userId,
        canvasId,
        parentId: folderId || '',
      });

      if (data.items) {
        const parsed: SnippetItem[] = data.items.map(mapApiItem);
        setItems(parsed);

        // Update cache
        for (const item of parsed) {
          allItemsCache.current.set(item.id, item);
        }
      }
    } catch (err: any) {
      setError(err.message);
      console.error('[useSnippets] Load failed:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId, canvasId, currentFolderId]);

  // ── Initial load ──
  useEffect(() => {
    loadItems(null);
  }, [userId, canvasId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Reload when folder changes ──
  useEffect(() => {
    loadItems(currentFolderId);
  }, [currentFolderId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Navigate into a folder ──
  const navigateToFolder = useCallback(async (folderId: string | null) => {
    if (folderId === currentFolderId) return;

    if (folderId === null) {
      // Back to root
      setCurrentFolderId(null);
      setBreadcrumbs([{ id: null, name: 'Snippets' }]);
      return;
    }

    // Build breadcrumb trail
    const trail: SnippetBreadcrumb[] = [{ id: null, name: 'Snippets' }];
    let cursor: string | null = folderId;
    const visited = new Set<string>();

    while (cursor) {
      if (visited.has(cursor)) break; // safety: prevent infinite loop
      visited.add(cursor);

      let item = allItemsCache.current.get(cursor);
      if (!item) {
        // Fetch from API if not in cache
        try {
          const data = await snippetFetch('GET', { userId, canvasId, itemId: cursor });
          if (data.item) {
            item = mapApiItem(data.item);
            allItemsCache.current.set(item.id, item);
          }
        } catch { break; }
      }
      if (!item) break;

      trail.push({ id: item.id, name: item.name });
      cursor = item.parentId;
    }

    // Reverse: trail was built child→parent, we need root→child
    trail.sort((a, b) => {
      if (a.id === null) return -1;
      if (b.id === null) return 1;
      return 0; // maintain insertion order for non-root
    });

    // Actually: rebuild properly from root
    const orderedTrail: SnippetBreadcrumb[] = [{ id: null, name: 'Snippets' }];
    const ancestors: SnippetBreadcrumb[] = [];
    cursor = folderId;
    const visited2 = new Set<string>();

    while (cursor) {
      if (visited2.has(cursor)) break;
      visited2.add(cursor);
      const item = allItemsCache.current.get(cursor);
      if (!item) break;
      ancestors.unshift({ id: item.id, name: item.name });
      cursor = item.parentId;
    }

    setBreadcrumbs([...orderedTrail, ...ancestors]);
    setCurrentFolderId(folderId);
  }, [currentFolderId, userId, canvasId]);

  // ── Navigate up one level ──
  const navigateUp = useCallback(() => {
    if (breadcrumbs.length <= 1) return;
    const parentCrumb = breadcrumbs[breadcrumbs.length - 2];
    navigateToFolder(parentCrumb.id);
  }, [breadcrumbs, navigateToFolder]);

  // ── Open a snippet (set it as active for CiroPanel) ──
  const openSnippet = useCallback((snippetId: string) => {
    setActiveSnippetId(snippetId);
  }, []);

  // ── Create folder or snippet ──
  const createItem = useCallback(async (payload: CreateSnippetPayload): Promise<SnippetItem | null> => {
    if (!userId || !canvasId) return null;

    try {
      // For snippets, create a Neo4j session first
      let sessionId: string | null = null;
      if (payload.type === 'snippet' && ciroApi) {
        try {
          const sessionRes = await ciroApi({ action: 'create_session' });
          if (sessionRes.success && sessionRes.sessionId) {
            sessionId = sessionRes.sessionId;
          }
        } catch {
          console.warn('[useSnippets] Failed to create Neo4j session — snippet will create one on first message');
        }
      }

      const data = await snippetFetch('POST', {}, {
        userId,
        canvasId,
        parentId: payload.parentId ?? currentFolderId,
        type: payload.type,
        name: payload.name,
        icon: payload.icon || null,
        color: payload.color || null,
        sessionId,
        metadata: payload.metadata || {},
      });

      if (data.item) {
        const newItem = mapApiItem(data.item);
        allItemsCache.current.set(newItem.id, newItem);

        // Refresh current folder if item was created here
        const targetParent = payload.parentId ?? currentFolderId;
        if (targetParent === currentFolderId) {
          setItems(prev => [...prev, newItem]);
        }

        return newItem;
      }
    } catch (err: any) {
      setError(err.message);
      console.error('[useSnippets] Create failed:', err);
    }
    return null;
  }, [userId, canvasId, currentFolderId, ciroApi]);

  // ── Update an item ──
  const updateItem = useCallback(async (
    itemId: string, updates: UpdateSnippetPayload,
  ): Promise<boolean> => {
    if (!userId) return false;

    try {
      const data = await snippetFetch('PUT', {}, {
        userId,
        id: itemId,
        updates,
      });

      if (data.item) {
        const updated = mapApiItem(data.item);
        allItemsCache.current.set(updated.id, updated);
        setItems(prev => prev.map(i => i.id === itemId ? updated : i));
        return true;
      }
    } catch (err: any) {
      setError(err.message);
      console.error('[useSnippets] Update failed:', err);
    }
    return false;
  }, [userId]);

  // ── Delete (soft: trash) ──
  const trashItem = useCallback(async (itemId: string): Promise<boolean> => {
    if (!userId) return false;

    try {
      const data = await snippetFetch('DELETE', {
        userId,
        id: itemId,
      });

      if (data.success) {
        setItems(prev => prev.filter(i => i.id !== itemId));
        allItemsCache.current.delete(itemId);

        // If the active snippet was trashed, clear it
        if (activeSnippetId === itemId) setActiveSnippetId(null);
        return true;
      }
    } catch (err: any) {
      setError(err.message);
      console.error('[useSnippets] Trash failed:', err);
    }
    return false;
  }, [userId, activeSnippetId]);

  // ── Permanent delete ──
  const deleteItem = useCallback(async (itemId: string): Promise<boolean> => {
    if (!userId) return false;

    try {
      const data = await snippetFetch('DELETE', {
        userId,
        id: itemId,
        permanent: 'true',
      });

      if (data.success) {
        setItems(prev => prev.filter(i => i.id !== itemId));
        allItemsCache.current.delete(itemId);
        if (activeSnippetId === itemId) setActiveSnippetId(null);
        return true;
      }
    } catch (err: any) {
      setError(err.message);
    }
    return false;
  }, [userId, activeSnippetId]);

  // ── Move item to a different folder ──
  const moveItem = useCallback(async (
    itemId: string, newParentId: string | null,
  ): Promise<boolean> => {
    return updateItem(itemId, { parentId: newParentId });
  }, [updateItem]);

  // ── Toggle pin ──
  const togglePin = useCallback(async (itemId: string): Promise<boolean> => {
    const item = items.find(i => i.id === itemId) || allItemsCache.current.get(itemId);
    if (!item) return false;
    return updateItem(itemId, { pinned: !item.pinned });
  }, [items, updateItem]);

  // ── Rename ──
  const renameItem = useCallback(async (
    itemId: string, newName: string,
  ): Promise<boolean> => {
    if (!newName.trim()) return false;
    return updateItem(itemId, { name: newName.trim() });
  }, [updateItem]);

  // ── Update snippet metadata (e.g., after a chat message) ──
  const updateSnippetMeta = useCallback(async (
    snippetId: string,
    meta: Partial<SnippetMetadata>,
  ): Promise<boolean> => {
    const existing = allItemsCache.current.get(snippetId);
    const merged = { ...(existing?.metadata || {}), ...meta };
    return updateItem(snippetId, { metadata: merged });
  }, [updateItem]);

  // ── Get the active snippet object ──
  const activeSnippet = useMemo(() => {
    if (!activeSnippetId) return null;
    return items.find(i => i.id === activeSnippetId)
      || allItemsCache.current.get(activeSnippetId)
      || null;
  }, [activeSnippetId, items]);

  // ── Sorted items: pinned first, then folders, then snippets ──
  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      // Pinned first
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      // Folders before snippets
      if (a.type === 'folder' && b.type !== 'folder') return -1;
      if (a.type !== 'folder' && b.type === 'folder') return 1;
      // By sort order, then by updated_at desc
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [items]);

  // ── Return ──
  return {
    // State
    items: sortedItems,
    currentFolderId,
    breadcrumbs,
    activeSnippetId,
    activeSnippet,
    isLoading,
    error,

    // Navigation
    navigateToFolder,
    navigateUp,
    openSnippet,
    setActiveSnippetId,

    // CRUD
    createItem,
    updateItem,
    trashItem,
    deleteItem,
    moveItem,
    togglePin,
    renameItem,
    updateSnippetMeta,

    // Refresh
    reload: () => loadItems(currentFolderId),
  };
}

// ════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════

/** Map Supabase snake_case → camelCase */
function mapApiItem(raw: any): SnippetItem {
  return {
    id: raw.id,
    userId: raw.user_id,
    canvasId: raw.canvas_id,
    parentId: raw.parent_id || null,
    type: raw.type,
    name: raw.name,
    icon: raw.icon || null,
    color: raw.color || null,
    sessionId: raw.session_id || null,
    status: raw.status || 'active',
    pinned: raw.pinned || false,
    sortOrder: raw.sort_order || 0,
    metadata: raw.metadata || {},
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}